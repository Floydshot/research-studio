import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const MAX_HOLDINGS = 160;
const MAX_ADDITIONS = 60;
const MAX_RUN_MS = 240_000;
const TAB_LOCK_MS = 300_000;
const APPLESCRIPT_MS = 8_000;
const TREEHOUSE_ORIGIN = 'https://research-studio.research-studio.workers.dev';
const EULERPOOL_ORIGIN = 'https://eulerpool.com';
const LOCK = '__treehouseEulerpoolWatchlistLock';
const HOLDINGS = '__treehouseEulerpoolWatchlistHoldings';
const TICKER = /^[A-Z0-9][A-Z0-9.-]{0,23}$/;

function appleString(value) {
  return '"' + value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\r', '\\r').replaceAll('\n', '\\n') + '"';
}

function appleScript(javascript) {
  return `on matchesRoute(addressText, base)
  return addressText is base or addressText is (base & "/") or addressText starts with (base & "?") or addressText starts with (base & "/?")
end matchesRoute
on tabKind(addressText)
  if my matchesRoute(addressText, "${EULERPOOL_ORIGIN}/de/dashboard") then return "dashboard"
  if my matchesRoute(addressText, "${EULERPOOL_ORIGIN}/de/watchlist") then return "watchlist"
  if my matchesRoute(addressText, "${TREEHOUSE_ORIGIN}/index.html") or addressText starts with "${TREEHOUSE_ORIGIN}/?" then return "treehouse"
  return ""
end tabKind
on run argv
  if application "Google Chrome" is not running then return "NOT_RUNNING"
  set requestedAction to item 1 of argv
  set detectedTabRows to ""
  tell application "Google Chrome"
    repeat with w in windows
      repeat with t in tabs of w
        set candidateKind to my tabKind((URL of t) as text)
        if candidateKind is not "" then
          set tabID to (id of t) as text
          if requestedAction is "list" then
            set detectedTabRows to detectedTabRows & candidateKind & ":" & tabID & linefeed
          else if requestedAction is "execute" and candidateKind is (item 2 of argv) and tabID is (item 3 of argv) then
            set scriptCode to ${appleString(javascript)}
            return execute t javascript scriptCode
          end if
        end if
      end repeat
    end repeat
  end tell
  if requestedAction is "list" then return detectedTabRows
  return "TAB_MISSING"
end run`;
}

function bridge(argv, javascript = '') {
  return new Promise((resolve, reject) => {
    // JS and temporary lookup data go through stdin. Command-line arguments contain tab IDs only.
    const child = spawn('/usr/bin/osascript', ['-', ...argv], { stdio: ['pipe', 'pipe', 'ignore'] });
    const timer = setTimeout(() => child.kill('SIGKILL'), APPLESCRIPT_MS);
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.length > 80_000) child.kill('SIGKILL');
    });
    child.stdin.on('error', () => {});
    child.on('error', () => reject(new Error('chrome-bridge-unavailable')));
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (signal || code !== 0) reject(new Error('chrome-bridge-unavailable'));
      else resolve(output.trim());
    });
    child.stdin.end(appleScript(javascript));
  });
}

function browserCheck(kind) {
  const visible = element => element && element.getClientRects().length > 0;
  if (kind === 'treehouse') {
    return { ready: location.origin === 'https://research-studio.research-studio.workers.dev'
      && new URL(location.href).searchParams.get('project') === 'floyd'
      && document.title.includes('Treehouse') && Boolean(document.querySelector('#studio-nav')) };
  }
  if (kind === 'dashboard') {
    const header = [...document.querySelectorAll('h1,h2,h3')].find(element => visible(element)
      && /Watchlist und meistbesucht/i.test(element.innerText));
    const link = [...document.querySelectorAll('a[href]')].find(element => visible(element)
      && new URL(element.href).pathname.replace(/\/$/, '') === '/de/watchlist');
    return { ready: location.pathname.replace(/\/$/, '') === '/de/dashboard' && Boolean(header && link) };
  }
  return { ready: false };
}

function holdingsAction(key, command, runId, maxHoldings) {
  if (command === 'clear') {
    if (window[key]?.runId === runId) delete window[key];
    return { status: 'cleared' };
  }
  if (location.origin !== 'https://research-studio.research-studio.workers.dev'
      || new URL(location.href).searchParams.get('project') !== 'floyd' || !document.querySelector('#studio-nav')) {
    return { status: 'signed-out' };
  }
  if (command === 'poll') return window[key]?.runId === runId ? window[key] : { status: 'unavailable' };
  window[key] = { runId, status: 'loading' };
  const shape = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
  const load = path => fetch(path, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(7000) })
    .then(response => response.ok ? response.json() : null);
  (async () => {
    try {
      const session = await load('/api/projects/floyd/session');
      if (session?.authenticated !== true || session.project !== 'floyd') return { status: 'signed-out' };
      const [state, market] = await Promise.all([load('/api/projects/floyd/state'), load('/data.json')]);
      if (state?.project !== 'floyd' || !state.settings || !Array.isArray(market?.portfolios)) {
        return { status: 'unauthenticated-state' };
      }
      const settings = state.settings;
      const catalogue = new Map();
      const sources = [...market.portfolios.flatMap(group => group.stocks ?? []), ...(market.security_universe?.stocks ?? [])];
      for (const stock of sources) if (!catalogue.has(stock?.ticker)) catalogue.set(stock.ticker, stock);
      const depots = [
        ...['tech', 'value'].filter(id => settings.depotMeta?.[id]?.deleted !== true).map(id => ({
          base: market.portfolios.find(group => group.id === id)?.stocks ?? [], preferences: settings[id] ?? {}
        })),
        ...(settings.customDepots ?? []).map(depot => ({ base: [], preferences: depot.settings ?? {} }))
      ];
      const listings = new Map();
      for (const { base, preferences } of depots) {
        const stocks = [...base, ...(preferences.extraTickers ?? []).map(ticker => catalogue.get(ticker)).filter(Boolean)];
        for (const stock of stocks) {
          const ticker = String(stock?.ticker ?? '').toUpperCase();
          if (!/^[A-Z0-9][A-Z0-9.-]{0,23}$/.test(ticker) || typeof stock.name !== 'string'
              || ['etf', 'fund', 'index', 'crypto'].includes(stock.asset_type) || preferences.removed?.[stock.ticker] === true) continue;
          const existing = listings.get(ticker);
          const profile = catalogue.get(ticker);
          const isins = [...new Set([...(existing?.isins ?? []), stock.isin, stock.eur_quote?.isin, profile?.isin, profile?.eur_quote?.isin]
            .filter(value => shape.test(value ?? '')))];
          listings.set(ticker, { ticker, name: existing?.name ?? stock.name.slice(0, 130), isins });
        }
      }
      if (!depots.length || listings.size > maxHoldings) return { status: 'unsupported-holdings' };
      const unknown = [...listings.values()].filter(stock => !stock.isins.length);
      for (let index = 0; index < unknown.length; index += 4) {
        await Promise.all(unknown.slice(index, index + 4).map(async stock => {
          try {
            const filing = await load('/client/deep-research-filing/' + encodeURIComponent(stock.ticker) + '.json');
            if (filing?.ticker === stock.ticker && !filing.fund && shape.test(filing.isin ?? '')) stock.isins.push(filing.isin);
          } catch { /* An unresolved identifier is skipped. */ }
        }));
      }
      return { status: 'ready', listings: [...listings.values()] };
    } catch { return { status: 'unavailable' }; }
  })().then(result => {
    if (window[key]?.runId === runId) window[key] = { runId, ...result };
  });
  return { status: 'loading' };
}

export function verifiedHoldings(listings) {
  const verified = new Map();
  let unidentified = 0;
  for (const { ticker, name, isins } of listings) {
    const distinct = new Set(isins.filter(validResearchIsin));
    if (!TICKER.test(ticker) || distinct.size !== 1) {
      unidentified++;
      continue;
    }
    const isin = distinct.values().next().value;
    if (!verified.has(isin)) verified.set(isin, { ticker, name, isin });
  }
  return { holdings: [...verified.values()], unidentified };
}

function validResearchIsin(value) {
  if (typeof value !== 'string' || !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(value)) return false;
  const digits = [...value].map(character => parseInt(character, 36)).join('');
  const checksum = [...digits].reverse().reduce((sum, digit, index) => {
    const weighted = Number(digit) * (index % 2 + 1);
    return sum + Math.floor(weighted / 10) + weighted % 10;
  }, 0);
  return checksum % 10 === 0;
}

export function dashboardValuations(maxRows) {
  if (location.origin !== 'https://eulerpool.com' || location.pathname.replace(/\/$/, '') !== '/de/dashboard') return { status: 'wrong-page' };
  const visible = element => element?.getClientRects().length > 0 && !element.closest('[hidden],[aria-hidden="true"]')
    && getComputedStyle(element).visibility === 'visible' && getComputedStyle(element).opacity !== '0';
  const text = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
  const header = [...document.querySelectorAll('h1,h2,h3')].find(element => visible(element) && /Watchlist und meistbesucht/i.test(element.innerText));
  const scope = header?.closest('article');
  if (!scope) return { status: 'dashboard-values-unavailable' };
  const tables = [...scope.querySelectorAll('table')].filter(visible).flatMap(table => {
    const labels = [...table.querySelectorAll('thead th')].map(cell => visible(cell) ? text(cell.innerText).replace(/\s*[↑↓↕]$/, '') : '');
    const fairValue = labels.indexOf('Fair Value');
    const upside = labels.indexOf('Upside');
    return fairValue >= 0 && upside >= 0 ? [{ table, fairValue, upside, quote: labels.indexOf('Kurs') }] : [];
  });
  if (tables.length !== 1) return { status: 'dashboard-values-unavailable' };
  const [{ table, fairValue, upside, quote }] = tables;
  const rows = [...table.querySelectorAll('tbody tr')].filter(visible);
  if (rows.length > maxRows) return { status: 'dashboard-values-unavailable' };
  const lockMarker = '[data-locked="true"],[title*="entsperr" i],[aria-label*="entsperr" i],[title*="unlock" i],[aria-label*="unlock" i],[class*="blur" i]';
  const unlocked = element => visible(element) && !element.matches(lockMarker)
    && !(Number(/blur\(([\d.]+)px\)/.exec(getComputedStyle(element).filter)?.[1]) > 0);
  const canRead = cell => unlocked(cell) && ![...cell.querySelectorAll(lockMarker)].some(visible);
  const displayed = rows.flatMap(row => {
    const cells = row.querySelectorAll('td');
    if (!unlocked(row) || !canRead(cells[fairValue]) || !canRead(cells[upside]) || !visible(cells[0])) return [];
    const identities = new Set([...cells[0].querySelectorAll('a[href]')].filter(visible).flatMap(link => {
      const url = new URL(link.href);
      const isin = url.pathname.match(/(?:^|[-/])([A-Z]{2}[A-Z0-9]{9}\d)\/?$/)?.[1];
      return url.origin === location.origin && isin ? [isin] : [];
    }));
    if (identities.size !== 1) return [];
    return [{ isin: identities.values().next().value, fairValue: text(cells[fairValue].innerText),
      upside: text(cells[upside].innerText), quote: canRead(cells[quote]) ? text(cells[quote].innerText) : '' }];
  });
  return { status: 'ready', observedAt: new Date().toISOString(), visibleRows: rows.length, rows: displayed };
}

function displayedAmount(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d+|\d{1,3}(?:\.\d{3})+|\d{1,3}(?: \d{3})+)(,\d{1,8})? ([A-Z]{3})$/.exec(value);
  if (!match) return null;
  const amount = Number(match[1].replace(/[. ]/g, '') + (match[2] ?? '').replace(',', '.'));
  return amount > 0 && Number.isFinite(amount) ? { amount, currency: match[3] } : null;
}

export function shoppingValuations(rows, holdings) {
  const tickers = new Map(holdings.map(stock => [stock.isin, stock.ticker]));
  const observations = new Map();
  const conflicting = new Set();
  for (const row of rows) {
    if (!validResearchIsin(row.isin) || !tickers.has(row.isin)) continue;
    const fairValue = displayedAmount(row.fairValue);
    const quote = displayedAmount(row.quote);
    const upside = /^[+\-−]?\d+(?:,\d{1,8})?(?= %$)/.exec(row.upside)?.[0];
    if (!fairValue || !upside || (quote && quote.currency !== fairValue.currency)) continue;
    const upsidePct = Number(upside.replace('−', '-').replace(',', '.'));
    if (!Number.isFinite(upsidePct)) continue;
    const item = { ticker: tickers.get(row.isin), isin: row.isin, fairValue: fairValue.amount, currency: fairValue.currency, upsidePct };
    const previous = observations.get(row.isin);
    if (previous && (previous.currency !== item.currency || previous.fairValue !== item.fairValue || previous.upsidePct !== item.upsidePct)) {
      conflicting.add(row.isin);
    }
    observations.set(row.isin, item);
  }
  for (const isin of conflicting) observations.delete(isin);
  return [...observations.values()];
}

export function shoppingUpdate(attribute, payload) {
  if (location.origin !== 'https://research-studio.research-studio.workers.dev'
      || new URL(location.href).searchParams.get('project') !== 'floyd') return { status: 'wrong-page' };
  const host = document.documentElement;
  const script = document.createElement('script');
  script.textContent = `(() => {
    const root = document.documentElement;
    try {
      const importer = window.TreehouseShoppingWatchlist;
      const receipt = typeof importer?.update === 'function' ? importer.update(${JSON.stringify(payload)}) : null;
      const accepted = Number.isSafeInteger(receipt?.accepted) ? receipt.accepted : 0;
      const rejected = Array.isArray(receipt?.rejected) ? receipt.rejected.length : 0;
      root.setAttribute(${JSON.stringify(attribute)}, JSON.stringify({
        status: accepted ? 'updated' : 'shopping-not-updated', accepted, rejected, sessionSaved: receipt?.persisted === true
      }));
    } catch { root.setAttribute(${JSON.stringify(attribute)}, JSON.stringify({status:'shopping-not-updated'})); }
  })()`;
  try {
    host.append(script);
    const receipt = host.getAttribute(attribute);
    return receipt ? JSON.parse(receipt) : { status: 'shopping-bridge-unavailable' };
  } finally {
    script.remove();
    host.removeAttribute(attribute);
  }
}

export function watchlistAction(key, command, runId, stock, lockMs) {
  if (location.origin !== 'https://eulerpool.com' || location.pathname.replace(/\/$/, '') !== '/de/watchlist') return { status: 'wrong-page' };
  const visible = element => element && element.getClientRects().length > 0;
  const main = document.querySelector('main') ?? document.body;
  const input = main.querySelector('input[placeholder="Aktie zur Watchlist"]');
  const header = [...main.querySelectorAll('h1,h2,h3')].find(element => visible(element) && /\bWatchlist\b/i.test(element.innerText));
  const presenting = () => visible(input) && !input.disabled && Boolean(header);
  const searchOptions = () => [...input.closest('label')?.parentElement?.querySelectorAll('button[type="button"]') ?? []]
    .filter(option => visible(option) && !option.disabled && option.innerText.trim());
  const shape = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
  const list = () => {
    const removeButtons = [...main.querySelectorAll('button[aria-label="Entfernen"]')].filter(visible);
    const isins = [];
    for (const button of removeButtons) {
      for (let row = button.parentElement, depth = 0; row && depth < 7; row = row.parentElement, depth++) {
        const found = [...new Set([...row.querySelectorAll('button[title="In die Zwischenablage kopieren"]')]
          .filter(visible).map(element => element.innerText.trim()).filter(value => shape.test(value)))];
        if (found.length === 1) { isins.push(found[0]); break; }
        if (found.length > 1) break;
      }
    }
    return { isins: [...new Set(isins)], complete: removeButtons.length === new Set(isins).size };
  };
  const writeInput = value => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const lock = window[key];
  if (command === 'release') {
    if (lock?.id === runId) {
      if (presenting() && input.value && input.value === lock.search) writeInput('');
      delete window[key];
    }
    return { status: 'released' };
  }
  if (!presenting()) return { status: 'watchlist-not-ready' };
  if (command === 'inspect') return { status: 'ready', ...list() };
  if (command === 'acquire') {
    if (lock?.until > Date.now()) return { status: 'another-run-active' };
    if (input.value.trim()) return { status: 'watchlist-search-active' };
    window[key] = { id: runId, until: Date.now() + lockMs, search: '', started: 0 };
    return { status: 'locked', ...list() };
  }
  if (lock?.id !== runId || lock.until < Date.now()) return { status: 'lock-lost' };
  const membership = list();
  if (!membership.complete) return { status: 'incomplete-membership' };
  if (command === 'confirm') return { status: 'ready', ...membership };
  if (membership.isins.includes(stock.isin)) return { status: 'present' };
  if (command === 'search') {
    if (input.value && input.value !== lock.search) return { status: 'watchlist-search-active' };
    lock.search = stock.isin;
    lock.started = Date.now();
    lock.previousOptions = new Map(searchOptions().map(option => [option, option.innerText]));
    lock.clicked = false;
    input.focus({ preventScroll: true });
    writeInput(stock.isin);
    return { status: 'searching' };
  }
  if (command !== 'click' || input.value !== stock.isin || lock.search !== stock.isin) return { status: 'search-changed' };
  if (lock.clicked) return { status: 'awaiting-confirmation' };
  if (Date.now() - lock.started < 450) return { status: 'waiting' };
  const options = searchOptions();
  const visibleIsins = option => option.innerText.toUpperCase().match(/\b[A-Z]{2}[A-Z0-9]{9}\d\b/g) ?? [];
  const tokens = option => option.innerText.toUpperCase().match(/[A-Z0-9][A-Z0-9.-]*/g) ?? [];
  const normalize = value => String(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const companyWords = normalize(stock.name).split(' ').filter(word => word.length >= 3
    && !['inc', 'corp', 'corporation', 'company', 'plc', 'ltd', 'limited', 'group', 'holdings'].includes(word)).slice(0, 2);
  const nativeTicker = stock.ticker.replace(/\.[A-Z]{1,4}$/, '');
  const direct = options.filter(option => visibleIsins(option).includes(stock.isin));
  const freshOptions = options.filter(option => lock.previousOptions.get(option) !== option.innerText && !visibleIsins(option).length);
  const exactTicker = freshOptions.filter(option => tokens(option).includes(stock.ticker));
  const issuer = nativeTicker !== stock.ticker && companyWords.length ? freshOptions.filter(option =>
    tokens(option).includes(nativeTicker) && companyWords.every(word => (' ' + normalize(option.innerText) + ' ').includes(' ' + word + ' '))) : [];
  const matches = direct.length ? direct : exactTicker.length ? exactTicker : issuer;
  if (matches.length !== 1) return { status: 'waiting' };
  lock.clicked = true;
  matches[0].click();
  return { status: 'clicked', before: membership.isins };
}

function evaluate(kind, tab, operation, ...params) {
  const source = 'JSON.stringify((' + operation.toString() + ')(...' + JSON.stringify(params) + '))';
  return bridge(['execute', kind, tab], source).then(result => {
    if (result === 'TAB_MISSING' || result === 'NOT_RUNNING') return { status: 'tab-closed' };
    try { return JSON.parse(result); } catch { throw new Error('chrome-bridge-unavailable'); }
  });
}

async function poll(action, deadline, waiting) {
  while (Date.now() < deadline) {
    const result = await action();
    if (result.status !== waiting) return result;
    await sleep(175);
  }
  return { status: 'timeout' };
}

async function sync(apply) {
  const started = Date.now();
  const deadline = started + MAX_RUN_MS;
  const runId = crypto.randomUUID();
  const result = { status: 'skipped', identified: 0, unidentified: 0, existing: 0, missing: 0, added: 0, unmatched: 0 };
  const stop = reason => ({ ...result, reason });
  const found = await bridge(['list']);
  if (found === 'NOT_RUNNING') return stop('chrome-not-running');
  const tabs = { treehouse: [], dashboard: [], watchlist: [] };
  for (const line of found.split(/\r?\n/)) {
    const match = /^(treehouse|dashboard|watchlist):(\d+)$/.exec(line);
    if (match) tabs[match[1]].push(match[2]);
  }
  if (tabs.dashboard.length !== 1) return stop('need-one-eulerpool-dashboard-tab');
  if (tabs.watchlist.length !== 1) return stop('need-one-eulerpool-watchlist-tab');
  const treehouse = [];
  for (const tab of tabs.treehouse.slice(0, 12)) {
    if ((await evaluate('treehouse', tab, browserCheck, 'treehouse')).ready) treehouse.push(tab);
  }
  if (tabs.treehouse.length > 12 || treehouse.length !== 1) return stop('need-one-floyd-tab');
  const [tree] = treehouse;
  const [dashboard] = tabs.dashboard;
  const [watchlist] = tabs.watchlist;
  if (!(await evaluate('dashboard', dashboard, browserCheck, 'dashboard')).ready) return stop('eulerpool-dashboard-not-authenticated');
  const watch = (command, stock = null) => evaluate('watchlist', watchlist, watchlistAction, LOCK, command, runId, stock, TAB_LOCK_MS);
  const first = await watch('inspect');
  if (first.status !== 'ready' || !first.complete) return stop('watchlist-not-verified');
  const prepare = (command) => evaluate('treehouse', tree, holdingsAction, HOLDINGS + runId, command, runId, MAX_HOLDINGS);
  const initial = await prepare('start');
  let holdings;
  try {
    const loaded = initial.status === 'loading' ? await poll(() => prepare('poll'), Date.now() + 16_000, 'loading') : initial;
    if (loaded.status === 'signed-out') return stop('treehouse-not-authenticated');
    if (loaded.status !== 'ready' || !Array.isArray(loaded.listings)) return stop('treehouse-holdings-unavailable');
    const checked = verifiedHoldings(loaded.listings);
    holdings = checked.holdings;
    result.identified = holdings.length;
    result.unidentified = checked.unidentified;
  } finally { await prepare('clear').catch(() => {}); }
  const members = new Set(first.isins);
  const missing = holdings.filter(stock => !members.has(stock.isin));
  result.missing = missing.length;
  result.existing = holdings.length - missing.length;
  const displayed = await evaluate('dashboard', dashboard, dashboardValuations, MAX_HOLDINGS)
    .catch(() => ({ status: 'dashboard-values-unavailable' }));
  const values = displayed.status === 'ready' && Array.isArray(displayed.rows) ? shoppingValuations(displayed.rows, holdings) : [];
  result.shopping = { status: displayed.status === 'ready' ? (values.length ? 'preview' : 'no-visible-values') : 'dashboard-values-unavailable',
    visibleRows: displayed.visibleRows ?? 0, eligible: values.length };
  const finish = async status => {
    if (values.length) {
      const update = await evaluate('treehouse', tree, shoppingUpdate, 'data-treehouse-watchlist-receipt-' + runId,
        { observedAt: displayed.observedAt, items: values }).catch(() => ({ status: 'shopping-bridge-unavailable' }));
      result.shopping = { ...result.shopping, ...update };
    }
    return { ...result, status };
  };
  if (!apply) return { ...result, status: 'preview' };
  if (!missing.length) return finish('synced');
  if (missing.length > MAX_ADDITIONS) return stop('addition-limit');
  if (!(await evaluate('dashboard', dashboard, browserCheck, 'dashboard')).ready) return stop('eulerpool-dashboard-not-authenticated');
  const acquired = await watch('acquire');
  if (acquired.status !== 'locked') return stop(acquired.status);
  try {
    if (!acquired.complete) return stop('incomplete-membership');
    for (const stock of missing) {
      result.status = 'blocked';
      if (Date.now() > deadline) return stop('run-deadline');
      const search = await watch('search', stock);
      if (search.status === 'present') continue;
      if (search.status !== 'searching') return stop(search.status);
      await sleep(475);
      const click = await poll(() => watch('click', stock), Math.min(deadline, Date.now() + 4500), 'waiting');
      if (click.status === 'present') continue;
      if (click.status === 'timeout') {
        result.unmatched++;
        continue;
      }
      if (click.status !== 'clicked') return stop(click.status);
      const before = new Set(click.before);
      const confirmed = await poll(async () => {
        const current = await watch('confirm', stock);
        if (current.status !== 'ready') return current;
        const difference = current.isins.filter(isin => !before.has(isin));
        if (difference.some(isin => isin !== stock.isin)) return { status: 'unexpected-watchlist-change' };
        return { status: difference.includes(stock.isin) ? 'confirmed' : 'waiting' };
      }, Math.min(deadline, Date.now() + 5000), 'waiting');
      if (confirmed.status !== 'confirmed') return stop(confirmed.status === 'timeout' ? 'addition-unconfirmed' : confirmed.status);
      result.added++;
      await sleep(275);
    }
    return await finish(result.unmatched ? 'partial' : 'synced');
  } finally { await watch('release').catch(() => {}); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  try {
    const { values } = parseArgs({ options: { apply: { type: 'boolean' }, help: { type: 'boolean' } } });
    if (values.help) console.log('Usage: node scripts/sync-eulerpool-watchlist.mjs [--apply]\nKeep the signed-in Floyd, Eulerpool Dashboard and Eulerpool Watchlist tabs open in Chrome.\nWithout --apply, only report watchlist and Shopping coverage.');
    else {
      const result = await sync(values.apply === true);
      console.log(JSON.stringify(result));
      if (values.apply && (result.status !== 'synced' || result.unidentified > 0
        || (result.shopping?.eligible > 0 && result.shopping.status !== 'updated'))) process.exitCode = 1;
    }
  } catch (error) {
    console.log(JSON.stringify({ status: 'skipped', reason: error?.message === 'chrome-bridge-unavailable' ? error.message : 'sync-unavailable' }));
    process.exitCode = 1;
  }
}
