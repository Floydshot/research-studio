import { createRedwood } from './redwood-scene.js';

const burstLimit = 5;
const burstDuration = 1.65;
const lensTangent = Math.tan(31 * Math.PI / 180);
const inkTint = [0.81, 0.96, 0.85];
const eyeY = 2.4;
const eyeZ = -3;
const pitch = 0.115;

const vertexShader = `#version 300 es
precision highp float;

in vec3 aPosition;
in vec3 aDetail;
uniform float uTime;
uniform float uPixelRatio;
uniform float uCanopy;
uniform vec2 uLens;
uniform vec2 uAngles;
uniform vec3 uEye;
uniform vec3 uPointer;
uniform vec2 uVelocity;
uniform vec4 uBursts[${burstLimit}];
out vec2 vInk;

void main() {
  vec3 p = aPosition - uEye;
  float yawCos = cos(uAngles.x), yawSin = sin(uAngles.x);
  float pitchCos = cos(uAngles.y), pitchSin = sin(uAngles.y);
  p.xz = vec2(yawCos * p.x - yawSin * p.z, yawSin * p.x + yawCos * p.z);
  p.yz = vec2(pitchCos * p.y - pitchSin * p.z, pitchSin * p.y + pitchCos * p.z);

  if (p.z < 0.3) {
    gl_Position = vec4(2.0, 0.0, 0.0, 1.0);
    gl_PointSize = 1.0;
    vInk = vec2(0.0);
    return;
  }

  float phase = aDetail.z;
  float air = mix(0.35, 1.0, smoothstep(7.0, 35.0, p.z));
  p.xy += vec2(sin(uTime * 0.55 + phase), cos(uTime * 0.43 + phase)) * 0.011 * air;
  vec2 screen = p.xy / (p.z * uLens);
  vec2 ratio = vec2(uLens.x / uLens.y, 1.0);
  vec2 cursorDelta = (screen - uPointer.xy) * ratio;
  float cursorDistance = length(cursorDelta);
  float brush = exp(-cursorDistance * cursorDistance * 11.0) * uPointer.z;
  vec2 flow = brush * (cursorDelta / (0.12 + cursorDistance) * 0.019 + uVelocity * 0.032);
  float glow = brush * 0.042;

  for (int i = 0; i < ${burstLimit}; i++) {
    vec4 burst = uBursts[i];
    if (burst.w == 0.0) continue;
    vec2 delta = (screen - burst.xy) * ratio;
    float distance = length(delta);
    float age = burst.z;
    float radius = 0.025 + age * mix(1.16, 1.31, smoothstep(5.0, 40.0, p.z));
    float band = 0.043 + age * 0.019;
    float peak = (distance - radius) / band;
    float wake = (distance - radius + 0.082) / (band * 1.23);
    float strength = burst.w * exp(-age * 1.20) * (1.0 - smoothstep(1.2, 1.65, age));
    float crest = exp(-peak * peak) * strength;
    flow += delta / (0.08 + distance) * (crest - exp(-wake * wake) * strength * 0.51) * 0.15;
    glow += crest * 0.32;
  }

  screen += flow / ratio * mix(1.0, 0.57, smoothstep(7.0, 36.0, p.z));
  gl_Position = vec4(screen, clamp(p.z / 42.0 - 1.0, -0.99, 0.99), 1.0);
  float canopySize = mix(2.2, 2.98, smoothstep(0.65, 1.65, ratio.x)) + (16.0 - p.z) * 0.013;
  float perspective = mix(clamp(1.17 + 7.6 / p.z, 1.28, 2.65), canopySize, uCanopy);
  gl_PointSize = clamp(aDetail.y * perspective * (1.0 + glow * 0.32), 0.9, 4.7) * uPixelRatio;
  float value = pow(aDetail.x, 0.70);
  float forestLight = value * mix(1.15, 0.92, smoothstep(8.0, 47.0, p.z));
  float light = mix(forestLight, (value - 0.5) * 1.25 + 0.58, uCanopy);
  float shade = clamp(light * (0.99 + sin(uTime * 0.64 + phase) * 0.035) + glow, 0.06, 1.0);
  vInk = vec2(shade, mix(mix(0.66, 0.97, smoothstep(0.12, 0.85, shade)), 0.93, uCanopy));
}`;

const fragmentShader = `#version 300 es
precision mediump float;

in vec2 vInk;
out vec4 outColor;

void main() {
  vec2 space = abs(gl_PointCoord * 2.0 - 1.0);
  float radius = length(space);
  float edge = 1.0 - smoothstep(0.48, 1.05, radius);
  if (edge < 0.08) discard;
  outColor = vec4(vec3(${inkTint.join(', ')}) * vInk.x, edge * vInk.y);
}`;

function makeShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  const message = gl.getShaderInfoLog(shader);
  gl.deleteShader(shader);
  throw new Error(message);
}

function makeWebGLRenderer(gl, points, canopy) {
  const program = gl.createProgram();
  const vertex = makeShader(gl, gl.VERTEX_SHADER, vertexShader);
  const fragment = makeShader(gl, gl.FRAGMENT_SHADER, fragmentShader);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
  for (const [name, offset] of [['aPosition', 0], ['aDetail', 12]]) {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 24, offset);
  }
  const uniforms = Object.fromEntries(['uTime', 'uPixelRatio', 'uLens', 'uAngles', 'uEye', 'uPointer', 'uVelocity', 'uBursts[0]']
    .map(name => [name, gl.getUniformLocation(program, name)]));
  gl.uniform1f(gl.getUniformLocation(program, 'uCanopy'), Number(canopy));
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  return ({ width, height, density, lens, time, camera, pointer, motion, waves }) => {
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(uniforms.uTime, time);
    gl.uniform1f(uniforms.uPixelRatio, density);
    gl.uniform2f(uniforms.uLens, lens.x, lens.y);
    gl.uniform2f(uniforms.uAngles, camera.yaw, camera.pitch);
    gl.uniform3f(uniforms.uEye, camera.x, camera.y, camera.z);
    gl.uniform3f(uniforms.uPointer, pointer.x, pointer.y, pointer.strength);
    gl.uniform2f(uniforms.uVelocity, motion.x, motion.y);
    gl.uniform4fv(uniforms['uBursts[0]'], waves);
    gl.drawArrays(gl.POINTS, 0, points.length / 6);
  };
}

function makeStillRenderer(canvas, points, canopy) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const sin = Math.sin(pitch), cos = Math.cos(pitch);
  const [redTint, greenTint, blueTint] = inkTint;
  return ({ width, height, density, lens }) => {
    ctx.clearRect(0, 0, width, height);
    const canopySize = 2.2 + clamp((lens.x / lens.y - 0.65), 0, 1) * 0.78;
    for (let i = 0; i < points.length; i += 6) {
      const vertical = points[i + 1] - eyeY;
      const depth = points[i + 2] - eyeZ;
      const y = vertical * cos - depth * sin;
      const z = vertical * sin + depth * cos;
      if (z <= 0.3) continue;
      const x = (1 + points[i] / (z * lens.x)) * width / 2;
      const screenY = (1 - y / (z * lens.y)) * height / 2;
      if (x < -3 || x > width + 3 || screenY < -3 || screenY > height + 3) continue;
      const perspective = canopy ? canopySize + (16 - z) * 0.013 : 1.17 + 7.6 / z;
      const size = clamp(points[i + 4] * perspective, 0.8, 3.2) * density;
      const value = Math.pow(points[i + 3], 0.70);
      const shade = clamp(canopy ? (value - 0.5) * 1.25 + 0.58 : value, 0.06, 1) * 255;
      ctx.fillStyle = `rgba(${Math.round(shade * redTint)},${Math.round(shade * greenTint)},${Math.round(shade * blueTint)},.76)`;
      ctx.fillRect(x - size / 2, screenY - size / 2, size, size);
    }
  };
}

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const ease = (value, target, rate, dt) => value + (target - value) * (1 - Math.exp(-rate * dt));

async function mountForest(stage, originalCanvas) {
  let canvas = originalCanvas;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  const quality = coarsePointer || (navigator.hardwareConcurrency || 8) <= 4 ? 0.62 : 1;
  let gl = null;
  try {
    gl = canvas.getContext('webgl2', { alpha: true, antialias: false, powerPreference: 'low-power' });
  } catch { /* The still renderer covers restricted graphics contexts. */ }
  const sampleQuality = gl ? quality : Math.min(quality, 0.55);
  let points, canopy = false, photoAspect;
  try {
    const { createCanopy, canopyAspect } = await import('./forest-canopy.js');
    points = await createCanopy(sampleQuality);
    photoAspect = canopyAspect;
    canopy = photoAspect > 0 && points instanceof Float32Array && points.length > 0 && points.length % 6 === 0;
  } catch { /* The procedural scene also works when the canopy image is unavailable. */ }
  if (!canopy) points = createRedwood(sampleQuality);
  let draw;
  if (gl) {
    try { draw = makeWebGLRenderer(gl, points, canopy); } catch {
      const interactiveCanvas = canvas;
      canvas = interactiveCanvas.cloneNode(false);
      interactiveCanvas.replaceWith(canvas);
      gl = null;
    }
  }
  if (!draw) draw = makeStillRenderer(canvas, points, canopy);
  if (!draw) return;
  stage.dataset.forestRenderer = gl ? 'webgl2' : 'canvas2d';
  stage.dataset.forestScene = canopy ? 'canopy' : 'redwood';
  const sceneName = canopy ? 'Misty forest canopy' : 'Redwood forest';
  const parallax = canopy ? 0.57 : 1;

  const lens = { x: 1, y: lensTangent };
  const camera = { yaw: 0, pitch, x: 0, y: eyeY, z: eyeZ };
  const pointer = { x: 0, y: 0, strength: 0 };
  const motion = { x: 0, y: 0 };
  const target = { x: 0, y: 0, strength: 0, vx: 0, vy: 0 };
  const waves = new Float32Array(burstLimit * 4);
  const bursts = [];
  let press = null, lastPointer = null, before = 0, frame = 0;
  let density = 1, contextLost = false;

  const animated = () => gl && !contextLost && !reduced.matches && !document.hidden;
  const stop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    before = 0;
  };
  const render = (now = performance.now()) => {
    const moving = animated();
    const dt = before ? clamp((now - before) / 1000, 0, 0.05) : 1 / 60;
    before = moving ? now : 0;
    if (moving) {
      const time = now / 1000;
      pointer.x = ease(pointer.x, target.x, 20, dt);
      pointer.y = ease(pointer.y, target.y, 20, dt);
      pointer.strength = ease(pointer.strength, target.strength, 10, dt);
      motion.x = ease(motion.x, target.vx, 13, dt);
      motion.y = ease(motion.y, target.vy, 13, dt);
      target.vx *= Math.exp(-dt * 6);
      target.vy *= Math.exp(-dt * 6);
      camera.yaw = ease(camera.yaw, parallax * (target.x * target.strength * 0.093 + Math.sin(time * 0.19) * 0.004), 5, dt);
      camera.pitch = ease(camera.pitch, pitch + target.y * target.strength * 0.049 * parallax, 5, dt);
      camera.x = ease(camera.x, target.x * target.strength * 0.38 * parallax, 4, dt);
      camera.y = ease(camera.y, eyeY + target.y * target.strength * 0.16 * parallax, 5, dt);
      camera.z = ease(camera.z, eyeZ + parallax * (Math.sin(time * 0.29) * 0.052 + pointer.strength * 0.12), 4, dt);
      while (bursts.length && now - bursts[0].at > burstDuration * 1000) bursts.shift();
      waves.fill(0);
      bursts.forEach(({ x, y, at }, i) => waves.set([x, y, (now - at) / 1000, 1], i * 4));
    }
    draw({ width: canvas.width, height: canvas.height, density, lens, time: moving ? now / 1000 : 0, camera, pointer, motion, waves });
  };
  const tick = now => {
    frame = 0;
    if (!animated()) return;
    render(now);
    frame = requestAnimationFrame(tick);
  };
  const request = () => { if (!frame && animated()) frame = requestAnimationFrame(tick); };
  const resize = () => {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height || contextLost) return;
    density = Math.min(window.devicePixelRatio || 1, coarsePointer ? 1.65 : 2, Math.sqrt(4200000 / (width * height)));
    const pixelWidth = Math.round(width * density), pixelHeight = Math.round(height * density);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    const aspect = width / height;
    lens.y = canopy ? lensTangent * Math.min(1, photoAspect / aspect) / 1.08 : Math.min(1.04, Math.max(lensTangent, 0.48 / aspect));
    lens.x = lens.y * aspect;
    render();
    request();
  };

  const setMotion = () => {
    stop();
    const interactive = Boolean(gl && !reduced.matches);
    stage.dataset.forestMotion = reduced.matches ? 'reduced' : 'full';
    stage.setAttribute('role', interactive ? 'button' : 'img');
    stage.setAttribute('aria-label', interactive
      ? `${sceneName}. Move to explore. Click, tap or press Enter to send a wave.`
      : `${sceneName} made of points`);
    if (interactive) stage.tabIndex = 0;
    else stage.removeAttribute('tabindex');
    if (reduced.matches || document.hidden) {
      Object.assign(camera, { yaw: 0, pitch, x: 0, y: eyeY, z: eyeZ });
      Object.assign(target, { strength: 0, vx: 0, vy: 0 });
      Object.assign(motion, { x: 0, y: 0 });
      pointer.strength = 0;
      bursts.length = 0;
      waves.fill(0);
      lastPointer = null;
      press = null;
    }
    if (!contextLost && !document.hidden) resize();
  };
  const location = event => {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: clamp((event.clientX - bounds.left) / bounds.width * 2 - 1, -1.05, 1.05),
      y: clamp(1 - (event.clientY - bounds.top) / bounds.height * 2, -1.05, 1.05)
    };
  };
  const aim = event => {
    if (!animated() || !event.isPrimary) return;
    const position = location(event);
    if (lastPointer) {
      const seconds = Math.max(0.009, (event.timeStamp - lastPointer.time) / 1000);
      target.vx = clamp((position.x - lastPointer.x) / seconds * 0.15, -1.55, 1.55);
      target.vy = clamp((position.y - lastPointer.y) / seconds * 0.15, -1.55, 1.55);
    }
    Object.assign(target, position, { strength: 1 });
    lastPointer = { ...position, time: event.timeStamp };
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 12) press.dragged = true;
  };
  const clearPointer = () => {
    lastPointer = null;
    target.strength = 0;
  };
  const pulse = (x, y) => {
    if (!animated()) return;
    if (bursts.length === burstLimit) bursts.shift();
    bursts.push({ x, y, at: performance.now() });
  };

  canvas.addEventListener('pointermove', aim, { passive: true });
  canvas.addEventListener('pointerleave', clearPointer);
  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || !animated()) return;
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, dragged: false };
    if (event.pointerType === 'touch') canvas.setPointerCapture(event.pointerId);
    aim(event);
  }, { passive: true });
  canvas.addEventListener('pointerup', event => {
    if (press?.id !== event.pointerId) return;
    if (!press.dragged) {
      const point = location(event);
      pulse(point.x, point.y);
    }
    press = null;
    if (event.pointerType === 'touch') clearPointer();
  });
  canvas.addEventListener('pointercancel', () => { press = null; clearPointer(); });
  stage.addEventListener('keydown', event => {
    if (event.target !== stage || event.repeat || !['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    pulse(0, 0);
  });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    contextLost = true;
    stop();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    draw = makeWebGLRenderer(gl, points, canopy);
    contextLost = false;
    setMotion();
  });
  reduced.addEventListener('change', setMotion);
  document.addEventListener('visibilitychange', setMotion);
  new ResizeObserver(resize).observe(canvas);
  setMotion();
}

const stage = document.querySelector('#forest-stage');
const canvas = document.querySelector('#forest-canvas');
if (stage && canvas) mountForest(stage, canvas);
