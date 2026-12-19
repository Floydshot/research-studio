(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const fieldError = (field, message) => window.ResearchStudioAppearance?.setFieldError?.(field, message);
  const fields = ['username', 'email', 'background', 'font'];
  const floydThemes = [['taupe', 'Redwood'], ['petrol', 'Tree'], ['haze', 'Haze']];
  let active = null, applyAppearance, defaultBackgrounds;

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
    $('project-account-background').replaceChildren(...(floyd ? floydThemes : defaultBackgrounds)
      .map(([value, label]) => new Option(label, value)));
    $('project-account-font-field').hidden = floyd;
    $('project-account-font').disabled = floyd;
  }

  function showAccount(account, context) {
    context.account = account;
    const project = context.id;
    const username = $('project-identity-username');
    if (username) username.textContent = account.username;
    $('project-account-title').textContent = account.username + "'s Treehouse";
    const defaults = document.documentElement.dataset;
    const form = $('project-account-details');
    const background = window.ResearchStudioAppearance.backgroundForProject(account.background || defaults.background, project);
    const font = account.font || (project === 'floyd' ? 'clove' : defaults.font);
    for (const [name, value] of Object.entries({ ...account, background, font })) {
      if (fields.includes(name)) form.elements.namedItem(name).value = value;
    }
    $('project-account-email-status').textContent = account.emailVerified ? 'Email verified' :
      !account.recoveryAvailable ? 'Email delivery is not configured' : account.email ? 'Email unverified' : '';
    $('project-account-verify-actions').hidden = !account.recoveryAvailable || !account.email || account.emailVerified;
    if (project === 'floyd' || account.background && account.font) applyAppearance(background, font);
  }

  function availability(context) {
    const disabled = !context?.ready || context.busy;
    $('project-account-dialog').querySelectorAll('fieldset').forEach(fieldset => {
      fieldset.disabled = disabled;
    });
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
    $('project-account-password').reset();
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
    defaultBackgrounds = Array.from($('project-account-background').options, option => [option.value, option.label]);
    const dialog = $('project-account-dialog');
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
      $('project-password-disclosure').open = false;
      $('project-account-password').reset();
      $('project-account-confirmation').reset();
      showConfirmation(false);
    });
  }

  window.ProjectAccount = Object.freeze({ init, activate, reset });
})();
