const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
const start = html.indexOf('    async function removeFutureStock(');
const end = html.indexOf('\n    function renderFutureCatalogSearch()', start);
assert.ok(start >= 0 && end > start);
const removal = html.slice(start, end);
const customId = 'depot-11111111-1234-4567-89ab-0123456789ab';

function fixture(portfolioId, privateProject = true) {
  const projectId = privateProject ? 'floyd' : 'open';
  const position = { ticker: 'AAPL', name: 'Apple', cluster: 'Hardware' };
  const scenario = () => ({ removed: {}, excluded: {}, shares: { AAPL: 8 }, weights: { AAPL: 100 } });
  const state = { projectReady: true, portfolio: portfolioId, cluster: 'Hardware' };
  const futureStudio = { settings: { tech: scenario(), value: scenario(), [customId]: scenario() } };
  const settings = futureStudio.settings[portfolioId];
  const saved = [], browserWrites = [], renders = [];
  const announcer = {};
  let resolveSave, rejectSave;
  const persistence = new Promise((resolve, reject) => { resolveSave = resolve; rejectSave = reject; });
  const workspace = {
    id: projectId, private: privateProject, unlocked: true,
    save(next) { saved.push(structuredClone(next)); return true; },
    flush() { return persistence; }
  };
  function snapshot() {
    const { tech, value, [customId]: custom } = futureStudio.settings;
    return structuredClone({ tech, value, customDepots: [{ id: customId, settings: custom }] });
  }
  const vmGlobals = {
    window: { ProjectWorkspaces: workspace }, state, futureStudio, FUTURE_STORAGE: 'open-settings',
    localStorage: { setItem(key, body) { assert.equal(key, 'open-settings'); browserWrites.push(JSON.parse(body)); } },
    projectDepotIds: () => ['tech', 'value', customId],
    futureSettings: id => futureStudio.settings[id],
    futureScenarioStocks: ({ removed }) => removed.AAPL ? [] : [position],
    projectSettingsSnapshot: snapshot,
    renderFilters: () => renders.push('filters'), render: () => renders.push('view'),
    $: id => { assert.equal(id, 'announcer'); return announcer; }
  };
  const remove = vm.runInNewContext(`(${removal})`, vmGlobals);
  return {
    state, futureStudio, settings, saved, browserWrites, renders, workspace, announcer, snapshot, resolveSave, rejectSave,
    remove: () => remove('AAPL', { projectId, portfolioId, isCurrent: () => true })
  };
}

(async () => {
  for (const portfolioId of ['tech', customId]) {
    const test = fixture(portfolioId);
    const before = test.snapshot();
    const pending = test.remove();
    assert.deepEqual(test.snapshot(), before, 'active holding remains visible until the save succeeds');
    const persisted = portfolioId === 'tech' ? test.saved[0].tech : test.saved[0].customDepots[0].settings;
    assert.deepEqual(persisted, { removed: { AAPL: true }, excluded: { AAPL: true }, shares: { AAPL: 8 }, weights: { AAPL: 100 } });
    assert.deepEqual(test.saved[0].value, before.value, 'same ticker in another depot survives');
    test.resolveSave();
    assert.equal(await pending, true);
    assert.deepEqual(test.settings, persisted);
    assert.equal(test.state.cluster, 'Alle');
    assert.deepEqual(test.renders, ['filters', 'view']);
    assert.match(test.announcer.textContent, /Apple removed/);
  }

  const failure = fixture('tech');
  const before = failure.snapshot();
  const failed = failure.remove();
  failure.rejectSave(Error('conflict'));
  await assert.rejects(failed, /conflict/);
  assert.deepEqual(failure.snapshot(), before, 'failed private save keeps the card available');
  assert.deepEqual(failure.saved[1], before, 'failed removal is taken out of the save queue');
  assert.deepEqual(failure.renders, []);

  const switched = fixture('tech');
  const old = switched.remove();
  switched.workspace.id = 'ts';
  switched.futureStudio.settings = structuredClone(switched.futureStudio.settings);
  switched.resolveSave();
  assert.equal(await old, false);
  assert.deepEqual(switched.futureStudio.settings.tech.removed, {});
  assert.deepEqual(switched.renders, []);

  const local = fixture('tech', false);
  assert.equal(await local.remove(), true);
  assert.deepEqual(local.browserWrites[0].tech.removed, { AAPL: true });
  assert.deepEqual(local.saved, [], 'public workspace changes are browser-local');
  console.log('PASS active and custom stock removal, private staging and rollback, stale project guards, public persistence.');
})().catch(error=>{console.error(error);process.exit(1);});
