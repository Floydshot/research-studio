import { createMembersAssembly } from './landing-auth-pixels.js?v=members-form-assembly';

(() => {
  const members = document.querySelector('[data-members-trigger]');
  if (!members) return;

  const template = document.createElement('template');
  template.innerHTML = String.raw`
    <dialog id="landing-login" class="landing-login" data-panel="login" data-custom-dismiss aria-label="Members sign-in">
      <canvas class="landing-login-particles" aria-hidden="true"></canvas>
      <form id="landing-login-form" method="post">
        <label data-member-pixel="name-label" for="landing-login-username" tabindex="-1">Name</label>
        <input data-member-pixel="name-field" id="landing-login-username" pattern=".*\S.*" data-required-hint="pls enter your name" name="username" autocomplete="username" autocapitalize="none" maxlength="32" required>
        <label data-member-pixel="second-label" for="landing-login-password">Password</label>
        <input data-member-pixel="second-field" id="landing-login-password" data-required-hint="pls enter your password" name="password" type="password" autocomplete="current-password" maxlength="256" required>
        <div class="landing-login-actions">
          <button data-member-pixel="left-action" id="landing-contact-open" class="form-link" type="button">Get to Know Us</button>
          <button data-member-pixel="left-action" id="landing-password-forgot" class="form-link" type="button" hidden>Forgot password?</button>
          <button data-member-pixel="right-action" class="form-link" type="submit">Login</button>
        </div>
        <p id="landing-login-error" role="alert" hidden></p>
      </form>
      <form id="landing-contact-form" method="post" hidden>
        <label data-member-pixel="name-label" for="landing-contact-name" tabindex="-1">Name</label>
        <input data-member-pixel="name-field" id="landing-contact-name" pattern=".*\S.*" data-required-hint="pls enter your name" name="name" autocomplete="name" maxlength="100" required>
        <label data-member-pixel="second-label" for="landing-contact-email">E-Mail</label>
        <input data-member-pixel="second-field" id="landing-contact-email" data-required-hint="pls enter your E-Mail" name="email" type="email" autocomplete="email" maxlength="254" required>
        <p id="landing-contact-status" role="status"></p>
        <div class="landing-login-actions">
          <button data-member-pixel="left-action" id="landing-contact-back" class="form-link" type="button">Login</button>
          <button data-member-pixel="right-action" class="form-link" type="submit">Send</button>
        </div>
      </form>
      <p data-member-pixel="message" id="landing-contact-result" role="status" tabindex="-1" hidden></p>
    </dialog>
    <dialog id="landing-recovery" class="landing-login" aria-labelledby="landing-recovery-title">
      <form id="landing-recovery-form" method="post">
        <h2 id="landing-recovery-title"></h2>
        <div id="landing-recovery-name" hidden>
          <label for="landing-recovery-username">Name</label>
          <input id="landing-recovery-username" pattern=".*\S.*" data-required-hint="pls enter your name" name="username" autocomplete="username" autocapitalize="none" maxlength="32">
        </div>
        <div id="landing-recovery-new" hidden>
          <label for="landing-recovery-password">New password</label>
          <input id="landing-recovery-password" data-required-hint="pls enter a new password" name="newPassword" type="password" autocomplete="new-password" minlength="15" maxlength="256">
          <label for="landing-recovery-repeat">Confirm new password</label>
          <input id="landing-recovery-repeat" data-required-hint="pls confirm your password" name="repeat" type="password" autocomplete="new-password" minlength="15" maxlength="256">
        </div>
        <p id="landing-recovery-status" role="status"></p>
        <div class="landing-login-actions">
          <button id="landing-recovery-close" type="button">Close</button><button type="submit"></button>
        </div>
      </form>
    </dialog>
  `;
  document.body.append(template.content);

  const loginDialog = document.getElementById('landing-login');
  const loginForm = document.getElementById('landing-login-form');
  const loginError = document.getElementById('landing-login-error');
  const forgotPassword = document.getElementById('landing-password-forgot');
  const contactOpen = document.getElementById('landing-contact-open');
  const contactForm = document.getElementById('landing-contact-form');
  const contactStatus = document.getElementById('landing-contact-status');
  const contactBack = document.getElementById('landing-contact-back');
  const contactResult = document.getElementById('landing-contact-result');
  const usernameLabel = loginForm.querySelector('label');
  const loginName = loginForm.elements.namedItem('username');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const assembly = createMembersAssembly(loginDialog, members, reducedMotion);
  const morphLabels = ['second-label', 'left-action', 'right-action'];
  const touchLayout = matchMedia('(pointer: coarse), (max-width: 700px)');
  const contactSubmit = contactForm.querySelector('[type="submit"]');
  const showFieldHint = (field, message) => window.ResearchStudioAppearance.setFieldError(field, message);
  const tooManyAttempts = 'Too many attempts. Please try again later.';
  const memberProjects = ['floyd','ts'];
  const loginProjects = [...memberProjects, 'open'];
  const lastMemberKey = 'treehouse-last-member-project';
  const memberArrivalKey = 'treehouse-member-arrival-v1';
  let memberLookup, loginAttempt, contactAttempt, contactRequestId;
  let dismissAnimation, backdropPress = false;
  let positionedWidth;
  let loginTransition;

  function showPanel(panel) {
    loginDialog.dataset.panel = panel;
    loginDialog.setAttribute('aria-label', panel === 'login' ? 'Members sign-in' : 'Contact Treehouse Capital');
    if (panel === 'result') loginDialog.setAttribute('aria-describedby', contactResult.id);
    else loginDialog.removeAttribute('aria-describedby');
    loginForm.hidden = panel !== 'login';
    contactForm.hidden = panel !== 'contact';
    contactResult.hidden = panel !== 'result';
    positionLogin();
  }

  function switchForm(contact) {
    const previous = assembly.capture(morphLabels);
    showPanel(contact ? 'contact' : 'login');
    const form = contact ? contactForm : loginForm;
    form.querySelector(touchLayout.matches ? 'label' : 'input').focus({preventScroll:true});
    assembly.play(previous, morphLabels);
  }

  function showContactResult(duplicate) {
    const previous = assembly.capture();
    contactResult.textContent = duplicate
      ? 'Thank you for following up. We’ve decided to decline your request.'
      : 'Your request has been sent. We’ll follow up if a response is warranted.';
    showPanel('result');
    contactResult.focus({preventScroll:true});
    assembly.play(previous);
  }

  function positionLogin() {
    const {clientWidth, clientHeight} = document.documentElement;
    if (positionedWidth !== undefined && positionedWidth !== clientWidth) assembly.finish();
    positionedWidth = clientWidth;
    const viewport = window.visualViewport;
    const trigger = members.getBoundingClientRect();
    const visibleBottom = Math.min(clientHeight, (viewport?.offsetTop ?? 0) + (viewport?.height ?? clientHeight));
    const bottom = Math.min(trigger.top - 5, visibleBottom - 12);
    loginDialog.style.setProperty('--login-right', Math.max(0, clientWidth - trigger.right) + 'px');
    loginDialog.style.setProperty('--login-bottom', Math.max(0, clientHeight - bottom) + 'px');
    loginDialog.style.setProperty('--login-available-height', Math.max(0, bottom - (viewport?.offsetTop ?? 0) - 12) + 'px');
  }

  function repositionOpenLogin() {
    if (!loginDialog.open) return;
    positionLogin();
  }

  function openLogin() {
    showPanel('login');
    usernameLabel.toggleAttribute('autofocus', touchLayout.matches);
    loginName.toggleAttribute('autofocus', !touchLayout.matches);
    loginDialog.showModal();
    members.setAttribute('aria-expanded', 'true');
    assembly.play();
  }

  function dismissLogin() {
    stopMemberLookup();
    if (dismissAnimation || loginTransition) return;
    loginAttempt?.abort();
    contactAttempt?.abort();
    assembly.finish();
    const content = loginDialog.querySelector('form:not([hidden]), #landing-contact-result:not([hidden])');
    if (!content || reducedMotion.matches || typeof content.animate !== 'function') {
      loginDialog.close();
      return;
    }
    dismissAnimation = content.animate([
      {opacity:1, transform:'translateY(0)'},
      {opacity:0, transform:'translateY(7px) scale(.98)'}
    ], {duration:135, easing:'ease-in', fill:'forwards'});
    dismissAnimation.onfinish = () => loginDialog.close();
  }

  function openMemberProject(project, animated = false) {
    try {
      sessionStorage.setItem(lastMemberKey, project);
      if (animated) sessionStorage.setItem(memberArrivalKey, JSON.stringify({project, expiresAt:Date.now() + 15_000}));
      else sessionStorage.removeItem(memberArrivalKey);
    } catch { /* The session remains valid without navigation hints. */ }
    if (loginDialog.open) loginDialog.close();
    location.assign('/index.html?project=' + project);
  }

  async function enterMemberProject(project, signal) {
    if (!reducedMotion.matches && document.querySelector('#forest-stage[data-forest-ready]')) {
      const forest = await import('./forest-renderer.js?v=member-login-swirl').catch(() => null);
      if (signal.aborted) return;
      const transition = forest?.beginForestExit();
      if (transition) {
        loginTransition = transition;
        assembly.finish();
        document.body.setAttribute('data-member-login-transition', '');
        if (loginForm.contains(document.activeElement)) document.activeElement.blur();
        loginForm.inert = true;
        await new Promise(resolve => setTimeout(resolve, transition.duration));
        if (loginTransition !== transition) return;
        openMemberProject(project, !reducedMotion.matches && !document.hidden);
        return;
      }
    }
    openMemberProject(project);
  }

  window.addEventListener('pageshow', event => {
    if (!event.persisted || !loginTransition) return;
    loginTransition.restore();
    loginTransition = undefined;
    document.body.removeAttribute('data-member-login-transition');
    loginForm.inert = false;
    if (loginDialog.open) loginDialog.close();
  });

  async function authenticatedMember(project, signal) {
    try {
      const response = await fetch('/api/projects/' + project + '/session', {
        credentials:'same-origin', cache:'no-store', signal
      });
      if (!response.ok) return null;
      const session = await response.json();
      const now = Number.isFinite(session.serverTime) ? session.serverTime : Date.now();
      return session.authenticated === true && session.project === project && session.expiresAt > now ? project : null;
    } catch { return null; }
  }

  function stopMemberLookup() {
    memberLookup?.abort();
    memberLookup = undefined;
  }

  async function openMembers() {
    if (loginDialog.open || members.getAttribute('aria-expanded') === 'true') return;
    openLogin();
    let preferred;
    try { preferred = sessionStorage.getItem(lastMemberKey); } catch { /* No navigation hint available. */ }
    const projects = loginProjects.includes(preferred) ? [preferred] : memberProjects;
    const lookup = memberLookup = new AbortController();
    const timeout = setTimeout(() => lookup.abort(), 4000);
    const active = (await Promise.all(projects.map(project => authenticatedMember(project, lookup.signal)))).find(Boolean);
    clearTimeout(timeout);
    if (memberLookup !== lookup) return;
    memberLookup = undefined;
    if (active && !lookup.signal.aborted && loginDialog.open) openMemberProject(active);
  }

  members.addEventListener('click', openMembers);
  members.disabled = false;
  members.setAttribute('aria-expanded', 'false');
  window.addEventListener('resize', repositionOpenLogin);
  for (const event of ['resize','scroll']) {
    window.visualViewport?.addEventListener(event, repositionOpenLogin);
  }
  loginDialog.addEventListener('cancel', event => {
    event.preventDefault();
    dismissLogin();
  });
  loginDialog.addEventListener('keydown', event => {
    if (event.key === 'Tab') assembly.finish();
  });
  function isBackdrop(event) {
    if (event.target !== loginDialog) return false;
    const {left,right,top,bottom} = loginDialog.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
  }
  loginDialog.addEventListener('pointerdown', event => {
    backdropPress = event.isPrimary && event.button === 0 && isBackdrop(event);
  });
  loginDialog.addEventListener('pointercancel', () => { backdropPress = false; });
  loginDialog.addEventListener('click', event => {
    if (backdropPress && isBackdrop(event)) dismissLogin();
    backdropPress = false;
  });
  loginDialog.addEventListener('close', () => {
    dismissAnimation?.cancel();
    dismissAnimation = undefined;
    assembly.finish();
    backdropPress = false;
    members.setAttribute('aria-expanded', 'false');
    stopMemberLookup();
    loginAttempt?.abort();
    contactAttempt?.abort();
    loginForm.inert = false;
    loginForm.reset();
    contactForm.reset();
    contactResult.hidden = true;
    contactResult.textContent = '';
    loginError.hidden = true;
    forgotPassword.hidden = true;
    contactOpen.hidden = false;
    contactStatus.textContent = '';
    contactStatus.removeAttribute('data-error');
    contactRequestId = undefined;
    if (!document.getElementById('landing-recovery').open) members.focus({preventScroll:true});
  });
  contactOpen.addEventListener('click', () => {
    stopMemberLookup();
    loginAttempt?.abort();
    loginForm.elements.namedItem('password').value = '';
    switchForm(true);
  });
  contactBack.addEventListener('click', () => switchForm(false));
  contactForm.addEventListener('input', () => { contactRequestId = undefined; });
  contactForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (contactSubmit.disabled) return;
    contactStatus.textContent = '';
    contactStatus.removeAttribute('data-error');
    const body = Object.fromEntries(new FormData(contactForm));
    body.requestId = contactRequestId ??= crypto.randomUUID();
    const attempt = contactAttempt = new AbortController();
    contactSubmit.disabled = contactBack.disabled = true;
    const unavailable = 'We could not send your request. Please try again.';
    try {
      const response = await fetch('/api/projects/contact-requests', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body), signal:attempt.signal
      });
      const result = await response.json().catch(() => ({}));
      if (attempt.signal.aborted) return;
      if (response.status === 400) {
        showFieldHint(contactForm.elements.namedItem('name'), 'Check your name.');
        showFieldHint(contactForm.elements.namedItem('email'), 'Check your E-Mail.');
        return;
      }
      if (!response.ok || result.sent !== true && result.duplicate !== true) {
        const message = {429:tooManyAttempts};
        throw new Error(message[response.status] || unavailable);
      }
      contactForm.reset();
      contactRequestId = undefined;
      showContactResult(result.duplicate === true);
    } catch (error) {
      if (error.name !== 'AbortError') {
        contactStatus.setAttribute('data-error', '');
        contactStatus.textContent = error instanceof TypeError ? unavailable : error.message;
      }
    } finally { contactSubmit.disabled = contactBack.disabled = false; }
  });
  loginForm.addEventListener('input', stopMemberLookup);
  loginForm.addEventListener('submit', async event => {
    event.preventDefault();
    stopMemberLookup();
    const submit = loginForm.querySelector('[type="submit"]');
    if (submit.disabled) return;
    const body = JSON.stringify(Object.fromEntries(new FormData(loginForm)));
    const password = loginForm.elements.namedItem('password');
    password.value = '';
    const attempt = loginAttempt = new AbortController();
    submit.disabled = true;
    loginError.hidden = true;
    const unavailable = 'We could not sign you in. Please try again.';
    try {
      const response = await fetch('/api/projects/login', {
        method:'POST', headers:{'Content-Type':'application/json'}, body, signal:attempt.signal
      });
      if (attempt.signal.aborted) return;
      if (!response.ok) {
        if (response.status === 401) {
          contactOpen.hidden = true;
          forgotPassword.hidden = false;
          showFieldHint(password, 'Name or password is incorrect');
          return;
        }
        if (response.status === 400) {
          showFieldHint(loginForm.elements.namedItem('username'), 'Check your name.');
          showFieldHint(password, 'Check your password.');
          return;
        }
        const message = {429:tooManyAttempts};
        throw new Error(message[response.status] || unavailable);
      }
      const result = await response.json().catch(() => ({}));
      if (attempt.signal.aborted) return;
      if (result.authenticated !== true || !loginProjects.includes(result.project)) throw new Error(unavailable);
      await enterMemberProject(result.project, attempt.signal);
    } catch (error) {
      if (error.name !== 'AbortError') {
        loginError.textContent = error instanceof TypeError ? unavailable : error.message;
        loginError.hidden = false;
      }
    } finally { submit.disabled = false; }
  });

  const recoveryDialog = document.getElementById('landing-recovery');
  const recoveryForm = document.getElementById('landing-recovery-form');
  const recoveryTitle = document.getElementById('landing-recovery-title');
  const recoveryStatus = document.getElementById('landing-recovery-status');
  const recoveryName = document.getElementById('landing-recovery-name');
  const recoveryNew = document.getElementById('landing-recovery-new');
  const recoverySubmit = recoveryForm.querySelector('[type="submit"]');
  const {username, newPassword, repeat} = recoveryForm.elements;
  const recoveryModes = {
    forgot: {title:'Forgot password?', button:'Request reset link', route:'request-reset', success:'If your account has a verified E-Mail, you’ll receive a reset link.'},
    verify: {title:'Verify E-Mail', button:'Verify E-Mail', route:'verify-email', success:'Your E-Mail has been verified.'},
    reset: {title:'Reset password', button:'Save password', route:'reset-password', success:'Your password has been changed. You can sign in again.'}
  };
  let recoveryMode, recoveryToken;

  function openRecovery(mode, token = '', name = '') {
    if (loginDialog.open) loginDialog.close();
    recoveryForm.reset();
    recoveryMode = recoveryModes[mode];
    recoveryToken = token;
    recoveryTitle.textContent = recoveryMode.title;
    recoverySubmit.textContent = recoveryMode.button;
    recoverySubmit.hidden = false;
    recoveryStatus.textContent = '';
    username.required = mode === 'forgot';
    newPassword.required = repeat.required = mode === 'reset';
    recoveryName.hidden = !username.required;
    recoveryNew.hidden = !newPassword.required;
    username.value = name;
    recoveryDialog.showModal();
  }

  forgotPassword.addEventListener('click', () =>
    openRecovery('forgot', '', loginForm.elements.namedItem('username').value));
  document.getElementById('landing-recovery-close').addEventListener('click', () => recoveryDialog.close());
  recoveryDialog.addEventListener('cancel', event => { if (recoverySubmit.disabled) event.preventDefault(); });
  recoveryDialog.addEventListener('close', () => {
    recoveryForm.reset();
    recoveryToken = '';
    members.focus();
  });
  recoveryForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (recoverySubmit.disabled || recoverySubmit.hidden) return;
    if (newPassword.required && newPassword.value !== repeat.value) {
      showFieldHint(repeat, 'The passwords do not match.');
      return;
    }
    const body = recoveryMode.route === 'request-reset' ? {username:username.value} :
      {token:recoveryToken, ...(newPassword.required ? {newPassword:newPassword.value} : {})};
    newPassword.value = repeat.value = '';
    recoveryStatus.textContent = '';
    recoverySubmit.disabled = true;
    const close = document.getElementById('landing-recovery-close');
    close.disabled = true;
    const unavailable = 'We could not complete your request. Please try again.';
    try {
      const response = await fetch('/api/projects/' + recoveryMode.route, {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
      });
      if (!response.ok) {
        if (response.status === 400 && recoveryMode.route === 'request-reset') {
          showFieldHint(username, 'Check your name.');
          return;
        }
        const message = {400:'This link is invalid or has expired.', 429:tooManyAttempts};
        throw new Error(message[response.status] || unavailable);
      }
      recoveryName.hidden = recoveryNew.hidden = recoverySubmit.hidden = true;
      recoveryToken = '';
      recoveryStatus.textContent = recoveryMode.success;
      close.focus();
    } catch (error) {
      recoveryStatus.textContent = error instanceof TypeError ? unavailable : error.message;
    } finally {
      recoverySubmit.disabled = close.disabled = false;
    }
  });

  const recoveryLink = /^#(verify|reset)=([a-f0-9]{64})$/.exec(location.hash);
  if (recoveryLink || location.hash === '#forgot') {
    history.replaceState(null, '', location.pathname + location.search);
    openRecovery(recoveryLink?.[1] || 'forgot', recoveryLink?.[2]);
  } else {
    const url = new URL(location.href);
    if (url.searchParams.get('login') === '1') {
      url.searchParams.delete('login');
      history.replaceState(history.state, '', url);
      openLogin();
    }
  }
})();
