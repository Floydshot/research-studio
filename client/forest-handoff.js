const storageKey = 'treehouse:firm-handoff';
const validFrame = image => typeof image === 'string' && image.length <= 1_200_000 &&
  /^data:image\/(?:webp|png|jpeg);base64,/.test(image);

export function takeForestHandoff() {
  try {
    const stored = sessionStorage.getItem(storageKey);
    sessionStorage.removeItem(storageKey);
    if (!stored) return null;
    const { image, timestamp } = JSON.parse(stored);
    const age = Date.now() - timestamp;
    if (age >= 0 && age < 15_000 && validFrame(image)) return image;
  } catch (_) {
    // The destination still renders normally when tab storage is unavailable.
  }
  return null;
}

export function connectFirmLink(link, prepareHandoff) {
  let navigating = false;
  link.addEventListener('click', async event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    event.preventDefault();
    if (navigating) return;
    navigating = true;
    let timeout;
    try {
      const deadline = new Promise(resolve => { timeout = setTimeout(resolve, 1_500, null); });
      const image = await Promise.race([prepareHandoff(), deadline]);
      if (validFrame(image)) sessionStorage.setItem(storageKey, JSON.stringify({ image, timestamp: Date.now() }));
    } catch (_) {
      // Continue through the regular link destination if canvas capture fails.
    } finally {
      clearTimeout(timeout);
      location.assign(link.href);
    }
  });
  window.addEventListener('pageshow', event => { if (event.persisted) navigating = false; });
}
