(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const fields = ['username', 'email', 'background', 'font'];
  let active = null, applyAppearance;

  function status(message) { $('project-account-status').textContent = message; }

  async function request(context, route, method = 'GET', body) {
    const response = await fetch('/api/projects/' + context.id + '/' + route, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      credentials: 'same-origin', cache: 'no-store', signal: context.controller.signal
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Kontoaktion nicht möglich.');
    return data;
  }

  function showAccount(account) {
    const username = $('project-identity-username');
    if (username) username.textContent = account.username;
    $('project-account-title').textContent = account.username + "'s Treehouse";
    const defaults = document.documentElement.dataset;
    const form = $('project-account-details');
    const background = account.background || defaults.background;
    const font = account.font || defaults.font;
    for (const [name, value] of Object.entries({ ...account, background, font })) {
      if (fields.includes(name)) form.elements.namedItem(name).value = value;
    }
    form.elements.namedItem('currentPassword').value = '';
    if (account.background && account.font) applyAppearance(background, font);
  }

  function availability(context) {
    $('project-account-dialog').querySelectorAll('fieldset').forEach(fieldset => {
      fieldset.disabled = !context?.ready || context.busy;
    });
  }

  function reset() {
    active?.controller.abort();
    active = null;
    delete document.body.dataset.privateProject;
    const username = $('project-identity-username');
    if (username) username.textContent = '';
    $('project-account-title').textContent = 'Treehouse';
    $('project-account-open').hidden = true;
    const dialog = $('project-account-dialog');
    if (dialog.open) dialog.close();
    $('project-account-details').reset();
    $('project-account-password').reset();
    availability(null);
    status('');
  }

  async function activate(id) {
    window.ResearchStudioAppearance?.restore();
    const {background, font} = document.documentElement.dataset;
    applyAppearance(background, font);
    if (id === 'open') return;
    const context = { id, controller: new AbortController(), ready: false, busy: false };
    active = context;
    document.body.dataset.privateProject = id;
    $('project-account-open').hidden = false;
    await load(context);
  }

  async function load(context) {
    status('Kontodaten werden geladen …');
    try {
      const { account } = await request(context, 'account');
      if (active !== context) return;
      showAccount(account);
      context.ready = true;
      status('');
    } catch (error) {
      if (active === context) status(error.message);
    } finally {
      if (active === context) availability(context);
    }
  }

  async function submit(event, passwordChange) {
    event.preventDefault();
    const context = active;
    if (!context?.ready || context.busy) return;
    const form = event.currentTarget, values = Object.fromEntries(new FormData(form));
    form.elements.namedItem('currentPassword').value = '';
    if (passwordChange) form.reset();
    context.busy = true;
    availability(context);
    status('');
    try {
      if (passwordChange) {
        await window.ProjectWorkspaces.flush();
        if (active !== context) return;
        await request(context, 'password', 'POST', values);
        if (active === context) location.assign('./index.html?project=' + context.id);
      } else {
        const { account } = await request(context, 'account', 'PUT', values);
        if (active !== context) return;
        showAccount(account);
        status('Kontodaten gespeichert.');
      }
    } catch (error) {
      if (active === context) status(error.message);
    } finally {
      if (active === context) { context.busy = false; availability(context); }
    }
  }

  function init(onAppearance) {
    applyAppearance = onAppearance;
    const dialog = $('project-account-dialog');
    $('project-account-open').addEventListener('click', () => {
      if (!active) return;
      dialog.showModal();
      if (!active.ready) load(active);
    });
    $('project-account-details').addEventListener('submit', event => submit(event, false));
    $('project-account-password').addEventListener('submit', event => submit(event, true));
    $('project-account-logout').addEventListener('click', () => window.ProjectWorkspaces.logout());
    $('project-account-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      $('project-account-password').reset();
      $('project-account-current').value = '';
    });
  }

  window.ProjectAccount = Object.freeze({ init, activate, reset });
})();
