import { sampleForest } from './forest-canopy.js?v=forest-quote-scenes';
import { createForestCloud } from './forest-cloud.js?v=forest-quote-scenes';
import { createCanvasCloud } from './forest-canvas.js?v=forest-quote-scenes';

const root = document.querySelector('#firm-quotes');
let canvas = document.querySelector('#firm-quote-canvas');
const chapters = Array.from(root.querySelectorAll('[data-firm-chapter]'));
const sceneNames = ['oak', 'redwood', 'canopy'];
const sourceScenes = [3, 1, 0];
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const compact = matchMedia('(max-width: 600px) and (pointer: coarse)');
const startedAt = performance.now();
const focalCenters = [[0, 0], [0, -.09], [.116, -.10]];
const frame = {
  time: 0,
  target: 0,
  verticalFlow: 0,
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
let oakInset = 0;
let frameId = 0;

function smoothProgress(value, start, end) {
  const progress = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return progress * progress * (3 - 2 * progress);
}

function readScroll(y) {
  let chapter = chapterStarts.length - 1;
  while (chapter > 0 && y < chapterStarts[chapter]) chapter--;
  const current = availableForChapter[chapter];
  const next = availableForChapter[chapter + 1];
  frame.target = current;
  frame.verticalFlow = 0;
  if (next === undefined || current === next) return;

  const distance = Math.max(1, chapterStarts[chapter + 1] - chapterStarts[chapter]);
  const progress = (y - chapterStarts[chapter]) / distance;
  if (progress < .54) {
    if (!frame.reducedMotion) frame.verticalFlow = smoothProgress(progress, .18, .54);
  } else {
    frame.target = next;
    if (!frame.reducedMotion) frame.verticalFlow = smoothProgress(progress, .54, .93) - 1;
  }
}

function requestDraw() {
  if (renderer && !frameId && !document.hidden) frameId = requestAnimationFrame(draw);
}

function draw(now) {
  frameId = 0;
  if (!renderer || document.hidden) return;
  frame.time = (now - startedAt) / 1000;
  frame.reducedMotion = motion.matches;
  readScroll(window.scrollY);
  frame.coverScale = frame.target === 0 ? 1 - oakInset * .40 : 1;
  renderer.render(frame);
  const scene = sceneNames[frame.target];
  if (root.dataset.firmScene !== scene) root.dataset.firmScene = scene;
  const flow = frame.verticalFlow.toFixed(3);
  if (root.dataset.firmFlow !== flow) root.dataset.firmFlow = flow;
  if (!root.hasAttribute('data-firm-ready')) root.dataset.firmReady = '';
  if (!frame.reducedMotion) requestDraw();
}

function measure() {
  chapterStarts = chapters.map(chapter => chapter.getBoundingClientRect().top + window.scrollY);
  if (!renderer) return;
  const { width, height } = canvas.getBoundingClientRect();
  if (width > 0 && height > 0) {
    oakInset = 1 - smoothProgress(width / height, .5, 1.1);
    focalCenters[0][1] = -oakInset * .19;
    renderer.resize(width, height, Math.min(2, window.devicePixelRatio || 1));
  }
  requestDraw();
}

function useCanvas() {
  renderer?.destroy();
  const replacement = canvas.cloneNode(false);
  canvas.replaceWith(replacement);
  canvas = replacement;
  renderer = createCanvasCloud(canvas, sceneBuffers);
  root.dataset.firmEngine = renderer ? 'canvas' : 'none';
  if (renderer) measure();
}

async function loadScenes() {
  const pointCount = compact.matches ? 92_000 : 128_000;
  const loaded = await Promise.allSettled(sourceScenes.map(scene => sampleForest(scene, pointCount)));
  const available = loaded.flatMap((result, index) => result.status === 'fulfilled' ? [index] : []);
  if (!available.length) {
    root.dataset.firmEngine = 'none';
    return;
  }
  availableForChapter = loaded.map((_, index) => available.reduce((nearest, candidate) =>
    Math.abs(candidate - index) < Math.abs(nearest - index) ? candidate : nearest));
  sceneBuffers = availableForChapter.map(index => loaded[index].value);
  renderer = createForestCloud(canvas, sceneBuffers);
  if (!renderer) {
    useCanvas();
    return;
  }
  root.dataset.firmEngine = 'webgl';
  canvas.addEventListener('webglcontextlost', useCanvas, { once: true });
  measure();
}

const observer = new ResizeObserver(measure);
chapters.forEach(chapter => observer.observe(chapter));
window.addEventListener('resize', measure, { passive: true });
window.addEventListener('scroll', requestDraw, { passive: true });
window.addEventListener('pageshow', measure);
motion.addEventListener('change', requestDraw);
document.addEventListener('visibilitychange', requestDraw);
loadScenes();
