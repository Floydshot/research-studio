"""JEPG Milan's official USD cash history on the EUR trading basis."""
from __future__ import annotations

import csv
from datetime import date, datetime, timedelta
from decimal import Decimal
from html import unescape
from io import StringIO
import re
from urllib.request import Request, urlopen


JEPG_TICKER = "JEPG.MI"
JEPG_ISIN = "IE0003UVYC20"
JEPG_LISTING_DATE = "2025-01-28"
JEPG_FUND_INCEPTION = "2023-11-30"
JEPG_ISSUER_CASH = "https://am.jpmorgan.com/gb/en/asset-management/adv/products/-ie0003uvyc20"
JEPG_MILAN_CASH = f"https://www.borsaitaliana.it/borsa/etf/dividendi.html?isin={JEPG_ISIN}&mic=ETFP&lang=en"
JEPG_ECB = "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?startPeriod=2024-01-11&format=csvdata"
MAX_CASH_DOCUMENT_BYTES = 2_000_000
JEPG_CASH_METHOD = "Brutto-USD-Ausschüttung je Anteil IE0003UVYC20 zum offiziellen EZB-Tageskurs am Ex-Tag in EUR umgerechnet."

# The issuer's since-inception table supplies the cash before the Milan listing.
# These events support distribution growth only, never Milan trading returns.
PRELISTING_USD = {
    "2024-01-11": "0.0957", "2024-02-08": "0.1112", "2024-03-14": "0.1316",
    "2024-04-11": "0.1281", "2024-05-09": "0.1635", "2024-06-13": "0.1907",
    "2024-07-11": "0.1273", "2024-08-08": "0.1081", "2024-09-12": "0.1679",
    "2024-10-10": "0.1470", "2024-11-14": "0.1549", "2024-12-12": "0.1666",
    "2025-01-16": "0.1502",
}


def parse_milan_cash_page(html):
    start = "<!-- table result:begin -->"
    end = "<!-- table result:end -->"
    if JEPG_ISIN not in html or html.count(start) != 1 or html.count(end) != 1:
        raise ValueError("Keine eindeutige Borsa-Italiana-Ausschüttungstabelle für JEPG")
    table = html.split(start, 1)[1].split(end, 1)[0]
    events = {}
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table, re.S | re.I):
        cells = [unescape(cell.strip()) for cell in re.findall(r"<td\b[^>]*>([^<]*)</td>", row, re.S | re.I)]
        if "<td" not in row.lower():
            continue
        if len(cells) != 4 or cells[2] != "USD" or not re.fullmatch(r"\d+\.\d+", cells[1]):
            raise ValueError("JEPG-Zahlung nicht eindeutig in USD")
        ex_date = datetime.strptime(cells[0], "%y/%m/%d").date()
        paid = datetime.strptime(cells[3], "%y/%m/%d").date()
        amount = Decimal(cells[1])
        if ex_date in events or ex_date.isoformat() < JEPG_LISTING_DATE or paid < ex_date or amount <= 0:
            raise ValueError("Doppelte, vorbörsliche oder ungültige JEPG-Zahlung")
        events[ex_date] = amount
    if not events:
        raise ValueError("Leere JEPG-Ausschüttungstabelle")
    links = re.findall(r'<a\b[^>]*\bhref="([^"]+)"[^>]*\btitle="Next"', html, re.I)
    expected = re.compile(r"/borsa/etf/dividendi\.html\?isin=" + JEPG_ISIN + r"&mic=ETFP&lang=en&page=(\d+)")
    next_page = expected.fullmatch(unescape(links[0])) if len(links) == 1 else None
    if links and not next_page:
        raise ValueError("Unerwartete Seitennavigation der JEPG-Ausschüttungen")
    return events, int(next_page.group(1)) if next_page else None


def parse_ecb_usd_rates(body):
    rates = {}
    for row in csv.DictReader(StringIO(body)):
        if row.get("KEY") != "EXR.D.USD.EUR.SP00.A":
            raise ValueError("EZB-Reihe ist nicht USD pro EUR")
        day = date.fromisoformat(row["TIME_PERIOD"])
        rate = Decimal(row["OBS_VALUE"])
        if day in rates or not rate.is_finite() or rate <= 0:
            raise ValueError("Doppelter oder ungültiger EZB-Referenzkurs")
        rates[day] = rate
    if not rates:
        raise ValueError("Keine EZB-Referenzkurse für JEPG")
    return rates


def fetch_jepg_cash(retrieved_at):
    def get_text(url):
        request = Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urlopen(request, timeout=7) as response:
            body = response.read(MAX_CASH_DOCUMENT_BYTES + 1)
        if len(body) > MAX_CASH_DOCUMENT_BYTES:
            raise ValueError("JEPG-Quelldokument überschreitet das Größenlimit")
        return body.decode("utf-8-sig")

    page = 1
    live_events = {}
    while page <= 12:
        url = JEPG_MILAN_CASH if page == 1 else f"{JEPG_MILAN_CASH}&page={page}"
        events, next_page = parse_milan_cash_page(get_text(url))
        if live_events.keys() & events.keys():
            raise ValueError("Doppelte JEPG-Zahlungen zwischen Börsenseiten")
        live_events.update(events)
        if next_page is None:
            break
        if next_page != page + 1:
            raise ValueError("Unvollständige Seitennavigation der JEPG-Ausschüttungen")
        page = next_page
    else:
        raise ValueError("JEPG-Ausschüttungstabelle überschreitet die erwartete Länge")

    cutoff = datetime.fromisoformat(retrieved_at).date()
    known = {date.fromisoformat(day): Decimal(value) for day, value in PRELISTING_USD.items()}
    known.update({day: amount for day, amount in live_events.items() if day <= cutoff})
    months = [day.year * 12 + day.month for day in sorted(known)]
    if months != list(range(months[0], months[-1] + 1)) or (cutoff - max(known)).days > 45:
        raise ValueError("Offizielle monatliche JEPG-Ausschüttungshistorie hat eine Lücke")
    rates = parse_ecb_usd_rates(get_text(JEPG_ECB))
    events = []
    for day, amount in sorted(known.items()):
        if day not in rates:
            raise ValueError(f"EZB-USD/EUR am JEPG-Ex-Tag {day} fehlt")
        events.append(dict(date=day.isoformat(), amount=float(amount / rates[day]), usd=float(amount),
                           usd_per_eur=float(rates[day]),
                           source_url=JEPG_MILAN_CASH if day in live_events else JEPG_ISSUER_CASH))
    return dict(retrieved_at=retrieved_at, source_url=JEPG_MILAN_CASH, fx_source_url=JEPG_ECB, events=events)


def apply_jepg_milan_cash(history, cash):
    """Use official cash only on the confirmed Milan trading calendar."""
    import pandas as pd

    if (history.empty or not isinstance(history.index, pd.DatetimeIndex) or history.index.hasnans
            or history.index.has_duplicates or "Dividends" not in history or not cash):
        raise ValueError("JEPG-Kurs- und Ausschüttungshistorien nicht eindeutig")
    result = history.sort_index().copy()
    sessions = dict(zip(result.index.strftime("%Y-%m-%d"), result.index))
    if len(sessions) != len(result):
        raise ValueError("Doppelte JEPG-Handelstage")
    first, end = min(sessions), max(sessions)
    events = {item["date"]: item["amount"] for item in cash["events"] if first <= item["date"] <= end}
    if (not events or events.keys() - sessions.keys()
            or date.fromisoformat(end) - date.fromisoformat(max(events)) > timedelta(days=45)):
        raise ValueError("Mindestens eine offizielle JEPG-Zahlung oder deren Handelssitzung fehlt")
    if any(pd.to_numeric(result[field], errors="coerce").fillna(0).ne(0).any()
           for field in ("Capital Gains", "Stock Splits") if field in result):
        raise ValueError("Neue JEPG-Kapitalmaßnahme muss einzeln geprüft werden")
    if (pd.to_numeric(result.loc[result.index > sessions[max(events)], "Dividends"], errors="coerce") > 0).any():
        raise ValueError("Letztgemeldete Yahoo-JEPG-Zahlung noch nicht durch die Börse bestätigt")
    result["Dividends"] = 0.0
    for day, amount in events.items():
        result.loc[sessions[day], "Dividends"] = amount
    return result
