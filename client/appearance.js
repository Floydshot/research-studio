(() => {
  const backgrounds = {
    taupe: '#453e3c',
    light: '#ffffff',
    petrol: '#495a58'
  };
  const fonts = ['blackstone', 'eulerpool', 'clove'];
  const backgroundKey = 'floyd-projects-background-v2';
  const fontKey = 'floyd-projects-font-v2';

  function apply(background, font) {
    const root = document.documentElement;
    background = Object.hasOwn(backgrounds, background) ? background : 'petrol';
    const theme = background === 'light' ? 'light' : 'dark';
    root.dataset.background = background;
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

  // Share one close control across the dashboard, landing page, and purchase charts.
  function addDialogClose(dialog) {
    if (dialog.querySelector(':scope > .popup-close, #purchase-history-close')) return;
    let button = dialog.querySelector('#project-account-close, #section-info-close');
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.addEventListener('click', () => {
        if (typeof dialog.requestClose === 'function') dialog.requestClose();
        else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
      });
    }
    button.classList.add('popup-close');
    button.setAttribute('aria-label', 'Schließen');
    button.textContent = '×';
    dialog.prepend(button);
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('dialog').forEach(addDialogClose);
    new MutationObserver(records => {
      for (const {target} of records) {
        if (target instanceof HTMLDialogElement && target.open) addDialogClose(target);
      }
    }).observe(document.body, {subtree:true, attributes:true, attributeFilter:['open']});
  });

  window.ResearchStudioAppearance = {apply, restore, save};
})();
