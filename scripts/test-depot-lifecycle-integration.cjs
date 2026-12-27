const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Execute actual index.html lifecycle functions, with only rendering/storage
// transports replaced. No browser, HTTP, Cloudflare or private state is used.
const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
function declaration(name) {
  const begin = new RegExp('^    (?:async )?function ' + name + '\\(', 'm').exec(html);
  assert.ok(begin, 'actual lifecycle declaration: ' + name);
  const remainder = html.slice(begin.index + begin[0].length);
  const boundary = /\n    (?:(?:async )?function |(?:const|let) [A-Za-z_$])/.exec(remainder);
  assert.ok(boundary, 'stable declaration boundary: ' + name);
  return html.slice(begin.index, begin.index + begin[0].length + boundary.index);
}
function constant(name) {
  const match = html.match(new RegExp('^    const ' + name + ' = [^\\n]+', 'm'));
  assert.ok(match, 'actual lifecycle constant: ' + name);
  return match[0];
}
const functions = [
  'projectDepotIds', 'futureRetirementDepotId', 'futureIsRetirementDepot', 'basePortfolio', 'futureModelsDividends', 'futureDefaults', 'futureSettings',
  'projectDepotTrees', 'projectSettingsSnapshot', 'saveFutureSettings', 'setFutureHorizon',
  'loadFutureSettings', 'resetProjectView', 'depotActionContext',
  'commitDepotChange', 'renameProjectDepot', 'dropProjectDepot'
];
const customId = 'depot-11111111-1234-4567-89ab-0123456789ab';
const otherId = 'depot-22222222-1234-4567-89ab-0123456789ab';
const scenario = overrides => ({
  schemaVersion: 2, allocationMode: 'shares', initial: 5000, monthly: 100,
  source: 'manual', manual: 7, years: 15, extend: true, reinvest: true,
  includeInOverview: true, includeEtfCosts: false, excluded: {}, removed: {}, weights: {},
  shares: {}, returnOverrides: {}, extraTickers: [], migrated: true, ...overrides
});
const saved = {
  tech: scenario({ shares: { MSFT: 11 }, weights: { MSFT: 100 }, returnOverrides: { MSFT: 12 }, includeInOverview: false }),
  value: scenario({ shares: { 'ALV.DE': 22 }, weights: { 'ALV.DE': 100 }, returnOverrides: { 'ALV.DE': 9 }, dividendReturnBasis: 'price' }),
  customDepots: [
    { id: customId, name: 'Private Custom Growth', dividends: false,
      settings: scenario({ initial: 0, shares: { AAPL: 3 }, extraTickers: ['AAPL'], returnOverrides: { AAPL: 13 } }) },
    { id: otherId, name: 'Private Custom Income', dividends: true,
      settings: scenario({ initial: 0, shares: { 'TTE.PA': 4 }, extraTickers: ['TTE.PA'], reinvest: false, dividendReturnBasis: 'price' }) }
  ],
  depotMeta: { tech: { name: 'Private Growth' }, value: { name: 'Private Income', deleted: false } },
  overview: { years: 15 }
};
const marketData = { portfolios: [
  { id: 'tech', name: 'Tech Stonks', cluster_order: ['Big Tech'], stocks: [{ ticker: 'MSFT', name: 'Microsoft' }] },
  { id: 'value', name: 'Value Stonks', cluster_order: ['Insurance'], stocks: [{ ticker: 'ALV.DE', name: 'Allianz' }] },
  { id: 'classic', name: 'A24', cluster_order: [], stocks: [] }
] };
const clone = value => JSON.parse(JSON.stringify(value));
const nodes = new Map(), renders = [], saves = [], localWrites = [], resetCalls = [];
let epoch = 1, gate = null, saveAccepted = true;
const $ = id => {
  if (!nodes.has(id)) nodes.set(id, { id, value: 'private draft', textContent: '', hidden: false, dataset: {},
    replaceChildren() { this.cleared = true; }, close() { this.closed = true; }, remove() { this.removed = true; } });
  return nodes.get(id);
};
const storage = new Map();
const workspace = { id: 'floyd', private: true, unlocked: true,
  save(settings) { saves.push({ project: this.id, settings: clone(settings) }); return saveAccepted; },
  flush() { return gate ? gate.promise : Promise.resolve(); }
};
const context = vm.createContext({
  structuredClone, console, URL, fixture: clone(marketData), supplied: clone(saved),
  window: { ProjectWorkspaces: workspace,
    DepotActions: { reset: () => resetCalls.push('actions') }, CustomDepots: { reset: () => resetCalls.push('custom') },
    StockRequests: { reset: () => {} }, ProjectRemoval: { reset: () => {} }, ProjectImport: { reset: () => {} } },
  document: { querySelectorAll(selector) {
    if (selector === '[data-custom-depot]') return [$('custom-tab')];
    if (selector.startsWith('dialog[open]')) return [$('custom-dialog')];
    return [];
  } }, $, localStorage: { getItem: key => storage.get(key) ?? null,
    setItem(key, value) { storage.set(key, value); localWrites.push({ key, value }); } },
  syncStudioView() { renders.push('studio'); }, syncProjectPanels() { renders.push('panels'); },
  renderFilters() { renders.push('filters'); }, render() { renders.push('render'); }
});
vm.runInContext(`
const state={data:fixture,projectReady:true,portfolio:'tech',view:'future',overview:false,cluster:'Alle',search:'',selected:null,chart:null};
const returnsSort={};const overviewState={charts:[],request:0,holdingsYears:new Map()};
${['futureStudio', 'FUTURE_STORAGE', 'futureNumber'].map(constant).join('\n')}
${functions.map(declaration).join('\n')}
`, context);
const run = source => vm.runInContext(source, context);
const json = source => JSON.parse(run('JSON.stringify(' + source + ')'));
let checks = 0;
const eq = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };
const rejects = async (promise, pattern) => { await assert.rejects(promise, pattern); checks++; };
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function job() {
  const projectId = workspace.id, token = epoch;
  return { projectId, isCurrent: () => token === epoch && workspace.id === projectId && workspace.private && workspace.unlocked };
}
function activate(id, settings) {
  epoch++; run('resetProjectView()');
  workspace.id = id; workspace.private = id !== 'open'; workspace.unlocked = true;
  context.incoming = settings === undefined ? undefined : clone(settings);
  run(settings === undefined ? 'loadFutureSettings()' : 'loadFutureSettings(incoming)');
  run('state.projectReady=true;state.portfolio=projectDepotIds()[0]||"tech";state.overview=false;state.view="future"');
}

(async () => {
  const beforePublic = json('state.data');
  const legacySaved = clone(saved);
  legacySaved.value.dividendReturnBasis = 'total';
  legacySaved.customDepots[1].settings.dividendReturnBasis = 'total';
  activate('floyd', legacySaved);
  eq(json('projectSettingsSnapshot()'), saved, 'legacy dividend depots migrate only the basis marker and preserve saved inputs');
  activate('floyd', saved);
  eq(json('projectSettingsSnapshot()'), saved, 'metadata and every scenario round-trip unchanged');
  eq(run('basePortfolio("tech").name'), 'Private Growth');
  eq(run('basePortfolio("value").name'), 'Private Income');
  eq(run('depotActionContext().projectId'), 'floyd');
  eq(run('depotActionContext().ready'), true);
  const detached = json('projectSettingsSnapshot()');
  run('futureStudio.depotMeta.tech.name="Changed local name"');
  eq(detached.depotMeta.tech.name, 'Private Growth', 'snapshot metadata is detached');
  activate('floyd', saved);

  const bothDeleted = clone(saved);
  bothDeleted.depotMeta.tech.deleted = true; bothDeleted.depotMeta.value.deleted = true;
  bothDeleted.customDepots = [];
  activate('floyd', bothDeleted);
  eq(json('projectDepotIds()'), [], 'both built-ins may be deleted without inventing a depot');
  eq(json('projectSettingsSnapshot().depotMeta'), bothDeleted.depotMeta);
  eq(json('projectSettingsSnapshot().tech'), bothDeleted.tech, 'deleted Tech inputs survive a device reload');
  eq(json('projectSettingsSnapshot().value'), bothDeleted.value, 'deleted Value inputs survive a device reload');
  eq(json('depotActionContext().depots').map(depot => depot.name), ['Private Growth', 'Private Income'], 'deleted labels remain reserved for uniqueness');
  activate('floyd', saved);

  let before = json('projectSettingsSnapshot()');
  let saveCount = saves.length, renderCount = renders.length;
  gate = deferred(); context.actionJob = job();
  let pending = run(`renameProjectDepot('${customId}','Renamed Custom',actionJob)`);
  eq(saves.length, saveCount + 1, 'rename submits its snapshot before awaiting persistence');
  eq(saves.at(-1).project, 'floyd');
  eq(saves.at(-1).settings.customDepots[0].name, 'Renamed Custom');
  eq(json('projectSettingsSnapshot()'), before, 'pending rename leaves visible state untouched');
  eq(renders.length, renderCount, 'pending rename does not render optimistic state');
  gate.resolve(); await pending; gate = null;
  eq(run(`basePortfolio('${customId}').name`), 'Renamed Custom');
  eq(json(`futureSettings('${customId}').shares`), before.customDepots[0].settings.shares);
  eq(json('projectSettingsSnapshot().depotMeta'), before.depotMeta);
  eq(renders.length > renderCount, true);

  context.actionJob = job();
  await run('renameProjectDepot("tech","Renamed Builtin",actionJob)');
  eq(run('basePortfolio("tech").name'), 'Renamed Builtin');
  eq(json('futureSettings("tech").shares'), saved.tech.shares);
  eq(run('state.data.portfolios[0].name'), 'Tech Stonks', 'renaming never alters public feed names');

  before = json('projectSettingsSnapshot()'); saveCount = saves.length; renderCount = renders.length;
  gate = deferred(); context.actionJob = job();
  pending = run(`dropProjectDepot('${customId}',actionJob)`);
  eq(saves.at(-1).settings.customDepots.some(depot => depot.id === customId), false, 'deletion submits collection without custom depot');
  eq(json('projectSettingsSnapshot()'), before, 'pending deletion leaves scenario intact');
  gate.reject(new Error('simulated write failure'));
  await rejects(pending, /simulated write failure/); gate = null;
  eq(json('projectSettingsSnapshot()'), before, 'failed delete does not mutate active state');
  eq(saves.length, saveCount + 2, 'failed delete queues prior snapshot for recovery');
  eq(saves.at(-1).settings, before);
  eq(renders.length, renderCount);

  saveCount = saves.length; saveAccepted = false; context.actionJob = job();
  await rejects(run('renameProjectDepot("value","Rejected Builtin",actionJob)'), /Please try again/);
  saveAccepted = true;
  eq(json('projectSettingsSnapshot()'), before, 'save rejection never applies renamed metadata');
  eq(saves.length, saveCount + 2);
  eq(saves.at(-1).settings, before);

  context.actionJob = job();
  await run(`dropProjectDepot('${customId}',actionJob)`);
  eq(run(`projectDepotIds().includes('${customId}')`), false);
  eq(run(`Object.prototype.hasOwnProperty.call(futureStudio.settings,'${customId}')`), false, 'successful custom delete clears cached scenario');
  eq(json('futureSettings("tech").shares'), saved.tech.shares);
  eq(run(`projectDepotIds().includes('${otherId}')`), true, 'other custom depot remains intact');

  context.actionJob = job();
  await run('dropProjectDepot("value",actionJob)');
  eq(run('projectDepotIds().includes("value")'), false);
  eq(run('futureStudio.depotMeta.value.deleted'), true);
  eq(json('projectSettingsSnapshot().value'), before.value, 'built-in delete retains dormant input data');
  context.actionJob = job();
  await run('renameProjectDepot("tech","Growth after delete",actionJob)');
  eq(json('projectSettingsSnapshot().value'), before.value, 'later rename still retains deleted builtin inputs');

  // Delete the selected final visible depot. The successful commit must lead
  // to Overview, rather than render a deleted depot's stale cards.
  const lone = clone(saved); lone.customDepots = []; lone.depotMeta.value.deleted = true;
  activate('floyd', lone); run('state.portfolio="tech";state.overview=false');
  context.actionJob = job(); await run('dropProjectDepot("tech",actionJob)');
  eq(json('projectDepotIds()'), []);
  eq(run('state.overview'), true);
  eq(run('state.view'), 'future');
  eq(run('depotActionContext().portfolioId'), 'overview');

  activate('floyd', saved); before = json('projectSettingsSnapshot()'); saveCount = saves.length;
  context.actionJob = job(); epoch++;
  await rejects(run('renameProjectDepot("tech","Stale",actionJob)'), /Sign in again/);
  eq(saves.length, saveCount, 'already-stale action does not save');
  eq(json('projectSettingsSnapshot()'), before);
  context.actionJob = { projectId: 'ts', isCurrent: () => true };
  await rejects(run('dropProjectDepot("tech",actionJob)'), /Sign in again/);
  eq(saves.length, saveCount, 'wrong project identity never saves');

  const tsSaved = { tech: scenario({ shares: { TS_ONLY: 77 } }), value: scenario({ shares: { TS_VALUE: 88 } }),
    customDepots: [], depotMeta: { tech: { name: 'TS Growth' } }, overview: { years: 10 } };
  for (const rejectWrite of [false, true]) {
    activate('floyd', saved); gate = deferred(); context.actionJob = job(); saveCount = saves.length;
    pending = run(`renameProjectDepot('${customId}','Delayed Floyd rename',actionJob)`);
    eq(saves.at(-1).project, 'floyd');
    activate('ts', tsSaved);
    const expectedTs = json('projectSettingsSnapshot()'); renderCount = renders.length;
    if (rejectWrite) gate.reject(new Error('late failed write')); else gate.resolve();
    if (rejectWrite) await rejects(pending, /late failed write/); else await pending;
    gate = null;
    eq(json('projectSettingsSnapshot()'), expectedTs, 'late old-project response cannot overwrite TS');
    eq(saves.length, saveCount + 1, 'stale failure never queues Floyd rollback into TS');
    eq(renders.length, renderCount);
    eq(json('projectSettingsSnapshot().customDepots'), []);
    eq(run('basePortfolio("tech").name'), 'TS Growth');
  }

  const retirement = clone(saved);
  retirement.customDepots[0].name = ' ＨＰ   State ';
  retirement.customDepots[1].name = 'HP state Test';
  saveCount = saves.length;
  activate('floyd', retirement);
  eq(run(`futureIsRetirementDepot('${customId}')`), true, 'recognizes the existing normalized name');
  eq(run(`futureIsRetirementDepot('${otherId}')`), false, 'requires an exact depot name');
  eq(saves.length, saveCount, 'classification does not save on load');
  eq(json('projectSettingsSnapshot().customDepots[0]'), { ...retirement.customDepots[0], name: 'HP State', retirement: true }, 'snapshot adds metadata without changing scenario inputs');
  context.actionJob = job();
  await run(`renameProjectDepot('${customId}','Retirement Plan',actionJob)`);
  eq(run(`futureIsRetirementDepot('${customId}')`), true, 'renaming keeps the same classified ID');
  eq(saves.at(-1).settings.customDepots[0].retirement, true);
  eq(saves.at(-1).settings.customDepots[0].settings, retirement.customDepots[0].settings);
  const afterRetirementRename = json('projectSettingsSnapshot()');
  activate('ts', afterRetirementRename);
  eq(run(`futureIsRetirementDepot('${customId}')`), false, 'TS does not activate even an explicit saved marker');
  activate('floyd', afterRetirementRename);
  workspace.unlocked = false;
  eq(run(`futureIsRetirementDepot('${customId}')`), false, 'locked Floyd does not activate the marker');
  workspace.unlocked = true;
  const builtinRetirement = clone(saved);
  builtinRetirement.depotMeta.tech.name = 'HP state';
  activate('floyd', builtinRetirement);
  eq(run('futureIsRetirementDepot("tech")'), true, 'also recognizes an existing renamed built-in');
  eq(json('projectSettingsSnapshot().depotMeta.tech'), { name: 'HP state', retirement: true });
  context.actionJob = job();
  await run('renameProjectDepot("tech","My State Plan",actionJob)');
  eq(run('futureIsRetirementDepot("tech")'), true, 'built-in classification survives a rename');
  eq(saves.at(-1).settings.tech, builtinRetirement.tech);

  activate('floyd', saved); run('resetProjectView()');
  eq(json('futureStudio.depotMeta'), {});
  eq(json('futureStudio.customDepots'), []);
  eq(json('futureStudio.settings'), {});
  eq(resetCalls.includes('actions'), true, 'project lock resets lifecycle dialogs');
  activate('open');
  eq(json('projectDepotIds()'), ['tech', 'value']);
  eq(run('basePortfolio("tech").name'), 'Tech Stonks');
  eq(run('basePortfolio("value").name'), 'Value Stonks');
  eq(json('projectSettingsSnapshot().customDepots'), []);
  eq(run('Object.prototype.hasOwnProperty.call(projectSettingsSnapshot(),"depotMeta")'), false);
  eq(run('depotActionContext().ready'), false);
  eq(run('depotActionContext().private'), false);
  const privateSaveCount = saves.length;
  context.actionJob = job();
  await rejects(run('dropProjectDepot("tech",actionJob)'), /Sign in again/);
  eq(saves.length, privateSaveCount, 'Open cannot write private deletion state');
  eq(localWrites.length, 0, 'private rename/delete never enters Open local storage');
  eq(json('state.data'), beforePublic, 'public market data unchanged by all lifecycle actions');

  context.window.DepotTrees = require('../client/depot-trees.js');
  activate('floyd', saved);
  const defaultTrees = json('projectSettingsSnapshot().depotTrees');
  eq(new Set(Object.values(defaultTrees)).size, 4, 'initial selection distributes distinct trees across the first depots');
  activate('floyd', saved);
  eq(json('projectSettingsSnapshot().depotTrees'), defaultTrees, 'initial trees are stable across reloads');
  context.actionJob = job();
  await run(`renameProjectDepot('${customId}','Private Custom Growth',actionJob,'scots-pine')`);
  const customTreeSnapshot = json('projectSettingsSnapshot()');
  eq(customTreeSnapshot.depotTrees, {...defaultTrees, [customId]:'scots-pine'}, 'only the edited depot changes tree');
  eq(customTreeSnapshot.customDepots, saved.customDepots, 'changing the tree preserves the name and scenario');
  activate('floyd', customTreeSnapshot);
  eq(run(`depotActionContext().depots.find(depot=>depot.id==='${customId}').tree`), 'scots-pine', 'saved tree reaches the dialog after reload');
  context.actionJob = job();
  await run(`dropProjectDepot('${customId}',actionJob)`);
  eq(Object.hasOwn(saves.at(-1).settings.depotTrees, customId), false, 'deletion removes the tree assignment');
  activate('ts', tsSaved);
  eq(Object.hasOwn(json('projectSettingsSnapshot().depotTrees'), customId), false, 'assignments stay scoped to the current project');
  console.log('PASS', checks, 'actual depot metadata round-trips, rename/delete persistence, failure recovery and stale-project isolation checks');
})().catch(error => { console.error(error); process.exit(1); });
