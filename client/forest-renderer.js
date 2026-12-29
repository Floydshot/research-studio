import { sampleForest } from './forest-canopy.js';
import { createForestCloud, forestPulseLifetime, forestPulseLimit } from './forest-cloud.js';
import { createCanvasCloud } from './forest-canvas.js';

const stage = document.querySelector('#forest-stage');
let canvas = document.querySelector('#forest-canvas');
const switchScene = document.querySelector('#forest-switch');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const narrow = matchMedia('(max-width: 600px) and (pointer: coarse)');
const sceneNames = ['Misty forest canopy', 'Redwood forest', 'Treehouse above the forest'];
const sceneKeys = ['canopy', 'redwood', 'treehouse'];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const pointer = { x: 0, y: 0, strength: 0, turn: 0 };
const aim = { x: 0, y: 0, strength: 0 };
const reveal = { x: 0, y: 0, strength: 0 };
const pointerMotion = { strength: 0, turn: 0, time: 0 };
const pulses = [];
const fromWeights = Float32Array.of(1, 0, 0);
const frameWeights = new Float32Array(sceneKeys.length);

let renderer;
let scenes;
let availableScenes = [];
let frameId = 0;
let target = 0;
let switchTime = 0;
let duration = 1.44;
let previousTime = 0;
let press = null;
let lastPointerPosition = null;

function resize() {
  if (!renderer) return;
  const { width, height } = stage.getBoundingClientRect();
  if (width < 1 || height < 1) return;
  const bounds = canvas.getBoundingClientRect();
  renderer.resize(bounds.width, bounds.height, Math.min(2, window.devicePixelRatio || 1), width, height);
  if (motion.matches) draw(performance.now());
}

function weightsAt(time, result) {
  const progress = motion.matches ? 1 : clamp((time - switchTime) / duration, 0, 1);
  const ease = progress * progress * (3 - 2 * progress);
  for (let i = 0; i < result.length; i++) result[i] = fromWeights[i] * (1 - ease);
  result[target] += ease;
  return result;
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
  const lightEasing = 1 - Math.exp(-elapsed * 27);
  const motionEasing = 1 - Math.exp(-elapsed * 41);
  const stillTime = Math.max(0, time - pointerMotion.time - .030);
  const activeMotion = pointerMotion.strength * Math.exp(-stillTime * 15);
  pointer.x += (aim.x - pointer.x) * motionEasing;
  pointer.y += (aim.y - pointer.y) * motionEasing;
  pointer.strength += (activeMotion - pointer.strength) * motionEasing;
  pointer.turn += (pointerMotion.turn - pointer.turn) * lightEasing;
  if (pointer.strength < .002) pointer.strength = 0;
  reveal.x += (aim.x - reveal.x) * lightEasing;
  reveal.y += (aim.y - reveal.y) * lightEasing;
  reveal.strength += (aim.strength - reveal.strength) * (aim.strength ? lightEasing : easing);
  if (reveal.strength < .001) reveal.strength = 0;
  while (pulses.length && time - pulses[0].time >= forestPulseLifetime) pulses.shift();

  renderer.render({
    time,
    weights: weightsAt(time, frameWeights),
    target,
    pointerX: pointer.x,
    pointerY: pointer.y,
    pointerStrength: pointer.strength,
    pointerTurn: pointer.turn,
    revealX: reveal.x,
    revealY: reveal.y,
    revealStrength: reveal.strength,
    pulses,
    reducedMotion: motion.matches
  });
  stage.dataset.forestReady = '';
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
  if (document.hidden) return;
  if (motion.matches) {
    pulses.length = 0;
    draw(performance.now());
  } else {
    frameId = requestAnimationFrame(draw);
  }
}

function setSceneLabel() {
  stage.dataset.forestScene = sceneKeys[target];
  const label = motion.matches ? sceneNames[target] : `${sceneNames[target]} · Nudge the trees`;
  stage.setAttribute('aria-label', label);
  switchScene.setAttribute('aria-label', `Treehouse Capital · Show ${sceneNames[nextScene()]}`);
}

function addPulse(x, y) {
  if (motion.matches || !renderer) return;
  if (pulses.length >= forestPulseLimit) pulses.shift();
  pulses.push({ x, y, time: performance.now() / 1000, power: 1 });
}

function pointerPosition(event) {
  const bounds = stage.getBoundingClientRect();
  return {
    x: clamp((event.clientX - bounds.left) / bounds.width * 2 - 1, -1, 1),
    y: clamp(1 - (event.clientY - bounds.top) / bounds.height * 2, -1, 1)
  };
}

function aimAtPointer(event) {
  const { x, y } = pointerPosition(event);
  if (reveal.strength < .02) {
    reveal.x = x;
    reveal.y = y;
  }
  aim.x = x;
  aim.y = y;
  aim.strength = 1;
}

function movePointer(event) {
  if (!event.isPrimary) return;
  aimAtPointer(event);
  const time = performance.now() / 1000;
  const previous = lastPointerPosition;
  lastPointerPosition = { id: event.pointerId, x: event.clientX, y: event.clientY, time };
  if (previous?.id !== event.pointerId) return;

  const dx = event.clientX - previous.x;
  const dy = event.clientY - previous.y;
  const distance = Math.hypot(dx, dy);
  if (distance < .5) return;
  const speed = distance / (1000 * Math.max(.008, time - previous.time));
  pointerMotion.strength = clamp(.13 + speed * .91, 0, 1);
  pointerMotion.turn = Math.abs(dx) >= .3 * distance ? Math.sign(dx) : Math.sign(dy) * .68;
  pointerMotion.time = time;
}

stage.addEventListener('pointerenter', movePointer, { passive: true });
stage.addEventListener('pointermove', movePointer, { passive: true });

function releasePointer() {
  aim.strength = 0;
  pointerMotion.strength = 0;
  lastPointerPosition = null;
}

stage.addEventListener('pointerleave', releasePointer);
stage.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || motion.matches) return;
  if (event.pointerType === 'touch') movePointer(event);
  else aimAtPointer(event);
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
  if (availableScenes.length < 2) return;
  releasePointer();
  const now = performance.now() / 1000;
  weightsAt(now, fromWeights);
  target = nextScene();
  switchTime = now;
  duration = Math.max(.60, 1.44 * Math.sqrt(clamp(1 - fromWeights[target], 0, 1)));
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
window.addEventListener('pageshow', syncPlayback);
startForest();
