import { forestPulseDuration, forestPulseForce, forestPulseLimit, prepareForestPulses } from './forest-cloud.js';

const lifetime = forestPulseDuration(false);
const pixelPitch = 2.8;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const smooth = value => {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};

function preparePortrait(image, buttonBounds, canvas, context) {
  const bounds = image.getBoundingClientRect();
  const scale = Math.min(bounds.width / image.naturalWidth, bounds.height / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  if (!width || !height) return null;

  const left = bounds.left - buttonBounds.left + (bounds.width - width) / 2;
  const top = bounds.top - buttonBounds.top + (bounds.height - height) / 2;
  const sample = document.createElement('canvas');
  sample.width = Math.ceil(width / pixelPitch);
  sample.height = Math.ceil(height / pixelPitch);
  const sampleContext = sample.getContext('2d');
  if (!sampleContext) return null;
  sampleContext.drawImage(image, 0, 0, sample.width, sample.height);
  const { data } = sampleContext.getImageData(0, 0, sample.width, sample.height);

  const points = [];
  for (let row = 0; row < sample.height; row++) {
    for (let column = 0; column < sample.width; column++) {
      const index = (row * sample.width + column) * 4;
      const alpha = data[index + 3] / 255;
      if (alpha < .06) continue;
      const gray = Math.round(data[index] * .2126 + data[index + 1] * .7152 + data[index + 2] * .0722);
      const x = (column + .5) / sample.width;
      const y = (row + .5) / sample.height;
      points.push({ x, y, color: `rgba(${gray}, ${gray}, ${gray}, ${alpha})` });
    }
  }
  if (!points.length) return null;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(buttonBounds.width * dpr);
  canvas.height = Math.round(buttonBounds.height * dpr);
  context.setTransform(canvas.width / buttonBounds.width, 0, 0, canvas.height / buttonBounds.height, 0, 0);
  return { left, top, width, height, points, aspect: width / height };
}

function drawPortrait(context, image, portrait, pulses, pixelated) {
  const { left, top, width, height, points, aspect } = portrait;
  context.globalAlpha = 1 - pixelated;
  context.drawImage(image, left, top, width, height);
  context.globalAlpha = pixelated;
  for (const point of points) {
    let shiftX = 0;
    let shiftY = 0;
    let pressure = 0;
    for (const pulse of pulses) {
      const dx = (point.x - pulse.x) * aspect;
      const dy = point.y - pulse.y;
      const distance = Math.hypot(dx, dy);
      const force = forestPulseForce(distance, pulse, dx, dy);
      const push = 10 * force / (.09 + distance);
      shiftX += dx * push;
      shiftY += dy * push;
      pressure += force;
    }
    const size = pixelPitch * (.76 + .2 * Math.min(1, pressure));
    const x = left + point.x * width + clamp(shiftX, -14, 14);
    const y = top + point.y * height + clamp(shiftY, -14, 14);
    context.fillStyle = point.color;
    context.fillRect(x - size / 2, y - size / 2, size, size);
  }
  context.globalAlpha = 1;
}

function mountPortrait(button) {
  const image = button.querySelector('img');
  const canvas = button.querySelector('canvas');
  const context = canvas?.getContext('2d');
  if (!image || !context) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let portrait;
  let pulses = [];
  let frame = 0;
  let unavailable = false;

  function syncAvailability() {
    button.setAttribute('aria-disabled', String(unavailable || reducedMotion.matches || !image.naturalWidth));
  }

  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    pulses = [];
    portrait = null;
    button.classList.remove('is-pulsing');
  }

  function animate(now) {
    const time = now / 1000;
    pulses = pulses.filter(pulse => time - pulse.time < lifetime);
    if (!pulses.length || reducedMotion.matches || !button.getClientRects().length) {
      stop();
      return;
    }

    const active = prepareForestPulses(pulses, time, portrait.aspect);
    const pixelated = Math.max(...pulses.map(pulse => {
      const age = (time - pulse.time) / lifetime;
      return .96 * smooth(age / .13) * (1 - smooth((age - .56) / .44));
    }));
    context.clearRect(0, 0, button.clientWidth + 1, button.clientHeight + 1);
    drawPortrait(context, image, portrait, active, pixelated);
    button.classList.add('is-pulsing');
    frame = requestAnimationFrame(animate);
  }

  button.addEventListener('click', event => {
    if (unavailable || reducedMotion.matches || !image.naturalWidth) return;
    const bounds = button.getBoundingClientRect();
    try {
      portrait ??= preparePortrait(image, bounds, canvas, context);
    } catch {
      unavailable = true;
      syncAvailability();
      return;
    }
    if (!portrait) {
      unavailable = true;
      syncAvailability();
      return;
    }

    const { left, top, width, height } = portrait;
    const x = event.detail ? clamp((event.clientX - bounds.left - left) / width, 0, 1) : .5;
    const y = event.detail ? clamp((event.clientY - bounds.top - top) / height, 0, 1) : .42;
    if (pulses.length >= forestPulseLimit) pulses.shift();
    pulses.push({ x, y, time: performance.now() / 1000, power: 1, phase: Math.random() * Math.PI * 2 });
    if (!frame) frame = requestAnimationFrame(animate);
  });

  window.addEventListener('resize', stop);
  reducedMotion.addEventListener('change', () => {
    stop();
    syncAvailability();
  });
  image.addEventListener('load', syncAvailability);
  image.addEventListener('error', syncAvailability);
  syncAvailability();
}

const button = document.querySelector('#research-portrait');
if (button) mountPortrait(button);
