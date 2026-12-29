import { sampleForest } from './forest-canopy.js';
import { createForestCloud } from './forest-cloud.js';
import { createCanvasCloud } from './forest-canvas.js';

const stage = document.querySelector('#forest-stage');
let canvas = document.querySelector('#forest-canvas');
const switchScene = document.querySelector('#forest-switch');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const narrow = matchMedia('(max-width: 600px) and (pointer: coarse)');
const sceneNames = ['Misty forest canopy', 'Redwood forest'];
const sceneKeys = ['canopy', 'redwood'];
const pulseLimit = 4;
const pulseLifetime = 1.6;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const pointer = { x: 0, y: 0, strength: 0 };
const aim = { x: 0, y: 0, strength: 0 };
const reveal = { x: 0, y: 0, strength: 0 };
const pulses = [];

let renderer;
let scenes;
let hasBothScenes = false;
let frameId = 0;
let target = 0;
let from = 0;
let switchTime = 0;
let duration = 1.44;
let previousTime = 0;
let lastHoverPulse = null;
let press = null;

function resize() {
  if (!renderer) return;
  const { width, height } = stage.getBoundingClientRect();
  if (width < 1 || height < 1) return;
  const bounds = canvas.getBoundingClientRect();
  renderer.resize(bounds.width, bounds.height, Math.min(2, window.devicePixelRatio || 1), width, height);
  if (motion.matches) draw(performance.now());
}

function progressAt(time) {
  return motion.matches || from === target ? 1 : clamp((time - switchTime) / duration, 0, 1);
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
  while (pulses.length && time - pulses[0].time > pulseLifetime) pulses.shift();

  renderer.render({
    time,
    from,
    target,
    progress: progressAt(time),
    pointerX: pointer.x,
    pointerY: pointer.y,
    pointerStrength: pointer.strength,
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
  const label = motion.matches ? sceneNames[target] : `${sceneNames[target]} · Send a light pulse`;
  stage.setAttribute('aria-label', label);
  switchScene.setAttribute('aria-label', `Treehouse Capital · Show ${sceneNames[1 - target]}`);
}

function addPulse(x, y, power) {
  if (motion.matches || !renderer) return;
  pulses.push({ x, y, time: performance.now() / 1000, power });
  if (pulses.length > pulseLimit) pulses.shift();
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
  return { x, y };
}

stage.addEventListener('pointerenter', aimAtPointer, { passive: true });
stage.addEventListener('pointermove', event => {
  const { x, y } = aimAtPointer(event);
  if (press?.id === event.pointerId) return;
  const now = performance.now();
  if (!lastHoverPulse || (now - lastHoverPulse.time > 105 && Math.hypot(x - lastHoverPulse.x, y - lastHoverPulse.y) > .14)) {
    addPulse(x, y, .26);
    lastHoverPulse = { x, y, time: now };
  }
}, { passive: true });

function releasePointer() {
  aim.strength = 0;
  lastHoverPulse = null;
}

stage.addEventListener('pointerleave', releasePointer);
stage.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || motion.matches) return;
  aimAtPointer(event);
  press = { id: event.pointerId, x: event.clientX, y: event.clientY };
  if (event.pointerType === 'touch') stage.setPointerCapture(event.pointerId);
});
stage.addEventListener('pointerup', event => {
  if (press?.id !== event.pointerId) return;
  if (Math.hypot(press.x - event.clientX, press.y - event.clientY) < 14) {
    const { x, y } = pointerPosition(event);
    addPulse(x, y, 1);
  }
  press = null;
  if (event.pointerType === 'touch') releasePointer();
});
stage.addEventListener('pointercancel', () => {
  press = null;
  releasePointer();
});
stage.addEventListener('keydown', event => {
  if (motion.matches || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  if (!event.repeat) addPulse(0, 0, 1);
});

switchScene.addEventListener('click', () => {
  if (!hasBothScenes) return;
  releasePointer();
  const now = performance.now() / 1000;
  const progress = progressAt(now);
  from += (target - from) * progress * progress * (3 - 2 * progress);
  target = 1 - target;
  switchTime = now;
  duration = Math.max(.60, 1.44 * Math.abs(target - from) ** .50);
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
  const pointCount = narrow.matches ? 77_000 : 128_000;
  const results = await Promise.allSettled([sampleForest(0, pointCount), sampleForest(1, pointCount)]);
  scenes = results.map(result => result.status === 'fulfilled' ? result.value : null);
  if (scenes.every(scene => !scene)) {
    markUnavailable();
    return;
  }
  hasBothScenes = scenes.every(Boolean);
  if (!hasBothScenes) {
    target = from = scenes[0] ? 0 : 1;
    scenes[1 - target] = scenes[target];
  }
  renderer = createForestCloud(canvas, scenes, motion.matches);
  if (renderer) {
    stage.dataset.forestRenderer = 'webgl';
    canvas.addEventListener('webglcontextlost', useCanvas, { once: true });
    resize();
    syncPlayback();
  } else {
    useCanvas();
  }
  switchScene.disabled = !renderer || !hasBothScenes;
}

const observer = new ResizeObserver(resize);
observer.observe(stage);
observer.observe(canvas);
window.addEventListener('resize', resize, { passive: true });
motion.addEventListener('change', syncPlayback);
document.addEventListener('visibilitychange', syncPlayback);
window.addEventListener('pageshow', syncPlayback);
startForest();
