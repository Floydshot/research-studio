const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../client/project-workspaces.js'), 'utf8');
const route = 'purchases?depot=tech';
const sessionEnded = 'Your session has ended. Please sign in again.';

async function openWorkspace(onActivate, { initialProject = 'floyd', endpoint = route } = {}) {
  const nodes = new Map(), locks = [];
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, {
      dataset: {}, addEventListener() {}, open: false,
      showModal() { this.open = true; },
      close() { this.open = false; }
    });
    return nodes.get(id);
  };
  const responses = [];
  const window = { addEventListener() {}, matchMedia: () => ({ matches: false }) };
  vm.runInNewContext(source, {
    window, AbortController, sessionStorage: { setItem() {} },
    document: { getElementById: element, addEventListener() {} },
    performance: { now: () => 0 }, setTimeout: () => 1, clearTimeout() {},
    async fetch(url, options) {
      const request = /^\/api\/projects\/(open|floyd|ts)\/(.+)$/.exec(url);
      assert.ok(request, url);
      const [, project, action] = request;
      if (action === 'session') {
        return Response.json({ authenticated: true, project, expiresAt: 10_000, serverTime: 0 });
      }
      if (action === 'state') {
        return Response.json({ project, revision: 1, settings: { tech: {}, value: {} } });
      }
      assert.equal(action, endpoint);
      assert.equal(options.credentials, 'same-origin');
      assert.ok(responses.length, 'A response was queued before the project request');
      return responses.shift();
    }
  });
  const workspace = window.ProjectWorkspaces;
  const respond = status => responses.push(new Response(null, { status }));
  const delayUnauthorized = () => {
    let resolve;
    responses.push(new Promise(done => { resolve = done; }));
    return () => resolve(new Response(null, { status: 401 }));
  };
  await workspace.init({
    initialProject,
    getSettings: () => ({ tech: {}, value: {} }),
    onLock: project => { locks.push(project); },
    onActivate: project => onActivate?.(workspace, project, respond)
  });
  return { workspace, element, locks, respond, delayUnauthorized };
}

test('Purchase sync handles a current 401 and leaves the workspace open for a 503', async () => {
  const { workspace, element, locks, respond } = await openWorkspace();
  assert.equal(workspace.unlocked, true);
  const initialLocks = locks.length;
  respond(503);
  assert.equal((await workspace.authenticatedRequest('floyd', route)).status, 503);
  assert.equal(workspace.unlocked, true);
  assert.equal(locks.length, initialLocks);

  respond(401);
  assert.equal((await workspace.authenticatedRequest('floyd', route)).status, 401);
  assert.equal(workspace.unlocked, false);
  assert.equal(workspace.status, 'locked');
  assert.equal(locks.length, initialLocks + 1);
  assert.equal(element('project-login-dialog').open, true);
  assert.equal(element('project-login-error').textContent, sessionEnded);
});

test('An obsolete purchase response cannot lock another or a reopened workspace', async () => {
  const { workspace, element, locks, delayUnauthorized } = await openWorkspace();
  for (const target of ['ts', 'floyd']) {
    const resolve = delayUnauthorized();
    const request = workspace.authenticatedRequest('floyd', route);
    await workspace.select('ts');
    if (target === 'floyd') await workspace.select('floyd');
    const locksAfterSwitch = locks.length;
    resolve();
    assert.equal((await request).status, 401);
    assert.equal(workspace.id, target);
    assert.equal(workspace.unlocked, true);
    assert.equal(locks.length, locksAfterSwitch);
    assert.equal(element('project-login-dialog').open, false);
    await workspace.select('floyd');
  }
});

test('A 401 during purchase sync in workspace activation does not reopen the expired session', async () => {
  const { workspace, element } = await openWorkspace(async (active, project, respond) => {
    respond(401);
    assert.equal((await active.authenticatedRequest(project, route)).status, 401);
  });
  assert.equal(workspace.unlocked, false);
  assert.equal(workspace.status, 'locked');
  assert.equal(element('project-login-dialog').open, true);
  assert.equal(element('project-login-error').textContent, sessionEnded);
});

test('A direct Research link can use the confirmed demo session during activation', async () => {
  const endpoint = 'deep-research/US0231351067';
  const { workspace } = await openWorkspace(async (active, project, respond) => {
    assert.equal(project, 'open');
    respond(200);
    assert.equal((await active.authenticatedRequest(project, endpoint)).status, 200);
    await assert.rejects(active.authenticatedRequest('ts', endpoint), { code: 'unauthorized' });
  }, { initialProject: 'open', endpoint });
  assert.equal(workspace.unlocked, true);
});
