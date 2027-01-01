"""Issuer-verified identity and reference data for reserve income ETFs."""

from issuer_jepg import JEPG_ECB, JEPG_FUND_INCEPTION, JEPG_ISSUER_CASH, JEPG_LISTING_DATE, JEPG_MILAN_CASH

CHECKED_AT = "2026-12-06"

AWHD_TICKER = "AWHD.DE"
AWHD_ISIN = "IE000LEIJUY9"
AWHD_INCEPTION = "2026-06-09"
AWHD_LISTED = "2026-06-30"
AWHD_ISSUER = (
    "https://www.amundietf.nl/en/professional/products/equity/"
    "amundi-sp-all-world-high-dividend-yield-ucits-etf-dist/ie000leijuy9"
)
AWHD_XETRA_LISTING = (
    "https://www.cashmarket.deutsche-boerse.com/cash-en/Stay-Informed/newsroom/Xetra-Frankfurt-Newsboard/"
    "XETR-NEW-INSTRUMENT-AVAILABLE-30.06.2026-IE000LEIJUY9-5356790"
)
AWHD_XETRA_DIVIDEND = (
    "https://www.cashmarket.deutsche-boerse.com/cash-en/Stay-Informed/newsroom/Xetra-Frankfurt-Newsboard/"
    "XETR-DIVIDEND-INTEREST-INFORMATION-08.12.2026-IE000LEIJUY9-5813960"
)

LDGL_FACTSHEET = "https://dokumenty.analizy.pl/pobierz/etf/E_LG034_AD_USD/KA/2026-09-30"
LDGL_XETRA = "https://www.cashmarket.deutsche-boerse.com/cash-en/Stay-Informed/newsroom/Xetra-Frankfurt-Newsboard/XETR-NEW-INSTRUMENT-AVAILABLE-15.01.2026-IE0005AJA0P1-4899454"
LDGL_PROSPECTUS = "https://www.borsaitaliana.it/borsa/etf/scheda/IE0005AJA0P1-ETFP.html?lang=it"
LDGL_DISTRIBUTIONS = "https://www.borsaitaliana.it/borsa/etf/dividendi.html?isin=IE0005AJA0P1&lang=it&mic=ETFP"
WINC_ISSUER = "https://www.ishares.com/de/privatanleger/de/produkte/335083/ishares-world-equity-high-income-active-ucits-etf-winc"
WINC_XETRA = "https://live.deutsche-boerse.com/etf/ishares-world-equity-high-income-ucits-etf-usd-dist?currency=EUR"
WINC_DISTRIBUTIONS = "https://www.blackrock.com/es/profesionales/literature/shareholder-letters/ishares-iii-plc-shareholder-letters-iswinccpag-en-21-aug-26.pdf"
JEEP_ISSUER = "https://am.jpmorgan.com/de/de/asset-management/per/products/jpm-europe-equity-premium-income-active-ucits-etf-eur-dist-ie00064twyk9"
JEEP_LISTINGS = "https://am.jpmorgan.com/se/en/asset-management/institutional/products/jpm-europe-equity-premium-income-active-ucits-etf-eur-dist-ie00064twyk9"
JEEP_XETRA = "https://live.deutsche-boerse.com/etf/jpm-europe-equity-premium-income-active-ucits-etf-eur-dist"
JEEP_DISTRIBUTIONS = "https://am.jpmorgan.com/content/dam/jpm-am-aem/emea/ie/en/supplemental/dividend-distributions/jpm58730-etfs-ireland-icav-distribution-announcement-nov.pdf"
VDIV_FACTSHEET = "https://www.vaneck.com/de/en/library/fact-sheets/tdiv-fact-sheet.pdf"
VDIV_XETRA = "https://live.deutsche-boerse.com/etf/vaneck-morningstar-developed-markets-dividend-leaders-ucits-etf?mic=XETR"
VDIV_DISTRIBUTIONS = "https://www.vaneck.com/uk/en/investments/dividend-etf/overview"
VDIV_EURONEXT = "https://live.euronext.com/en/product/etfs/NL0011683594-XAMS/financial-calendar"


LDGL_LOGO = dict(
    data_uri=(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAAXNSR0IArs4c6QAAAERlWElmTU0AKgAAAA'
        'gAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAIKADAAQAAAABAAAAIAAAAACshmLzAAAHaUlEQVRYCa1XWW'
        'xcVxn+z7nbbJ6xHcd27LHdhDQlUQhpnFSoikJSSFGIKJGKUAFVCMQDqnhBIlABLxVPvFQInkBIFZFAUIm0eWgKKYSmgdCk0DhOSRPs2I'
        '638ToZz3Jn5i7n8P3jbeyIJpH8S9/cs3//dv57R9BHSFdXJ89GgI8DUdK6T5vSVqbRJbQ+rAX1YHyz0PSIJiqRoDvoj6J/UwSqTwYqi7'
        'Eq5jyM67HxSTzWirm2u7aHjQQoSbQfzW9pKc+HpnHUT1i7/aQj/AZbhBFTYBGWkAahNiqBsguesnMVV3rhu1D0tPTVX0Sop7vSnR4W69'
        'E6RcRaysVeByzHiaIktN2i5C40T/oGfSXWRAF1RmUx5shiJEJFaZEnsFLiGD6JNcYPN0FI9kJVxTOFEM/rshr+CoqcFUpP2vlqWG2K0N'
        'jYBBm8pV7auzrIFyRwSGuTll9Nh8bPW4xNB0vpdvHdp6bly8fHxJHmHO1SOZLzVSpAM08aFNYUwUm8E9BQKohZorw5blSbo+1GNTwmQ7'
        'UfHhlSljGDJUEq2bBWgbbuDipILVJa9jQp4wd7A/vFQ0Fq87X0AXG14wTZXpaObR2gHZ0h9T5SpWd2FmiPtUDFTEAzVYsqlrWoQL1F0E'
        'fZhii3xqVyjB6z5J+AEpNw1BgUrax4YAssrwgtGkG+WRknD3qR7zzrxqwrTa105rGnScfTVC661OFfo73bPEKikYUMenRLQE/1FCmRL9'
        'PIvEU56ZA2OAjrBEOcM16DHUWOHEc4NM7oqynA2V5AL6llW7OSP3zSi7zwnBujOcug33Zup6n0kZpluYpNUW+aPp2+Q/HoKkE8ounJbR'
        'VqLJVpdMqgeRmh0OC8rBMoIP2QJHIDyCMPukH5tsHkLlomiThc//w+3/nx825CwJl0Oxql3/fsoSC5FbmlYHKCvGqFPib6aVcPblYt6R'
        'ZJOPSfSHu0zSzRYMaiiTBCuLJLk0RGOaDERCHfeGv+RmSufAqUv8bkuyafAU+acSUPdIbmj75YiUkbYy4pGoxYFMa5FiwxGSYN+Y/S+c'
        'md9HT+PUomVqfQIgm+o/sqlC9PUPG6oOuyhULHqJEnh3Lz8UzxFLzwCy3EHeSB4uuIiIFdi4akFt/+XCXSsiVcTIsqVMwgyEGkZYWfvR'
        'DEOulitpcu3IwjLEy7TgKiZ59w6YVtGep28yR8RQ2jeT82XXwFNeIn2DM8Nj5RI+ed0mXrtdiXDs3PH/CdlcCFsLpo2qSjrVi27Gs8rS'
        'jd9HbTuZHtlMtjar0S3Ef8vnawSM9tmqK22Tw5s+5/zXLwCq7mXViPBasCQh1F/L/5Kc+J2aitLPzLHpiWMEcvk9em0IcXEt309uzj9I'
        '9b8N/yPeJNOC2TNejvHzh04T+RsIm8fNtkNifd4DVliAzfDi4+9QIbRWtUiyN7fJvr2Vq5Z4CnoZCToFu53XRpops+6w6Qg7fFQknSvw'
        'ZtunTTGb8y6FzvG7EGShWRgVWBJdUZWL+w4sg6FtPR4omtgdnUqFb52WbkBaVCdlBYt3ypqULyU9vp/EwvHbs9TL3bQzpzOeqfuhC/eH'
        'XI/l25Kv9czhuTZCt117tz7/66ERMePPRYgAu/TuAZaglCEh4Utxsxy2rBJVxyOY6xFuqf2ktvfHiZbozN6D9cSpy9+KHzkpSiL+YoXa'
        'bhxXfgunPXd/EqEzvalLFq/tIKA2SJwCOjMkeBwwoYKCBlsgojZLoZMrwCyfIcvTkTRyYnrg3N2j9LxdTVqI0auy7O60nr+1wHdiSUWK'
        'MAhz6CEKS5clWzMF6TVRyh2OyVil0YuWGVMldMd3JKaBXMychxEqabiqos++hhyFkReIDSLQrFAh0DpAGyPysVNSP+XVWfUoUxWnA2UX'
        'L0jeFI9oPfGNX5v4G4H3HIhXaSE38UW18E+QE8+7myPowSrEDN2ttmQH2Wx+ReWeh5eKVdwDHNs++TcicHYjOXX5J+8TUtLXdkuohdRF'
        '1dSX68BZwAvgBcAAaBBxaziuT6Y7QUTBlh/6AZnBuXAayjfJREOzzzSe2WtkbLE6eF8l5VVtwfnZhdf/gUBv4EnAQOAYMP4wXTE/r1d5'
        'zKwJRUr2vSN+CRHBchvB0lXjeb8KJrMVUwpqUD8mmcvyrsaiaDsBe+BBwBzgHjwAMJJ+H3Z6W6i1jOz49mOI+WBV+UxObeY/LygrrnCN'
        'qsxDeAXmD8Qb1g5POFrLtQcMsLBex7eMF+SqVquZDB7s8AW4D3gALP3U9g+IbJME46DxwE9vGpS+Hh5v+VDVGg7tqdBdMCcBhoBu4rH/'
        'm/4L67711wFUN/BY4Bp4FLS17gPzb4sKD3AbdOYa4jGyNLh3ISvwrwPyGuC00Ay07gZeBxQNaHZsMUwMHL8m80rgFfBnYsDXKfM/UZoG'
        'FprPbYUAXqXMte8IGjABNzgnKV3APEgBXZUAVWTl0sRv9E/+vAfoBDwUnJn6Codauy4QrU5cJPQcOW/xJ4BzgMnAEWgBXZ6FuwcjAat4'
        'DvAccBtv5NgAsUvoNX5X8DXBqXpYmGIAAAAABJRU5ErkJggg=='
    ),
    source_url='https://group.legalandgeneral.com/favicon.ico',
    source_page='https://group.legalandgeneral.com/',
    mime_type='image/png',
)

WINC_LOGO = dict(
    data_uri=(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAAXNSR0IArs4c6QAAAERlWElmTU0AKgAAAA'
        'gAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAIKADAAQAAAABAAAAIAAAAACshmLzAAAAd0lEQVRYCWP8//'
        '8/AymAlYPjAFC9PQ49B3//+OGAQw6rMBNWUToKjjpgNAQYSc0F1E6fAx4FLKT6CFgOTADqMcCh7wKwHCjAIYdVmGQHQC3HVRBhtQSf4I'
        'BHwagDRkNgNARGQ2A0BEZDYDQERkNgNARGQ2DAQwAAmvMQrOiCZb0AAAAASUVORK5CYII='
    ),
    source_url='https://www.ishares.com/favicon.ico',
    source_page='https://www.ishares.com/',
    mime_type='image/png',
)

JEEP_LOGO = dict(
    data_uri=(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAABBUlEQVR42u2SIUgDcRhH38R6ZxI8vBOTQU'
        'yb6HEgNkHOMm5wZ5zIxDLTxRXXXBBtAxFsF7QpA5thx99wS2MDbdvJWfc/u6Ypp3FFxJe+9Hj8+HJri7PvTMAUE/IHBNPjY6fksX/kc+'
        'xXKZgWtuMRiTaKOsNzv4tbrlDcWCWVI06aVyiqyuFu8avg9jogiQd0RJtIhCTxgLpfZXNrm0iEvEmJXfLQdIO8adF5DLMF39H0BWqNc4'
        'LLJgB3NwFeuYKiqjzct7IbeHsHPwTjgtN6DYBIhKRyxNy8wevLMLuB7bjk1y2eel0ACqZFKiWabpDEQ5aWVwC4OGuQSontuJ+C3P8n/g'
        'LBB9oSVZ7DlS0uAAAAAElFTkSuQmCC'
    ),
    source_url='https://cdn.jpmorganfunds.com/etc/designs/jpm-am-aem/images/favicon.ico',
    source_page='https://am.jpmorgan.com/us/en/asset-management/adv/',
    mime_type='image/png',
)

VDIV_LOGO = dict(
    data_uri=(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAAXNSR0IArs4c6QAAAERlWElmTU0AKgAAAA'
        'gAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAEKADAAQAAAABAAAAEAAAAAA0VXHyAAACAElEQVQ4EVXTS0'
        'hUURzH8XvHoRJEMCIxEVKpTU8TcfABJigtXEQaPQZcBW2KajEQtWip0qJduHDnLtJxVaCI+EjRQqeFkNoUTY6VMjmD5Ijj3Nv3N90j+Y'
        'fP3HPOPc85/2tbXhS3vlDJRgWuoQElUFsC7xFGBM6v4Uc8/r20vMGHqd9COz5hEjFkoYkCqMEUepHSJLY3+BANIVShG/PYX8XrQ5NVCf'
        'Vz8ARJHz+Km7iEh/iA/cGULa3kbTlKVRO4uA+fJjiJDjzHKkxnFQ+EJslm3a3MntPjurnj1Pvp0YYv0Lmvo4gtz/DUH9eIPyjFGvZ8tm'
        '1Fw3ci1Z39s4lU+oZ2cBkakMQFvMQ5pHEC6nMX57HiuG7R9Mf4rt/vG7ds+6xenkYMitfQyi04jjkcwSL032gnb4PP3iTWf2/HuF9HE/'
        'wf6jiCVjRhGT/RjIuowYExqnxGGRQZvEIhlBcb+AHlQgq6f92Aohi5WxijUKcKFO8whFFViHzs4ihqoWRTdmrMYl5B5ZV1CrehncSxA6'
        'XtNyhhtKKybwnaiW5Lk95Dn67xKwYRwgOscd/feZrQAmJSvoBiF5StUyaVdd7HOAO9jMD1ss8MpMkqhxZSPMWmzmI66LqCuArdxgRi0D'
        'HMxxSgPAPlSlIL5CagYiZR/RT0RTbhGBRb0MABLCBrdvcX0Pmnbken57UAAAAASUVORK5CYII='
    ),
    source_url='https://www.vaneck.com/favicon.ico',
    source_page='https://www.vaneck.com/',
    mime_type='image/png',
)


XTRACKERS_ISSUER = "https://etf.deutsche-am.com/en-lu/LU0292095535-euro-stoxx-quality-dividend-ucits-etf-1d/"
XTRACKERS_FACTSHEET = "https://etf.dws.com/en-gb/AssetDownload/Index/90186d07-e14f-4e68-bdef-0605ff951942/Factsheet.pdf#page=1"
XTRACKERS_MILAN = "https://www.borsaitaliana.it/borsa/etf/scheda/LU0292095535-ETFP.html?lang=en"
XTRACKERS_MILAN_DISTRIBUTIONS = "https://www.borsaitaliana.it/borsa/etf/dividendi.html?isin=LU0292095535&lang=en&mic=ETFP"
XTRACKERS_LOGO = dict(
    data_uri=(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAAXNSR0IArs4c6QAAAERlWElmTU0AKg'
        'AAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAEKADAAQAAAABAAAAEAAAAAA0VXHyAAACh0lEQV'
        'Q4EVVSXWjTUBQ+STrKpPuRuYdNffAHVFDZwzYKGz4ouCqiIGxdGWwqIsIcMvaiCC5OK+iDj+oQEUGnnViGotOhr8Ie7AS7Qd1AZ9'
        'dWTWnTdO36k+R6Tkqy7EByvvN937m599xwSkBksB5pYOCu7RV/rFMVJPm7mnjGz2K1nZhcwy6It/QCX5Gt92ZE08qEuMViEETvdV'
        'dj8xuERnPJ1QiJ/afxWxzw+Pmo3YzcThAgwMbHq4hn6NqUzz1G2Eq15nRBrMUHusOJVlB4gYOTyK+SaIvD2frEQ6pTfs8YLuMjzH'
        'gHxA50Q9lZS806cMyHGSATEI8joC0KVJuhSctPdflPP9aGr1C3FX63njVkjoNBt7vjvjGDOq/4Hj3XzEbKrJgDXfk3gNBotmvhcP'
        'gzNRNnDbHWO3oH60eGsVwELRbBTepGab7mVpRyKBQqDg1dfmFyDhNQrpGbBrM10T1qYvEQ08p2CZaSOXV46rssyTOLhULhlSluWA'
        'ASCU1NhnIMR2+P9FoZLgbn2VI0lUStDzXF1K0jEJESZu+i4ZgpUi5pOlyaWgApr1Y9H/EuI/WLeDOsBZJ+zxkc14gpUKaNXJ9ZhG'
        '/xLIi+I3Ciba9HmRSv2D3GAqlbnk5gnHHvdvHBl5/FtwsSXOhqh57OgxWJwe3s5A2v6ePlm0d34B8RxLtymiTljxGpMPohktrd3B'
        'AZPtVhlzg85pPMy7E2InmNE95hc6PdEU4o5fOBOVlnbL7G5Wjnef6TXUdczXH6VP61uI2OsM8uSqslve9ZKJ0vaX+RH5ieXVKY6u'
        'xBjD/GhmhWVQhaQySpqGqsf+JraiWzlsfyHD5x4uv7rqZ1TqDbkai2Rdt/DsgCaZG015gAAAAASUVORK5CYII='

    ),
    source_url="https://etf.deutsche-am.com/resources/img/favicon.ico",
    source_page=XTRACKERS_ISSUER,
    mime_type="image/png",
)


AWHD_LOGO = dict(
    data_uri=(
        'data:image/png;base64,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'
    ),
    source_url="https://www.amundietf.nl/favicon.ico",
    source_page=AWHD_ISSUER,
    mime_type="image/png",
)


def _reserve_etf(*, issuer, valuation_note, exchange="Xetra", checked_at=CHECKED_AT, **reference):
    primary_source = reference["identity_sources"][0]
    return dict(
        asset_type="etf",
        cluster="Dividenden-ETFs",
        exchange=exchange,
        quote_currency="EUR",
        distribution_policy="distributing",
        distribution_policy_source_url=primary_source,
        hist_pe=None,
        hist_ps=None,
        hist_div=None,
        reference_set="fund-universe-2026",
        tranche_policy="individual_only",
        active_in_portfolios=False,
        prepared_for="future_custom_portfolio_simulation",
        research_verified_at=checked_at,
        field_metadata={
            "hist_pe": dict(
                status="unavailable", comparable_to_current=False, provider=issuer,
                source_url=primary_source, checked_at=checked_at, method=valuation_note,
            ),
            "hist_ps": dict(
                status="not_applicable", comparable_to_current=False, provider=issuer,
                source_url=primary_source, checked_at=checked_at,
                method="Für den Fonds ist keine vergleichbare historische KUV-Reihe belegt. Umsätze der Portfoliounternehmen sind keine Fondsumsätze.",
            ),
        },
        **reference,
    )


RESERVE_INCOME_ETF_REFERENCES = (
    _reserve_etf(
        name="L&G Global Quality Dividends",
        ticker="LDGL.DE", isin="IE0005AJA0P1", wkn="A41L70", issuer="L&G",
        aliases=["LDGL", "LDGL.DE", "IE0005AJA0P1", "A41L70", "L&G Global Quality Dividends UCITS ETF"],
        financial_currency="USD", fund_currency="USD", share_class_currency="USD",
        country="Irland", domicile="Ireland", instrument_subtype="ucits_dividend_etf",
        inception_date="2026-01-15", listing_date="2026-01-15",
        share_basis="Ein Anteil der ausschüttenden USD-Anteilsklasse IE0005AJA0P1, gehandelt auf Xetra in EUR.",
        logo=LDGL_LOGO,
        identity_sources=[LDGL_FACTSHEET, LDGL_XETRA, LDGL_PROSPECTUS],
        primary_valuation="distribution_history_and_technicals",
        etf_profile=dict(
            annual_expense_ratio_pct=0.29,
            annual_expense_ratio_source_url=LDGL_FACTSHEET,
            distribution_frequency="monthly", distribution_currency="USD",
            distribution_source_url=LDGL_DISTRIBUTIONS,
            benchmark="FTSE Developed All Cap Dividend Growth with Quality Net Tax Index",
            strategy="Physisch optimierte Aktienreplikation mit Dividendenwachstums-, Rendite- und Qualitätsfiltern.",
            history_note="Zwischen Februar und November 2026 zehn bestätigte Zahlungen zu je 0,0353 USD. Die Historie umfasst noch keine zwölf Monate. Ausschüttungen können aus Fondskapital stammen.",
            price_history_note="Yahoo Xetra hat am 06.03.2026 keinen vollständigen Tageskurs. Xetra weist den Mai-Ex-Tag am 14.05. aus. Längere Renditefenster benötigen eine entsprechend geprüfte Historie.",
        ),
        valuation_note="Das geprüfte L&G-Factsheet und der Prospekt enthalten kein bestätigtes Fondsbestands-KGV und keine vergleichbare Historie.",
        buy_trigger="Kurs mindestens 8 % unter dem bisherigen Xetra-Schlusshoch und auf oder unter dem Tages-SMA 200.",
        buy_trigger_rationale="Vorgeschlagene Schwelle für einen deutlichen Rücksetzer des jungen Qualitätsdividenden-ETF. Eine vergleichbare Fondshistorie für Bewertungsmultiplikatoren fehlt.",
    ),
    _reserve_etf(
        name="iShares World Equity High Income",
        ticker="WINC.DE", isin="IE000KJPDY61", wkn="A40121", issuer="iShares / BlackRock",
        aliases=["WINC", "WINC.DE", "IE000KJPDY61", "A40121", "iShares World Equity High Income Active UCITS ETF"],
        financial_currency="USD", fund_currency="USD", share_class_currency="USD",
        country="Irland", domicile="Ireland", instrument_subtype="ucits_equity_income_etf",
        inception_date="2024-03-22", listing_date="2024-03-26",
        share_basis="Ein Anteil der ausschüttenden USD-Anteilsklasse IE000KJPDY61, gehandelt auf Xetra in EUR.",
        logo=WINC_LOGO,
        identity_sources=[WINC_ISSUER, WINC_XETRA, WINC_DISTRIBUTIONS],
        primary_valuation="distribution_history_and_technicals",
        etf_profile=dict(
            annual_expense_ratio_pct=0.35,
            annual_expense_ratio_source_url=WINC_ISSUER,
            distribution_frequency="monthly", distribution_currency="USD",
            distribution_source_url=WINC_DISTRIBUTIONS,
            benchmark="MSCI World Index (Net), Vergleichsmaßstab",
            strategy="Aktives weltweites Aktienportfolio mit Verkauf von Kaufoptionen für laufende Erträge.",
            fund_holdings_pe=dict(value=23.43, as_of="2026-12-17", source_url=WINC_ISSUER),
            historical_fund_holdings_pe=dict(
                value=25.39, source_url=WINC_ISSUER,
                method="Median of three published iShares holdings P/E snapshots for ISIN IE000KJPDY61 from 10 Sep to 11 Dec 2026.",
                observations=[
                    dict(value=25.57, as_of="2026-09-10", source_url="https://www.ishares.com/ch/professionals/en/products/335083/?switchLocale=Y"),
                    dict(value=25.39, as_of="2026-10-30", source_url="https://www.ishares.com/uk/professionals/en/products/335083/ishares-world-equity-high-income-active-ucits-etf?siteEntryPassthrough=true"),
                    dict(value=23.71, as_of="2026-12-11", source_url="https://www.ishares.com/nl/professionele-beleggers/nl/producten/335083/ishares-world-equity-high-income-active-ucits-etf-winc"),
                ],
            ),
            issuer_nav_distribution_yield_pct=dict(value=11.22, as_of="2026-12-03", source_url=WINC_ISSUER),
            history_note="BlackRock kündigte die Umstellung von quartalsweisen auf monatliche Ausschüttungen ab September 2026 an. Einzelzahlungen über den Wechsel hinweg nicht als Wachstumsrate vergleichen.",
            price_history_note="Yahoo Xetra hat am 06.03.2026 keinen vollständigen Tageskurs. Historische Renditefenster über diesen Tag sind bis zur Quellenprüfung eingeschränkt.",
        ),
        valuation_note="Die Vergleichsreferenz ist ein Median von drei veröffentlichten iShares-Stichtagen für die USD-Anteilsklasse. Eine lückenlose Langzeitreihe ist nicht belegt.",
        buy_trigger="Ausschüttungsbereinigter Xetra-Kurs unter seinem Tages-SMA 200 und RSI (14) höchstens 45.",
        buy_trigger_rationale="Vorgeschlagene Rücksetzerregel für das Aktien- und Optionsportfolio. Eine ausschüttungsbereinigte Reihe reduziert den Einfluss einzelner Ex-Tage auf die Kursindikatoren.",
    ),
    _reserve_etf(
        name="JPM Europe Equity Premium Income",
        ticker="JEEP.DE", isin="IE00064TWYK9", wkn="A41W9Q", issuer="J.P. Morgan Asset Management",
        aliases=["JEEP", "JEEP.DE", "JEPE", "IE00064TWYK9", "A41W9Q", "JPM Europe Equity Premium Income Active UCITS ETF"],
        financial_currency="EUR", fund_currency="EUR", share_class_currency="EUR",
        country="Irland", domicile="Ireland", instrument_subtype="ucits_equity_income_etf",
        inception_date="2026-02-12", listing_date="2026-02-19",
        share_basis="Ein Anteil der ausschüttenden EUR-Anteilsklasse IE00064TWYK9, gehandelt auf Xetra in EUR.",
        logo=JEEP_LOGO,
        identity_sources=[JEEP_ISSUER, JEEP_LISTINGS, JEEP_XETRA],
        primary_valuation="distribution_history_and_technicals",
        etf_profile=dict(
            annual_expense_ratio_pct=0.35,
            annual_expense_ratio_source_url=JEEP_ISSUER,
            distribution_frequency="monthly", distribution_currency="EUR",
            distribution_source_url=JEEP_DISTRIBUTIONS,
            benchmark="MSCI Europe Index (Total Return Net)",
            strategy="Aktives europäisches Aktienportfolio mit Optionsprämien als zusätzlicher Ertragsquelle.",
            history_note="Bestätigte November-Ausschüttung 0,1808 EUR je Anteil (Ex-Tag 12.11.2026). Noch keine vollständige Xetra-12-Monats-Historie und keine langfristige Ausschüttungswachstumsrate.",
            price_history_note="Die geprüfte Yahoo-Xetra-Kurshistorie beginnt erst am 18.06.2026. Für längere Renditefenster und den SMA 200 fehlen ausreichend bestätigte Handelstage.",
        ),
        valuation_note="J.P. Morgan veröffentlicht Kurs-, NAV- und Ausschüttungsdaten. Die geprüfte Produktseite und das Factsheet bestätigen weder ein aktuelles Fondsbestands-KGV noch eine vergleichbare Historie.",
        buy_trigger="Ausschüttungsbereinigter EUR-Kurs auf oder unter dem 100-Tage-SMA und RSI (14) ≤ 45. Xetra-Kurs höchstens 0,5 % über dem NAV desselben Handelstags.",
        buy_trigger_rationale="Vorgeschlagene Schwellen für Rücksetzer und schwächeres Momentum bei der jungen europäischen Optionsstrategie. Der gleichdatierte NAV begrenzt den Aufpreis gegenüber dem Fondsvermögen je Anteil.",
    ),
    _reserve_etf(
        name="VanEck Dividend Leaders",
        ticker="VDIV.DE", isin="NL0011683594", wkn="A2JAHJ", issuer="VanEck",
        aliases=["TDIV", "TDIV.AS", "VDIV", "VDIV.DE", "NL0011683594", "A2JAHJ", "VanEck Morningstar Developed Markets Dividend Leaders UCITS ETF"],
        financial_currency="EUR", fund_currency="EUR", share_class_currency="EUR",
        country="Niederlande", domicile="Netherlands", instrument_subtype="ucits_dividend_etf",
        inception_date="2016-05-23",
        share_basis="Ein Anteil der ausschüttenden EUR-Anteilsklasse NL0011683594. Xetra-Kurse von VDIV.DE bilden die EUR-Renditebasis. TDIV.AS ist dieselbe Anteilsklasse in Amsterdam.",
        logo=VDIV_LOGO,
        identity_sources=[VDIV_FACTSHEET, VDIV_XETRA, VDIV_DISTRIBUTIONS, VDIV_EURONEXT],
        primary_valuation="distribution_yield_and_technicals",
        etf_profile=dict(
            annual_expense_ratio_pct=0.38,
            annual_expense_ratio_source_url=VDIV_FACTSHEET,
            distribution_frequency="quarterly", distribution_currency="EUR",
            distribution_source_url=VDIV_DISTRIBUTIONS,
            benchmark="Morningstar Developed Markets Large Cap Dividend Leaders Screened Select Index",
            strategy="Physisch voll replizierter Korb dividendenstarker Aktien aus Industrieländern.",
            fund_holdings_pe=dict(value=12.97, as_of="2026-11-30", source_url=VDIV_FACTSHEET),
            historical_fund_holdings_pe=dict(
                value=13.38, source_url=VDIV_FACTSHEET,
                method="Median of three VanEck fund factsheet trailing P/E snapshots for ISIN NL0011683594 from 30 Apr to 31 Oct 2026.",
                observations=[
                    dict(value=15.52, as_of="2026-04-30", source_url="https://www.vaneck.com/se/en/library/fact-sheets/tdiv-fact-sheet.pdf/#page=1"),
                    dict(value=13.38, as_of="2026-09-30", source_url="https://www.vaneck.com/lu/en/library/fact-sheets/tdiv-fact-sheet.pdf/#page=1"),
                    dict(value=13.01, as_of="2026-10-31", source_url="https://www.vaneck.com/is/en/library/fact-sheets/tdiv-fact-sheet.pdf#page=1"),
                ],
            ),
            issuer_nav_distribution_yield_pct=dict(value=3.00, as_of="2026-11-30", source_url=VDIV_FACTSHEET),
            history_note="VanEck und Euronext belegen Ausschüttungen in EUR. Die Emittentenrendite verwendet den NAV und gehört getrennt von einer Ausschüttungsrendite auf Xetra-Kursbasis ausgewiesen.",
        ),
        valuation_note="Die Vergleichsreferenz ist ein Median von drei VanEck-Factsheets für dieselbe Anteilsklasse. Eine lückenlose Langzeitreihe ist nicht belegt.",
        buy_trigger="12-Monats-Ausschüttungsrendite über ihrem Fünfjahresmedian bei mindestens stabiler Ausschüttung je Anteil.",
        buy_trigger_rationale="Vorgeschlagener Vergleich mit der eigenen Ausschüttungshistorie. Für den Median sind belegte EUR-Ausschüttungen und Xetra-Schlusskurse auf derselben Anteilbasis nötig.",
    ),
    _reserve_etf(
        name="Xtrackers Euro Stoxx Quality Dividend 1D",
        ticker="XD3E.MI", isin="LU0292095535", wkn="DBX1D3", issuer="DWS Xtrackers",
        aliases=["XD3E", "XD3E.MI", "DXSA", "DXSA.DE", "LU0292095535", "DBX1D3",
                 "Xtrackers Euro STOXX Quality Dividend UCITS ETF 1D"],
        exchange="Milan", checked_at="2027-01-01",
        financial_currency="EUR", fund_currency="EUR", share_class_currency="EUR",
        country="Luxemburg", domicile="Luxembourg", instrument_subtype="ucits_dividend_etf",
        inception_date="2007-06-01",
        share_basis="Ein Anteil der ausschüttenden EUR-Anteilsklasse LU0292095535. Kurs und Renditen beziehen sich auf die Notierung XD3E in Mailand (EUR).",
        logo=XTRACKERS_LOGO,
        identity_sources=[XTRACKERS_ISSUER, XTRACKERS_MILAN, XTRACKERS_FACTSHEET],
        primary_valuation="distribution_yield_and_technicals",
        etf_profile=dict(
            annual_expense_ratio_pct=0.30,
            annual_expense_ratio_source_url=XTRACKERS_ISSUER,
            distribution_frequency="quarterly", distribution_currency="EUR",
            distribution_source_url=XTRACKERS_MILAN_DISTRIBUTIONS,
            benchmark="EURO STOXX® Quality Dividend 50 Index",
            strategy="Physische Vollreplikation von 50 dividendenstarken Qualitätsaktien der Eurozone mit niedriger Volatilität.",
            issuer_nav_per_share=dict(value=32.00, currency="EUR", as_of="2026-12-30",
                                      source_url=XTRACKERS_ISSUER),
            history_note="Bruttoausschüttungen in EUR je Anteil. Seit 16.03.2018 bildet der Fonds den EURO STOXX® Quality Dividend 50 Index ab. Frühere Renditen umfassen den früheren Referenzindex.",
        ),
        valuation_note="DWS veröffentlicht Fonds-NAV, Ausschüttungen und Indexdaten. Für die eigene historische Bewertung dienen belegte Quartalsendwerte der 12M-Ausschüttungsrendite in Mailand.",
        buy_trigger="12M-Ausschüttungsrendite über ihrem eigenen historischen Quartalsend-Median.",
        buy_trigger_rationale="Der Median der eigenen Ausschüttungsrendite vergleicht den konzentrierten Eurozonen-ETF auf gleicher Anteilbasis. Das rollierende Jahr berücksichtigt die ungleich verteilten Quartalsausschüttungen.",
    ),
    _reserve_etf(
        name="JPM Global Equity Premium Income",
        ticker="JEPG.MI", isin="IE0003UVYC20", wkn="A3EHRE", issuer="J.P. Morgan Asset Management",
        aliases=["JEPG", "JEPG.MI", "JGPI", "JGPI.DE", "JPGI", "IE0003UVYC20", "A3EHRE",
                 "JPM Global Equity Premium Income Active UCITS ETF"],
        exchange="Milan", checked_at="2027-01-01",
        financial_currency="USD", fund_currency="USD", share_class_currency="USD",
        country="Irland", domicile="Ireland", instrument_subtype="ucits_equity_income_etf",
        inception_date=JEPG_FUND_INCEPTION, listing_date=JEPG_LISTING_DATE,
        share_basis="Ein Anteil der ausschüttenden USD-Anteilsklasse IE0003UVYC20. Kurs und Renditen beziehen sich auf die Notierung JEPG in Mailand (EUR).",
        logo=JEEP_LOGO,
        identity_sources=[JEPG_ISSUER_CASH,
                          "https://am.jpmorgan.com/at/de/asset-management/per/products/jpm-global-equity-premium-income-ucits-etf-usd-dist-ie0003uvyc20",
                          "https://www.borsaitaliana.it/borsa/etf/scheda/IE0003UVYC20-ETFP.html?lang=en"],
        primary_valuation="distribution_yield_and_technicals",
        etf_profile=dict(
            annual_expense_ratio_pct=0.35,
            annual_expense_ratio_source_url=JEPG_ISSUER_CASH,
            distribution_frequency="monthly", distribution_currency="USD",
            distribution_source_url=JEPG_MILAN_CASH, distribution_fx_source_url=JEPG_ECB,
            benchmark="MSCI World Index",
            strategy="Aktives globales Aktienportfolio mit Optionsprämien als zusätzlicher Ertragsquelle.",
            issuer_nav_per_share=dict(value=27.1012, currency="USD", as_of="2026-12-29",
                                      source_url="https://am.jpmorgan.com/it/it/asset-management/adv/products/jpm-global-equity-premium-income-active-ucits-etf-usd-dist-ie0003uvyc20"),
            history_note="USD-Barausschüttungen auf derselben Anteilbasis, am Ex-Tag zum EZB-Referenzkurs in EUR umgerechnet. Ausschüttungen vor der Mailänder Erstnotiz zählen nur zum Ausschüttungswachstum.",
        ),
        valuation_note="Ausschüttungsrendite und ihre eigenen historischen Quartalsendwerte auf der ausschüttenden USD-Anteilbasis in Mailand. Vergleichbare historische Unternehmensmultiplikatoren sind für diesen aktiven Fonds nicht belegt.",
        buy_trigger="12M-Ausschüttungsrendite über ihrem eigenen historischen Quartalsend-Median.",
        buy_trigger_rationale="Ein rollierendes Jahr glättet die wechselnden monatlichen Options- und Dividendeneinkünfte. Der Median berücksichtigt die auf EUR umgerechnete Ausschüttung derselben Anteilsklasse und den Mailänder Kurs.",
    ),
    _reserve_etf(
        name="Amundi S&P All World High Dividend Yield Dist",
        ticker=AWHD_TICKER, isin=AWHD_ISIN, wkn="ETF360", issuer="Amundi",
        aliases=["AWHD", "AWHD.DE", "WHDY", "WHDY.L", "ETF360", AWHD_ISIN,
                 "Amundi S&P All World High Dividend Yield UCITS ETF Dist"],
        checked_at="2027-01-01",
        financial_currency="USD", fund_currency="USD", share_class_currency="USD",
        country="Irland", domicile="Ireland", instrument_subtype="ucits_dividend_etf",
        inception_date=AWHD_INCEPTION, listing_date=AWHD_LISTED,
        share_basis="Ein Anteil der ausschüttenden USD-Anteilsklasse IE000LEIJUY9. Kurs und Renditen beziehen sich auf Xetra in EUR.",
        logo=AWHD_LOGO,
        identity_sources=[AWHD_ISSUER, AWHD_XETRA_LISTING, AWHD_XETRA_DIVIDEND],
        primary_valuation="distribution_history_and_technicals",
        etf_profile=dict(
            annual_expense_ratio_pct=0.35,
            annual_expense_ratio_source_url=AWHD_ISSUER,
            distribution_frequency="quarterly", distribution_currency="USD",
            distribution_source_url=AWHD_XETRA_DIVIDEND,
            benchmark="S&P Global Dividend 100 Index",
            strategy="Physisch replizierter Korb dividendenstarker globaler Aktien mit Qualitätsfiltern.",
            issuer_nav_per_share=dict(value=5.33, currency="USD", as_of="2026-12-23", source_url=AWHD_ISSUER),
            distributions=[dict(ex_date="2026-12-08", pay_date="2026-12-15", amount=0.06, currency="USD",
                                source_url=AWHD_XETRA_DIVIDEND)],
            history_note="Erste bestätigte Ausschüttung 0,06 USD je Anteil, Ex-Tag 08.12.2026. Die Xetra-Historie umfasst bislang kein volles Ausschüttungsjahr.",
        ),
        valuation_note="Ein vergleichbares Fonds-KGV oder eine historische Fondsbewertungsreihe ist in den geprüften Amundi-Quellen nicht ausgewiesen.",
        buy_trigger="Nachkauf bei Tages-RSI (14) unter 45 und Xetra-Kurs höchstens 0,5 % über dem NAV desselben Tages in EUR.",
        buy_trigger_rationale="Vorgeschlagene Momentum- und Aufpreisgrenzen für den jungen ausschüttenden Welt-ETF. Der USD-NAV muss mit dem gleichdatierten EZB-Referenzkurs umgerechnet werden.",
    ),
)
