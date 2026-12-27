(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const PROJECTS = new Set(['open', 'floyd', 'ts']);
  const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
  const RESERVED_NAMES = new Set(['overview', 'a24']);
  let config = null, initialized = false, generation = 0, active = null, saving = false;
  let trees = [], treePicker = null;

  function context() {
    try {
      const value = config?.getContext();
      if (!value || value.ready !== true || !PROJECTS.has(value.projectId) || !Array.isArray(value.depots)) return null;
      if (value.projectId === 'open' ? value.private === true : value.private !== true || value.unlocked !== true) return null;
      return value;
    } catch (_) { return null; }
  }
  function isOverview(value) { return value?.overview === true && ['future', 'outlook'].includes(value.view); }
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
    error.textContent = invalidName ? '' : text;
    error.hidden = !error.textContent;
    if (kind !== 'rename') return;
    window.ResearchStudioAppearance?.setFieldError?.($('depot-rename-name'), invalidName ? text : '');
  }
  function renderTree() {
    if (!treePicker) return;
    const tree = trees[active?.treeIndex];
    treePicker.caption.textContent = tree?.name || '';
    if (tree) treePicker.mark.style.setProperty('--depot-tree-image', `url(${JSON.stringify(tree.src)})`);
    else treePicker.mark.style.removeProperty('--depot-tree-image');
  }
  function changeTree(step) {
    if (saving || active?.kind !== 'rename' || !current(active) || trees.length < 2) return;
    active.treeIndex = (active.treeIndex + step + trees.length) % trees.length;
    renderTree();
  }
  function busy() {
    if (!initialized) return;
    $('depot-rename-name').disabled = saving;
    $('depot-rename-save').disabled = saving;
    $('depot-rename-cancel').disabled = saving;
    if (treePicker) treePicker.previous.disabled = treePicker.next.disabled = saving || trees.length < 2;
    $('depot-drop-yes').disabled = saving;
    $('depot-drop-no').disabled = saving;
    $('drop-depot').disabled = saving || !available(context());
    $('depot-rename-save').textContent = saving && active?.kind === 'rename' ? 'Saving …' : 'Save';
    $('depot-rename-form').setAttribute('aria-busy', String(saving && active?.kind === 'rename'));
    $('depot-drop-dialog').setAttribute('aria-busy', String(saving && active?.kind === 'drop'));
  }
  function reset() {
    ++generation; active = null; saving = false;
    if (!initialized) return;
    $('depot-rename-name').value = ''; $('depot-drop-name').textContent = '';
    message('rename'); message('drop'); renderTree(); busy();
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
  function cancel(kind) {
    if (saving || active?.kind !== kind) return;
    const job = active;
    const value = context();
    if (kind === 'drop' && current(job) && isOverview(value) && depot(value, job.id)) {
      job.kind = 'rename';
      $('depot-drop-dialog').close();
      message('drop');
      busy();
      $('depot-rename-dialog').showModal();
      $('drop-depot').focus();
      return;
    }
    reset(); focusAfter(job);
  }
  function sync() {
    if (!initialized) return;
    const value = context();
    if (active && (!value || value.projectId !== active.projectId ||
        !saving && (!isOverview(value) || !depot(value, active.id)))) reset();
    $('drop-depot').disabled = saving || !available(value);
  }
  function rename(id, trigger) {
    const value = context(), target = depot(value, id);
    if (!initialized || active || saving || !isOverview(value) || !available(value) || !target) return false;
    const treeIndex = Math.max(0, trees.findIndex(tree => tree.id === target.tree));
    active = {kind:'rename', id, treeIndex, projectId:value.projectId, token:++generation, trigger:trigger || document.activeElement};
    const input = $('depot-rename-name'), title = $('depot-rename-title');
    input.value = target.name; message('rename'); renderTree(); busy();
    const mobile = window.matchMedia?.('(pointer: coarse), (max-width: 700px)').matches;
    if (mobile) title.setAttribute('autofocus', '');
    else title.removeAttribute('autofocus');
    $('depot-rename-dialog').showModal();
    (mobile ? title : input).focus({ preventScroll: true });
    if (!mobile) input.select();
    return true;
  }
  function drop() {
    const job = active, value = context(), target = depot(value, job?.id);
    if (job?.kind !== 'rename' || saving || !current(job) || !isOverview(value) || !available(value) || !target) return;
    job.kind = 'drop';
    $('depot-rename-dialog').close();
    $('depot-drop-name').textContent = target.name;
    message('drop'); busy();
    $('depot-drop-dialog').showModal();
    $('depot-drop-no').focus();
  }
  async function commit(kind, event) {
    event?.preventDefault();
    const job = active, value = context();
    if (!job || job.kind !== kind || saving) return;
    if (!current(job) || !isOverview(value) || !available(value) || !depot(value, job.id)) { reset(); return; }
    let name;
    if (kind === 'rename') {
      const entered = $('depot-rename-name').value;
      name = validName(entered, value, job.id);
      if (!name) { message('rename', entered.trim() ? 'Enter a valid depot name' : 'Enter a name', true); return; }
    }
    saving = true; message(kind); busy();
    const scope = Object.freeze({ projectId: job.projectId, portfolioId: job.id, isCurrent: () => current(job) });
    try {
      if (kind === 'rename') await config.onRename(job.id, name, scope, trees[job.treeIndex]?.id);
      else await config.onDrop(job.id, scope);
      if (!current(job)) return;
      reset(); sync(); focusAfter(job, true);
    } catch (error) {
      if (!current(job)) return;
      if (kind === 'rename' && (error?.code === 'name' || error?.code === 'invalid_name')) message('rename', 'Enter a valid depot name', true);
      else message(kind, kind === 'rename' ? 'Could not rename the depot. Please try again.' : 'Could not remove the depot. Please try again.');
    } finally {
      if (current(job)) { saving = false; busy(); }
    }
  }
  function button(id, text, type = 'button') {
    const node = document.createElement('button'); node.id = id; node.type = type; node.textContent = text; return node;
  }
  function buildTreePicker() {
    const group = document.createElement('div'), heading = document.createElement('p');
    group.id = 'depot-tree-picker'; group.className = 'depot-tree-picker'; group.setAttribute('role', 'group');
    heading.id = 'depot-tree-heading'; heading.textContent = 'Choose Tree';
    group.setAttribute('aria-labelledby', heading.id);
    const carousel = document.createElement('div'), preview = document.createElement('div');
    carousel.className = 'depot-tree-carousel';
    preview.id = 'depot-tree-preview'; preview.className = 'depot-tree-preview';
    const mark = document.createElement('div'), caption = document.createElement('p');
    mark.id = 'depot-tree-mark'; mark.className = 'depot-tree-mark'; mark.setAttribute('aria-hidden', 'true');
    caption.id = 'depot-tree-caption'; caption.className = 'depot-tree-caption'; caption.setAttribute('role', 'status');
    preview.append(mark, caption);
    const previous = button('depot-tree-previous', '‹'), next = button('depot-tree-next', '›');
    previous.setAttribute('aria-label', 'Previous tree'); next.setAttribute('aria-label', 'Next tree');
    previous.addEventListener('click', () => changeTree(-1));
    next.addEventListener('click', () => changeTree(1));
    group.addEventListener('keydown', event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      changeTree(event.key === 'ArrowLeft' ? -1 : 1);
    });
    let swipe;
    preview.addEventListener('pointerdown', event => {
      if (event.pointerType === 'touch' && event.isPrimary && active?.kind === 'rename' && !saving) {
        swipe = {pointerId: event.pointerId, x: event.clientX, y: event.clientY, job: active};
      }
    });
    preview.addEventListener('pointercancel', event => { if (swipe?.pointerId === event.pointerId) swipe = null; });
    preview.addEventListener('pointerup', event => {
      if (!swipe || swipe.pointerId !== event.pointerId) return;
      const {x, y, job} = swipe;
      swipe = null;
      const horizontal = event.clientX - x, vertical = event.clientY - y;
      if (job === active && Math.abs(horizontal) >= 30 && Math.abs(horizontal) > Math.abs(vertical)) {
        changeTree(horizontal < 0 ? 1 : -1);
      }
    });
    carousel.append(previous, preview, next); group.append(heading, carousel);
    treePicker = {mark, caption, previous, next};
    return group;
  }
  function dialog(kind, titleText) {
    const node = document.createElement('dialog'); node.id = 'depot-' + kind + '-dialog'; node.className = 'depot-action-dialog'; node.setAttribute('aria-labelledby', 'depot-' + kind + '-title');
    const title = document.createElement('h2'); title.id = 'depot-' + kind + '-title'; title.textContent = titleText;
    const error = document.createElement('p'); error.id = 'depot-' + kind + '-error'; error.className = 'depot-action-error'; error.hidden = true; error.setAttribute('role', 'alert');
    const actions = document.createElement('div'); actions.className = 'depot-action-buttons';
    node.addEventListener('cancel', event => { event.preventDefault(); cancel(kind); });
    node.addEventListener('close', () => { if (!node.open) cancel(kind); });
    document.body.append(node);
    return { node, title, error, actions };
  }
  function build() {
    const style = document.createElement('style'); style.id = 'depot-actions-style';
    style.textContent = `
      .depot-action-dialog{box-sizing:border-box;width:350px;padding:22px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--text);font-family:var(--font)}
      .depot-action-dialog::backdrop{background:#0007}
      .depot-action-dialog h2{font-size:18px;font-weight:600;letter-spacing:-.25px;margin:0 0 18px}
      #depot-rename-form{--depot-name-height:38px;--depot-tree-preview-height:54px}
      .depot-rename-fields:has(> .depot-tree-picker){display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);column-gap:12px;align-items:start}
      .depot-action-dialog label,#depot-tree-heading{display:block;margin:0 0 5px;font-size:11px;color:var(--muted)}
      .depot-rename-name{box-sizing:border-box;display:block;width:100%;height:var(--depot-name-height);padding:0 10px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--text);font:inherit;font-size:14px}
      #depot-tree-heading{text-align:center}
      .depot-tree-carousel{display:grid;grid-template-columns:44px minmax(0,1fr) 44px;min-block-size:var(--depot-tree-preview-height);align-items:start}
      .depot-tree-preview{grid-area:1/1/2/-1;display:grid;justify-items:center;min-width:0;gap:1px;text-align:center;touch-action:pan-y pinch-zoom;user-select:none}
      .depot-tree-preview > .depot-tree-mark{inline-size:min(100%,42px)}
      .depot-tree-caption{margin:0;font-size:12px;line-height:1.2;overflow-wrap:anywhere}
      .depot-tree-carousel button{grid-row:1;z-index:1;display:grid;place-items:center;min-width:44px;min-height:44px;padding:0;border:0;background:transparent;color:inherit;font:inherit;font-size:23px;line-height:1;cursor:pointer}
      #depot-tree-previous{grid-column:1}
      #depot-tree-next{grid-column:3}
      .depot-tree-carousel button:focus-visible{outline:none;background-image:none;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px}
      .depot-tree-carousel button:disabled{opacity:.5;cursor:default}
      .depot-drop-name{margin:0;color:var(--muted);overflow-wrap:anywhere}
      .depot-action-error{color:var(--form-validation-color,#ffabb2);font-size:11px;margin:12px 0 0}
      .depot-action-buttons{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:22px}
      #depot-rename-form:has(.depot-tree-picker) .depot-action-buttons{margin-top:calc(22px + var(--depot-name-height) - var(--depot-tree-preview-height))}
      .depot-action-buttons button{min-height:33px;padding:5px 13px;border:1px solid var(--line);border-radius:6px;background:var(--surface-2);color:var(--text);font:inherit;font-size:12px;font-weight:400;cursor:pointer}
      .depot-action-buttons button:disabled{opacity:.5;cursor:default}
      .depot-action-buttons #drop-depot{margin-inline-end:auto;padding-inline:0;border:0;background:transparent;color:var(--form-validation-color,#ffabb2)}
      #drop-depot:hover:not(:disabled){text-decoration:underline;text-underline-offset:3px}
      .depot-action-buttons #depot-rename-save{background:var(--text);color:var(--bg);border-color:transparent}
      .depot-action-buttons #depot-drop-yes{border-color:transparent;background:#b73542;color:#fff}
      @media(max-width:700px){.depot-action-dialog{padding:18px}}
    `;
    document.head.append(style);
    const renameDialog = dialog('rename', 'Rename Depot'), form = document.createElement('form'); form.id = 'depot-rename-form'; form.noValidate = true;
    const label = document.createElement('label'); label.htmlFor = 'depot-rename-name'; label.textContent = 'Name';
    const input = document.createElement('input'); input.id = 'depot-rename-name'; input.className = 'depot-rename-name'; input.type = 'text'; input.maxLength = 96; input.autocomplete = 'off'; input.required = true;
    const dropButton = button('drop-depot', 'Drop Depot');
    dropButton.setAttribute('aria-haspopup', 'dialog');
    dropButton.setAttribute('aria-controls', 'depot-drop-dialog');
    dropButton.addEventListener('click', drop);
    const noRename = button('depot-rename-cancel', 'Cancel'), save = button('depot-rename-save', 'Save', 'submit');
    noRename.addEventListener('click', () => cancel('rename')); form.addEventListener('submit', event => { commit('rename', event).catch(() => {}); });
    input.addEventListener('input', () => message('rename'));
    renameDialog.title.tabIndex = -1;
    renameDialog.actions.append(dropButton, noRename, save);
    const fields = document.createElement('div'), nameField = document.createElement('div');
    fields.className = 'depot-rename-fields';
    nameField.append(label, input); fields.append(nameField);
    if (trees.length) fields.append(buildTreePicker());
    form.append(renameDialog.title, fields, renameDialog.error, renameDialog.actions); renameDialog.node.append(form);
    const dropDialog = dialog('drop', 'Are you sure?'), name = document.createElement('p'); name.id = 'depot-drop-name'; name.className = 'depot-drop-name';
    dropDialog.node.setAttribute('aria-describedby', 'depot-drop-name depot-drop-error');
    const noDrop = button('depot-drop-no', 'No'), yesDrop = button('depot-drop-yes', 'Yes');
    noDrop.addEventListener('click', () => cancel('drop')); yesDrop.addEventListener('click', () => { commit('drop').catch(() => {}); });
    dropDialog.actions.append(noDrop, yesDrop); dropDialog.node.append(dropDialog.title, name, dropDialog.error, dropDialog.actions);
  }
  function init(options) {
    if (initialized) return api;
    if (!options || typeof options.getContext !== 'function' || typeof options.onRename !== 'function' || typeof options.onDrop !== 'function') throw new Error('Depot controls are not configured.');
    config = options; trees = Array.isArray(options.trees) ? options.trees : [];
    build(); initialized = true; busy(); sync(); return api;
  }
  const api = Object.freeze({ init, rename, reset, sync });
  window.DepotActions = api;
})();
