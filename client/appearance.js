(() => {
  const backgrounds = {
    blackforest: { label: 'Black Forest', color: '#181818', scheme: 'dark' },
    petrol: { label: 'Rainforest', color: '#495a58', scheme: 'dark' },
    taupe: { label: 'Redwood', color: '#453e3c', scheme: 'dark' },
    whitewillow: { label: 'White Willow', color: '#ffffff', scheme: 'light' }
  };
  const backgroundOrder = Object.keys(backgrounds);
  const fonts = ['treehouse', 'clove'];
  const backgroundKey = 'floyd-projects-background-v2';
  const fontKey = 'floyd-projects-font-v2';

  function normalizeBackground(value) {
    return Object.hasOwn(backgrounds, value) ? value : 'blackforest';
  }

  function nextBackground(value) {
    const index = backgroundOrder.indexOf(normalizeBackground(value));
    return backgroundOrder[(index + 1) % backgroundOrder.length];
  }

  function labelThemeToggle(button, label, background) {
    const current = backgrounds[normalizeBackground(background)].label;
    const next = backgrounds[nextBackground(background)].label;
    label.textContent = current;
    button.title = 'Switch to ' + next;
    button.setAttribute('aria-label', current + ' theme. ' + button.title);
  }

  function apply(background, font) {
    const root = document.documentElement;
    background = normalizeBackground(background);
    const {color, scheme} = backgrounds[background];
    root.dataset.background = background;
    if (font === 'blackstone' || font === 'eulerpool') font = 'treehouse';
    root.dataset.font = fonts.includes(font) ? font : 'clove';
    root.dataset.theme = scheme;
    root.style.setProperty('--design-background', color);
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', scheme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  }

  function restore() {
    let background, font;
    try {
      background = localStorage.getItem(backgroundKey);
      font = localStorage.getItem(fontKey);
    } catch (_) {}
    apply(background, font);
  }

  function save(background, font) {
    apply(background, font);
    const {background: currentBackground, font: currentFont} = document.documentElement.dataset;
    try {
      localStorage.setItem(backgroundKey, currentBackground);
      localStorage.setItem(fontKey, currentFont);
    } catch (_) {}
  }

  function requestDialogClose(dialog) {
    if (typeof dialog.requestClose === 'function') dialog.requestClose();
    else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
  }

  const nativeLightDismiss = 'closedBy' in HTMLDialogElement.prototype;
  const viewport = window.visualViewport;

  if (viewport) {
    let update;
    function fitVisibleViewport() {
      if (update) return;
      update = requestAnimationFrame(() => {
        update = null;
        const root = document.documentElement;
        const contracted = viewport.width < root.clientWidth - 1 || viewport.height < root.clientHeight - 1;
        root.toggleAttribute('data-dialog-viewport', contracted);
        if (!contracted) return;
        for (const [name, value] of Object.entries({
          width: viewport.width, height: viewport.height,
          x: viewport.offsetLeft + viewport.width / 2,
          y: viewport.offsetTop + viewport.height / 2
        })) root.style.setProperty('--dialog-view-' + name, value + 'px');
      });
    }
    for (const event of ['resize', 'scroll']) viewport.addEventListener(event, fitVisibleViewport);
    window.addEventListener('resize', fitVisibleViewport);
    fitVisibleViewport();
  }

  function configureDialog(dialog) {
    if (dialog.hasAttribute('data-custom-dismiss')) return;
    if (nativeLightDismiss) dialog.setAttribute('closedby', 'any');
    if (dialog.querySelector(':scope > .popup-close, #purchase-history-close')) return;
    let button = dialog.querySelector('#project-account-close, #section-info-close');
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.addEventListener('click', () => requestDialogClose(dialog));
    }
    button.classList.add('popup-close');
    button.setAttribute('aria-label', 'Close');
    button.textContent = '×';
    dialog.prepend(button);
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('dialog').forEach(configureDialog);
    new MutationObserver(records => {
      for (const {target} of records) {
        if (target instanceof HTMLDialogElement && target.open) configureDialog(target);
      }
    }).observe(document.body, {subtree:true, attributes:true, attributeFilter:['open']});
  });

  if (!nativeLightDismiss) {
    let backdropPress = null;
    function backdropDialog(event) {
      const dialog = event.target;
      if (!(dialog instanceof HTMLDialogElement) || !dialog.open || dialog.hasAttribute('data-custom-dismiss')) return null;
      const {left, top, right, bottom} = dialog.getBoundingClientRect();
      return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom
        ? dialog : null;
    }
    document.addEventListener('pointerdown', event => {
      backdropPress = event.isPrimary && event.button === 0 ? backdropDialog(event) : null;
    }, true);
    document.addEventListener('pointercancel', () => { backdropPress = null; }, true);
    document.addEventListener('click', event => {
      const dialog = backdropPress;
      backdropPress = null;
      if (dialog && event.detail > 0 && backdropDialog(event) === dialog) requestDialogClose(dialog);
    }, true);
  }

  const formHints = new WeakMap();
  const textControls = 'textarea, input:not([type]), input:is([type=text],[type=password],[type=email],[type=search],[type=tel],[type=url],[type=number])';
  let nextHint = 0;

  function clearFormHint(field) {
    const hint = formHints.get(field);
    if (!hint) return;
    if (hint.placeholder === null) field.removeAttribute('placeholder');
    else field.setAttribute('placeholder', hint.placeholder);
    if (hint.wasInvalid === null) field.removeAttribute('aria-invalid');
    else field.setAttribute('aria-invalid', hint.wasInvalid);
    const describedBy = (field.getAttribute('aria-describedby') || '').split(/\s+/)
      .filter(id => id && id !== hint.note.id);
    if (describedBy.length) field.setAttribute('aria-describedby', describedBy.join(' '));
    else field.removeAttribute('aria-describedby');
    field.removeAttribute('data-form-hint');
    hint.resize?.disconnect();
    const anchor = hint.note.parentElement;
    hint.note.remove();
    if (anchor?.classList.contains('form-validation-anchor') && !anchor.querySelector(':scope > .covers-value')) {
      anchor.classList.remove('form-validation-anchor');
    }
    formHints.delete(field);
  }

  function coverFieldValue(field, note) {
    const parent = field.parentElement;
    if (getComputedStyle(parent).position === 'static') parent.classList.add('form-validation-anchor');
    const multiline = field.matches('textarea');
    function fitHint() {
      const style = getComputedStyle(field);
      const start = parseFloat(style.paddingLeft) || 0;
      const end = parseFloat(style.paddingRight) || 0;
      const inset = multiline ? field.clientTop + (parseFloat(style.paddingTop) || 0) : field.offsetHeight / 2;
      note.style.left = field.offsetLeft + field.clientLeft + start + 'px';
      note.style.top = field.offsetTop + inset + 'px';
      note.style.width = Math.max(0, field.clientWidth - start - end) + 'px';
      note.style.maxHeight = Math.max(0, field.clientHeight - (multiline ? inset : 0)) + 'px';
    }
    note.classList.add('covers-value');
    note.classList.toggle('is-multiline', multiline);
    fitHint();
    if (typeof ResizeObserver !== 'function') return;
    const resize = new ResizeObserver(fitHint);
    resize.observe(parent);
    resize.observe(field);
    return resize;
  }

  function setFieldError(field, message = '') {
    if (!field) return;
    clearFormHint(field);
    if (!message) return;
    const usePlaceholder = field.matches(textControls) && !field.value && !field.validity?.badInput;
    const coverValue = !usePlaceholder && field.matches(textControls + ', select');
    const note = document.createElement('output');
    note.id = 'form-validation-hint-' + ++nextHint;
    note.className = 'form-validation-note';
    note.classList.toggle('is-in-field', usePlaceholder);
    note.setAttribute('role', 'alert');
    note.textContent = message;
    const state = {note, placeholder:field.getAttribute('placeholder'), wasInvalid:field.getAttribute('aria-invalid')};
    formHints.set(field, state);
    if (usePlaceholder) field.placeholder = message;
    if (usePlaceholder || coverValue) field.dataset.formHint = usePlaceholder ? 'placeholder' : 'overlay';
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', [field.getAttribute('aria-describedby'), note.id].filter(Boolean).join(' '));
    field.after(note);
    if (coverValue) state.resize = coverFieldValue(field, note);
  }

  function formHint(field, empty) {
    const {badInput,rangeUnderflow,rangeOverflow,stepMismatch,tooShort,tooLong,typeMismatch} = field.validity;
    if (empty) return field.dataset.requiredHint || 'Please fill in this field.';
    if (typeMismatch) return field.type === 'email' ? 'Please enter a valid email address.' : 'Please enter a valid URL.';
    if (tooShort) return 'Use at least '+field.minLength+' characters.';
    if (tooLong) return 'Use no more than '+field.maxLength+' characters.';
    if (rangeUnderflow) return 'Enter a value of at least '+field.min+'.';
    if (rangeOverflow) return 'Enter a value no greater than '+field.max+'.';
    if (badInput && field.type === 'number') return 'Please enter a number.';
    if (stepMismatch) return 'Enter a value in increments of '+(field.step || '1')+'.';
    return 'Please check this field.';
  }

  document.addEventListener('invalid', event => {
    const field = event.target;
    if (!field.matches('input, select, textarea')) return;
    event.preventDefault();
    const empty = field.validity.valueMissing || field.validity.patternMismatch && !field.value.trim();
    setFieldError(field, formHint(field, empty));
  },true);
  for (const event of ['focusin','pointerdown','beforeinput','input','change']) {
    document.addEventListener(event,event=>clearFormHint(event.target),true);
  }
  for (const event of ['reset','close']) {
    document.addEventListener(event,event=>{
      event.target.querySelectorAll('input, select, textarea').forEach(clearFormHint);
    },true);
  }

  window.ResearchStudioAppearance = {apply, restore, save, normalizeBackground, nextBackground, labelThemeToggle, setFieldError};
})();
