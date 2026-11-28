(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const PROJECTS = new Set(['open', 'floyd', 'ts']);
  const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
  const RESERVED_NAMES = new Set(['overview', 'a24']);
  let config = null, initialized = false, generation = 0, active = null, saving = false;

  function context() {
    try {
      const value = config?.getContext();
      if (!value || value.ready !== true || !PROJECTS.has(value.projectId) || !Array.isArray(value.depots)) return null;
      if (value.projectId === 'open' ? value.private === true : value.private !== true || value.unlocked !== true) return null;
      return value;
    } catch (_) { return null; }
  }
  function isOutlook(value) { return value && ['future', 'outlook'].includes(value.view); }
  function depot(value, id) {
    if (!value || typeof id !== 'string' || !id || id.length > 80 || FORBIDDEN.has(id)) return null;
    return value.depots.find(item => item && item.id === id && typeof item.name === 'string') || null;
  }
  function sameProject(job) { const value = context(); return !!(value && job && value.projectId === job.projectId); }
  function current(job) { return active === job && job.token === generation && sameProject(job); }
  function available(value) { return value && value.saving !== true; }
  function normalized(value) { return value.normalize('NFKC').trim().replace(/\s+/gu, ' '); }
  function validName(value, view, id) {
    if (typeof value !== 'string' || /[\p{Cc}\p{Cf}\p{Cs}<>]/u.test(value)) return null;
    const name = normalized(value), key = name.toLocaleLowerCase('de-DE');
    if (!name || [...name].length > 48 || RESERVED_NAMES.has(key)) return null;
    if (view.depots.some(item => item && item.id !== id && typeof item.name === 'string' && normalized(item.name).toLocaleLowerCase('de-DE') === key)) return null;
    return name;
  }
  function message(kind, text = '', invalidName = false) {
    const error = $('depot-' + kind + '-error');
    error.textContent = text; error.hidden = !text;
    if (kind !== 'rename') return;
    const input = $('depot-rename-name');
    if (invalidName) { input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', 'depot-rename-error'); }
    else { input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); }
  }
  function busy() {
    if (!initialized) return;
    $('depot-rename-name').disabled = saving;
    $('depot-rename-save').disabled = saving;
    $('depot-rename-cancel').disabled = saving;
    $('depot-drop-yes').disabled = saving;
    $('depot-drop-no').disabled = saving;
    $('drop-depot').disabled = saving || !available(context());
    $('depot-rename-save').textContent = saving && active?.kind === 'rename' ? 'Wird gespeichert …' : 'Speichern';
    $('depot-rename-form').setAttribute('aria-busy', String(saving && active?.kind === 'rename'));
    $('depot-drop-dialog').setAttribute('aria-busy', String(saving && active?.kind === 'drop'));
  }
  function reset() {
    ++generation; active = null; saving = false;
    if (!initialized) return;
    $('depot-rename-name').value = ''; $('depot-drop-name').textContent = '';
    message('rename'); message('drop'); busy();
    for (const kind of ['rename', 'drop']) if ($('depot-' + kind + '-dialog').open) $('depot-' + kind + '-dialog').close();
  }
  function focusAfter(job, changed = false) {
    if (!sameProject(job)) return;
    const selected = document.querySelector('.tabs [role="tab"][aria-selected="true"]');
    const trigger = job.trigger;
    const visible = node => node && node.isConnected !== false && !node.disabled && node.getClientRects().length > 0;
    const target = !changed && visible(trigger) ? trigger : visible(selected) ? selected : $('custom-depot-open');
    if (visible(target)) target.focus();
  }
  function cancel() {
    if (saving) return;
    const job = active; reset(); sync(); focusAfter(job);
  }
  function sync() {
    if (!initialized) return;
    const value = context();
    if (active && (!value || value.projectId !== active.projectId)) reset();
    else if (active && !saving && (!isOutlook(value) || !depot(value, active.id) || active.kind === 'drop' && (value.overview === true || value.portfolioId !== active.id))) reset();
    const show = !!(isOutlook(value) && value.overview !== true && value.portfolioId !== 'overview' && depot(value, value.portfolioId));
    $('future-depot-actions').hidden = !show;
    $('drop-depot').hidden = !show;
    $('drop-depot').disabled = saving || !available(value);
    const target = show && depot(value, value.portfolioId);
    $('drop-depot').setAttribute('aria-label', target ? target.name + ' entfernen' : 'Depot entfernen');
  }
  function jobFor(kind, id, trigger) {
    const value = context();
    if (!initialized || active || saving || !isOutlook(value) || !available(value) || !depot(value, id)) return null;
    return { kind, id, projectId: value.projectId, token: ++generation, trigger: trigger || document.activeElement };
  }
  function rename(id, trigger) {
    const job = jobFor('rename', id, trigger); if (!job) return false;
    active = job; const target = depot(context(), id);
    $('depot-rename-name').value = target.name; message('rename'); busy();
    $('depot-rename-dialog').showModal(); $('depot-rename-name').focus(); $('depot-rename-name').select?.();
    return true;
  }
  function drop() {
    const value = context();
    if (!value || value.overview === true || value.portfolioId === 'overview') return false;
    const job = jobFor('drop', value.portfolioId, $('drop-depot')); if (!job) return false;
    active = job; $('depot-drop-name').textContent = depot(value, job.id).name; message('drop'); busy();
    $('depot-drop-dialog').showModal(); $('depot-drop-no').focus();
    return true;
  }
  async function commit(kind, event) {
    event?.preventDefault();
    const job = active, value = context();
    if (!job || job.kind !== kind || saving) return;
    if (!current(job) || !isOutlook(value) || !available(value) || !depot(value, job.id) || kind === 'drop' && (value.overview === true || value.portfolioId !== job.id)) { reset(); sync(); return; }
    let name;
    if (kind === 'rename') {
      name = validName($('depot-rename-name').value, value, job.id);
      if (!name) { message('rename', 'Bitte Depotnamen anpassen', true); $('depot-rename-name').focus(); return; }
    }
    saving = true; message(kind); busy();
    const scope = Object.freeze({ projectId: job.projectId, portfolioId: job.id, isCurrent: () => current(job) });
    try {
      if (kind === 'rename') await config.onRename(job.id, name, scope);
      else await config.onDrop(job.id, scope);
      if (!current(job)) return;
      reset(); sync(); focusAfter(job, true);
    } catch (error) {
      if (!current(job)) return;
      if (kind === 'rename' && (error?.code === 'name' || error?.code === 'invalid_name')) message('rename', 'Bitte Depotnamen anpassen', true);
      else message(kind, kind === 'rename' ? 'Umbenennen gerade nicht möglich. Bitte erneut versuchen.' : 'Entfernen gerade nicht möglich. Bitte erneut versuchen.');
    } finally {
      if (current(job)) { saving = false; busy(); }
    }
  }
  function button(id, text, type = 'button') {
    const node = document.createElement('button'); node.id = id; node.type = type; node.textContent = text; return node;
  }
  function dialog(kind, titleText) {
    const node = document.createElement('dialog'); node.id = 'depot-' + kind + '-dialog'; node.className = 'depot-action-dialog'; node.setAttribute('aria-labelledby', 'depot-' + kind + '-title');
    const title = document.createElement('h2'); title.id = 'depot-' + kind + '-title'; title.textContent = titleText;
    const error = document.createElement('p'); error.id = 'depot-' + kind + '-error'; error.className = 'depot-action-error'; error.hidden = true; error.setAttribute('role', 'alert');
    const actions = document.createElement('div'); actions.className = 'depot-action-buttons';
    node.addEventListener('cancel', event => { event.preventDefault(); cancel(); });
    node.addEventListener('close', () => { if (!node.open && active?.kind === kind && !saving) cancel(); });
    document.body.append(node);
    return { node, title, error, actions };
  }
  function build() {
    const host = $('future-depot-actions'); if (!host) throw new Error('Depotaktionen fehlen.');
    const style = document.createElement('style'); style.id = 'depot-actions-style';
    style.textContent = '#future-depot-actions{display:flex;justify-content:flex-end;padding-top:20px}#future-depot-actions[hidden],#drop-depot[hidden]{display:none!important}.depot-drop-button{border:0;background:transparent;color:#d3636d;padding:7px 0;font:inherit;font-size:12px;font-weight:400;cursor:pointer}.depot-drop-button:hover{color:#ee7b85}.depot-drop-button:disabled{opacity:.5;cursor:default}.depot-drop-button:focus-visible{outline:2px solid currentColor;outline-offset:4px}.depot-action-dialog{box-sizing:border-box;width:min(350px,calc(100vw - 32px));max-width:100%;padding:22px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--text);font-family:var(--font)}.depot-action-dialog::backdrop{background:#0007}.depot-action-dialog h2{font-size:18px;font-weight:600;letter-spacing:-.25px;margin:0 0 18px}.depot-action-dialog label{display:block;margin-bottom:5px;font-size:11px;color:var(--muted)}.depot-rename-name{box-sizing:border-box;display:block;width:100%;height:38px;padding:0 10px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--text);font:inherit;font-size:14px}.depot-rename-name[aria-invalid=true]{border-color:#d3636d;outline-color:#d3636d}.depot-action-error{color:#d3636d;font-size:11px;margin:12px 0 0}.depot-action-buttons{display:flex;justify-content:flex-end;gap:8px;margin-top:22px}.depot-action-buttons button{min-height:33px;padding:5px 13px;border:1px solid var(--line);border-radius:6px;background:var(--surface-2);color:var(--text);font:inherit;font-size:12px;font-weight:400;cursor:pointer}.depot-action-buttons button:disabled{opacity:.5;cursor:default}.depot-action-buttons #depot-rename-save{background:var(--text);color:var(--bg);border-color:transparent}.depot-action-buttons #depot-drop-yes{border-color:transparent;background:#b73542;color:#fff}html[data-theme="light"] .depot-drop-button,html[data-theme="light"] .depot-action-error{color:#b73542}@media(max-width:700px){.depot-action-dialog{padding:18px}}';
    document.head.append(style);
    const trigger = button('drop-depot', 'drop depot'); trigger.className = 'depot-drop-button'; trigger.hidden = true; trigger.setAttribute('aria-haspopup', 'dialog'); trigger.setAttribute('aria-controls', 'depot-drop-dialog'); trigger.addEventListener('click', drop); host.append(trigger);
    const renameDialog = dialog('rename', 'Depot umbenennen'), form = document.createElement('form'); form.id = 'depot-rename-form'; form.noValidate = true;
    const label = document.createElement('label'); label.htmlFor = 'depot-rename-name'; label.textContent = 'Name';
    const input = document.createElement('input'); input.id = 'depot-rename-name'; input.className = 'depot-rename-name'; input.type = 'text'; input.maxLength = 96; input.autocomplete = 'off'; input.required = true;
    const noRename = button('depot-rename-cancel', 'Abbrechen'), save = button('depot-rename-save', 'Speichern', 'submit');
    noRename.addEventListener('click', cancel); form.addEventListener('submit', event => { commit('rename', event).catch(() => {}); });
    input.addEventListener('input', () => { const value = context(); message('rename', input.getAttribute('aria-invalid') === 'true' && value && active && !validName(input.value, value, active.id) ? 'Bitte Depotnamen anpassen' : '', input.getAttribute('aria-invalid') === 'true' && value && active && !validName(input.value, value, active.id)); });
    renameDialog.actions.append(noRename, save); form.append(renameDialog.title, label, input, renameDialog.error, renameDialog.actions); renameDialog.node.append(form);
    const dropDialog = dialog('drop', 'are you sure?'), name = document.createElement('p'); name.id = 'depot-drop-name'; name.className = 'sr-only';
    dropDialog.node.setAttribute('aria-describedby', 'depot-drop-name depot-drop-error');
    const noDrop = button('depot-drop-no', 'No'), yesDrop = button('depot-drop-yes', 'Yes');
    noDrop.addEventListener('click', cancel); yesDrop.addEventListener('click', () => { commit('drop').catch(() => {}); });
    dropDialog.actions.append(noDrop, yesDrop); dropDialog.node.append(dropDialog.title, name, dropDialog.error, dropDialog.actions);
  }
  function init(options) {
    if (initialized) return api;
    if (!options || typeof options.getContext !== 'function' || typeof options.onRename !== 'function' || typeof options.onDrop !== 'function') throw new Error('Depotaktionen sind nicht eingerichtet.');
    config = options; build(); initialized = true; busy(); sync(); return api;
  }
  const api = Object.freeze({ init, rename, reset, sync });
  window.DepotActions = api;
})();
