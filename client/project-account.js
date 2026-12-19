(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const fieldError = (field, message) => window.ResearchStudioAppearance?.setFieldError?.(field, message);
  const floydThemes = [['taupe', 'Redwood'], ['petrol', 'Tree'], ['haze', 'Haze']];
  const defaultBackgrounds = [['light', 'Paper'], ['taupe', 'Redwood'], ['petrol', 'Treehouse'], ['purple', 'Purple']];
  let active = null, applyAppearance;

  function status(message) { $('project-account-status').textContent = message; }

  async function request(context, route, method = 'GET', body) {
    const response = await fetch('/api/projects/' + context.id + '/' + route, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      credentials: 'same-origin', cache: 'no-store', signal: context.controller.signal
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not complete the account action.');
    return data;
  }

  function configureAppearance(project) {
    const floyd = project === 'floyd';
    $('project-account-background-label').textContent = floyd ? 'Theme' : 'Background';
    $('project-account-font-field').hidden = floyd;
  }

  function showTheme(project, selected) {
    const themes = project === 'floyd' ? floydThemes : defaultBackgrounds;
    $('project-account-background').value = selected;
    $('project-account-background-value').textContent = themes.find(([value]) => value === selected)?.[1] ?? '—';
    $('project-account-theme-options').replaceChildren(...themes.filter(([value]) => value !== selected).map(([value, label]) => {
      const option = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.theme = value;
      button.textContent = label;
      option.append(button);
      return option;
    }));
  }

  function disclose(section) {
    const themeOptions = $('project-account-theme-options');
    const passwordForm = $('project-account-password');
    if (section !== 'password' && !passwordForm.hidden) passwordForm.reset();
    themeOptions.hidden = section !== 'theme';
    passwordForm.hidden = section !== 'password';
    $('project-account-theme-toggle').setAttribute('aria-expanded', String(!themeOptions.hidden));
    $('project-password-disclosure').setAttribute('aria-expanded', String(!passwordForm.hidden));
  }

  function showAccount(account, context) {
    context.account = account;
    const project = context.id;
    const username = $('project-identity-username');
    if (username) username.textContent = account.username;
    $('project-account-title').textContent = account.username + "'s Treehouse";
    const defaults = document.documentElement.dataset;
    const background = window.ResearchStudioAppearance.backgroundForProject(account.background || defaults.background, project);
    const font = account.font || (project === 'floyd' ? 'clove' : defaults.font);
    $('project-account-username').value = account.username;
    $('project-account-email').value = account.email;
    $('project-account-font').value = font;
    showTheme(project, background);
    $('project-account-email-status').textContent = account.emailVerified ? 'Email verified' :
      account.recoveryAvailable && account.email ? 'Email unverified' : '';
    $('project-account-verify-actions').hidden = !account.recoveryAvailable || !account.email || account.emailVerified;
    if (project === 'floyd' || account.background && account.font) applyAppearance(background, font);
  }

  function availability(context) {
    const disabled = !context?.ready || context.busy;
    $('project-account-dialog').querySelectorAll('fieldset').forEach(fieldset => {
      fieldset.disabled = disabled;
    });
    for (const id of ['project-account-theme-toggle', 'project-password-disclosure']) $(id).disabled = disabled;
    $('project-account-theme-options').querySelectorAll('button').forEach(button => { button.disabled = disabled; });
    $('project-account-font').disabled = disabled || context.id === 'floyd';
    $('project-account-save').disabled = disabled;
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
    delete document.body.dataset.privateProject;
    const username = $('project-identity-username');
    if (username) username.textContent = '';
    $('project-account-title').textContent = 'Treehouse';
    $('project-account-open').hidden = true;
    const dialog = $('project-account-dialog');
    if (dialog.open) dialog.close();
    $('project-account-details').reset();
    disclose();
    showTheme(null, '');
    $('project-account-email-status').textContent = '';
    $('project-account-verify-actions').hidden = true;
    availability(null);
    status('');
  }

  async function activate(id) {
    const appearance = window.ResearchStudioAppearance;
    appearance.restore();
    const {background, font} = document.documentElement.dataset;
    applyAppearance(appearance.backgroundForProject(background, id), id === 'floyd' ? 'clove' : font);
    if (id === 'open') return;
    configureAppearance(id);
    const context = { id, controller: new AbortController(), ready: false, busy: false };
    active = context;
    document.body.dataset.privateProject = id;
    $('project-account-open').hidden = false;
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
      status('');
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
    if (!context?.ready || context.busy) return;
    const form = event.currentTarget;
    const passwordChange = form.id === 'project-account-password';
    const confirmation = form.id === 'project-account-confirmation';
    const values = Object.fromEntries(new FormData(form));
    if (confirmation && !context.pendingDetails) return;
    if (!passwordChange && !confirmation && (values.username.trim() !== context.account.username ||
        values.email.trim() !== context.account.email)) {
      context.pendingDetails = values;
      disclose();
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
    if (!context?.ready || context.busy) return;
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

  function init(onAppearance) {
    applyAppearance = onAppearance;
    const dialog = $('project-account-dialog');
    const themeToggle = $('project-account-theme-toggle');
    const themeOptions = $('project-account-theme-options');
    themeToggle.addEventListener('click', () => disclose(themeOptions.hidden ? 'theme' : undefined));
    $('project-password-disclosure').addEventListener('click', () => disclose($('project-account-password').hidden ? 'password' : undefined));
    themeOptions.addEventListener('click', event => {
      const option = event.target.closest('button[data-theme]');
      if (!option || !active?.ready || active.busy) return;
      showTheme(active.id, option.dataset.theme);
      disclose();
      themeToggle.focus({ preventScroll: true });
    });
    $('project-account-open').addEventListener('click', () => {
      if (!active) return;
      dialog.showModal();
      if (!active.busy) load(active);
    });
    for (const id of ['project-account-details', 'project-account-confirmation', 'project-account-password']) {
      $(id).addEventListener('submit', submit);
    }
    $('project-account-verify').addEventListener('click', sendVerification);
    $('project-account-logout').addEventListener('click', () => window.ProjectWorkspaces.logout());
    $('project-account-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      if (active) delete active.pendingDetails;
      disclose();
      $('project-account-confirmation').reset();
      showConfirmation(false);
    });
  }

  window.ProjectAccount = Object.freeze({ init, activate, reset });
})();
