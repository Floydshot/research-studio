(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const fieldError = (field, message) => window.ResearchStudioAppearance?.setFieldError?.(field, message);
  const themeError = 'Could not save the theme. Please try again.';
  const demoThemeKey = 'treehouse-budenheim-theme';
  let active = null, applyAppearance, depotPreferences;

  function status(message) { $('project-account-status').textContent = message; }

  function showAccountName(name) {
    for (const id of ['project-identity-username', 'studio-nav-account-label', 'studio-account-open']) {
      const label = $(id);
      if (label) label.textContent = name;
    }
  }

  async function request(context, route, method = 'GET', body) {
    const response = await fetch('/api/projects/' + context.id + '/' + route, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      credentials: 'same-origin', cache: 'no-store', signal: context.controller.signal, keepalive: method === 'PATCH'
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not complete the account action.');
    return data;
  }

  function showTheme(background) {
    $('project-account-background').value = background;
    window.ResearchStudioAppearance.labelThemeToggle($('project-account-theme-toggle'), $('project-account-background-value'), background);
  }

  function applyTheme(background) {
    showTheme(background);
    applyAppearance(background, document.documentElement.dataset.font);
  }

  function toggleTheme() {
    const context = active;
    if (!context?.ready || context.busy) return;
    const background = window.ResearchStudioAppearance.nextBackground($('project-account-background').value);
    status('');
    applyTheme(background);
    if (context.id === 'open') {
      try { localStorage.setItem(demoThemeKey, background); } catch { /* The theme is still applied for this page. */ }
      return;
    }
    context.pendingTheme = background;
    context.failedTheme = null;
    context.themeWrite ??= saveThemes(context).finally(() => { context.themeWrite = null; });
  }

  async function saveThemes(context) {
    while (active === context && context.pendingTheme) {
      const background = context.pendingTheme;
      context.pendingTheme = null;
      try {
        const saved = await request(context, 'account', 'PATCH', { background });
        if (saved.background !== background) throw new Error(themeError);
        context.savedBackground = background;
        context.account.background = background;
      } catch {
        if (active === context && !context.pendingTheme) {
          context.failedTheme = background;
          applyTheme(context.savedBackground);
          status(themeError);
        }
      }
    }
  }

  function disclosePassword(open = false) {
    const passwordForm = $('project-account-password');
    if (!open && !passwordForm.hidden) passwordForm.reset();
    passwordForm.hidden = !open;
    $('project-password-disclosure').setAttribute('aria-expanded', String(open));
  }

  function showDefaultDepots() {
    const field = $('project-account-default-depot');
    const list = $('project-account-default-depot-options');
    if (!field || !list) return;
    const preferences = active && depotPreferences?.read();
    field.hidden = !preferences;
    list.replaceChildren();
    if (!preferences) return;
    for (const { id, name } of preferences.options) {
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'account-default-depot';
      radio.value = id;
      radio.checked = id === preferences.selected;
      const label = document.createElement('label');
      label.append(radio, document.createTextNode(name));
      list.append(label);
    }
  }

  async function setDefaultDepot(event) {
    const context = active;
    if (!context?.ready || context.busy || !event.target.matches('input[type="radio"]')) return;
    const option = event.target, list = event.currentTarget;
    context.busy = true;
    availability(context);
    status('');
    try { await depotPreferences.save(option.value); }
    catch (error) {
      if (active !== context) return;
      const selected = depotPreferences.read()?.selected;
      for (const radio of list.querySelectorAll('input')) radio.checked = radio.value === selected;
      status(error.message);
    } finally {
      if (active === context) {
        context.busy = false;
        availability(context);
        if ($('project-account-dialog').open) option.focus({ preventScroll: true });
      }
    }
  }

  function showAccount(account, context) {
    context.account = account;
    const project = context.id;
    showAccountName(account.username);
    $('project-account-title').textContent = account.username + "'s Treehouse";
    const defaults = document.documentElement.dataset;
    const background = window.ResearchStudioAppearance.normalizeBackground(account.background);
    const font = account.font || (project === 'floyd' ? 'clove' : defaults.font);
    $('project-account-username').value = account.username;
    $('project-account-email').value = account.email;
    $('project-account-font').value = font;
    context.savedBackground = background;
    showTheme(background);
    $('project-account-email-status').textContent = account.emailVerified ? 'Email verified' :
      account.recoveryAvailable && account.email ? 'Email unverified' : '';
    $('project-account-verify-actions').hidden = !account.recoveryAvailable || !account.email || account.emailVerified;
    applyAppearance(background, font);
  }

  function availability(context) {
    const disabled = !context?.ready || context.busy;
    const demo = context?.id === 'open';
    $('project-account-dialog').querySelectorAll('fieldset').forEach(fieldset => {
      fieldset.disabled = disabled || demo;
    });
    $('project-account-theme-toggle').disabled = disabled;
    $('project-password-disclosure').disabled = disabled || demo;
    $('project-account-font').disabled = disabled || demo || context.id === 'floyd';
    $('project-account-save').disabled = disabled || demo;
    $('project-account-logout').disabled = demo && context.busy;
  }

  function showConfirmation(confirming) {
    $('project-account-profile').hidden = confirming;
    $('project-account-confirmation').hidden = !confirming;
    $('project-account-dialog').setAttribute('aria-labelledby', confirming ? 'project-account-confirm-title' : 'project-account-title');
    status('');
    if (confirming) $('project-account-current').focus();
  }

  function reset() {
    active?.controller.abort();
    active = null;
    delete document.body.dataset.projectAccount;
    showAccountName('My account');
    const picker = $('studio-picker');
    if (picker) picker.open = false;
    $('project-account-title').textContent = 'Treehouse';
    $('project-account-open').hidden = true;
    const dialog = $('project-account-dialog');
    if (dialog.open) dialog.close();
    $('project-account-details').reset();
    disclosePassword();
    showDefaultDepots();
    showTheme(window.ResearchStudioAppearance.normalizeBackground());
    $('project-account-email-status').textContent = '';
    $('project-account-verify-actions').hidden = true;
    availability(null);
    status('');
  }

  async function activate(id) {
    const appearance = window.ResearchStudioAppearance;
    const demo = id === 'open';
    $('project-account-font-field').hidden = demo || id === 'floyd';
    for (const field of ['project-account-security-field', 'project-account-details', 'project-account-save']) $(field).hidden = demo;
    const context = { id, controller: new AbortController(), ready: false, busy: false };
    active = context;
    document.body.dataset.projectAccount = id;
    $('project-account-open').hidden = false;
    if (demo) {
      let background;
      try { background = localStorage.getItem(demoThemeKey); } catch { /* Use the default theme if storage is unavailable. */ }
      showAccount({ username: 'Budenheim', background: appearance.normalizeBackground(background), font: 'treehouse', email: '' }, context);
      context.ready = true;
      availability(context);
      return;
    }
    appearance.restore();
    const {background, font} = document.documentElement.dataset;
    applyAppearance(background, id === 'floyd' ? 'clove' : font);
    await load(context);
  }

  async function load(context) {
    if (context.loading) return;
    context.loading = true;
    context.ready = false;
    availability(context);
    status('Loading account details …');
    try {
      const { account } = await request(context, 'account');
      if (active !== context) return;
      showAccount(account, context);
      context.ready = true;
      if (context.failedTheme === context.savedBackground) context.failedTheme = null;
      status(context.failedTheme ? themeError : '');
    } catch (error) {
      if (active === context) status(error.message);
    } finally {
      context.loading = false;
      if (active === context) availability(context);
    }
  }

  async function submit(event) {
    event.preventDefault();
    const context = active;
    if (!context?.ready || context.busy || context.id === 'open') return;
    const form = event.currentTarget;
    const passwordChange = form.id === 'project-account-password';
    const confirmation = form.id === 'project-account-confirmation';
    const values = Object.fromEntries(new FormData(form));
    delete values.background;
    if (confirmation && !context.pendingDetails) return;
    if (!passwordChange && !confirmation && (values.username.trim() !== context.account.username ||
        values.email.trim() !== context.account.email)) {
      context.pendingDetails = values;
      disclosePassword();
      showConfirmation(true);
      return;
    }
    const currentPassword = form.elements.namedItem('currentPassword');
    if (currentPassword) {
      currentPassword.value = '';
      fieldError(currentPassword);
    }
    if (passwordChange) form.reset();
    context.busy = true;
    availability(context);
    status('');
    try {
      await context.themeWrite;
      if (active !== context) return;
      if (passwordChange) {
        await window.ProjectWorkspaces.flush();
        if (active !== context) return;
        await request(context, 'password', 'POST', values);
        if (active === context) location.assign('./index.html?project=' + context.id);
      } else {
        const details = confirmation ? { ...context.pendingDetails, currentPassword: values.currentPassword } : values;
        const { account } = await request(context, 'account', 'PUT', details);
        if (active !== context) return;
        showAccount(account, context);
        $('project-account-dialog').close();
      }
    } catch (error) {
      if (active !== context) return;
      if (currentPassword && error.message === 'The current password is incorrect.') {
        fieldError(currentPassword, values.currentPassword ? 'Incorrect current password' : 'Enter your current password');
      } else if (passwordChange && error.message === 'Please choose a different password with at least 15 characters.') {
        fieldError(form.elements.namedItem('newPassword'), values.newPassword === values.currentPassword
          ? 'Use a different password' : 'Use at least 15 characters');
      } else status(error.message);
    } finally {
      if (active === context) { context.busy = false; availability(context); }
    }
  }

  async function sendVerification() {
    const context = active;
    if (!context?.ready || context.busy || context.id === 'open') return;
    context.busy = true;
    availability(context);
    status('Requesting verification link …');
    try {
      await request(context, 'verify-email', 'POST', {});
      if (active === context) status('Check your inbox for the verification link.');
    } catch (error) {
      if (active === context) status(error.message);
    } finally {
      if (active === context) {
        context.busy = false;
        availability(context);
      }
    }
  }

  async function logout() {
    const context = active;
    if (context?.id !== 'open') return window.ProjectWorkspaces.logout();
    if (context.busy) return;
    context.busy = true;
    availability(context);
    status('');
    try {
      await request(context, 'logout', 'POST', {});
      try {
        if (sessionStorage.getItem('treehouse-last-member-project') === 'open') {
          sessionStorage.removeItem('treehouse-last-member-project');
        }
      } catch { /* Logout is enforced by the server. */ }
      location.assign('./');
    } catch (error) {
      if (active === context) status(error.message);
    } finally {
      if (active === context) {
        context.busy = false;
        availability(context);
      }
    }
  }

  function init(onAppearance, preferences) {
    applyAppearance = onAppearance;
    depotPreferences = preferences;
    const dialog = $('project-account-dialog');
    let openedFromStudio = false;
    $('project-account-theme-toggle').addEventListener('click', toggleTheme);
    $('project-password-disclosure').addEventListener('click', () => disclosePassword($('project-account-password').hidden));
    $('project-account-default-depot-options')?.addEventListener('change', setDefaultDepot);
    for (const id of ['project-account-open', 'studio-account-open']) {
      $(id)?.addEventListener('click', () => {
        if (!active) return;
        openedFromStudio = id === 'studio-account-open';
        if (openedFromStudio) {
          $('studio-picker').open = false;
          $('studio-nav-trigger').focus();
        }
        showDefaultDepots();
        dialog.showModal();
        if (active.id !== 'open' && !active.busy && !active.themeWrite) load(active);
      });
    }
    for (const id of ['project-account-details', 'project-account-confirmation', 'project-account-password']) {
      $(id).addEventListener('submit', submit);
    }
    $('project-account-verify').addEventListener('click', sendVerification);
    $('project-account-logout').addEventListener('click', logout);
    $('project-account-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      if (active) delete active.pendingDetails;
      disclosePassword();
      $('project-account-confirmation').reset();
      showConfirmation(false);
      if (openedFromStudio) {
        openedFromStudio = false;
        $('studio-nav-trigger').focus();
      }
    });
  }

  window.ProjectAccount = Object.freeze({ init, activate, reset });
})();
