import { sampleForest } from './forest-canopy.js?v=forest-photo-album';
import { sampleContourPoints } from './forest-points.js';
import { createForestCloud, forestPulseDuration, forestPulseLimit } from './forest-cloud.js?v=forest-photo-album';
import { createCanvasCloud } from './forest-canvas.js?v=forest-photo-album';

const stage = document.querySelector('#forest-stage');
let canvas = document.querySelector('#forest-canvas');
const switchScene = document.querySelector('#forest-switch');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const narrow = matchMedia('(max-width: 600px) and (pointer: coarse)');
const sceneNames = ['Misty forest canopy', 'Redwood forest', 'Treehouse above the forest', 'Oak tree',
  'River bend through a misty rainforest', 'Treehouse above the New Guinea rainforest', 'Forest-covered mountain ridges', 'Mist inside the rainforest'];
const sceneKeys = ['canopy', 'redwood', 'treehouse', 'oak', 'quartz-run', 'new-guinea', 'mountain-canopy', 'rainforest-recovery'];
const firmScenes = Array.from(document.querySelectorAll('#firm-quotes [data-firm-chapter]'),
  chapter => sceneKeys.indexOf(chapter.dataset.firmChapter));
const homeSceneOrder = ['mountain-canopy', 'quartz-run', 'rainforest-recovery']
  .map(key => sceneKeys.indexOf(key)).filter(index => !firmScenes.includes(index));
const defaultHomeScene = homeSceneOrder[0];
const oakScene = sceneKeys.indexOf('oak');
const focalCenters = [[.116, -.10], [0, -.09], [-.31, -.10], [0, 0], [-.38, -.08], [-.35, .03], [0, 0], [0, 0]];
const widePulseClickCount = 5;
const widePulseWindow = .95;
const scatterDuration = .52;
const settleStart = 1.64;
const settleEnd = 2.25;
export const forestFirmEntryDuration = 1800;
const forestLoginExitDuration = 760;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const smooth = value => {
  const progress = clamp(value, 0, 1);
  return progress * progress * (3 - 2 * progress);
};
const pointer = { x: 0, y: 0, strength: 0 };
const aim = { x: 0, y: 0, strength: 0 };
const reveal = { x: 0, y: 0, strength: 0 };
const pulses = [];
const recentClicks = [];
const fromWeights = new Float32Array(sceneKeys.length);
fromWeights[defaultHomeScene] = 1;
const frameWeights = new Float32Array(sceneKeys.length);

let renderer;
let scenes;
let availableScenes = [];
let frameId = 0;
let target = defaultHomeScene;
let homeTarget = defaultHomeScene;
let inFirm = false;
let switchTime = -Infinity;
let fromSwirl = 0;
let transitionRate = 1;
let loginExitTime = Infinity;
let direction = 0;
let oakInset = 0;
let previousTime = 0;
let press = null;

function resize() {
  if (!renderer) return;
  const { width, height } = stage.getBoundingClientRect();
  if (width < 1 || height < 1) return;
  oakInset = 1 - smooth((width / height - .5) / .6);
  focalCenters[oakScene][1] = -oakInset * .19;
  const bounds = canvas.getBoundingClientRect();
  renderer.resize(bounds.width, bounds.height, Math.min(2, window.devicePixelRatio || 1), width, height);
  if (motion.matches) draw(performance.now());
}

function weightsAt(time, result) {
  const age = (time - switchTime) * transitionRate;
  const ease = motion.matches ? 1 : smooth((age - .23) / (settleStart - .23));
  for (let i = 0; i < result.length; i++) result[i] = fromWeights[i] * (1 - ease);
  result[target] += ease;
  return result;
}

function swirlAt(time) {
  if (motion.matches) return 0;
  const age = (time - switchTime) * transitionRate;
  if (age < scatterDuration) return fromSwirl + (1 - fromSwirl) * smooth(age / scatterDuration);
  if (loginExitTime !== Infinity) return 1;
  return 1 - smooth((age - settleStart) / (settleEnd - settleStart));
}

function morphPhase(time) {
  if (motion.matches) return '';
  const age = (time - switchTime) * transitionRate;
  if (age < scatterDuration) return 'scatter';
  if (age < settleStart || loginExitTime !== Infinity) return 'swirl';
  return age < settleEnd ? 'settle' : '';
}

export function showForestScene(scene, { travel = 0, duration = settleEnd * 1000 } = {}) {
  const now = performance.now() / 1000;
  inFirm = scene !== null;
  fromSwirl = swirlAt(now);
  weightsAt(now, fromWeights);
  target = inFirm ? sceneKeys.indexOf(scene) : homeTarget;
  switchTime = duration > 0 ? now : -Infinity;
  transitionRate = duration > 0 ? settleEnd * 1000 / duration : 1;
  direction = travel;
  releasePointer();
  recentClicks.length = 0;
  setSceneLabel();
  if (motion.matches && renderer) draw(performance.now());
}

export function beginForestExit() {
  if (!renderer || motion.matches || document.hidden) return null;
  const previous = inFirm ? sceneKeys[target] : null;
  showForestScene(previous, { travel:1, duration:forestLoginExitDuration * settleEnd / settleStart });
  loginExitTime = switchTime;
  pulses.length = 0;
  return {
    duration:forestLoginExitDuration,
    restore() {
      loginExitTime = Infinity;
      showForestScene(previous, { duration:0 });
    }
  };
}

function nextScene() {
  return availableScenes[(availableScenes.indexOf(homeTarget) + 1) % availableScenes.length];
}

function draw(now) {
  frameId = 0;
  if (!renderer || document.hidden) return;
  const time = now / 1000;
  const elapsed = Math.min(time - (previousTime || time), .10);
  previousTime = time;
  const easing = 1 - Math.exp(-elapsed * 5.2);
  pointer.x += (aim.x - pointer.x) * easing;
  pointer.y += (aim.y - pointer.y) * easing;
  pointer.strength += (aim.strength - pointer.strength) * easing;
  const lightEasing = 1 - Math.exp(-elapsed * 27);
  reveal.x += (aim.x - reveal.x) * lightEasing;
  reveal.y += (aim.y - reveal.y) * lightEasing;
  reveal.strength += (aim.strength - reveal.strength) * (aim.strength ? lightEasing : easing);
  if (reveal.strength < .001) reveal.strength = 0;
  for (let i = pulses.length - 1; i >= 0; i--) {
    const pulse = pulses[i];
    if (time - pulse.time >= forestPulseDuration(pulse.wide)) pulses.splice(i, 1);
  }

  const swirl = swirlAt(time);
  const weights = weightsAt(time, frameWeights);
  renderer.render({
    time,
    weights,
    swirl,
    handoff: smooth((time - loginExitTime - .18) / .48),
    verticalFlow: direction * .22 * swirl,
    focalCenters,
    coverScale: 1 - oakInset * .40 * weights[oakScene],
    target,
    pointerX: pointer.x,
    pointerY: pointer.y,
    pointerStrength: pointer.strength,
    revealX: reveal.x,
    revealY: reveal.y,
    revealStrength: reveal.strength,
    pulses,
    reducedMotion: motion.matches
  });
  const phase = morphPhase(time);
  if (phase && stage.dataset.forestMorph !== phase) stage.dataset.forestMorph = phase;
  if (!phase && stage.hasAttribute('data-forest-morph')) delete stage.dataset.forestMorph;
  stage.dataset.forestReady = '';
  if (!motion.matches) frameId = requestAnimationFrame(draw);
}

function syncPlayback() {
  cancelAnimationFrame(frameId);
  frameId = 0;
  previousTime = 0;
  if (!renderer) return;
  setSceneLabel();
  if (document.hidden) return;
  if (motion.matches) {
    pulses.length = 0;
    recentClicks.length = 0;
    draw(performance.now());
  } else {
    frameId = requestAnimationFrame(draw);
  }
}

function setSceneLabel() {
  stage.dataset.forestScene = sceneKeys[target];
  const interactive = !motion.matches && Boolean(renderer);
  stage.setAttribute('role', interactive ? 'button' : 'img');
  stage.tabIndex = interactive ? 0 : -1;
  const label = interactive ? `${sceneNames[target]} · Send a light pulse` : sceneNames[target];
  stage.setAttribute('aria-label', label);
  if (availableScenes.length > 1) switchScene.setAttribute('aria-label', `Treehouse Capital · Show ${sceneNames[nextScene()]}`);
}

function addPulse(x, y) {
  if (motion.matches || !renderer) return;
  const time = performance.now() / 1000;
  while (recentClicks.length && time - recentClicks[0] > widePulseWindow) recentClicks.shift();
  recentClicks.push(time);
  const wide = recentClicks.length === widePulseClickCount;
  if (wide) recentClicks.length = 0;
  if (pulses.length >= forestPulseLimit) {
    const localPulseIndex = pulses.findIndex(pulse => !pulse.wide);
    pulses.splice(Math.max(0, localPulseIndex), 1);
  }
  pulses.push({ x, y, time, power: 1, wide, phase: Math.random() * 2 * Math.PI });
}

function pointerPosition(event) {
  const bounds = stage.getBoundingClientRect();
  return {
    x: clamp((event.clientX - bounds.left) / bounds.width * 2 - 1, -1, 1),
    y: clamp(1 - (event.clientY - bounds.top) / bounds.height * 2, -1, 1)
  };
}

function aimAtPointer(event) {
  if (!event.isPrimary || inFirm) return;
  const { x, y } = pointerPosition(event);
  if (reveal.strength < .02) {
    reveal.x = x;
    reveal.y = y;
  }
  aim.x = x;
  aim.y = y;
  aim.strength = 1;
}

stage.addEventListener('pointerenter', aimAtPointer, { passive: true });
stage.addEventListener('pointermove', event => {
  if (press?.id === event.pointerId && Math.hypot(press.x - event.clientX, press.y - event.clientY) >= 14) press.moved = true;
  aimAtPointer(event);
}, { passive: true });

function releasePointer() {
  aim.strength = 0;
}

stage.addEventListener('pointerleave', releasePointer);
stage.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || motion.matches) return;
  aimAtPointer(event);
  press = { id: event.pointerId, x: event.clientX, y: event.clientY };
  stage.setPointerCapture(event.pointerId);
});
stage.addEventListener('pointerup', event => {
  if (press?.id !== event.pointerId) return;
  if (!press.moved && Math.hypot(press.x - event.clientX, press.y - event.clientY) < 14) {
    const { x, y } = pointerPosition(event);
    addPulse(x, y);
  }
  press = null;
  if (event.pointerType === 'touch') releasePointer();
});
stage.addEventListener('pointercancel', () => {
  press = null;
  releasePointer();
});
stage.addEventListener('lostpointercapture', event => {
  if (press?.id !== event.pointerId) return;
  press = null;
  releasePointer();
});
stage.addEventListener('keydown', event => {
  if (motion.matches || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  if (!event.repeat) addPulse(0, 0);
});

switchScene.addEventListener('click', () => {
  if (availableScenes.length < 2 || inFirm) return;
  homeTarget = nextScene();
  showForestScene(null);
});

function useCanvas() {
  renderer?.destroy();
  const replacement = canvas.cloneNode(false);
  observer.unobserve(canvas);
  canvas.replaceWith(replacement);
  canvas = replacement;
  observer.observe(canvas);
  renderer = createCanvasCloud(canvas, scenes);
  if (!renderer) {
    markUnavailable();
    return;
  }
  stage.dataset.forestRenderer = 'canvas';
  resize();
  syncPlayback();
}

function markUnavailable() {
  renderer = null;
  stage.dataset.forestUnavailable = '';
  stage.removeAttribute('tabindex');
  stage.setAttribute('role', 'img');
  stage.setAttribute('aria-label', sceneNames[target]);
  stage.removeAttribute('data-forest-ready');
  switchScene.disabled = true;
}

function sampleOffThread(pointCount, indices) {
  const guides = indices.map(index => index < oakScene ? sampleContourPoints(index) : []);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./forest-sampling-worker.js?v=forest-photo-album', import.meta.url), { type: 'module' });
    const timeout = setTimeout(() => finish(null), 8_000);
    function finish(samples) {
      clearTimeout(timeout);
      worker.terminate();
      if (Array.isArray(samples) && samples.some(Boolean)) resolve(samples);
      else reject(new Error('Forest worker could not sample the scenes.'));
    }
    worker.onmessage = event => finish(event.data);
    worker.onerror = event => { event.preventDefault(); finish(null); };
    worker.postMessage({ scenes: indices, pointCount, guides });
  });
}

async function sampleScenes(pointCount, indices) {
  let samples = [];
  if (typeof Worker === 'function' && typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function') {
    try { samples = await sampleOffThread(pointCount, indices); }
    catch (_) { /* Use the same image sampler when worker canvas is unavailable. */ }
  }
  return Promise.allSettled(indices.map((index, slot) => samples[slot] ?? sampleForest(index, pointCount)));
}

async function startForest() {
  const pointCount = narrow.matches ? 92_000 : 128_000;
  const core = [defaultHomeScene, ...firmScenes];
  const results = await sampleScenes(pointCount, core);
  if (results[0].status !== 'fulfilled') {
    const remaining = homeSceneOrder.slice(1);
    core.push(...remaining);
    results.push(...await sampleScenes(pointCount, remaining));
  }
  const available = core.filter((_, slot) => results[slot].status === 'fulfilled');
  availableScenes = homeSceneOrder.filter(index => available.includes(index));
  if (!availableScenes.length) {
    markUnavailable();
    return;
  }
  const fallback = results[core.indexOf(availableScenes[0])].value;
  if (!availableScenes.includes(homeTarget)) homeTarget = availableScenes[0];
  if (!inFirm && target !== homeTarget) showForestScene(null, { duration: 0 });
  scenes = Array(sceneKeys.length).fill(null);
  results.forEach((result, slot) => { scenes[core[slot]] = result.status === 'fulfilled' ? result.value : fallback; });
  renderer = createForestCloud(canvas, scenes, motion.matches);
  if (renderer) {
    stage.dataset.forestRenderer = 'webgl';
    canvas.addEventListener('webglcontextlost', useCanvas, { once: true });
    resize();
    syncPlayback();
  } else {
    useCanvas();
  }
  switchScene.disabled = !renderer || availableScenes.length < 2;

  // Keep the first view and Our Firm available while the new photos are sampled.
  const album = homeSceneOrder.filter(index => !core.includes(index));
  const loaded = await sampleScenes(pointCount, album);
  loaded.forEach((result, slot) => {
    if (result.status === 'fulfilled') scenes[album[slot]] = result.value;
  });
  const ready = album.filter(index => scenes[index]);
  if (renderer && ready.some(index => !renderer.setScene(index, scenes[index]))) useCanvas();
  availableScenes.push(...ready);
  switchScene.disabled = !renderer || availableScenes.length < 2;
  setSceneLabel();
  stage.dataset.forestAlbumReady = '';
}

const observer = new ResizeObserver(resize);
observer.observe(stage);
observer.observe(canvas);
window.addEventListener('resize', resize, { passive: true });
window.addEventListener('blur', releasePointer);
motion.addEventListener('change', syncPlayback);
document.addEventListener('visibilitychange', syncPlayback);
window.addEventListener('pageshow', syncPlayback);
startForest();
