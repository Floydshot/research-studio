import { sampleForest } from './forest-canopy.js?v=forest-continuous-morph';
import { createForestCloud, forestPulseDuration, forestPulseLimit } from './forest-cloud.js?v=forest-continuous-morph';
import { createCanvasCloud } from './forest-canvas.js?v=forest-continuous-morph';

const stage = document.querySelector('#forest-stage');
let canvas = document.querySelector('#forest-canvas');
const switchScene = document.querySelector('#forest-switch');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const narrow = matchMedia('(max-width: 600px) and (pointer: coarse)');
const sceneNames = ['Misty forest canopy', 'Redwood forest', 'Treehouse above the forest'];
const sceneKeys = ['canopy', 'redwood', 'treehouse'];
const widePulseClickCount = 5;
const widePulseWindow = .95;
const scatterDuration = .52;
const settleStart = 1.64;
const settleEnd = 2.25;
const handoffDuration = .82;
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
const fromWeights = Float32Array.of(1, 0, 0);
const frameWeights = new Float32Array(sceneKeys.length);

let renderer;
let scenes;
let availableScenes = [];
let frameId = 0;
let target = 0;
let switchTime = -Infinity;
let fromSwirl = 0;
let handoff;
let previousTime = 0;
let press = null;

function resize() {
  if (!renderer) return;
  const { width, height } = stage.getBoundingClientRect();
  if (width < 1 || height < 1) return;
  const bounds = canvas.getBoundingClientRect();
  renderer.resize(bounds.width, bounds.height, Math.min(2, window.devicePixelRatio || 1), width, height);
  if (motion.matches) draw(performance.now());
}

function weightsAt(time, result) {
  const ease = motion.matches ? 1 : smooth((time - switchTime - .23) / (settleStart - .23));
  for (let i = 0; i < result.length; i++) result[i] = fromWeights[i] * (1 - ease);
  result[target] += ease;
  return result;
}

function swirlAt(time) {
  if (motion.matches) return 0;
  if (handoff) return handoff.from + (1 - handoff.from) * smooth((time - handoff.start) / handoffDuration);
  const age = time - switchTime;
  if (age < scatterDuration) return fromSwirl + (1 - fromSwirl) * smooth(age / scatterDuration);
  return 1 - smooth((age - settleStart) / (settleEnd - settleStart));
}

function morphPhase(time) {
  if (motion.matches) return '';
  if (handoff) return time - handoff.start < handoffDuration ? 'scatter' : 'swirl';
  const age = time - switchTime;
  if (age < scatterDuration) return 'scatter';
  if (age < settleStart) return 'swirl';
  return age < settleEnd ? 'settle' : '';
}

function captureForest() {
  try {
    const snapshot = document.createElement('canvas');
    const context = snapshot.getContext('2d');
    if (!context) return null;
    for (const limit of [960, 720]) {
      const scale = Math.min(1, limit / Math.max(canvas.width, canvas.height));
      snapshot.width = Math.max(1, Math.round(canvas.width * scale));
      snapshot.height = Math.max(1, Math.round(canvas.height * scale));
      context.drawImage(canvas, 0, 0, snapshot.width, snapshot.height);
      const data = snapshot.toDataURL('image/webp', .83);
      if (data.length < 1_100_000 && /^data:image\/(?:webp|png);base64,/.test(data)) return data;
    }
    return null;
  } catch {
    return null;
  }
}

function finishHandoff(snapshot = null) {
  if (!handoff?.resolve) return;
  const resolve = handoff.resolve;
  handoff.resolve = null;
  resolve(snapshot);
}

export function prepareFirmHandoff() {
  if (!renderer || !stage.hasAttribute('data-forest-ready') || motion.matches || document.hidden) return Promise.resolve(null);
  if (handoff) return handoff.promise;
  const start = performance.now() / 1000;
  const from = swirlAt(start);
  weightsAt(start, fromWeights);
  releasePointer();
  let resolve;
  const promise = new Promise(settle => { resolve = settle; });
  handoff = { start, from, promise, resolve };
  return promise;
}

function nextScene() {
  return availableScenes[(availableScenes.indexOf(target) + 1) % availableScenes.length];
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

  renderer.render({
    time,
    weights: handoff && !motion.matches ? fromWeights : weightsAt(time, frameWeights),
    swirl: swirlAt(time),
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
  if (handoff?.resolve && time - handoff.start >= handoffDuration) finishHandoff(captureForest());
  if (!motion.matches) frameId = requestAnimationFrame(draw);
}

function syncPlayback() {
  cancelAnimationFrame(frameId);
  frameId = 0;
  previousTime = 0;
  if (!renderer) return;
  stage.setAttribute('role', motion.matches ? 'img' : 'button');
  stage.tabIndex = motion.matches ? -1 : 0;
  setSceneLabel();
  if (document.hidden || motion.matches) finishHandoff();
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
  const label = motion.matches ? sceneNames[target] : `${sceneNames[target]} · Send a light pulse`;
  stage.setAttribute('aria-label', label);
  switchScene.setAttribute('aria-label', `Treehouse Capital · Show ${sceneNames[nextScene()]}`);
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
  pulses.push({ x, y, time, power: 1, wide });
}

function pointerPosition(event) {
  const bounds = stage.getBoundingClientRect();
  return {
    x: clamp((event.clientX - bounds.left) / bounds.width * 2 - 1, -1, 1),
    y: clamp(1 - (event.clientY - bounds.top) / bounds.height * 2, -1, 1)
  };
}

function aimAtPointer(event) {
  if (!event.isPrimary) return;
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
stage.addEventListener('pointermove', aimAtPointer, { passive: true });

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
  if (Math.hypot(press.x - event.clientX, press.y - event.clientY) < 14) {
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
  if (availableScenes.length < 2 || handoff) return;
  recentClicks.length = 0;
  releasePointer();
  const now = performance.now() / 1000;
  fromSwirl = swirlAt(now);
  weightsAt(now, fromWeights);
  target = nextScene();
  switchTime = now;
  setSceneLabel();
  if (motion.matches) draw(performance.now());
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
  finishHandoff();
  stage.dataset.forestUnavailable = '';
  stage.removeAttribute('tabindex');
  stage.setAttribute('role', 'img');
  stage.setAttribute('aria-label', 'Forest image unavailable');
  stage.removeAttribute('data-forest-ready');
  switchScene.disabled = true;
}

async function startForest() {
  const pointCount = narrow.matches ? 92_000 : 128_000;
  const results = await Promise.allSettled(sceneKeys.map((_, index) => sampleForest(index, pointCount)));
  availableScenes = results.flatMap((result, index) => result.status === 'fulfilled' ? [index] : []);
  if (!availableScenes.length) {
    markUnavailable();
    return;
  }
  target = availableScenes[0];
  fromWeights.fill(0);
  fromWeights[target] = 1;
  scenes = results.map(result => result.status === 'fulfilled' ? result.value : results[target].value);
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
}

const observer = new ResizeObserver(resize);
observer.observe(stage);
observer.observe(canvas);
window.addEventListener('resize', resize, { passive: true });
window.addEventListener('blur', releasePointer);
motion.addEventListener('change', syncPlayback);
document.addEventListener('visibilitychange', syncPlayback);
window.addEventListener('pageshow', () => {
  if (handoff) {
    finishHandoff();
    handoff = null;
    switchTime = -Infinity;
  }
  syncPlayback();
});
startForest();
