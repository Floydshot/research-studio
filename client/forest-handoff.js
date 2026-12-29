import { createForestSwarm } from './forest-cloud.js?v=forest-scroll-stages';
import { createCanvasSwarm } from './forest-canvas.js?v=forest-scroll-stages';

const storageKey = 'treehouse:firm-handoff';
const validHandoff = handoff => Number.isFinite(handoff?.clockStart) && Number.isInteger(handoff.pointCount) &&
  handoff.pointCount >= 1_000 && handoff.pointCount <= 128_000 && ['webgl', 'canvas'].includes(handoff.engine);

export function takeForestHandoff() {
  try {
    const stored = sessionStorage.getItem(storageKey);
    sessionStorage.removeItem(storageKey);
    if (!stored) return null;
    const { handoff, timestamp } = JSON.parse(stored);
    const age = Date.now() - timestamp;
    if (age >= 0 && age < 15_000 && validHandoff(handoff)) return handoff;
  } catch (_) {
    // The destination still renders normally when tab storage is unavailable.
  }
  return null;
}

export function mountForestHandoff(canvas, handoff, { pointCount = handoff?.pointCount } = {}) {
  if (!validHandoff(handoff)) return null;
  const renderer = (handoff.engine === 'webgl' && createForestSwarm(canvas, pointCount)) || createCanvasSwarm(canvas, pointCount);
  if (!renderer) return null;

  const timeAt = now => (performance.timeOrigin - handoff.clockStart + now) / 1000;
  const frame = { time: 0, target: 0, swirl: 1, handoff: 1, pointerX: 0, pointerY: 0, pointerStrength: 0 };
  let animation;
  function resize() {
    const { width, height } = canvas.getBoundingClientRect();
    if (width > 0 && height > 0) renderer.resize(width, height, Math.min(2, window.devicePixelRatio || 1));
  }
  function draw(now) {
    frame.time = timeAt(now);
    renderer.render(frame);
    animation = requestAnimationFrame(draw);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  draw(performance.now());

  return {
    timeAt,
    destroy() {
      observer.disconnect();
      cancelAnimationFrame(animation);
      renderer.destroy();
    }
  };
}

export function connectFirmLink(link, prepareHandoff) {
  let navigating = false;
  const oak = new Image();
  function warmFirm() {
    if (oak.src) return;
    const script = document.createElement('link');
    script.rel = 'modulepreload';
    script.href = new URL('./our-firm-quotes.js?v=forest-scroll-stages', import.meta.url).href;
    const style = document.createElement('link');
    style.rel = 'prefetch';
    style.as = 'style';
    style.href = new URL('./our-firm-quotes.css?v=forest-scroll-stages', import.meta.url).href;
    document.head.append(script, style);
    oak.src = '/media/forest-oak.png';
  }
  link.addEventListener('pointerenter', warmFirm, { once: true, passive: true });
  link.addEventListener('focus', warmFirm, { once: true });
  link.addEventListener('click', async event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    event.preventDefault();
    if (navigating) return;
    navigating = true;
    warmFirm();
    let timeout;
    try {
      const deadline = new Promise(resolve => { timeout = setTimeout(resolve, 1_500, null); });
      const handoff = await Promise.race([prepareHandoff(), deadline]);
      if (validHandoff(handoff)) sessionStorage.setItem(storageKey, JSON.stringify({ handoff, timestamp: Date.now() }));
    } catch (_) {
      // Follow the regular link if tab storage is unavailable.
    } finally {
      clearTimeout(timeout);
      location.assign(link.href);
    }
  });
  window.addEventListener('pageshow', event => { if (event.persisted) navigating = false; });
}
