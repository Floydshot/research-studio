/* Country of the issuer's corporate headquarters; ETFs use fund domicile.
 * Explicit security mapping: exchange, trading currency and ADR venue do not
 * determine the country. No geographic revenue/asset exposure look-through.
 * Primary issuer/regulatory sources checked on each record's checked_at date. Static classification
 * survives market-data refreshes; unknown securities remain unclassified.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) { root.SecurityCountries = api; root.securityCountry = api.securityCountry; }
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  const checkedAt = '2026-11-28';
  const definition = 'Issuer headquarters or, for ETFs, fund domicile. Classification is independent of exchange, trading currency, and revenue region.';
  const countries = Object.freeze({ US:'United States', DE:'Germany', CH:'Switzerland', FR:'France', JP:'Japan', SG:'Singapore', TW:'Taiwan', GB:'United Kingdom', IE:'Ireland', NL:'Netherlands' });
  // [ticker, ISO 3166-1 country code, issuer, source URL, optional basis/note/verification date]
  const rows = [
    ['GOOGL','US','Alphabet Inc.','https://abc.xyz/investor/board-and-governance/corporate-governance-guidelines/default.aspx'],
    ['META','US','Meta Platforms, Inc.','https://investor.atmeta.com/leadership-and-governance/default.aspx?section=contact'],
    ['AVGO','US','Broadcom Inc.','https://www.broadcom.com/company/contact/locations'],
    ['AMZN','US','Amazon.com, Inc.','https://ir.aboutamazon.com/faqs/default.aspx'],
    ['NVDA','US','NVIDIA Corporation','https://www.nvidia.com/en-us/contact/'],
    ['MSFT','US','Microsoft Corporation','https://www.microsoft.com/en-us/about/office-locations'],
    ['NOW','US','ServiceNow, Inc.','https://www.servicenow.com/company/locations.html'],
    ['AAPL','US','Apple Inc.','https://www.apple.com/contact/'],
    ['AMD','US','Advanced Micro Devices, Inc.','https://www.amd.com/en/legal/privacy.html'],
    ['ANET','US','Arista Networks, Inc.','https://www.arista.com/en/company/contact-us'],
    ['TSM','TW','Taiwan Semiconductor Manufacturing Company Limited','https://www.tsmc.com/english/aboutTSMC/business_contacts','company_headquarters','Taiwanese issuer; the U.S.-listed ADS does not change its headquarters country.'],
    ['PANW','US','Palo Alto Networks, Inc.','https://www.paloaltonetworks.com/about-us/locations'],
    ['CRWD','US','CrowdStrike Holdings, Inc.','https://ir.crowdstrike.com/resources/investor-faqs/'],
    ['NET','US','Cloudflare, Inc.','https://www.cloudflare.com/about/'],
    ['RDDT','US','Reddit, Inc.','https://www.sec.gov/Archives/edgar/data/1713445/000171344526000022/rddt-20251231.htm','company_headquarters','Principal executive offices in San Francisco, California.','2026-12-29'],
    ['CS.PA','FR','AXA SA','https://www.axa.com/about-us/axa-contacts'],
    ['8630.T','JP','Sompo Holdings, Inc.','https://www.sompo-hd.com/-/media/hd/en/files/doc/pdf/company/en_corporate_brochure.pdf?la=en'],
    ['ZURN.SW','CH','Zurich Insurance Group Ltd','https://www.zurich.com/contact-us'],
    ['SREN.SW','CH','Swiss Re Ltd','https://www.swissre.com/dam/jcr%3Aa7e9dca5-1911-404d-bc9d-a8875ca7cab9/2025-annual-report.pdf'],
    ['MUV2.DE','DE','Münchener Rückversicherungs-Gesellschaft AG in München','https://www.munichre.com/en/general/legal-notice.html'],
    ['HNR1.DE','DE','Hannover Rück SE','https://www.hannover-re.com/en/imprint'],
    ['8725.T','JP','MS&AD Insurance Group Holdings, Inc.','https://www.ms-ad-hd.com/en/index/report-material/report-material5132343357219421879/main/0/link/MSAD2024_E.pdf'],
    ['ALV.DE','DE','Allianz SE','https://www.allianz.com/en/about-us/company/contact.html'],
    ['8766.T','JP','Tokio Marine Holdings, Inc.','https://www.tokiomarinehd.com/en/company/information/'],
    ['D05.SI','SG','DBS Group Holdings Ltd','https://links.sgx.com/1.0.0/corporate-information/991'],
    ['SLHN.SW','CH','Swiss Life Holding Ltd','https://www.swisslife.com/en/home/investors/faq.html'],
    ['GS','US','The Goldman Sachs Group, Inc.','https://www.goldmansachs.com/investor-relations/contacts'],
    ['JPM','US','JPMorgan Chase & Co.','https://www.jpmorganchase.com/content/dam/jpmc/jpmorgan-chase-and-co/investor-relations/documents/annualreport-2025.pdf'],
    ['MS','US','Morgan Stanley','https://www.morganstanley.com/contact-us'],
    ['AFL','US','Aflac Incorporated','https://careers.aflac.com/content/Aflac-Locations/?locale=en_US'],
    ['JEPQ','US','JPMorgan Nasdaq Equity Premium Income ETF','https://www.sec.gov/Archives/edgar/data/1485894/000119312526425282/d379738d485bpos.htm','fund_domicile','U.S. JEPQ, ISIN US46654Q2030, a series of J.P. Morgan Exchange-Traded Fund Trust, a Delaware statutory trust; not the Canadian fund or Irish UCITS ETF.'],
    ['QDVE.DE','IE','iShares S&P 500 Information Technology Sector UCITS ETF USD (Acc)','https://www.ishares.com/uk/professionals/en/products/280510/ishares-sp-500-information-technology-sector-ucits-etf','fund_domicile','Irish accumulating UCITS fund; the EUR Xetra listing does not change its fund domicile.','2026-11-29'],
    ['LDGL.DE','IE','L&G Global Quality Dividends UCITS ETF USD Dist','https://fundcentres.landg.com/en/de/institutional/fund-centre/ETF/Global-Quality-Dividends/IE0005AJA0P1/','fund_domicile','Irish distributing UCITS fund, ISIN IE0005AJA0P1.','2026-12-06'],
    ['WINC.DE','IE','iShares World Equity High Income Active UCITS ETF USD Dist','https://www.ishares.com/uk/individual/en/products/335083/ishares-world-equity-high-income-ucits-etf','fund_domicile','Irish distributing UCITS fund, ISIN IE000KJPDY61.','2026-12-06'],
    ['JEEP.DE','IE','JPM Europe Equity Premium Income Active UCITS ETF EUR Dist','https://am.jpmorgan.com/de/de/asset-management/per/products/jpm-europe-equity-premium-income-active-ucits-etf-eur-dist-ie00064twyk9','fund_domicile','Irish distributing UCITS fund, ISIN IE00064TWYK9.','2026-12-06'],
    ['VDIV.DE','NL','VanEck Morningstar Developed Markets Dividend Leaders UCITS ETF','https://www.vaneck.com/de/en/library/fact-sheets/tdiv-fact-sheet.pdf','fund_domicile','Dutch distributing UCITS fund, ISIN NL0011683594; listed as TDIV on Euronext Amsterdam.','2026-12-06'],
    ['ADS.DE','DE','adidas AG','https://www.adidas-group.com/de/uber-uns/hauptsitze'],
    ['VOW3.DE','DE','Volkswagen AG','https://www.volkswagen-group.com/de/impressum-15695'],
    ['JNJ','US','Johnson & Johnson','https://www.jnj.com/download/johnson-johnson-2025-annual-report'],
    ['MTX.DE','DE','MTU Aero Engines AG','https://www.mtu.de/about-us/mtu-worldwide/mtu-aero-engines/'],
    ['SAP.DE','DE','SAP SE','https://www.sap.com/about/company/corporate-factsheet.html'],
    ['BMW.DE','DE','Bayerische Motoren Werke AG','https://www.bmwgroup.com/en/general/impressum.html'],
    ['KO','US','The Coca-Cola Company','https://investors.coca-colacompany.com/filings-reports/annual-filings-10-k/content/0001628280-26-010047/ko-20251231.htm'],
    ['JUN3.DE','DE','Jungheinrich AG','https://www.jungheinrich.com/impressum-12324'],
    ['DTE.DE','DE','Deutsche Telekom AG','https://www.telekom.com/de/allgemein/impressum'],
    ['DBK.DE','DE','Deutsche Bank AG','https://www.db.com/imprint?language_id=3'],
    ['BAS.DE','DE','BASF SE','https://www.basf.com/global/en/investors/basf-at-a-glance/corporate-governance/statutes'],
    ['EOAN.DE','DE','E.ON SE','https://annualreport.eon.com/content/dam/eon-annualreport/documents/en/GB24-gesamt-EN_final.pdf'],
    ['CBK.DE','DE','Commerzbank AG','https://www.commerzbank.com/portal/en/cb/se/firmenkunden/footer-22/impressum-22/impressum_27.html'],
    ['DTG.DE','DE','Daimler Truck Holding AG','https://www.daimlertruck.com/anbieter-rechtliche-hinweise'],
    ['DHL.DE','DE','DHL AG','https://group.dhl.com/en/about-us/the-group/headquarters.html'],
    ['RIO','GB','Rio Tinto plc','https://www.riotinto.com/utility/contact/offices','company_headquarters','RIO represents Rio Tinto plc with its head office in London, United Kingdom; Rio Tinto Limited is the separately incorporated Australian DLC entity.'],
    ['MAIN','US','Main Street Capital Corporation','https://www.mainstcapital.com/contact'],
    ['ARCC','US','Ares Capital Corporation','https://www.sec.gov/Archives/edgar/data/1287750/000162828026020560/arcc-20251231.htm'],
    ['O','US','Realty Income Corporation','https://www.realtyincome.com/sites/realty-income/files/2026-02/q4-realty-income-12-31-25-10k.pdf'],
    ['TTE.PA','FR','TotalEnergies SE','https://totalenergies.com/legal']
  ];
  const metadata = Object.freeze(Object.fromEntries(rows.map(([ticker,country_code,issuer,source_url,basis='company_headquarters',note,verifiedAt=checkedAt]) => [ticker,Object.freeze({
    ticker,issuer,country_code,country:countries[country_code],basis,source_url,source_urls:Object.freeze([source_url]),checked_at:verifiedAt,...(note?{note}:{})
  })])));
  const unknown = Object.freeze({country_code:null,country:'Unclassified',basis:'unclassified',source_urls:Object.freeze([])});
  function countryInfo(stock) {
    const raw = typeof stock === 'string' ? stock : stock && typeof stock === 'object' ? stock.ticker : null;
    const ticker = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    return Object.prototype.hasOwnProperty.call(metadata,ticker) ? metadata[ticker] : unknown;
  }
  function securityCountry(stock) { return countryInfo(stock).country; }
  return Object.freeze({checkedAt,definition,metadata,countries,countryInfo,securityCountry});
});
