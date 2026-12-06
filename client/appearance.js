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

  window.ResearchStudioAppearance = {apply, restore, save};
})();
