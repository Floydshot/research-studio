import { sampleForest } from './forest-canopy.js?v=forest-continuous-morph';
import { createForestCloud } from './forest-cloud.js?v=forest-continuous-morph';
import { createCanvasCloud } from './forest-canvas.js?v=forest-continuous-morph';
import { takeForestHandoff } from './forest-handoff.js?v=forest-continuous-morph';

const root = document.querySelector('#firm-quotes');
let canvas = document.querySelector('#firm-quote-canvas');
const chapters = Array.from(root.querySelectorAll('[data-firm-chapter]'));
const quotes = chapters.map(chapter => chapter.querySelector('.firm-quote'));
const sceneNames = ['oak', 'redwood', 'canopy'];
const sourceScenes = [3, 1, 0];
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const compact = matchMedia('(max-width: 600px) and (pointer: coarse)');
const startedAt = performance.now();
const focalCenters = [[0, 0], [0, -.09], [.116, -.10]];
const quoteExitStart = .025;
const quoteExitEnd = .245;
const quoteLaneEnd = .31;
const frame = {
  time: 0,
  target: 0,
  weights: [1, 0, 0],
  verticalFlow: 0,
  swirl: 0,
  focalCenters,
  coverScale: 1,
  pointerX: 0,
  pointerY: 0,
  pointerStrength: 0,
  reducedMotion: false
};

let renderer;
let sceneBuffers;
let availableForChapter;
let chapterStarts = [];
let viewportHeight = window.innerHeight;
let oakInset = 0;
let frameId = 0;
let entryBridge;
let entryStartedAt;
let displayedQuote = null;
let displayedPresence = 1;
let previousY = window.scrollY;
let previousChapter = 0;
let direction = 0;
let firstQuotePass = true;
let captionRun = null;

function smoothProgress(value, start, end) {
  if (end <= start) return Number(value >= end);
  const progress = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return progress * progress * (3 - 2 * progress);
}

function writeQuote(quote, presence) {
  if (!quote) return;
  quote.style.setProperty('--firm-quote-opacity', smoothProgress(presence, 0, .66).toFixed(3));
  quote.style.setProperty('--firm-quote-offset', `${(-96 * (1 - presence)).toFixed(2)}svh`);
}

function displayQuote(chapter, presence) {
  const quote = quotes[chapter];
  if (displayedQuote !== quote) {
    writeQuote(displayedQuote, 0);
    displayedQuote = quote;
    displayedPresence = -1;
  }
  if (presence === displayedPresence) return;
  displayedPresence = presence;
  writeQuote(quote, presence);
}

function captionPresence(chapter, y, progress, distance) {
  const oldY = previousY;
  const changedChapter = previousChapter !== chapter;
  const delta = y - oldY;
  const nextDirection = Math.abs(delta) > .5 ? Math.sign(delta) : direction;
  previousY = y;
  previousChapter = chapter;
  const turn = nextDirection !== direction || changedChapter;
  direction = nextDirection;
  if (changedChapter) captionRun = null;
  if (chapter > 0) firstQuotePass = false;
  if (!quotes[chapter]) return 0;
  if (frame.reducedMotion) return 1;

  const pastQuote = progress >= quoteLaneEnd;
  if (chapter === 0 && pastQuote) firstQuotePass = false;
  if (chapter === 0 && firstQuotePass && direction >= 0) {
    return 1 - smoothProgress(progress, quoteExitStart, quoteExitEnd);
  }
  const anchor = changedChapter ? chapterStarts[chapter] : oldY;
  const carried = changedChapter ? 0 : Math.max(0, displayedPresence);
  if (turn && direction === -1) {
    firstQuotePass = false;
    captionRun = { start: anchor, presence: carried };
  } else if (turn && direction === 1 && !pastQuote) {
    const end = chapterStarts[chapter] + distance * quoteLaneEnd;
    captionRun = { start: anchor, end, presence: carried };
  }
  if (!captionRun || pastQuote) return 0;
  if (direction === -1) {
    const { start, presence } = captionRun;
    return presence * (1 - smoothProgress(start - y, 0, viewportHeight * .20));
  }
  const { start, end, presence } = captionRun;
  const length = Math.min(end - start, viewportHeight * .65);
  const enter = smoothProgress(y, start, start + length * .31);
  const leave = smoothProgress(y, start + length * .60, start + length);
  return (presence + (1 - presence) * enter) * (1 - leave);
}

function readScroll(y) {
  let chapter = chapterStarts.length - 1;
  while (chapter > 0 && y < chapterStarts[chapter]) chapter--;
  const current = availableForChapter[chapter];
  const next = availableForChapter[chapter + 1];
  const distance = Math.max(1, (chapterStarts[chapter + 1] ?? chapterStarts[chapter] + viewportHeight) - chapterStarts[chapter]);
  const progress = Math.max(0, (y - chapterStarts[chapter]) / distance);
  const presence = captionPresence(chapter, y, progress, distance);
  frame.target = current;
  frame.weights.fill(0);
  frame.weights[current] = 1;
  frame.verticalFlow = 0;
  frame.swirl = 0;

  let phase = presence > 0 && presence < .999 ? 'quote' : 'settled';
  if (!frame.reducedMotion && next !== undefined && current !== next) {
    // Leave room for the whole caption to clear before lifting the art.
    const disperse = quotes[chapter] ? .365 : .21;
    const fullCloud = quotes[chapter] ? .535 : .415;
    const assemble = quotes[chapter] ? .71 : .68;
    const settled = .975;
    const lift = smoothProgress(progress, disperse, fullCloud);
    const gather = smoothProgress(progress, assemble, settled);
    const blend = smoothProgress(progress, fullCloud - .04, assemble + .065);
    frame.swirl = lift * (1 - gather);
    // The drift is strongest while leaving. The cloud curls in place through
    // the blend and settles toward the next scene's center.
    frame.verticalFlow = frame.swirl * (.42 - .30 * blend);
    frame.weights[current] = 1 - blend;
    frame.weights[next] = blend;
    frame.target = blend < .5 ? current : next;
    if (progress >= settled) phase = 'settled';
    else if (progress >= assemble) phase = 'assemble';
    else if (progress >= fullCloud) phase = 'swirl';
    else if (progress >= disperse) phase = 'disperse';
    else if (quotes[chapter] && presence === 0) phase = 'between';
  }
  return { chapter, presence, phase };
}

function startEntry() {
  const snapshot = takeForestHandoff();
  if (!snapshot || motion.matches || window.scrollY > 1) return;
  entryBridge = document.createElement('img');
  entryBridge.className = 'firm-entry-bridge';
  entryBridge.alt = '';
  entryBridge.setAttribute('aria-hidden', 'true');
  entryBridge.src = snapshot;
  document.body.insertBefore(entryBridge, canvas);
  root.dataset.firmActive = '';
  displayQuote(0, 0);
}

function finishEntry() {
  entryBridge?.remove();
  entryBridge = null;
}

function continueEntry(now, scene) {
  if (!entryBridge) return scene;
  if (frame.reducedMotion || scene.chapter !== 0 || window.scrollY > 1) {
    finishEntry();
    return scene;
  }
  entryStartedAt ??= now;
  const progress = Math.min(1, (now - entryStartedAt) / 860);
  frame.swirl = 1 - smoothProgress(progress, .05, 1);
  frame.verticalFlow = .14 * frame.swirl;
  const crossfade = 1 - smoothProgress(progress, .12, .58);
  entryBridge.style.opacity = crossfade.toFixed(3);
  entryBridge.style.transform = `translate3d(0, ${(-4 * progress).toFixed(2)}%, 0) scale(${(1 + .06 * progress).toFixed(3)})`;
  if (progress === 1) finishEntry();
  const reveal = smoothProgress(progress, .73, 1);
  return { ...scene, phase: entryBridge ? 'arrival' : scene.phase, presence: scene.presence * reveal };
}

function requestDraw() {
  if (renderer && !frameId && !document.hidden) frameId = requestAnimationFrame(draw);
}

function updateMarker(name, value) {
  if (root.dataset[name] !== value) root.dataset[name] = value;
}

function draw(now) {
  frameId = 0;
  if (!renderer || document.hidden) return;
  frame.time = (now - startedAt) / 1000;
  frame.reducedMotion = motion.matches;
  const { chapter, presence, phase } = continueEntry(now, readScroll(window.scrollY));
  frame.coverScale = 1 - oakInset * .40 * frame.weights[0];
  renderer.render(frame);
  displayQuote(chapter, presence);
  updateMarker('firmScene', sceneNames[frame.target]);
  updateMarker('firmFlow', frame.verticalFlow.toFixed(3));
  updateMarker('firmSwirl', frame.swirl.toFixed(3));
  updateMarker('firmPhase', phase);
  updateMarker('firmReady', '');
  if (!frame.reducedMotion) requestDraw();
}

function measure() {
  chapterStarts = chapters.map(chapter => chapter.getBoundingClientRect().top + window.scrollY);
  if (!renderer) return;
  const { width, height } = canvas.getBoundingClientRect();
  if (width > 0 && height > 0) {
    viewportHeight = height;
    oakInset = 1 - smoothProgress(width / height, .5, 1.1);
    focalCenters[0][1] = -oakInset * .19;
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

async function loadScenes() {
  const pointCount = compact.matches ? 92_000 : 128_000;
  const loaded = await Promise.allSettled(sourceScenes.map(scene => sampleForest(scene, pointCount)));
  const available = loaded.flatMap((result, index) => result.status === 'fulfilled' ? [index] : []);
  if (!available.length) { surfaceUnavailable(); return; }
  availableForChapter = loaded.map((_, index) => available.reduce((nearest, candidate) =>
    Math.abs(candidate - index) < Math.abs(nearest - index) ? candidate : nearest));
  sceneBuffers = availableForChapter.map(index => loaded[index].value);
  root.dataset.firmActive = '';
  renderer = createForestCloud(canvas, sceneBuffers);
  if (!renderer) { useCanvas(); return; }
  root.dataset.firmEngine = 'webgl';
  canvas.addEventListener('webglcontextlost', useCanvas, { once: true });
  measure();
}

startEntry();
const observer = new ResizeObserver(measure);
chapters.forEach(chapter => observer.observe(chapter));
window.addEventListener('resize', measure, { passive: true });
window.addEventListener('scroll', requestDraw, { passive: true });
window.addEventListener('pageshow', measure);
motion.addEventListener('change', measure);
document.addEventListener('visibilitychange', requestDraw);
loadScenes();
