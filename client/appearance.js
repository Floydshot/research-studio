(() => {
  const backgrounds = {
    taupe: '#453e3c',
    light: '#E3DCD9',
    petrol: '#495a58',
    purple: '#A791A6'
  };
  const fonts = ['treehouse', 'clove'];
  const backgroundKey = 'floyd-projects-background-v2';
  const fontKey = 'floyd-projects-font-v2';

  function apply(background, font) {
    const root = document.documentElement;
    background = Object.hasOwn(backgrounds, background) ? background : 'petrol';
    const theme = background === 'light' || background === 'purple' ? 'light' : 'dark';
    root.dataset.background = background;
    if (font === 'blackstone' || font === 'eulerpool') font = 'treehouse';
    root.dataset.font = fonts.includes(font) ? font : 'clove';
    root.dataset.theme = theme;
    root.style.setProperty('--design-background', backgrounds[background]);
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', backgrounds[background]);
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

  function configureDialog(dialog) {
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
      if (!(dialog instanceof HTMLDialogElement) || !dialog.open) return null;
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
    hint.note.remove();
    formHints.delete(field);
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
    clearFormHint(field);
    const empty = field.validity.valueMissing || field.validity.patternMismatch && !field.value.trim();
    const text = formHint(field, empty);
    const inField = empty && field.matches('textarea, input:not([type]), input:is([type=text],[type=password],[type=email],[type=search],[type=tel],[type=url],[type=number])');
    const note = document.createElement('span');
    note.id = 'form-validation-hint-'+ ++nextHint;
    note.className = 'form-validation-note'+(inField ? ' is-in-field' : '');
    note.setAttribute('role','alert');
    note.textContent = text;
    formHints.set(field,{note,placeholder:field.getAttribute('placeholder'),wasInvalid:field.getAttribute('aria-invalid')});
    if (inField) {
      field.value = '';
      field.placeholder = text;
      field.setAttribute('data-form-hint','');
    }
    field.setAttribute('aria-invalid','true');
    field.setAttribute('aria-describedby',[field.getAttribute('aria-describedby'),note.id].filter(Boolean).join(' '));
    (field.closest('.future-input-unit') || field).after(note);
  },true);
  for (const event of ['focusin','pointerdown','input','change']) {
    document.addEventListener(event,event=>clearFormHint(event.target),true);
  }
  for (const event of ['reset','close']) {
    document.addEventListener(event,event=>{
      event.target.querySelectorAll('input, select, textarea').forEach(clearFormHint);
    },true);
  }

  window.ResearchStudioAppearance = {apply, restore, save};
})();
