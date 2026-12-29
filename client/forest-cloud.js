import { forestPointStride as floatsPerPoint } from './forest-canopy.js';

const photoAspect = 1.5;
const cameraDistance = 3.8;
const pulseLimit = 5;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const smooth = value => value * value * (3 - 2 * value);
const softRange = (value, start, end) => smooth(clamp((value - start) / (end - start), 0, 1));

export function forestColorReveal(distance, strength) {
  return (1 - softRange(distance, 0.04, 0.40)) * strength;
}

export function forestEdgeFade(x, y, scaleX, scaleY, aspect, scatter, flying = 0) {
  const edge = Math.min((1 - Math.abs(x)) / scaleX * aspect, (1 - Math.abs(y)) / scaleY);
  const moving = Math.max(softRange(scatter, 0.025, 0.24), flying);
  return 1 - moving * (1 - softRange(edge, 0.028, 0.225));
}

export function forestView(width, height, frame, reducedMotion = false) {
  const aspect = width / Math.max(1, height);
  const time = reducedMotion ? 0 : frame.time;
  const strength = reducedMotion ? 0 : frame.pointerStrength;
  const yaw = reducedMotion ? 0 : clamp(Math.sin(time * 0.28) * 0.117 + frame.pointerX * strength * 0.074, -0.174, 0.174);
  const pitch = reducedMotion ? 0 : Math.sin(time * 0.19) * 0.010 + frame.pointerY * strength * 0.061;
  const blend = reducedMotion ? frame.target : frame.from + (frame.target - frame.from) * smooth(clamp(frame.progress, 0, 1));
  const scatter = Math.max(0, Math.sin(Math.PI * blend));
  return {
    aspect,
    cover: Math.min(1, aspect / photoAspect),
    sizeScale: clamp(Math.sqrt(width / 920), 0.60, 1.25),
    time,
    strength,
    blend,
    scatter,
    opacity: 1 - 0.98 * smooth(clamp((scatter - 0.12) / 0.88, 0, 1)),
    yawCos: Math.cos(yaw), yawSin: Math.sin(yaw),
    pitchCos: Math.cos(pitch), pitchSin: Math.sin(pitch)
  };
}

// Shares the neutral image alignment, yaw, pitch and near-plane guard with WebGL.
export function projectForestPoint(x, y, z, view, result = new Float32Array(4)) {
  const rest = 1 - z / cameraDistance;
  const worldX = x * photoAspect * view.cover * rest;
  const worldY = y * view.cover * rest;
  const turnedX = view.yawCos * worldX + view.yawSin * z;
  const yawDepth = view.yawCos * z - view.yawSin * worldX;
  const turnedY = view.pitchCos * worldY + view.pitchSin * yawDepth;
  const depth = view.pitchCos * yawDepth - view.pitchSin * worldY;
  const perspective = cameraDistance / Math.max(1.45, cameraDistance - depth);
  result[0] = turnedX * perspective / view.aspect;
  result[1] = turnedY * perspective;
  result[2] = clamp(-depth * 0.36, -0.95, 0.95);
  result[3] = perspective;
  return result;
}

const vertexSource = `#version 300 es
precision highp float;
precision highp int;

in vec3 aPointA;
in vec3 aColorA;
in vec2 aStyleA;
in vec3 aRevealA;
in vec3 aPointB;
in vec3 aColorB;
in vec2 aStyleB;
in vec3 aRevealB;
uniform vec4 uRotation;
uniform vec3 uLayout;
uniform vec3 uTransition;
uniform vec3 uPointer;
uniform vec3 uReveal;
uniform vec2 uViewportScale;
uniform vec4 uPulses[${pulseLimit}];
uniform float uTime;
uniform float uDensity;
uniform float uMotion;
out vec4 vColor;
out vec3 vTrail;

vec3 pointSeed() {
  uint state = uint(gl_VertexID) * 747796405u + 2891336453u;
  uint folded = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  uint bits = (folded >> 22u) ^ folded;
  return vec3(float(bits & 1023u), float((bits >> 10u) & 1023u), float((bits >> 20u) & 1023u)) / 1023.0;
}

vec3 project(vec3 position) {
  float rest = 1.0 - position.z / ${cameraDistance.toFixed(2)};
  float worldX = position.x * ${photoAspect.toFixed(2)} * uLayout.y * rest;
  float worldY = position.y * uLayout.y * rest;
  float turnedX = uRotation.x * worldX + uRotation.y * position.z;
  float yawDepth = uRotation.x * position.z - uRotation.y * worldX;
  float turnedY = uRotation.z * worldY + uRotation.w * yawDepth;
  float depth = uRotation.z * yawDepth - uRotation.w * worldY;
  float perspective = ${cameraDistance.toFixed(2)} / max(1.45, ${cameraDistance.toFixed(2)} - depth);
  return vec3(turnedX * perspective / uLayout.x, turnedY * perspective, depth);
}

vec3 flight(float time, vec3 seed) {
  float phase = seed.y * 6.283;
  return vec3((0.23 + 0.18 * seed.z) * sin(time * (0.33 + 0.40 * seed.x) + phase),
              (0.11 + 0.09 * seed.x) * sin(time * (0.24 + 0.39 * seed.z) + phase * 1.3),
              0.21 * sin(time * 0.48 + phase * 1.7));
}

void main() {
  vec3 seed = pointSeed();
  float progress = uTransition.x;
  float scatter = uTransition.y;
  // All particles follow the same reversible blend coordinate even when interrupted.
  float pointMix = smoothstep(0.10 * seed.x, 0.90 + 0.10 * seed.y, progress);
  vec3 position = mix(aPointA, aPointB, pointMix);
  vec2 style = mix(aStyleA, aStyleB, pointMix);
  vec3 color = mix(aColorA, aColorB, pointMix);
  float flying = style.y * uMotion;
  vec3 direction = (seed - 0.5) * vec3(1.02, 0.87, 1.28);
  vec2 turn = vec2(-position.y, position.x) * (0.20 + seed.x * 0.19);
  position += scatter * (direction + vec3(position.xy * 0.14 + turn, 0.05));

  vec3 projected = project(position);
  vec2 metric = vec2(uLayout.x, 1.0);
  if (flying > 0.01) {
    vec3 currentFlight = flight(uTime, seed) * flying;
    vec3 earlierFlight = flight(uTime - 0.10, seed) * flying;
    projected = project(position + currentFlight);
    vec2 change = (projected.xy - project(position + earlierFlight).xy) * metric;
    vec2 axis = change + vec2(0.0001, -0.0001);
    vTrail = vec3(normalize(axis), flying);
  } else {
    vTrail = vec3(0.0, 1.0, 0.0);
  }

  vec2 cursorDelta = (projected.xy - uPointer.xy) * metric;
  float cursorDistance = length(cursorDelta);
  float brush = exp(-dot(cursorDelta, cursorDelta) * 14.0) * uPointer.z;
  vec2 grain = seed.yz - 0.5;
  vec2 shift = brush * (cursorDelta / (0.11 + cursorDistance) * 0.035 + grain * 0.020);
  float pressure = brush * 0.05;
  for (int i = 0; i < ${pulseLimit}; i++) {
    vec4 pulse = uPulses[i];
    if (pulse.w <= 0.0) continue;
    vec2 delta = (projected.xy - pulse.xy) * metric;
    float distance = length(delta);
    float elapsed = max(0.0, pulse.z - distance * 0.23 - seed.x * 0.045);
    float reach = 0.14 + pulse.z * 0.44;
    float weight = exp(-dot(delta, delta) / (reach * reach));
    float force = sin(elapsed * 10.1) * exp(-elapsed * 3.65) * weight * pulse.w;
    shift += force * (delta / (0.10 + distance) * 0.105 + grain * 0.057);
    pressure += max(0.0, force) * (0.08 + seed.y * 0.12);
  }
  projected.xy += shift / metric * mix(0.72, 1.15, smoothstep(-0.65, 0.8, projected.z));
  vec2 fullClip = projected.xy * uViewportScale;
  gl_Position = vec4(fullClip, clamp(-projected.z * 0.36, -0.95, 0.95), 1.0);
  float revealDistance = length((projected.xy - uReveal.xy) * metric);
  float reveal = (1.0 - smoothstep(0.04, 0.40, revealDistance)) * uReveal.z * (1.0 - style.y);
  if (reveal > 0.0) color = mix(color, mix(aRevealA, aRevealB, pointMix), reveal);

  float depthSize = pow(${cameraDistance.toFixed(2)} / max(1.45, ${cameraDistance.toFixed(2)} - projected.z), 0.38);
  float diameter = clamp(style.x * uLayout.z * depthSize * (1.0 + pressure * 0.42), 0.59, 4.1);
  gl_PointSize = mix(diameter, clamp(diameter * 5.2, 6.2, 17.0), flying) * uDensity;
  float alpha = pow(uTransition.z, mix(0.85, 1.40, seed.x)) * (0.72 + 0.28 * seed.z);
  alpha *= mix(1.0, 0.63 + 0.37 * pow(0.5 + 0.5 * sin(uTime * 2.4 + seed.x * 21.3), 2.0), flying);
  // Coordinates beyond the artwork reach the larger canvas; fade only moving spill at its edge.
  vec2 spaceToEdge = (vec2(1.0) - abs(fullClip)) / uViewportScale * metric;
  float edge = min(spaceToEdge.x, spaceToEdge.y);
  float spill = max(smoothstep(0.025, 0.24, scatter), flying);
  alpha *= mix(1.0, smoothstep(0.028, 0.225, edge), spill);
  vColor = vec4(clamp(color * (1.0 + pressure * 0.94 * (1.0 - reveal)), 0.0, 1.0), alpha);
}`;

const fragmentSource = `#version 300 es
precision mediump float;

in vec4 vColor;
in vec3 vTrail;
out vec4 outColor;

void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  uv.y *= -1.0;
  float alpha = 1.0 - smoothstep(0.43, 1.05, length(uv));
  if (vTrail.z > 0.01) {
    vec2 heading = vTrail.xy;
    float tip = 1.0 - smoothstep(0.10, 0.26, length(uv - heading * 0.40));
    float along = dot(uv, heading);
    float across = dot(uv, vec2(-heading.y, heading.x));
    float wake = smoothstep(-0.96, 0.32, along) * (1.0 - smoothstep(0.31, 0.50, along));
    wake *= exp(-across * across * 51.0);
    alpha = mix(alpha, max(tip, wake * 0.49), vTrail.z);
  }
  alpha *= vColor.a;
  if (alpha < 0.032) discard;
  outColor = vec4(vColor.rgb, alpha);
}`;

function makeShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

export function createForestCloud(canvas, scenes, reducedMotion = false) {
  if (!Array.isArray(scenes) || scenes.length !== 2 || scenes.some(points => !(points instanceof Float32Array) || !points.length || points.length % floatsPerPoint !== 0) || scenes[0].length !== scenes[1].length) return null;
  let gl;
  try { gl = canvas.getContext('webgl2', { alpha: true, antialias: false, powerPreference: 'low-power' }); } catch { return null; }
  if (!gl) return null;
  const vertex = makeShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = makeShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  if (!vertex || !fragment) {
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
    return null;
  }
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  gl.useProgram(program);

  const buffers = scenes.map((points, index) => {
    const side = index === 0 ? 'A' : 'B';
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
    for (const [component, size, offset] of [['Point', 3, 0], ['Color', 3, 12], ['Style', 2, 24], ['Reveal', 3, 32]]) {
      const location = gl.getAttribLocation(program, 'a' + component + side);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, floatsPerPoint * Float32Array.BYTES_PER_ELEMENT, offset);
    }
    return buffer;
  });
  const uniform = Object.fromEntries(['uRotation', 'uLayout', 'uTransition', 'uPointer', 'uReveal', 'uViewportScale', 'uPulses[0]', 'uTime', 'uDensity', 'uMotion']
    .map(name => [name, gl.getUniformLocation(program, name)]));
  const pulses = new Float32Array(pulseLimit * 4);
  const count = scenes[0].length / floatsPerPoint;
  let width = 1, height = 1, sceneWidth = 1, sceneHeight = 1, density = 1, destroyed = false;
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  return {
    resize(nextWidth, nextHeight, pixelRatio, nextSceneWidth = nextWidth, nextSceneHeight = nextHeight) {
      if (destroyed) return;
      width = Math.max(1, nextWidth);
      height = Math.max(1, nextHeight);
      sceneWidth = Math.max(1, nextSceneWidth);
      sceneHeight = Math.max(1, nextSceneHeight);
      density = Math.max(0.5, pixelRatio || 1);
      const physicalWidth = Math.round(width * density);
      const physicalHeight = Math.round(height * density);
      if (canvas.width !== physicalWidth) canvas.width = physicalWidth;
      if (canvas.height !== physicalHeight) canvas.height = physicalHeight;
      gl.viewport(0, 0, canvas.width, canvas.height);
    },
    render(frame) {
      if (destroyed || gl.isContextLost()) return;
      const reduced = frame.reducedMotion ?? reducedMotion;
      const view = forestView(sceneWidth, sceneHeight, frame, reduced);
      pulses.fill(0);
      if (!reduced && frame.pulses) {
        const start = Math.max(0, frame.pulses.length - pulseLimit);
        for (let i = start; i < frame.pulses.length; i++) {
          const pulse = frame.pulses[i];
          const age = Math.max(0, view.time - pulse.time);
          if (age <= 1.65) pulses.set([pulse.x, pulse.y, age, pulse.power], (i - start) * 4);
        }
      }
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform4f(uniform.uRotation, view.yawCos, view.yawSin, view.pitchCos, view.pitchSin);
      gl.uniform3f(uniform.uLayout, view.aspect, view.cover, view.sizeScale);
      gl.uniform3f(uniform.uTransition, view.blend, view.scatter, view.opacity);
      gl.uniform3f(uniform.uPointer, frame.pointerX, frame.pointerY, view.strength);
      gl.uniform3f(uniform.uReveal, frame.revealX ?? frame.pointerX, frame.revealY ?? frame.pointerY, reduced ? 0 : frame.revealStrength ?? view.strength);
      gl.uniform2f(uniform.uViewportScale, sceneWidth / width, sceneHeight / height);
      gl.uniform4fv(uniform['uPulses[0]'], pulses);
      gl.uniform1f(uniform.uTime, view.time);
      gl.uniform1f(uniform.uDensity, density);
      gl.uniform1f(uniform.uMotion, Number(!reduced));
      gl.drawArrays(gl.POINTS, 0, count);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      buffers.forEach(buffer => gl.deleteBuffer(buffer));
      gl.deleteProgram(program);
    }
  };
}
