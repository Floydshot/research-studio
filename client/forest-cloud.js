import { forestAspect, forestPointStride as floatsPerPoint } from './forest-canopy.js';

const cameraDistance = 3.8;
export const forestPulseLimit = 8;
export const forestPulseLifetime = 1.13;
const sceneCount = 3;
const focalCenters = [[.116, -.10], [0, -.09], [-.31, -.10]];
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const smooth = value => value * value * (3 - 2 * value);
const softRange = (value, start, end) => smooth(clamp((value - start) / (end - start), 0, 1));

export function forestColorReveal(distance, strength) {
  return (1 - softRange(distance, 0.06, 0.46)) * strength;
}

export function forestEdgeFade(x, y, scaleX, scaleY, aspect, scatter, flying = 0) {
  const edge = Math.min((1 - Math.abs(x)) / scaleX * aspect, (1 - Math.abs(y)) / scaleY);
  const moving = Math.max(softRange(scatter, 0.025, 0.24), flying);
  return 1 - moving * (1 - softRange(edge, 0.028, 0.225));
}

export function forestKickForce(dx, dy, age, power) {
  if (age <= 0 || age >= forestPulseLifetime || power <= 0) return 0;
  const distance = Math.hypot(dx, dy * .66);
  if (distance >= .92) return 0;
  const time = age - Math.min(.09, distance * .10);
  const envelope = softRange(time, 0, .15) * (1 - softRange(time, .15, 1.02));
  return envelope * (1 - softRange(distance, .10, .92)) * power;
}

export function moveForestCluster(x, y, z, ax, ay, az, force, response, result) {
  const direction = Math.cos(ax * 11 + ay * 8) >= 0 ? 1 : -1;
  const amount = direction * clamp(force * response / (1 + force * .25), 0, 1.10);
  const roll = amount * .134;
  const yaw = amount * .105;
  const dx = (x - ax) * forestAspect;
  const dy = y - ay;
  const dz = z - az;
  const turnedX = dx * Math.cos(yaw) + dz * Math.sin(yaw);
  result[0] = ax + (turnedX * Math.cos(roll) - dy * Math.sin(roll) + amount * .045) / forestAspect;
  result[1] = ay + turnedX * Math.sin(roll) + dy * Math.cos(roll) + Math.abs(amount) * .016;
  result[2] = az + dz * Math.cos(yaw) - dx * Math.sin(yaw);
}

export function forestHoverOffset(dx, dy, strength, turn, result) {
  const distance = Math.hypot(dx, dy * 1.18);
  const falloff = (1 - softRange(distance, .018, .27)) * strength / (.105 + distance);
  result[0] = (dx * .078 - dy * turn * .071) * falloff;
  result[1] = (dy * .078 + dx * turn * .071) * falloff;
}

export function forestClickOffset(dx, dy, age, power, result) {
  const distance = Math.hypot(dx, dy * 1.12);
  const envelope = softRange(age, 0, .11) * (1 - softRange(age, .11, .75));
  const strength = envelope * (1 - softRange(distance, .045, .30)) * power;
  result[0] = (.008 + dx * .024 / (.085 + distance)) * strength;
  result[1] = (.014 + dy * .024 / (.085 + distance)) * strength;
}

function normalizedWeights(frame, reducedMotion) {
  if (!reducedMotion && frame.weights?.length === sceneCount) {
    const weights = Array.from(frame.weights, value => Number.isFinite(value) ? Math.max(0, value) : 0);
    const total = weights[0] + weights[1] + weights[2];
    if (total > 0) return weights.map(value => value / total);
  }
  const target = Number.isInteger(frame.target) ? clamp(frame.target, 0, sceneCount - 1) : 0;
  const weights = [0, 0, 0];
  weights[target] = 1;
  return weights;
}

export function forestView(width, height, frame, reducedMotion = false) {
  const aspect = width / Math.max(1, height);
  const time = reducedMotion ? 0 : frame.time;
  const strength = reducedMotion ? 0 : frame.pointerStrength;
  const yaw = reducedMotion ? 0 : Math.sin(time * 0.28) * 0.083;
  const pitch = reducedMotion ? 0 : Math.sin(time * 0.19) * 0.010;
  const weights = normalizedWeights(frame, reducedMotion);
  const scatter = Math.sin(Math.PI * Math.min(0.5, 1 - Math.max(...weights)));
  const portrait = 1 - softRange(aspect, .63, 1.43);
  return {
    aspect,
    cover: Math.max(1, aspect / forestAspect) * 1.13,
    focalX: portrait * weights.reduce((sum, weight, scene) => sum + focalCenters[scene][0] * weight, 0),
    focalY: portrait * weights.reduce((sum, weight, scene) => sum + focalCenters[scene][1] * weight, 0),
    sizeScale: clamp(1.06 + .18 * width / 920, 1.10, 1.25),
    time,
    strength,
    turn: reducedMotion ? 0 : clamp(frame.pointerTurn ?? 0, -1, 1),
    weights,
    scatter,
    opacity: 1 - 0.98 * smooth(clamp((scatter - 0.12) / 0.88, 0, 1)),
    yawCos: Math.cos(yaw), yawSin: Math.sin(yaw),
    pitchCos: Math.cos(pitch), pitchSin: Math.sin(pitch)
  };
}

// Shares the neutral image alignment, yaw, pitch and near-plane guard with WebGL.
export function projectForestPoint(x, y, z, view, result = new Float32Array(4)) {
  const rest = 1 - z / cameraDistance;
  const worldX = (x - view.focalX) * forestAspect * view.cover * rest;
  const worldY = (y - view.focalY) * view.cover * rest;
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
in vec4 aAnchorA;
in vec3 aPointB;
in vec3 aColorB;
in vec2 aStyleB;
in vec3 aRevealB;
in vec4 aAnchorB;
in vec3 aPointC;
in vec3 aColorC;
in vec2 aStyleC;
in vec3 aRevealC;
in vec4 aAnchorC;
uniform vec4 uRotation;
uniform vec3 uLayout;
uniform vec2 uFocal;
uniform vec3 uWeights;
uniform vec2 uTransition;
uniform vec4 uPointer;
uniform vec3 uReveal;
uniform vec2 uViewportScale;
uniform vec4 uPulses[${forestPulseLimit}];
uniform int uKickCount;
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
  float worldX = (position.x - uFocal.x) * ${forestAspect.toFixed(2)} * uLayout.y * rest;
  float worldY = (position.y - uFocal.y) * uLayout.y * rest;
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

vec3 kickCluster(vec3 position, vec4 anchor) {
  vec2 metric = vec2(uLayout.x, 1.0);
  vec2 projectedAnchor = project(anchor.xyz).xy;
  float force = 0.0;
  for (int i = 0; i < uKickCount; i++) {
    vec4 pulse = uPulses[i];
    vec2 delta = (projectedAnchor - pulse.xy) * metric;
    float distance = length(delta * vec2(1.0, 0.66));
    float time = pulse.z - min(0.09, distance * 0.10);
    float envelope = smoothstep(0.0, 0.15, time) * (1.0 - smoothstep(0.15, 1.02, time));
    force += envelope * (1.0 - smoothstep(0.10, 0.92, distance)) * pulse.w;
  }
  if (force <= 0.0) return position;
  float direction = cos(anchor.x * 11.0 + anchor.y * 8.0) >= 0.0 ? 1.0 : -1.0;
  float amount = direction * clamp(force * anchor.w / (1.0 + force * 0.25), 0.0, 1.10);
  float roll = amount * 0.134;
  float yaw = amount * 0.105;
  vec3 delta = position - anchor.xyz;
  delta.x *= ${forestAspect.toFixed(2)};
  float turnedX = delta.x * cos(yaw) + delta.z * sin(yaw);
  return anchor.xyz + vec3(
    (turnedX * cos(roll) - delta.y * sin(roll) + amount * 0.045) / ${forestAspect.toFixed(2)},
    turnedX * sin(roll) + delta.y * cos(roll) + abs(amount) * 0.016,
    delta.z * cos(yaw) - delta.x * sin(yaw)
  );
}

void main() {
  vec3 seed = pointSeed();
  float scatter = uTransition.x;
  // The same weights drive position and paint, even after an interrupted switch.
  vec3 position = aPointA * uWeights.x + aPointB * uWeights.y + aPointC * uWeights.z;
  vec2 style = aStyleA * uWeights.x + aStyleB * uWeights.y + aStyleC * uWeights.z;
  vec3 color = aColorA * uWeights.x + aColorB * uWeights.y + aColorC * uWeights.z;
  float flying = style.y * uMotion;
  vec3 direction = (seed - 0.5) * vec3(1.02, 0.87, 1.28);
  vec2 turn = vec2(-position.y, position.x) * (0.20 + seed.x * 0.19);
  position += scatter * (direction + vec3(position.xy * 0.14 + turn, 0.05));
  if (uKickCount > 0 && flying < 0.01) {
    vec4 anchor = aAnchorA * uWeights.x + aAnchorB * uWeights.y + aAnchorC * uWeights.z;
    anchor.w *= 1.0 - scatter * 0.76;
    if (anchor.w > 0.0) position = kickCluster(position, anchor);
  }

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

  if (uPointer.z > 0.0) {
    vec2 offset = (projected.xy - uPointer.xy) * metric;
    float distance = length(offset * vec2(1.0, 1.18));
    float falloff = (1.0 - smoothstep(0.018, 0.27, distance)) * uPointer.z * (1.0 - flying * 0.70);
    vec2 tangent = vec2(-offset.y, offset.x);
    vec2 shift = (offset * 0.078 + tangent * uPointer.w * 0.071) * falloff / (0.105 + distance);
    projected.xy += shift / metric;
  }
  if (uKickCount > 0 && flying < 0.01) {
    vec2 shift = vec2(0.0);
    for (int i = 0; i < uKickCount; i++) {
      vec4 pulse = uPulses[i];
      vec2 offset = (projected.xy - pulse.xy) * metric;
      float distance = length(offset * vec2(1.0, 1.12));
      float envelope = smoothstep(0.0, 0.11, pulse.z) * (1.0 - smoothstep(0.11, 0.75, pulse.z));
      float strength = envelope * (1.0 - smoothstep(0.045, 0.30, distance)) * pulse.w;
      shift += (vec2(0.008, 0.014) + offset * 0.024 / (0.085 + distance)) * strength;
    }
    projected.xy += shift / (metric * (1.0 + length(shift) * 5.0));
  }
  vec2 fullClip = projected.xy * uViewportScale;
  gl_Position = vec4(fullClip, clamp(-projected.z * 0.36, -0.95, 0.95), 1.0);
  float revealDistance = length((projected.xy - uReveal.xy) * metric);
  float reveal = (1.0 - smoothstep(0.06, 0.46, revealDistance)) * uReveal.z * (1.0 - style.y);
  if (reveal > 0.0) {
    vec3 surfaceColor = aRevealA * uWeights.x + aRevealB * uWeights.y + aRevealC * uWeights.z;
    color = mix(color, surfaceColor, reveal);
  }

  float depthSize = pow(${cameraDistance.toFixed(2)} / max(1.45, ${cameraDistance.toFixed(2)} - projected.z), 0.38);
  float diameter = clamp(style.x * uLayout.z * depthSize, 0.59, 4.1);
  gl_PointSize = mix(diameter, clamp(diameter * 5.2, 6.2, 17.0), flying) * uDensity;
  float alpha = pow(uTransition.y, mix(0.85, 1.40, seed.x)) * (0.72 + 0.28 * seed.z);
  alpha *= mix(1.0, 0.63 + 0.37 * pow(0.5 + 0.5 * sin(uTime * 2.4 + seed.x * 21.3), 2.0), flying);
  // Coordinates beyond the artwork reach the larger canvas; fade only moving spill at its edge.
  vec2 spaceToEdge = (vec2(1.0) - abs(fullClip)) / uViewportScale * metric;
  float edge = min(spaceToEdge.x, spaceToEdge.y);
  float spill = max(smoothstep(0.025, 0.24, scatter), flying);
  alpha *= mix(1.0, smoothstep(0.028, 0.225, edge), spill);
  vColor = vec4(color, alpha);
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
  if (!Array.isArray(scenes) || scenes.length !== sceneCount || scenes.some(points => !(points instanceof Float32Array) || !points.length || points.length !== scenes[0].length || points.length % floatsPerPoint !== 0)) return null;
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
    const side = 'ABC'[index];
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
    for (const [component, size, offset] of [['Point', 3, 0], ['Color', 3, 12], ['Style', 2, 24], ['Reveal', 3, 32], ['Anchor', 4, 44]]) {
      const location = gl.getAttribLocation(program, 'a' + component + side);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, floatsPerPoint * Float32Array.BYTES_PER_ELEMENT, offset);
    }
    return buffer;
  });
  const uniform = Object.fromEntries(['uRotation', 'uLayout', 'uFocal', 'uWeights', 'uTransition', 'uPointer', 'uReveal', 'uViewportScale', 'uPulses[0]', 'uKickCount', 'uTime', 'uDensity', 'uMotion']
    .map(name => [name, gl.getUniformLocation(program, name)]));
  const pulses = new Float32Array(forestPulseLimit * 4);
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
      let pulseCount = 0;
      if (!reduced && frame.pulses) {
        const start = Math.max(0, frame.pulses.length - forestPulseLimit);
        for (let i = start; i < frame.pulses.length; i++) {
          const pulse = frame.pulses[i];
          const age = view.time - pulse.time;
          if (age <= 0 || age >= forestPulseLifetime || pulse.power <= 0) continue;
          pulses.set([pulse.x, pulse.y, age, pulse.power], pulseCount * 4);
          pulseCount++;
        }
      }
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform4f(uniform.uRotation, view.yawCos, view.yawSin, view.pitchCos, view.pitchSin);
      gl.uniform3f(uniform.uLayout, view.aspect, view.cover, view.sizeScale);
      gl.uniform2f(uniform.uFocal, view.focalX, view.focalY);
      gl.uniform3fv(uniform.uWeights, view.weights);
      gl.uniform2f(uniform.uTransition, view.scatter, view.opacity);
      gl.uniform4f(uniform.uPointer, frame.pointerX, frame.pointerY, view.strength, view.turn);
      gl.uniform3f(uniform.uReveal, frame.revealX ?? frame.pointerX, frame.revealY ?? frame.pointerY, reduced ? 0 : frame.revealStrength ?? view.strength);
      gl.uniform2f(uniform.uViewportScale, sceneWidth / width, sceneHeight / height);
      if (pulseCount) gl.uniform4fv(uniform['uPulses[0]'], pulses, 0, pulseCount * 4);
      gl.uniform1i(uniform.uKickCount, pulseCount);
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
