import { sampleForest } from './forest-canopy.js?v=forest-scroll-stages';
import { sampleContourPoints } from './forest-points.js';
import { createForestCloud } from './forest-cloud.js?v=forest-scroll-stages';
import { createCanvasCloud } from './forest-canvas.js?v=forest-scroll-stages';
import { takeForestHandoff, mountForestHandoff } from './forest-handoff.js?v=forest-scroll-stages';
import { connectFirmScrollInput } from './firm-scroll-input.js?v=forest-scroll-stages';

const root = document.querySelector('#firm-quotes');
let canvas = document.querySelector('#firm-quote-canvas');
const chapters = Array.from(root.querySelectorAll('[data-firm-chapter]'));
const quotes = chapters.map(chapter => chapter.querySelector('.firm-quote'));
const sceneNames = ['oak', 'redwood', 'canopy'];
const sourceScenes = [3, 1, 0];
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const compact = matchMedia('(max-width: 600px) and (pointer: coarse)');
const pointCount = compact.matches ? 92_000 : 128_000;
const startedAt = performance.now();
const timing = { caption: 390, scatter: 365, crawl: 1_280, gather: 750, arrival: 740 };
const gatherAt = timing.scatter + timing.crawl;
const morphEnd = gatherAt + timing.gather;
const focalCenters = [[0, 0], [0, -.09], [.116, -.10]];
const frame = {
  time: 0, target: 0, weights: [1, 0, 0], verticalFlow: 0, swirl: 0, handoff: 0,
  focalCenters, coverScale: 1, pointerX: 0, pointerY: 0, pointerStrength: 0, reducedMotion: false
};

let renderer;
let sceneBuffers;
let availableForChapter;
let chapterStarts = [];
let quoteOffsets = [];
let oakInset = 0;
let frameId = 0;
let bridge;
let handoffClock;
let caption;
let arrivalStart;
let animation;
let chapter = 0;
let pose = 'bottom';
let lastScrollY = NaN;

function ease(value, start, end) {
  const progress = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return progress * progress * (3 - 2 * progress);
}

const mix = (a, b, t) => a + (b - a) * t;

function marker(key, value) {
  if (root.dataset[key] !== value) root.dataset[key] = value;
}

function stageScroll(index, fraction = 0) {
  const start = chapterStarts[index];
  const next = chapterStarts[index + 1] ?? start + window.innerHeight;
  return mix(start, next, fraction);
}

function scrollToStage(top) {
  if (Math.abs(window.scrollY - top) > .5) window.scrollTo({ top, behavior: 'instant' });
  lastScrollY = window.scrollY;
}

function syncNativeScroll() {
  const y = window.scrollY;
  if (y === lastScrollY) return;
  lastScrollY = y;
  chapter = chapterStarts.findLastIndex(start => start <= y + 1);
  if (chapter < 0) chapter = 0;
  if (!quotes[chapter]) { pose = 'scene'; return; }
  pose = y >= stageScroll(chapter, .30) ? 'away' : y >= stageScroll(chapter, .13) ? 'center' : 'bottom';
}

function quoteAt(index, from, to = from, progress = 1) {
  const quote = quotes[index];
  if (!quote) return;
  if (caption && caption !== quote) caption.style.setProperty('--firm-quote-opacity', '0');
  caption = quote;
  const offsets = quoteOffsets[index];
  if (!offsets) return;
  const offset = mix(offsets[from], offsets[to], ease(progress, 0, 1));
  const fromOpacity = Number(from !== 'away');
  const toOpacity = Number(to !== 'away');
  const opacity = mix(fromOpacity, toOpacity, ease(progress, to === 'away' ? .56 : 0, 1));
  quote.style.setProperty('--firm-quote-opacity', opacity.toFixed(3));
  quote.style.setProperty('--firm-quote-offset', `${offset.toFixed(2)}px`);
}

function setForest(from, to = from, blend = 0, swirl = 0, flow = 0) {
  frame.weights.fill(0);
  frame.weights[from] += 1 - blend;
  frame.weights[to] += blend;
  frame.target = blend < .5 ? from : to;
  frame.swirl = swirl;
  frame.verticalFlow = flow;
  frame.handoff = 0;
}

function canStage() { return Boolean(renderer && !motion.matches); }

function step(direction) {
  if (!canStage() || animation || bridge) return;
  syncNativeScroll();
  const quote = quotes[chapter];
  const base = { started: performance.now(), from: chapter, fromPose: pose, startY: window.scrollY };
  const nextPose = direction > 0 && quote && pose === 'away' ? 'bottom'
    : direction > 0 && quote && pose === 'bottom' ? 'center'
    : direction < 0 && chapter === 0 && pose === 'center' ? 'bottom' : null;
  if (nextPose) {
    animation = { ...base, kind: 'quote', toPose: nextPose };
  } else {
    const to = chapter + direction;
    if (!chapters[to]) return;
    const toPose = quotes[to] ? direction < 0 ? 'away' : 'bottom' : 'scene';
    const captionTime = quote && pose !== 'away' ? timing.caption : 0;
    animation = { ...base, kind: 'morph', to, toPose, captionTime, direction };
  }
  requestDraw();
}

function animateQuote(job, elapsed) {
  setForest(job.from);
  const progress = Math.min(1, elapsed / timing.caption);
  quoteAt(job.from, job.fromPose, job.toPose, progress);
  scrollToStage(mix(job.startY, stageScroll(job.from, job.toPose === 'center' ? .14 : 0), ease(progress, 0, 1)));
  if (progress === 1) {
    pose = job.toPose;
    animation = null;
    return 'settled';
  }
  return 'quote';
}

function animateForest(job, elapsed) {
  const { from, to, captionTime, direction, startY } = job;
  const exitY = captionTime ? stageScroll(from, .30) : startY;
  if (elapsed < captionTime) {
    setForest(from);
    quoteAt(from, job.fromPose, 'away', elapsed / captionTime);
    scrollToStage(mix(startY, exitY, ease(elapsed, 0, captionTime)));
    return 'quote';
  }
  const flight = elapsed - captionTime;
  const spread = ease(flight, 0, timing.scatter);
  const gather = ease(flight, gatherAt, morphEnd);
  const blend = ease(flight, timing.scatter * .8, gatherAt + timing.gather * .26);
  const swirl = spread * (1 - gather);
  setForest(from, to, blend, swirl, direction * swirl * (.38 - .25 * blend));
  quoteAt(from, 'away');
  scrollToStage(mix(exitY, stageScroll(to), ease(flight, 0, morphEnd)));
  if (flight >= morphEnd) {
    chapter = to;
    pose = job.toPose;
    animation = null;
    quoteAt(chapter, pose);
    return 'settled';
  }
  return flight < timing.scatter ? 'disperse' : flight < gatherAt ? 'swirl' : 'assemble';
}

function startEntry() {
  const handoff = takeForestHandoff();
  if (!handoff || motion.matches || window.scrollY > 1) return;
  const surface = document.createElement('canvas');
  surface.className = 'firm-entry-bridge';
  surface.setAttribute('aria-hidden', 'true');
  document.body.insertBefore(surface, canvas);
  const player = mountForestHandoff(surface, handoff, { pointCount });
  if (!player) { surface.remove(); return; }
  handoffClock = player.timeAt;
  bridge = { surface, player };
  root.dataset.firmEntering = '';
}

function finishEntry() {
  bridge?.player.destroy();
  bridge?.surface.remove();
  bridge = null;
  root.removeAttribute('data-firm-entering');
}

function animateEntry(now) {
  arrivalStart ??= now;
  const progress = Math.min(1, (now - arrivalStart) / timing.arrival);
  const gather = ease(progress, .07, 1);
  setForest(chapter, chapter, 0, 1 - gather, .14 * (1 - gather));
  frame.handoff = 1 - gather;
  bridge.surface.style.opacity = (1 - ease(progress, 0, .5)).toFixed(3);
  root.style.setProperty('--firm-entry-quote-opacity', ease(progress, .74, 1).toFixed(3));
  quoteAt(chapter, 'bottom');
  if (progress === 1) finishEntry();
  return progress === 1 ? 'settled' : 'arrival';
}

function requestDraw() {
  if (renderer && !frameId && !document.hidden) frameId = requestAnimationFrame(draw);
}

function draw(now) {
  frameId = 0;
  if (!renderer || document.hidden) return;
  frame.time = handoffClock ? handoffClock(now) : (now - startedAt) / 1000;
  frame.reducedMotion = motion.matches;
  if (!animation) syncNativeScroll();
  let phase = 'settled';
  if (bridge && !frame.reducedMotion && chapter === 0 && window.scrollY <= 1) {
    phase = animateEntry(now);
  } else {
    if (bridge) finishEntry();
    if (animation && !frame.reducedMotion) {
      const elapsed = now - animation.started;
      phase = animation.kind === 'quote' ? animateQuote(animation, elapsed) : animateForest(animation, elapsed);
    } else {
      setForest(chapter);
      if (!frame.reducedMotion) quoteAt(chapter, pose);
    }
  }
  frame.coverScale = 1 - oakInset * .40 * frame.weights[0];
  renderer.render(frame);
  marker('firmScene', sceneNames[availableForChapter[frame.target]]);
  marker('firmFlow', frame.verticalFlow.toFixed(3));
  marker('firmSwirl', frame.swirl.toFixed(3));
  marker('firmPhase', phase);
  marker('firmStage', pose);
  marker('firmReady', '');
  if (!frame.reducedMotion) requestDraw();
}

function measure() {
  chapterStarts = chapters.map(chapter => chapter.getBoundingClientRect().top + window.scrollY);
  if (!renderer) return;
  const { width, height } = canvas.getBoundingClientRect();
  if (width > 0 && height > 0) {
    oakInset = 1 - ease(width / height, .5, 1.1);
    focalCenters[0][1] = -oakInset * .19;
    quoteOffsets = quotes.map(quote => {
      if (!quote) return null;
      const stage = quote.parentElement;
      const bottom = stage.offsetHeight - parseFloat(getComputedStyle(stage).paddingBlockEnd);
      return { bottom: 0, center: (height + quote.offsetHeight) / 2 - bottom, away: -bottom - 26 };
    });
    renderer.resize(width, height, Math.min(2, window.devicePixelRatio || 1));
  }
  requestDraw();
}

function surfaceUnavailable() {
  root.dataset.firmEngine = 'none';
  root.removeAttribute('data-firm-active');
  finishEntry();
}

function useCanvas() {
  renderer?.destroy();
  const replacement = canvas.cloneNode(false);
  canvas.replaceWith(replacement);
  canvas = replacement;
  renderer = createCanvasCloud(canvas, sceneBuffers);
  if (!renderer) { surfaceUnavailable(); return; }
  root.dataset.firmEngine = 'canvas';
  measure();
}

function sampleOffThread() {
  // The SVG paths are measured in the document once. Pixel sampling and
  // sorting the full scene then stay off the animation thread.
  const guides = sourceScenes.map(index => index === 3 ? null : sampleContourPoints(index));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./forest-sampling-worker.js?v=forest-scroll-stages', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => settle(null), 8_000);
    const settle = samples => {
      clearTimeout(timer);
      worker.terminate();
      if (Array.isArray(samples) && samples.some(Boolean)) resolve(samples);
      else reject(new Error('Forest worker could not sample the scenes.'));
    };
    worker.onmessage = event => settle(event.data);
    worker.onerror = event => { event.preventDefault(); settle(null); };
    worker.postMessage({ scenes: sourceScenes, pointCount, guides });
  });
}

async function samples() {
  let loaded = [];
  if (typeof Worker === 'function' && typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function') {
    try { loaded = await sampleOffThread(); }
    catch (_) { /* Use the same image sampler in browsers without worker canvas support. */ }
  }
  const settled = await Promise.allSettled(sourceScenes.map((scene, index) => loaded[index] ?? sampleForest(scene, pointCount)));
  return settled.map(result => result.status === 'fulfilled' ? result.value : null);
}

async function loadScenes() {
  const loaded = await samples();
  const available = loaded.flatMap((scene, index) => scene ? [index] : []);
  if (!available.length) { surfaceUnavailable(); return; }
  availableForChapter = loaded.map((_, index) => available.reduce((nearest, candidate) =>
    Math.abs(candidate - index) < Math.abs(nearest - index) ? candidate : nearest));
  sceneBuffers = availableForChapter.map(index => loaded[index]);
  root.dataset.firmActive = '';
  renderer = createForestCloud(canvas, sceneBuffers);
  if (!renderer) { useCanvas(); return; }
  root.dataset.firmEngine = 'webgl';
  canvas.addEventListener('webglcontextlost', useCanvas, { once: true });
  measure();
}

startEntry();
connectFirmScrollInput({ enabled: canStage, step });
const observer = new ResizeObserver(measure);
chapters.forEach(section => observer.observe(section));
window.addEventListener('resize', measure, { passive: true });
window.addEventListener('scroll', requestDraw, { passive: true });
window.addEventListener('pageshow', measure);
motion.addEventListener('change', () => {
  animation = null;
  lastScrollY = NaN;
  measure();
});
document.addEventListener('visibilitychange', requestDraw);
loadScenes();
