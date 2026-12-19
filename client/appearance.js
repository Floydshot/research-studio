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
    button.setAttribute('aria-label', dialog.closest('[lang]')?.lang === 'en' ? 'Close' : 'Schließen');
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

  window.ResearchStudioAppearance = {apply, restore, save};
})();
