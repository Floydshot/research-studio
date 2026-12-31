(function () {
  'use strict';

  const PROJECTS = new Set(['open', 'floyd', 'ts']);
  const lastMemberKey = 'treehouse-last-member-project';
  const sessionEnded = 'Your session has ended. Please sign in again.';
  const $ = id => document.getElementById(id);
  const fieldError = (id, message) => window.ResearchStudioAppearance?.setFieldError?.($(id), message);
  let config = null, project = 'open', unlocked = false, revision = null;
  let phase = 'idle', epoch = 0, selection = 0, controller = null;
  let timer = null, pending = null, writing = null, savedJson = null;
  let dialogProject = null, submitting = false, initialized = false, loggingOut = false;
  let sessionDeadline = null, expiryTimer = null, sessionCheck = null;
  const loginRequired = new Set();

  function workspaceError(code) {
    const error = new Error('Could not complete the project action.');
    error.code = code;
    return error;
  }
  function isPrivate(id = project) { return id === 'floyd' || id === 'ts'; }
  function isCurrent(token, id) { return token === epoch && id === project; }
  function clearTimer() { if (timer !== null) clearTimeout(timer); timer = null; }
  function discardQueue() { clearTimer(); pending = null; savedJson = null; }
  function abortRead() { if (controller) controller.abort(); controller = null; }
  function clearSessionExpiry() {
    clearTimeout(expiryTimer);
    expiryTimer = sessionDeadline = null;
  }
  function deadlineFor(session, id) {
    if (session?.authenticated !== true || session.project !== id || !Number.isSafeInteger(session.expiresAt)) {
      throw workspaceError('session');
    }
    const now = Number.isFinite(session.serverTime) ? session.serverTime : Date.now();
    return performance.now() + Math.max(0,session.expiresAt-now);
  }
  function scheduleSessionExpiry(deadline) {
    clearSessionExpiry();
    sessionDeadline = deadline;
    const token = epoch, id = project;
    expiryTimer = setTimeout(() => {
      if (isCurrent(token,id) && unlocked) lockWorkspace(sessionEnded).catch(() => {});
    },Math.max(0,deadline-performance.now()));
  }
  function clearPassword() {
    const input = $('project-login-password');
    if (input) input.value = '';
  }
  function clearLoginFields() {
    clearPassword();
    fieldError('project-login-username');
    fieldError('project-login-password');
  }
  function setLoginError(message) {
    $('project-login-error').textContent = message || '';
    $('project-login-error').hidden = !message;
  }
  function hideLogin() {
    dialogProject = null;
    clearLoginFields(); setLoginError('');
    $('project-login-username').value = '';
    const dialog = $('project-login-dialog');
    if (dialog.open) dialog.close();
  }
  function updateIdentity() {
    $('project-cloud-controls').hidden = true;
    $('project-logout').hidden = true;
    $('project-logout').disabled = loggingOut;
  }
  function setPhase(value) {
    phase = value;
    const labels = { idle: '', loading: 'Opening …', locked: 'Locked', saved: 'Saved', saving: 'Saving …', dirty: 'Unsaved', unsaved: 'Unsaved', conflict: 'Unsaved' };
    $('project-sync-status').textContent = labels[value] || 'Unsaved';
    $('project-sync-status').dataset.status = value;
    const conflict = value === 'conflict', failed = value === 'unsaved';
    const banner = $('project-sync-banner');
    banner.hidden = !isPrivate() || !unlocked || !(conflict || failed);
    $('project-sync-message').textContent = conflict
      ? 'Changed elsewhere. Reloading discards your unsaved changes.'
      : failed ? 'Could not save changes.' : '';
    $('project-sync-reload').hidden = !conflict;
    $('project-sync-retry').hidden = !failed;
    updateIdentity();
  }
  async function request(id, route, options = {}) {
    const headers = { Accept: 'application/json', ...options.headers };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch('/api/projects/' + id + '/' + route, {
      ...options, headers, credentials: 'same-origin', mode: 'same-origin',
      cache: 'no-store', redirect: 'error', referrerPolicy: 'same-origin'
    });
  }
  async function json(response) {
    try { return await response.json(); }
    catch (_) { throw workspaceError('response'); }
  }
  function validState(value, id) {
    return value && value.project === id && Number.isSafeInteger(value.revision) && value.revision >= 0
      && value.settings && typeof value.settings === 'object' && !Array.isArray(value.settings)
      && ['tech', 'value'].every(key => value.settings[key] && typeof value.settings[key] === 'object' && !Array.isArray(value.settings[key]));
  }
  function copySettings(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw workspaceError('settings');
    return JSON.parse(JSON.stringify(value));
  }
  async function lockWorkspace(message) {
    const id = project;
    ++epoch; ++selection; abortRead(); discardQueue(); clearSessionExpiry(); revision = null; unlocked = false;
    setPhase('locked');
    await config.onLock(id);
    if (project !== id || unlocked) return;
    if (id === 'open') location.replace('./?login=1');
    else showLogin(id, message || 'Please sign in again.');
  }
  async function authenticatedRequest(id, route, options) {
    if (id !== project || !unlocked) throw workspaceError('unauthorized');
    const token = epoch;
    const response = await request(id, route, options);
    if (response.status === 401 && isCurrent(token, id) && unlocked) {
      await lockWorkspace(sessionEnded);
    }
    return response;
  }
  async function activatePrivate(id, token, signal, deadline = sessionDeadline) {
    const response = await request(id, 'state', { signal });
    if (!isCurrent(token, id)) return false;
    if (response.status === 401) { await lockWorkspace('Please sign in again.'); return false; }
    if (!response.ok) throw workspaceError('load');
    const data = await json(response);
    if (!isCurrent(token, id)) return false;
    if (!validState(data, id)) throw workspaceError('response');
    if (performance.now() >= deadline) { await lockWorkspace(sessionEnded); return false; }
    const settings = copySettings(data.settings);
    revision = data.revision; savedJson = JSON.stringify(settings);
    unlocked = true;
    try { await config.onActivate(id, settings); }
    catch (error) { if (isCurrent(token, id)) { unlocked = false; await config.onLock(id); } throw error; }
    if (!isCurrent(token, id)) return false;
    if (performance.now() >= deadline) { await lockWorkspace(sessionEnded); return false; }
    unlocked = true; hideLogin(); setPhase('saved');
    scheduleSessionExpiry(deadline);
    try { sessionStorage.setItem(lastMemberKey,id); } catch { /* Session checks do not depend on storage. */ }
    return true;
  }
  function showLogin(id, message = '') {
    if (!isPrivate(id) || project !== id || unlocked) return;
    dialogProject = id; clearLoginFields(); setLoginError(message);
    $('project-login-submit').disabled = false;
    $('project-login-submit').textContent = 'Open';
    const dialog = $('project-login-dialog');
    if (!dialog.open) dialog.showModal();
    if (window.matchMedia('(pointer: fine)').matches) $('project-login-username').focus();
  }
  async function select(id) {
    if (!PROJECTS.has(id)) throw workspaceError('project');
    if (loggingOut) return false;
    if (id === project && unlocked) return true;
    const ticket = ++selection;
    if (isPrivate() && unlocked) {
      try { await flush(); }
      catch (_) { return false; }
    }
    if (ticket !== selection) return false;
    const token = ++epoch;
    abortRead(); discardQueue(); clearSessionExpiry(); hideLogin();
    project = id; unlocked = false; revision = null;
    setPhase('loading');
    await config.onLock(id);
    if (!isCurrent(token, id)) return false;
    if (loginRequired.has(id)) { setPhase('locked'); showLogin(id); return false; }
    controller = new AbortController();
    try {
      const response = await request(id, 'session', { signal: controller.signal });
      if (!isCurrent(token, id)) return false;
      if (response.status === 401) { await lockWorkspace(); return false; }
      if (!response.ok) throw workspaceError('session');
      const session = await json(response);
      if (!isCurrent(token, id)) return false;
      const deadline = deadlineFor(session,id);
      if (id !== 'open') return await activatePrivate(id, token, controller.signal, deadline);
      if (performance.now() >= deadline) { await lockWorkspace(sessionEnded); return false; }
      unlocked = true;
      try { await config.onActivate(id, null); }
      catch (error) {
        if (isCurrent(token, id)) unlocked = false;
        throw error;
      }
      if (!isCurrent(token, id)) return false;
      if (performance.now() >= deadline) { await lockWorkspace(sessionEnded); return false; }
      setPhase('idle');
      scheduleSessionExpiry(deadline);
      try { sessionStorage.setItem(lastMemberKey,id); } catch { /* The cookie carries the session. */ }
      return true;
    } catch (error) {
      if (isCurrent(token, id) && error.name !== 'AbortError') {
        await lockWorkspace('Could not connect. Please try again.');
      }
      return false;
    }
  }
  async function login(event) {
    event.preventDefault();
    if (submitting || !dialogProject || !isPrivate() || unlocked) return;
    const id = dialogProject, token = epoch;
    const username = $('project-login-username').value.trim();
    let password = $('project-login-password').value;
    setLoginError('');
    if (!username) { fieldError('project-login-username', 'Enter your name'); return; }
    clearPassword();
    if (!password) { fieldError('project-login-password', 'Enter your password'); return; }
    submitting = true;
    $('project-login-submit').disabled = true;
    $('project-login-submit').textContent = 'Opening …';
    setPhase('loading'); abortRead(); controller = new AbortController();
    try {
      const body = JSON.stringify({ username, password }); password = '';
      const response = await request(id, 'login', { method: 'POST', body, signal: controller.signal });
      if (!isCurrent(token, id)) return;
      if (!response.ok) {
        setPhase('locked');
        if (response.status === 400 || response.status === 401) fieldError('project-login-password', 'Name or password is incorrect');
        else setLoginError(response.status === 429 ? 'Too many attempts. Please try again later.' : 'Could not sign in. Please try again.');
        return;
      }
      const session = await json(response);
      if (!isCurrent(token, id)) return;
      if (await activatePrivate(id, token, controller.signal, deadlineFor(session,id))) loginRequired.delete(id);
    } catch (error) {
      if (isCurrent(token, id) && error.name !== 'AbortError') {
        setPhase('locked'); setLoginError('Could not sign in. Please try again.');
      }
    } finally {
      password = ''; clearPassword(); submitting = false;
      if (isCurrent(token, id)) { $('project-login-submit').disabled = false; $('project-login-submit').textContent = 'Open'; }
    }
  }
  function save(settings) {
    if (!initialized || !isPrivate() || !unlocked) return false;
    let serialized;
    try { serialized = JSON.stringify(copySettings(settings === undefined ? config.getSettings() : settings)); }
    catch (_) { setPhase('unsaved'); return false; }
    if (!writing && serialized === savedJson) { pending = null; clearTimer(); if (phase !== 'conflict') setPhase('saved'); return true; }
    pending = { id: project, token: epoch, serialized };
    clearTimer();
    if (phase === 'conflict') return false;
    setPhase(writing ? 'saving' : 'dirty');
    timer = setTimeout(() => { timer = null; drain().catch(() => {}); }, 500);
    return true;
  }
  function drain() {
    if (writing) return writing;
    if (phase === 'conflict') return Promise.reject(workspaceError('conflict'));
    const run = (async () => {
      while (pending && isPrivate() && unlocked) {
        const job = pending; pending = null;
        if (!isCurrent(job.token, job.id)) continue;
        if (job.serialized === savedJson) continue;
        setPhase('saving');
        try {
          const response = await request(job.id, 'state', { method: 'PUT', headers: { 'If-Match': String(revision) }, body: JSON.stringify({ settings: JSON.parse(job.serialized) }) });
          if (!isCurrent(job.token, job.id)) return;
          if (response.status === 401) { await lockWorkspace(sessionEnded); throw workspaceError('unauthorized'); }
          if (response.status === 409) { pending = pending || job; setPhase('conflict'); throw workspaceError('conflict'); }
          if (!response.ok) throw workspaceError('save');
          const data = await json(response);
          if (!isCurrent(job.token, job.id)) return;
          if (!validState(data, job.id) || data.revision <= revision) throw workspaceError('response');
          revision = data.revision; savedJson = job.serialized;
        } catch (error) {
          if (isCurrent(job.token, job.id) && unlocked && phase !== 'conflict') { pending = pending || job; setPhase('unsaved'); }
          throw error;
        }
      }
      if (isPrivate() && unlocked && !pending && phase !== 'conflict') setPhase('saved');
    })();
    writing = run;
    run.finally(() => { if (writing === run) writing = null; }).catch(() => {});
    return run;
  }
  async function flush() {
    clearTimer();
    if (!isPrivate() || !unlocked) return;
    if (phase === 'conflict') throw workspaceError('conflict');
    await drain();
  }
  async function purchaseState(id) {
    if(project!==id || !unlocked) throw workspaceError('unauthorized');
    const token=epoch;
    await flush();
    if(!isCurrent(token,id) || !unlocked) throw workspaceError('unauthorized');
    const expected=revision;
    return {revision:expected, accept(data) {
      if(!isCurrent(token,id) || !unlocked || revision!==expected || !validState(data,id) || data.revision!==expected+1) return false;
      revision=data.revision;
      savedJson=JSON.stringify(copySettings(data.settings));
      setPhase('saved');
      return true;
    }};
  }
  async function reloadState() {
    if (!isPrivate() || !unlocked) return;
    const id = project, token = ++epoch;
    ++selection; abortRead(); discardQueue(); unlocked = false; revision = null;
    setPhase('loading'); await config.onLock(id);
    if (!isCurrent(token, id)) return;
    controller = new AbortController();
    try { await activatePrivate(id, token, controller.signal); }
    catch (error) { if (isCurrent(token, id) && error.name !== 'AbortError') { setPhase('locked'); showLogin(id, 'Could not load the project. Please try again.'); } }
  }
  async function logout() {
    if (!isPrivate() || loggingOut) return;
    const id = project;
    loggingOut = true;
    loginRequired.add('floyd'); loginRequired.add('ts');
    updateIdentity();
    let token = epoch;
    try {
      try { await flush(); } catch (_) { /* Logout still revokes the sessions when a save failed. */ }
      token = ++epoch; ++selection; abortRead(); discardQueue(); clearSessionExpiry(); unlocked = false; revision = null;
      hideLogin(); setPhase('loading'); await config.onLock(id);
      if (!isCurrent(token, id)) return;
      const results = await Promise.allSettled(['floyd', 'ts'].map(target => request(target, 'logout', { method: 'POST', body: '{}' })));
      if (!isCurrent(token, id)) return;
      if (results.some(result => result.status !== 'fulfilled' || (!result.value.ok && result.value.status !== 401))) throw workspaceError('logout');
      try { sessionStorage.removeItem(lastMemberKey); } catch { /* Logout is enforced by the server. */ }
      loggingOut = false;
      location.assign('./');
    } catch (_) {
      if (isCurrent(token, id)) { setPhase('locked'); showLogin(id, 'Could not sign out. The view remains locked.'); }
    } finally {
      loggingOut = false; updateIdentity();
    }
  }
  async function checkVisibleSession() {
    if (!unlocked || document.visibilityState === 'hidden') return;
    if (performance.now() >= sessionDeadline) { await lockWorkspace(sessionEnded); return; }
    if (sessionCheck) return;
    const token = epoch, id = project;
    const check = sessionCheck = request(id,'session',{signal:AbortSignal.timeout?.(4000)});
    try {
      const response = await check;
      if (!isCurrent(token,id) || !unlocked) return;
      if (response.status === 401) { await lockWorkspace(sessionEnded); return; }
      if (!response.ok) return;
      const session = await json(response);
      if (isCurrent(token,id) && unlocked) scheduleSessionExpiry(deadlineFor(session,id));
    } finally { if (sessionCheck === check) sessionCheck = null; }
  }
  function cancelLogin() { hideLogin(); location.assign('./'); }
  async function init(options) {
    if (initialized) return api;
    if (!options || typeof options.getSettings !== 'function' || typeof options.onActivate !== 'function' || typeof options.onLock !== 'function') throw workspaceError('configuration');
    const required = ['project-cloud-controls', 'project-sync-status', 'project-logout', 'project-sync-banner', 'project-sync-message', 'project-sync-reload', 'project-sync-retry', 'project-login-dialog', 'project-login-form', 'project-login-title', 'project-login-username', 'project-login-password', 'project-login-error', 'project-login-submit', 'project-login-cancel'];
    if (required.some(id => !$(id))) throw workspaceError('markup');
    config = options; initialized = true;
    $('project-login-form').addEventListener('submit', login);
    $('project-login-cancel').addEventListener('click', cancelLogin);
    $('project-login-dialog').addEventListener('cancel', event => { event.preventDefault(); cancelLogin(); });
    $('project-login-dialog').addEventListener('close', () => { if ($('project-login-dialog').open) return; clearLoginFields(); if (dialogProject !== null) cancelLogin(); });
    $('project-login-form').addEventListener('input', () => { setLoginError(''); fieldError('project-login-password'); });
    $('project-logout').addEventListener('click', () => logout().catch(() => {}));
    $('project-sync-reload').addEventListener('click', () => reloadState().catch(() => {}));
    $('project-sync-retry').addEventListener('click', () => flush().catch(() => {}));
    document.addEventListener('visibilitychange', () => checkVisibleSession().catch(() => {}));
    window.addEventListener('pageshow', event => { if (event.persisted) checkVisibleSession().catch(() => {}); });
    window.addEventListener('beforeunload', event => { if (isPrivate() && unlocked && (pending || writing || phase === 'conflict' || phase === 'unsaved')) { event.preventDefault(); event.returnValue = ''; } });
    await select(PROJECTS.has(config.initialProject) ? config.initialProject : 'open');
    return api;
  }
  const api = Object.freeze({ init, save, flush, purchaseState, authenticatedRequest, select, logout,
    get id() { return project; }, get private() { return isPrivate(); },
    get unlocked() { return unlocked; }, get status() { return phase; }
  });
  window.ProjectWorkspaces = api;
})();
