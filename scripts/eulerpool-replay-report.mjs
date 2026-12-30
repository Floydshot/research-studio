import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { model:{type:'string'}, compare:{type:'string'}, out:{type:'string'} } });
const frozen = await readFile(values.model, 'utf8');
const model = JSON.parse(frozen);
const test = values.compare ? JSON.parse(await readFile(values.compare, 'utf8')) : null;
const hash = createHash('sha256').update(frozen).digest('hex');
const counts = model.calibration.stats;
const catalogueValues = model.predictions.filter(row => Number.isFinite(row.fairValue)).length;
const qualityProxies = model.calibrationEstimates.filter(row => Number.isFinite(row.qualityScore)).length;
const methodology = 'https://eulerpool.com/financial-data-api/intelligence/methodology';
const rates = 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html';
const qualityStatus = { 'excluded-financial':'Finanzunternehmen', 'excluded-fund':'Fonds', 'insufficient-weight':'Unter 60 % Datenabdeckung',
  'insufficient-peers':'Zu wenige Vergleichsunternehmen', 'unclassified-market':'Markt ungeklärt', 'not-available':'Daten fehlen' };
const reasons = { 'no-observation':'Referenz fehlt', 'no-reference-value':'Referenz fehlt', 'no-model-value':'Modelldaten fehlen',
  'no-prediction':'Keine Modellposition', 'unverified-fx':'Kein passender EZB-Kurs', 'duplicate-identity':'ISIN nicht eindeutig',
  'share-basis-mismatch':'Unterschiedliche Aktienbasis' };
const escape = input => String(input ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const number = (input, max = 1) => Number.isFinite(input) ? new Intl.NumberFormat('de-DE',{maximumFractionDigits:max}).format(input) : '–';
const percent = input => Number.isFinite(input) ? (input > 0 ? '+' : '') + number(input) + ' %' : '–';
const euro = input => Number.isFinite(input) ? new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(input) : '–';
const money = (eur, native, currency) => Number.isFinite(eur) ? euro(eur) : Number.isFinite(native) && /^[A-Z]{3}$/.test(currency ?? '')
  ? new Intl.NumberFormat('de-DE',{style:'currency',currency}).format(native) : '–';
const signedCell = input => '<td class="' + (input > 0 ? 'gain' : input < 0 ? 'loss' : '') + '">' + percent(input) + '</td>';
const date = value => new Intl.DateTimeFormat('de-DE',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Berlin'}).format(Date.parse(value));
const headline = value => value === 'earnings-first' ? 'Gewinn zuerst' : 'Mittel der verfügbaren Komponenten';
const basis = value => value === 'annual-only' ? 'Jahresabschluss' : 'letzte verfügbare Zahlen';
const weight = value => value === 'time-weighted' ? 'nach Zeitablauf' : number(value * 100,0) + ' %';

function rowsFor(comparison, estimates, blind) {
  const detail = new Map(estimates.map(row => [row.isin,row]));
  return comparison.filter(row => row.hasPrediction).map(row => {
    const item = detail.get(row.isin);
    const name = escape(item?.name ?? row.ticker);
    const quality = Number.isFinite(item?.qualityScore)
      ? '<span title="' + escape(String(item.qualityPeerCount) + ' Vergleichsunternehmen des Modells') + '">' + number(item.qualityScore,0) + '</span>'
      : '<span title="' + escape(qualityStatus[item?.qualityStatus] ?? 'Daten fehlen') + '">–</span>';
    return '<tr><th scope="row">' + name + '<small>' + escape(row.ticker) + ' · ' + escape(row.isin) + '</small></th>'
      + '<td>' + money(row.modelEur, row.modelFairValue, row.modelCurrency) + '</td>'
      + '<td>' + money(row.referenceEur, row.referenceFairValue, row.referenceCurrency) + '</td>'
      + signedCell(row.signedErrorPct) + signedCell(row.modelUpsidePct) + signedCell(row.referenceUpsidePct)
      + '<td>' + quality + '</td><td class="note">' + escape(reasons[row.reason] ?? (blind && !row.holdout ? 'In der Kalibrierung' : '')) + '</td></tr>';
  }).join('');
}

function table(comparison, estimates, blind) {
  return '<div class="scroll"><table><thead><tr><th scope="col">Aktie</th><th scope="col">Modellwert</th>'
    + '<th scope="col">Eulerpool</th><th scope="col">Abweichung</th><th scope="col">Modell-Upside</th>'
    + '<th scope="col">Eulerpool-Upside</th><th scope="col">Quality-Proxy</th><th scope="col">Hinweis</th>'
    + '</tr></thead><tbody>' + rowsFor(comparison, estimates, blind) + '</tbody></table></div>';
}

function summary(stats) {
  const cards = [[stats.compared + ' / ' + stats.total,'Vergleichbare Werte'],
    [stats.exactCent,'Centgenaue Treffer'],[stats.within5Pct,'Innerhalb von 5 %'],
    [Number.isFinite(stats.medianAbsoluteErrorPct) ? number(stats.medianAbsoluteErrorPct) + ' %' : '–','Median der absoluten Abweichung']];
  return '<dl>' + cards.map(([value, name]) => '<div><dt>' + escape(name) + '</dt><dd>' + escape(value) + '</dd></div>').join('') + '</dl>';
}

const sensitivity = model.sensitivity.map(row => '<tr><th scope="row">'
  + headline(row.options.headline) + '</th><td>' + basis(row.options.reportedBasis) + '</td><td>' + weight(row.options.analystWeight)
  + '</td><td>' + number(row.stats.compared,0) + '</td><td>' + number(row.medianAbsoluteErrorPct) + ' %</td></tr>').join('');
const testSection = test ? summary(test.holdoutStats) + table(test.rows, model.predictions, true)
  : '<p>Festgeschrieben wurden Modellwerte für ' + catalogueValues + ' von ' + model.predictions.length + ' Katalogaktien. Die Zuordnung zum echten Depot und der Vergleich warten auf eine angemeldete TS-Sitzung.</p>';

const html = '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
  + '<title>Fair-Value-Modelltest · Treehouse Capital</title><style>'
  + ':root{color-scheme:light;font:16px/1.5 system-ui,sans-serif;color:#14251e;background:#f5f7f5}main{max-width:76rem;margin:auto;padding:clamp(1rem,4vw,3rem)}'
  + 'h1,h2{line-height:1.15}h1{font-size:clamp(2rem,4vw,3.8rem);margin:.35em 0}h2{font-size:1.6rem;margin-top:2rem}'
  + 'p{max-width:70ch}dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));gap:1rem;margin:1.5rem 0}dl div{background:white;padding:1rem;border-radius:.65rem}'
  + 'dt,.note,small,.muted{color:#4d6257}dd{font-size:1.75rem;margin:.25rem 0 0;font-weight:650}small{display:block;font-weight:400}'
  + '.scroll{overflow:auto;background:white;border-radius:.65rem}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{text-align:right;padding:.7rem;white-space:nowrap;border-bottom:1px solid #e6ebe7}'
  + 'th:first-child,td:last-child{text-align:left}thead th{background:#e8efea}tbody tr:hover{background:#f1f6f2}.gain{color:#086340}.loss{color:#a72935}a{color:#086340}summary{cursor:pointer}code{overflow-wrap:anywhere}'
  + '</style></head><body><main><p class="muted">Treehouse Capital · ' + escape(date(model.asOf)) + '</p><h1>Fair-Value-Modelltest</h1>'
  + '<section><h2>Floyd · Kalibrierung</h2>' + summary(counts) + table(model.calibration.rows, model.calibrationEstimates, false)
  + '<p>Der Quality-Proxy war bei ' + qualityProxies + ' von ' + counts.total + ' Aktien berechenbar. Für Finanzunternehmen sieht Eulerpool keinen Quality Score vor.</p>'
  + '</section><section><h2>TS Projects · Blindvergleich</h2>' + testSection + '</section>'
  + '<section><h2>Rechenbasis</h2><p>Das Modell verwendet die durchschnittlichen Aktienkurse und Kennzahlen je Aktie aus drei Geschäftsjahren. Die Kalibrierung prüft die Auswahl des Endwerts, die Basis der letzten Ist-Zahlen und den Anteil des veröffentlichten Analystenkonsenses. '
  + 'Eulerpool nennt die Regeln für die Komponenten, veröffentlicht aber weder die genaue Auswahl des Endwerts noch das Gewicht des Konsenses. Der Quality-Proxy verwendet die veröffentlichten Gewichte auf der verfügbaren Vergleichsgruppe. Eulerpools vollständige Referenzgruppe steht für den Test nicht zur Verfügung.</p>'
  + '<p>Gewählte Variante <strong>' + headline(model.selected.headline) + '</strong> mit ' + basis(model.selected.reportedBasis)
  + ' und Analystenanteil ' + weight(model.selected.analystWeight) + '. Die genaue Anpassungsbasis des veröffentlichten Konsenses kann je Quelle abweichen.</p>'
  + '<p>Geprüfte Umrechnungen verwenden den datierten EZB-Referenzkurs. Für die Modell-Upside zählt der unabhängige Kurs aus den Rechendaten. Der Eulerpool-Wert übernimmt den sichtbaren Prozentsatz aus der Watchlist.</p>'
  + '<details><summary>Geprüfte Varianten und eingefrorener Datenstand</summary><p>Festgeschrieben am ' + escape(date(model.frozenAt ?? model.asOf)) + '. SHA-256 <code>' + hash + '</code></p>'
  + '<div class="scroll"><table><thead><tr><th scope="col">Endwert</th><th scope="col">Ist-Zahlen</th><th scope="col">Analystenanteil</th><th scope="col">Vergleiche</th><th scope="col">Medianfehler</th></tr></thead><tbody>'
  + sensitivity + '</tbody></table></div></details><p><a href="' + methodology + '">Eulerpool-Methodik</a> · <a href="' + rates + '">EZB-Referenzkurse</a></p>'
  + '</section></main></body></html>\n';
await writeFile(values.out, html, {mode:0o600});
