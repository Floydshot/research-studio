"""Source-labelled corrections for corroborated daily closes."""
from __future__ import annotations

from collections.abc import Mapping
from datetime import date, datetime, time, timedelta, timezone
import math
import re
from typing import TYPE_CHECKING, Any
from urllib.parse import quote
from zoneinfo import ZoneInfo

from reserve_income_etfs import AWHD_ISIN, AWHD_LISTED, AWHD_TICKER, AWHD_XETRA_LISTING

if TYPE_CHECKING:
    import pandas as pd


DBS_TICKER = "D05.SI"
DBS_ISIN = "SG1L01001701"
DBS_CURRENCY = "SGD"
DBS_CLOSE_DATE = "2026-11-23"
DBS_CLOSE = 65.76
DBS_EVIDENCE_RETRIEVED_ON = "2026-11-27"
DBS_HISTORY_SOURCE = "https://www.investing.com/equities/dbs-group-holdings-historical-data"
DBS_IDENTITY_SOURCE = "https://www.investing.com/equities/dbs-group-holdings"
DBS_OVERLAP_CLOSES = (
    ("2026-11-19", 67.34),
    ("2026-11-20", 66.11),
    ("2026-11-24", 66.24),
    ("2026-11-25", 65.44),
    ("2026-11-26", 65.85),
)
DBS_QUOTE_TOLERANCE = 0.005
SINGAPORE = ZoneInfo("Asia/Singapore")
BERLIN = ZoneInfo("Europe/Berlin")
YAHOO_EXCHANGES = {
    "DE": ("GER", "XETRA", "Europe/Berlin", "EUR"),
    "PA": ("PAR", "Paris", "Europe/Paris", "EUR"),
    "SW": ("EBS", "Swiss", "Europe/Zurich", "CHF"),
    "AS": ("AMS", "Amsterdam", "Europe/Amsterdam", "EUR"),
    "MI": ("MIL", "Milan", "Europe/Rome", "EUR"),
    "HE": ("HEL", "Helsinki", "Europe/Helsinki", "EUR"),
}
YAHOO_US_EXCHANGES = {
    "NMS": ("NMS", "NasdaqGS", "America/New_York", "USD"),
    "NGM": ("NGM", "NasdaqGM", "America/New_York", "USD"),
    "NYQ": ("NYQ", "NYSE", "America/New_York", "USD"),
}



def _finite_number(value: Any) -> float | None:
    import pandas as pd

    if pd.api.types.is_bool(value):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if math.isfinite(number) else None


def apply_history_corrections(history: pd.DataFrame, ticker: str, *,
                              currency: str | None, isin: str | None,
                              auto_adjust: bool, retrieved_at: str
                              ) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    """Return a copy and provenance; leave any unproven candidate unchanged.

Call only for daily history requested with ``auto_adjust=False``. Identity,
five surrounding closes and the existing missing-price session must all match
before replacing the Close cell. Naive indices are exchange session dates;
aware indices are interpreted in the listing's Asia/Singapore time zone.
"""
    import pandas as pd

    corrected = history.copy(deep=True)
    if (ticker != DBS_TICKER or currency != DBS_CURRENCY or isin != DBS_ISIN or
            auto_adjust is not False or not isinstance(history.index, pd.DatetimeIndex) or
            not history.columns.is_unique or "Close" not in history or history.empty or
            history.index.hasnans or history.index.has_duplicates):
        return corrected, []
    try:
        retrieved = datetime.fromisoformat(retrieved_at)
        if (retrieved.tzinfo is None or retrieved.utcoffset() is None or
                retrieved.astimezone(SINGAPORE).date() < date.fromisoformat(DBS_EVIDENCE_RETRIEVED_ON)):
            return corrected, []
        sessions = history.index
        if sessions.tz is not None:
            sessions = sessions.tz_convert(SINGAPORE)
        session_dates = [session.date().isoformat() for session in sessions]
    except (TypeError, ValueError, OverflowError):
        return corrected, []
    # Reject ambiguous duplicate sessions rather than silently choosing a row.
    if len(set(session_dates)) != len(session_dates) or DBS_CLOSE_DATE not in session_dates:
        return corrected, []
    positions = {session: position for position, session in enumerate(session_dates)}
    target_position = positions[DBS_CLOSE_DATE]
    close_position = history.columns.get_loc("Close")
    original = history.iloc[target_position, close_position]
    original_number = _finite_number(original)
    try:
        missing = bool(pd.isna(original))
    except (TypeError, ValueError):
        return corrected, []
    if not missing and (original_number is None or original_number > 0):
        return corrected, []
    # bool is not a missing market price even though False compares equal to 0.
    if pd.api.types.is_bool(original):
        return corrected, []
    overlaps = []
    for session, expected in DBS_OVERLAP_CLOSES:
        if session not in positions:
            return corrected, []
        observed = _finite_number(history.iloc[positions[session], close_position])
        if (observed is None or observed <= 0 or
                not math.isclose(observed, expected, rel_tol=0.0, abs_tol=DBS_QUOTE_TOLERANCE)):
            return corrected, []
        overlaps.append(dict(date=session, yahoo_close=observed, source_close=expected))
    corrected.iloc[target_position, close_position] = DBS_CLOSE
    correction = dict(
        version=1, type="observed_close_replacement", provider="Investing.com",
        ticker=DBS_TICKER, isin=DBS_ISIN, currency=DBS_CURRENCY,
        date=DBS_CLOSE_DATE, field="Close", original=original_number, value=DBS_CLOSE,
        source_url=DBS_HISTORY_SOURCE, identity_source_url=DBS_IDENTITY_SOURCE,
        source_as_of=DBS_CLOSE_DATE, evidence_retrieved_on=DBS_EVIDENCE_RETRIEVED_ON,
        applied_at=retrieved_at,
        share_basis="SGX-listed DBS Group Holdings ordinary share; no ADR or currency conversion",
        price_basis="Daily Close from auto_adjust=False history; five surrounding Yahoo closes agree",
        overlap_tolerance=DBS_QUOTE_TOLERANCE, overlap_checks=overlaps,
        reason="Approved dated Investing.com close replaces only Yahoo's missing/nonpositive 23 November 2026 Close; cash events remain unchanged.",
    )
    return corrected, [correction]


def _aware_timestamp(value: Any) -> datetime | None:
    try:
        if type(value) is int:
            value = datetime.fromtimestamp(value, timezone.utc)
        if isinstance(value, str):
            value = datetime.fromisoformat(value)
        if isinstance(value, datetime) and value.utcoffset() is not None:
            return value
    except (TypeError, ValueError, OverflowError, OSError):
        pass
    return None


def _yahoo_listing_matches(metadata: Any, ticker: str, exchange: tuple[str, str, str, str]) -> bool:
    return (
        isinstance(metadata, Mapping)
        and metadata.get("symbol") == ticker
        and tuple(metadata.get(key) for key in ("exchangeName", "fullExchangeName", "exchangeTimezoneName", "currency")) == exchange
        and metadata.get("instrumentType") in ("EQUITY", "ETF")
        and not metadata.get("YF repair?")
    )


def _yahoo_close_window(exchange: tuple[str, str, str, str], session: date) -> tuple[time, time]:
    # Deutsche Börse scheduled Xetra's final 2026 auction price determination
    # from 14:05 CET, with Trade-at-Close ending at 14:10 CET.
    # https://www.cashmarket.deutsche-boerse.com/resource/blob/5673886/22764993c4b1617c5f465186066344e6/data/Final%20trading%20session%202026.pdf
    if exchange == YAHOO_EXCHANGES["DE"] and session == date(2026, 12, 30):
        return time(14, 5), time(14, 10)
    # Euronext's 4-01 appendix for 24 and 31 December 2026 places the
    # Paris/Amsterdam closing auction at 14:00 CET and Trade at Last until 14:05.
    # https://www.euronext.com/en/media/16687/download
    if exchange in (YAHOO_EXCHANGES["PA"], YAHOO_EXCHANGES["AS"]) and session in (
            date(2026, 12, 24), date(2026, 12, 31)):
        return time(14), time(14, 5)
    if exchange[2] == "America/New_York":
        return time(16), time(16, 5)
    if exchange[0] == "HEL":
        return time(18, 25), time(18, 45)
    return time(17, 30), time(18)


def _today_regular_session(metadata: Mapping, zone: ZoneInfo, now: datetime) -> tuple[datetime, datetime, datetime] | None:
    trading = metadata.get("currentTradingPeriod")
    regular = trading.get("regular") if isinstance(trading, Mapping) else None
    if not isinstance(regular, Mapping):
        return None
    start = _aware_timestamp(regular.get("start"))
    end = _aware_timestamp(regular.get("end"))
    trade = _aware_timestamp(metadata.get("regularMarketTime"))
    if start is None or end is None or trade is None:
        return None
    start, end, trade = (value.astimezone(zone) for value in (start, end, trade))
    today = now.astimezone(zone).date()
    if start.date() != today or end.date() != today or trade.date() != today:
        return None
    # A timestamp from yesterday or outside the regular session cannot anchor
    # either previous-close field to this session. Allow the closing auction.
    if not start < end or not start <= trade <= min(now, end + timedelta(minutes=30)):
        return None
    return start, end, trade


def _yahoo_previous_close_candidate(history: pd.DataFrame, ticker: str, *,
                                    history_metadata: Mapping | None, prior_quote: Mapping | None,
                                    retrieved_at: str) -> tuple[Any, date, datetime, datetime, float] | None:
    import pandas as pd

    match = re.fullmatch(r"[A-Z0-9-]+\.(DE|PA|SW|AS|MI|HE)", ticker) if isinstance(ticker, str) else None
    if match is None or not isinstance(prior_quote, Mapping):
        return None
    exchange = YAHOO_EXCHANGES[match.group(1)]
    if not _yahoo_listing_matches(history_metadata, ticker, exchange) or history_metadata.get("dataGranularity") != "1d":
        return None
    if prior_quote.get("ticker") != ticker or prior_quote.get("currency") != exchange[-1] or prior_quote.get("field_source") != "live":
        return None
    now = _aware_timestamp(retrieved_at)
    quote_at = _aware_timestamp(prior_quote.get("as_of"))
    quote_fetch = _aware_timestamp(prior_quote.get("retrieved_at"))
    batch_start = _aware_timestamp(prior_quote.get("batch_started_at"))
    batch_end = _aware_timestamp(prior_quote.get("batch_completed_at"))
    value = _finite_number(prior_quote.get("price"))
    if any(stamp is None for stamp in (now, quote_at, quote_fetch, batch_start, batch_end)) or value is None or value <= 0:
        return None
    today = now.astimezone(BERLIN).date()
    morning_due = datetime.combine(today, time(7, 30), BERLIN)
    if (prior_quote.get("batch_id") != prior_quote.get("batch_started_at") or
            not quote_at < morning_due <= batch_start <= quote_fetch <= batch_end <= now or
            batch_end >= datetime.combine(today, time(9), BERLIN)):
        return None
    zone = ZoneInfo(exchange[-2])
    session = _today_regular_session(history_metadata, zone, now)
    if session is None:
        return None
    start, end, _ = session
    quote_local = quote_at.astimezone(zone)
    close_date = quote_local.date()
    close_start, close_end = _yahoo_close_window(exchange, close_date)
    if not (timedelta(days=1) <= today - close_date <= timedelta(days=4) and close_start <= quote_local.time() <= close_end):
        return None
    if (not isinstance(history, pd.DataFrame) or len(history) < 3 or
            not isinstance(history.index, pd.DatetimeIndex) or history.index.hasnans or
            history.index.has_duplicates or not history.index.is_monotonic_increasing or
            not history.columns.is_unique or not {"Close", "Dividends", "Stock Splits"} <= set(history.columns)):
        return None
    recent = history.tail(6)
    local_index = recent.index if recent.index.tz is None else recent.index.tz_convert(zone)
    dates = list(local_index.date)
    if dates[-2:] != [close_date, today] or len(set(dates)) != len(dates):
        return None
    if not pd.isna(recent["Close"].iloc[-2]):
        return None
    if any((value or 0) <= 0 for value in map(_finite_number, recent["Close"].drop(recent.index[-2]))):
        return None
    # Reject action or split-basis implications on either side of the open.
    actions = [key for key in ("Dividends", "Stock Splits", "Capital Gains") if key in recent]
    if any(_finite_number(value) != 0.0 for row in recent[actions].tail(2).itertuples(index=False, name=None) for value in row):
        return None
    return recent.index[-2], close_date, start, end, value


def yahoo_previous_close_gap(history: pd.DataFrame, ticker: str, *,
                             history_metadata: Mapping | None, prior_quote: Mapping | None,
                             retrieved_at: str) -> str | None:
    """Identify the single eligible missing recent close before fetching corroboration."""
    candidate = _yahoo_previous_close_candidate(
        history, ticker, history_metadata=history_metadata, prior_quote=prior_quote, retrieved_at=retrieved_at)
    return candidate[1].isoformat() if candidate else None


def repair_yahoo_previous_close(history: pd.DataFrame, ticker: str, *,
                                history_metadata: Mapping | None, prior_quote: Mapping | None,
                                intraday_metadata: Mapping | None, retrieved_at: str
                                ) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    """Fill one existing null raw Close with corroborated Yahoo prior-session data."""
    candidate = _yahoo_previous_close_candidate(
        history, ticker, history_metadata=history_metadata, prior_quote=prior_quote, retrieved_at=retrieved_at)
    if candidate is None:
        return history, []
    exchange = YAHOO_EXCHANGES[ticker.rsplit(".", 1)[-1]]
    if (not _yahoo_listing_matches(intraday_metadata, ticker, exchange) or
            intraday_metadata.get("instrumentType") != history_metadata.get("instrumentType") or
            intraday_metadata.get("dataGranularity") != "1m" or intraday_metadata.get("range") != "1d"):
        return history, []
    position, close_date, start, end, measured_close = candidate
    zone = ZoneInfo(exchange[-2])
    corroborating_session = _today_regular_session(intraday_metadata, zone, _aware_timestamp(retrieved_at))
    previous_close = _finite_number(intraday_metadata.get("previousClose"))
    chart_previous_close = _finite_number(intraday_metadata.get("chartPreviousClose"))
    if (corroborating_session is None or corroborating_session[:2] != (start, end) or
            not measured_close == previous_close == chart_previous_close):
        return history, []
    corrected = history.copy(deep=True)
    corrected.loc[position, "Close"] = measured_close
    ticker_path = quote(ticker, safe="")
    chart = f"https://query2.finance.yahoo.com/v8/finance/chart/{ticker_path}"
    session_start = datetime.combine(start.date(), time.min, zone)
    session_end = session_start + timedelta(days=1)
    dated_chart = f"{chart}?period1={int(session_start.timestamp())}&period2={int(session_end.timestamp())}&interval=1m"
    correction = dict(
        version=1, type="observed_close_replacement", provider="Yahoo Finance",
        ticker=ticker, exchange=exchange[1], exchange_code=exchange[0], currency=exchange[-1],
        date=close_date.isoformat(), field="Close", original=None, value=measured_close,
        source_url=dated_chart, observed_source_url=f"{chart}?range=1d&interval=1m",
        quote_source_url=f"https://finance.yahoo.com/quote/{ticker_path}/",
        quote_snapshot_history_url="https://github.com/Floydshot/research-studio/commits/main/data.json",
        source_as_of=close_date.isoformat(), quote_as_of=prior_quote["as_of"],
        quote_retrieved_at=prior_quote["retrieved_at"], quote_batch_id=prior_quote["batch_id"],
        next_session=start.date().isoformat(), next_session_trade_at=corroborating_session[2].isoformat(),
        applied_at=retrieved_at,
        price_basis="Same Yahoo listing and currency; raw daily Close without dividend adjustment",
        reason="Yahoo previousClose and chartPreviousClose agree with the date-stamped closing quote from the same morning batch.",
    )
    return corrected, [correction]


def repair_yahoo_dated_close(history: pd.DataFrame, ticker: str, *, history_metadata: Mapping,
                             retrieved_at: str, fetch_day: Any) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    """Cross-check one missing completed close against Yahoo's dated daily bar."""
    import pandas as pd

    suffix = ticker.rsplit(".", 1)[-1]
    exchange = (YAHOO_EXCHANGES.get(suffix) if suffix != ticker else
                YAHOO_US_EXCHANGES.get(history_metadata.get("exchangeName")))
    if not exchange or not _yahoo_listing_matches(history_metadata, ticker, exchange):
        return history, []
    if (history_metadata.get("dataGranularity") != "1d" or
            not isinstance(history.index, pd.DatetimeIndex) or len(history) < 3 or
            history.index.hasnans or history.index.has_duplicates or
            not history.index.is_monotonic_increasing or not history.columns.is_unique or "Close" not in history):
        return history, []
    now = _aware_timestamp(retrieved_at)
    observation = _aware_timestamp(history_metadata.get("regularMarketTime"))
    quote_price = _finite_number(history_metadata.get("regularMarketPrice"))
    if now is None or observation is None or not quote_price or quote_price <= 0:
        return history, []
    zone = ZoneInfo(exchange[-2])
    local_now, observation = now.astimezone(zone), observation.astimezone(zone)
    local_dates = history.index.tz_convert(zone).date if history.index.tz is not None else history.index.date
    target = -2 if local_dates[-1] == local_now.date() else -1
    missing, session = history.index[target], local_dates[target]
    close_start, close_end = _yahoo_close_window(exchange, session)
    if (not pd.isna(history["Close"].iloc[target]) or
            not (0 < (local_now.date() - session).days <= 4) or
            observation.date() != session or not close_start <= observation.time() <= close_end or
            (_finite_number(history["Close"].iloc[target - 1]) or 0) <= 0):
        return history, []
    next_day = session + timedelta(days=1)
    dated, metadata = fetch_day(session.isoformat(), next_day.isoformat())
    if (not _yahoo_listing_matches(metadata, ticker, exchange) or
            metadata.get("dataGranularity") != "1d" or
            metadata.get("instrumentType") != history_metadata.get("instrumentType") or
            _aware_timestamp(metadata.get("regularMarketTime")) != observation or
            _finite_number(metadata.get("regularMarketPrice")) != quote_price or
            not isinstance(dated.index, pd.DatetimeIndex) or len(dated) != 1 or
            not dated.columns.is_unique or "Close" not in dated):
        return history, []
    stamp = dated.index[0]
    value = _finite_number(dated["Close"].iloc[0])
    if (pd.isna(stamp) or (stamp.tz_convert(zone) if stamp.tzinfo else stamp).date() != session or
            value is None or not math.isclose(value, quote_price, rel_tol=1e-7, abs_tol=0.00005)):
        return history, []
    for field in ("Dividends", "Stock Splits", "Capital Gains"):
        if field == "Capital Gains" and field not in history and field not in dated:
            continue
        if field not in history or field not in dated or any(
                _finite_number(frame[field].iloc[position]) != 0.0
                for frame, position in ((history, target), (dated, -1))):
            return history, []
    corrected = history.copy(deep=True)
    corrected.loc[missing, "Close"] = value
    start, end = (datetime.combine(day, time.min, zone) for day in (session, next_day))
    url = f"https://query2.finance.yahoo.com/v8/finance/chart/{quote(ticker, safe='')}"
    return corrected, [dict(
        version=1, type="observed_close_replacement", provider="Yahoo Finance",
        ticker=ticker, exchange=exchange[1], exchange_code=exchange[0], currency=exchange[-1],
        date=session.isoformat(), field="Close", original=None, value=value,
        source_url=f"{url}?period1={int(start.timestamp())}&period2={int(end.timestamp())}&interval=1d",
        observed_source_url=f"{url}?range=max&interval=1d",
        verification="dated_daily_bar",
        source_as_of=session.isoformat(), quote_as_of=observation.isoformat(), applied_at=retrieved_at,
        price_basis="Same Yahoo listing and currency; raw daily Close without dividend adjustment",
        reason="Explicitly dated daily close agrees with Yahoo’s date-stamped regular-market quote.",
    )]

# Deutsche Börse raw Xetra closes and three preceding same-basis observations.
_XETRA_HISTORY = "https://live.deutsche-boerse.com/en/etf/{}/price-history/historical-prices-and-volumes?currency=EUR"
_AWHD_EVIDENCE_DATE = date(2027, 1, 1)
_XETRA_CLOSES = {
    AWHD_TICKER: (AWHD_ISIN, "amundi-s-p-all-world-high-dividend-yield-ucits-etf-dist", {
        18: (4.917, (4.807, 4.7865, 4.842))}),
    "QDVE.DE": ("IE00B3WJKG14", "ishares-s-p-500-information-technology-sector-ucits-etf-usd-acc", {
        18: (42.685, (39.225, 39.335, 41.745)), 21: (42.96, (39.225, 39.335, 41.745))}),
    "LDGL.DE": ("IE0005AJA0P1", "l-g-global-quality-dividends-ucits-etf-usd-distributing", {
        18: (9.835, (9.65, 9.573, 9.689)), 21: (9.81, (9.65, 9.573, 9.689))}),
    "WINC.DE": ("IE000KJPDY61", "ishares-world-equity-high-income-ucits-etf-usd-dist", {
        15: (4.9325, (5.046, 5.024, 5.017)),
        18: (5.068, (4.9325, 4.9125, 4.985)), 21: (5.062, (4.9325, 4.9125, 4.985))}),
    "VDIV.DE": ("NL0011683594", "vaneck-morningstar-developed-markets-dividend-leaders-ucits-etf", {
        18: (55.11, (54.47, 53.93, 54.36)), 21: (55.49, (54.47, 53.93, 54.36))}),
    "EXSH.DE": ("DE0002635299", "ishares-stoxx-europe-select-dividend-30-ucits-etf-de", {
        15: (25.38, (25.935, 25.58, 25.65)),
        18: (25.815, (25.38, 25.215, 25.465)), 21: (26.05, (25.38, 25.215, 25.465))}),
    "EUNL.DE": ("IE00B4L5Y983", "ishares-core-msci-world-ucits-etf", {
        15: (124.33, (126.945, 126.635, 126.275)), 16: (124.045, (126.635, 126.275, 124.33)),
        17: (127.705, (126.275, 124.33, 124.045)),
        18: (130.155, (124.33, 124.045, 127.705)), 21: (130.605, (124.33, 124.045, 127.705))}),
    "SXR8.DE": ("IE00B5BMR087", "ishares-core-s-p-500-ucits-etf-usd-acc", {
        15: (699.46, (713.34, 713.62, 711.34)), 16: (699.12, (713.62, 711.34, 699.46)),
        17: (722.78, (711.34, 699.46, 699.12)),
        18: (738.60, (699.46, 699.12, 722.78)), 21: (741.16, (699.46, 699.12, 722.78))}),
    "SXRV.DE": ("IE00B53SZB19", "ishares-nasdaq-100-ucits-etf-usd-acc", {
        15: (1391.80, (1403.20, 1410.40, 1412.40)), 16: (1393.00, (1410.40, 1412.40, 1391.80)),
        17: (1461.20, (1412.40, 1391.80, 1393.00)),
        18: (1490.40, (1391.80, 1393.00, 1461.20)), 21: (1490.60, (1391.80, 1393.00, 1461.20))}),
}
_XETRA_REFERENCE_DAYS = {15: (10, 11, 14), 16: (11, 14, 15), 17: (14, 15, 16),
                         18: (15, 16, 17), 21: (15, 16, 17)}
_XETRA_EVIDENCE_DAYS = {18: 22, 21: 22}


def repair_verified_xetra_close(history: pd.DataFrame, ticker: str, *, history_metadata: Mapping,
                                retrieved_at: str) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    import pandas as pd

    if (ticker not in _XETRA_CLOSES or not _yahoo_listing_matches(history_metadata, ticker, YAHOO_EXCHANGES["DE"])
            or history_metadata.get("instrumentType") != "ETF" or history_metadata.get("dataGranularity") != "1d"
            or not isinstance(history.index, pd.DatetimeIndex) or history.index.hasnans
            or history.index.has_duplicates or not history.columns.is_unique
            or not {"Close", "Dividends", "Stock Splits"} <= set(history.columns)):
        return history, []
    retrieved = _aware_timestamp(retrieved_at)
    if retrieved is None:
        return history, []
    isin, slug, observations = _XETRA_CLOSES[ticker]
    local_index = history.index.tz_convert(BERLIN) if history.index.tz is not None else history.index
    sessions = dict(zip(local_index.strftime("%Y-%m-%d"), history.index))
    corrected, records = history, []
    if ticker == AWHD_TICKER and retrieved.astimezone(BERLIN).date() >= _AWHD_EVIDENCE_DATE:
        placeholder, first = sessions.get("2026-06-29"), sessions.get(AWHD_LISTED)
        flat = ("Open", "High", "Low", "Close")
        actions = ("Volume", "Dividends", "Stock Splits", "Capital Gains")
        # Yahoo has a flat no-trade marker dated a day before this instrument
        # was admitted to Xetra. Keep any row that does not match that marker.
        if (placeholder is not None and first is not None and placeholder == local_index[0]
                and all(field in history and math.isclose(_finite_number(history.loc[placeholder, field]) or 0,
                                                         4.9506, abs_tol=.00005) for field in flat)
                and all(_finite_number(history.loc[placeholder, field]) == 0 for field in actions if field in history)
                and "Volume" in history):
            corrected = history.drop(index=placeholder)
            records.append(dict(version=1, type="pre_listing_placeholder_omitted", provider="Deutsche Börse Xetra",
                verification="official_xetra_listing_date", ticker=ticker, isin=isin, currency="EUR",
                date="2026-06-29", listing_date=AWHD_LISTED, source_url=AWHD_XETRA_LISTING,
                source_as_of=AWHD_LISTED, applied_at=retrieved_at,
                evidence_retrieved_on=_AWHD_EVIDENCE_DATE.isoformat(),
                reason="Flat zero-volume provider marker predates the official Xetra listing date."))
    for day, (value, prior_closes) in observations.items():
        session = date(2026, 12, day)
        evidence_date = _AWHD_EVIDENCE_DATE if ticker == AWHD_TICKER else session.replace(day=_XETRA_EVIDENCE_DAYS.get(day, day + 1))
        if retrieved.astimezone(BERLIN).date() < evidence_date:
            continue
        target = sessions.get(session.isoformat())
        if target is None or not pd.isna(corrected.loc[target, "Close"]):
            continue
        overlap = dict(zip((date(2026, 12, prior).isoformat() for prior in _XETRA_REFERENCE_DAYS[day]), prior_closes))
        if not all(prior in sessions and math.isclose(_finite_number(corrected.loc[sessions[prior], "Close"]) or 0,
                                                      close, rel_tol=1e-7, abs_tol=.00005)
                   for prior, close in overlap.items()):
            continue
        actions = ("Dividends", "Stock Splits", "Capital Gains")
        if any(_finite_number(corrected.loc[target, field]) != 0.0 for field in actions if field in corrected):
            continue
        if not records:
            corrected = history.copy(deep=True)
        corrected.loc[target, "Close"] = value
        records.append(dict(
            version=1, type="observed_close_replacement", provider="Deutsche Börse Xetra",
            ticker=ticker, isin=isin, currency="EUR", date=session.isoformat(), field="Close", original=None,
            value=value, source_url=_XETRA_HISTORY.format(slug) + ("&mic=XETR" if ticker == AWHD_TICKER else ""),
            source_as_of=session.isoformat(),
            applied_at=retrieved_at, evidence_retrieved_on=evidence_date.isoformat(), verification="official_xetra_close",
            overlap_checks=[dict(date=prior, close=close) for prior, close in overlap.items()],
            price_basis="Official raw Xetra EUR Close; three preceding same-listing prices agree",
            reason="Dated Deutsche Börse closing price fills only the blank Yahoo Xetra session.",
        ))
    return corrected, records


XTRACKERS_MILAN_TICKER = "XD3E.MI"
XTRACKERS_MILAN_ISIN = "LU0292095535"
XTRACKERS_MILAN_CHART = "https://grafici.borsaitaliana.it/summary-chart/LU0292095535-ETFP?lang=en"
JEPG_MILAN_TICKER = "JEPG.MI"
JEPG_MILAN_ISIN = "IE0003UVYC20"
JEPG_MILAN_CHART = "https://grafici.borsaitaliana.it/summary-chart/IE0003UVYC20-ETFP?lang=en"
MILAN_EVIDENCE_DATE = date(2027, 1, 1)
# Official Borsa Italiana raw closing prices for this ISIN and venue.
_XTRACKERS_MILAN_CLOSES = {
    "2025-10-24": (26.50, {"2025-10-21": 26.35, "2025-10-22": 26.385, "2025-10-23": 26.48}),
    "2026-03-06": (27.805, {"2026-03-03": 28.08, "2026-03-04": 28.205, "2026-03-05": 27.98}),
    "2026-12-18": (31.16, {"2026-12-15": 30.885, "2026-12-16": 30.695, "2026-12-17": 30.875}),
}


_JEPG_MILAN_CLOSES = {
    "2025-10-24": (23.045, {"2025-10-21": 23.195, "2025-10-22": 23.275, "2025-10-23": 23.105}),
    "2026-03-06": (23.635, {"2026-03-03": 23.795, "2026-03-04": 23.935, "2026-03-05": 23.805}),
    "2026-12-18": (24.915, {"2026-12-15": 24.35, "2026-12-16": 24.335, "2026-12-17": 24.53}),
}
_MILAN_CLOSE_EVIDENCE = {
    XTRACKERS_MILAN_TICKER: (XTRACKERS_MILAN_ISIN, XTRACKERS_MILAN_CHART, _XTRACKERS_MILAN_CLOSES),
    JEPG_MILAN_TICKER: (JEPG_MILAN_ISIN, JEPG_MILAN_CHART, _JEPG_MILAN_CLOSES),
}


def repair_verified_milan_close(history: pd.DataFrame, ticker: str, *,
                                           history_metadata: Mapping,
                                           retrieved_at: str) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    """Repair only dated observations from the official EUR Milan series."""
    import pandas as pd

    if (ticker not in _MILAN_CLOSE_EVIDENCE
            or not _yahoo_listing_matches(history_metadata, ticker, YAHOO_EXCHANGES["MI"])
            or history_metadata.get("instrumentType") != "ETF" or history_metadata.get("dataGranularity") != "1d"
            or not isinstance(history.index, pd.DatetimeIndex) or history.index.hasnans
            or history.index.has_duplicates or not history.columns.is_unique
            or not {"Close", "Volume", "Dividends", "Stock Splits"} <= set(history.columns)):
        return history, []
    retrieved = _aware_timestamp(retrieved_at)
    rome = ZoneInfo("Europe/Rome")
    if retrieved is None or retrieved.astimezone(rome).date() < MILAN_EVIDENCE_DATE:
        return history, []
    local_index = history.index.tz_convert(rome) if history.index.tz is not None else history.index
    sessions = dict(zip(local_index.strftime("%Y-%m-%d"), history.index))
    if len(sessions) != len(history.index):
        return history, []
    isin, source_url, closes = _MILAN_CLOSE_EVIDENCE[ticker]
    corrected, records = history, []
    for session, (value, overlap) in closes.items():
        target = sessions.get(session)
        if target is None or not pd.isna(history.loc[target, "Close"]):
            continue
        if not all(prior in sessions and math.isclose(_finite_number(history.loc[sessions[prior], "Close"]) or 0,
                                                      close, rel_tol=1e-7, abs_tol=.00005)
                   for prior, close in overlap.items()):
            continue
        if any(_finite_number(history.loc[target, field]) != 0.0
               for field in ("Volume", "Dividends", "Stock Splits", "Capital Gains") if field in history):
            continue
        if not records:
            corrected = history.copy(deep=True)
        corrected.loc[target, "Close"] = value
        records.append(dict(
            version=1, type="observed_close_replacement", provider="Borsa Italiana",
            ticker=ticker, isin=isin, currency="EUR", date=session,
            field="Close", original=None, value=value,
            source_url=source_url, source_as_of=session, applied_at=retrieved_at,
            evidence_retrieved_on=MILAN_EVIDENCE_DATE.isoformat(),
            verification="official_milan_close",
            overlap_checks=[dict(date=prior, close=close) for prior, close in overlap.items()],
            price_basis="Official raw Borsa Italiana EUR Close; three preceding same-listing prices agree",
            reason="Dated Borsa Italiana closing price fills only the blank Yahoo Milan session.",
        ))
    return corrected, records
