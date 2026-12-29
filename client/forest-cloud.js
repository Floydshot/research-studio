import { forestAspect, forestPointStride as floatsPerPoint } from './forest-canopy.js?v=forest-photo-album';

const cameraDistance = 3.8;
export const forestPulseLimit = 8;
export const forestPulseLifetime = 2.65;
const localPulseWidth = .088;
const widePulseWidth = .15;
const shaderLayers = 4;
export const forestSceneLimit = 8;
export const forestSwirlRadius = 1.77;
const defaultFocalCenters = [[.116, -.10], [0, -.09], [-.31, -.10], [0, 0]];
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const smooth = value => value * value * (3 - 2 * value);
const softRange = (value, start, end) => smooth(clamp((value - start) / (end - start), 0, 1));

export function forestColorReveal(distance, strength) {
  return (1 - softRange(distance, 0.06, 0.46)) * strength;
}

export function forestEdgeFade(x, y, scaleX, scaleY, aspect, scatter, flying = 0, swirl = 0) {
  const edge = Math.min((1 - Math.abs(x)) / scaleX * aspect, (1 - Math.abs(y)) / scaleY);
  const moving = Math.max(softRange(scatter - swirl, 0.025, 0.24), flying);
  return 1 - moving * (1 - softRange(edge, 0.028, 0.225));
}

export function forestPulseDuration(wide) {
  return wide ? forestPulseLifetime : 1.27;
}

export function prepareForestPulses(pulses, time, aspect) {
  const active = [];
  for (const pulse of pulses?.slice(-forestPulseLimit) ?? []) {
    const age = (time - pulse.time) / forestPulseDuration(pulse.wide);
    if (age <= 0 || age >= 1 || pulse.power <= 0) continue;
    const progress = 1 - (1 - age) ** 1.55;
    const reach = pulse.wide
      ? Math.hypot((1 + Math.abs(pulse.x)) * aspect, 1 + Math.abs(pulse.y)) * 1.13 + .07
      : .37;
    const envelope = softRange(age, 0, .12) * (1 - softRange(age, pulse.wide ? .69 : .48, 1));
    const amplitude = pulse.power * envelope * (pulse.wide ? -.76 : 1);
    // A slowly drifting direction and a smaller ripple shape one continuous crest.
    const phase = Number.isFinite(pulse.phase) ? pulse.phase : 0;
    const tilt = phase + .34 * Math.sin(age * Math.PI);
    const wobble = phase * 1.73 - age * 1.35;
    const bias = .075 + .021 * Math.sin(phase + age * 4.5);
    const ripple = .043 + .014 * Math.cos(phase - age * 5.2);
    const shape = [bias * Math.cos(tilt), bias * Math.sin(tilt), ripple * Math.cos(wobble), ripple * Math.sin(wobble)];
    active.push({ x: pulse.x, y: pulse.y, radius: reach * progress, amplitude, shape });
  }
  return active;
}

// The crest passes a point once and leaves the forest still behind it.
export function forestPulseForce(distance, pulse, offsetX = 0, offsetY = 0) {
  const wide = pulse.amplitude < 0;
  if (!wide && distance > .44) return 0;
  const width = wide ? widePulseWidth : localPulseWidth;
  const [biasX, biasY, rippleX, rippleY] = pulse.shape ?? [0, 0, 0, 0];
  const x = offsetX / Math.max(distance, .00001);
  const y = offsetY / Math.max(distance, .00001);
  const stretch = 1 + biasX * x + biasY * y + rippleX * x * (4 * x * x - 3) + rippleY * y * (3 - 4 * y * y);
  const crest = 1 - softRange(Math.abs(distance - pulse.radius * stretch), 0, width);
  const range = wide ? 1 : 1 - softRange(distance / stretch, .28, .38);
  return crest * range * Math.abs(pulse.amplitude);
}

export function validForestScene(points, length) {
  return points instanceof Float32Array && length > 0 && points.length === length && length % floatsPerPoint === 0;
}

export function forestSceneLength(scenes) {
  if (!Array.isArray(scenes) || scenes.length > forestSceneLimit) return 0;
  const length = scenes.find(Boolean)?.length ?? 0;
  return scenes.every(points => points == null || validForestScene(points, length)) ? length : 0;
}

function normalizedWeights(frame, reducedMotion, scenes, limit) {
  const requested = Number.isInteger(frame.target) ? clamp(frame.target, 0, forestSceneLimit - 1) : 0;
  const count = scenes?.length || clamp(Math.max(requested + 1, frame.weights?.length ?? 0), 3, forestSceneLimit);
  const available = index => !scenes?.length || scenes[index] != null;
  const target = requested < count && available(requested) ? requested : scenes?.findIndex(Boolean) ?? 0;
  const weights = Array.from({ length: count }, (_, index) => {
    const value = frame.weights?.[index];
    return !reducedMotion && available(index) && Number.isFinite(value) && value > 0 ? value : 0;
  });
  if (count > limit) {
    const active = weights.flatMap((weight, index) => weight ? [index] : []);
    // Keep an interrupted transition's destination alongside its strongest preceding layers.
    if (active.length > limit) {
      active.sort((a, b) => Number(b === target) - Number(a === target) || weights[b] - weights[a]);
      for (const index of active.slice(limit)) weights[index] = 0;
    }
  }
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total > 0) return weights.map(weight => weight / total);
  weights[Math.max(0, target)] = 1;
  return weights;
}

export function forestView(width, height, frame, reducedMotion = false, scenes, layerLimit = Infinity) {
  const aspect = width / Math.max(1, height);
  const time = reducedMotion ? 0 : frame.time;
  const strength = reducedMotion ? 0 : frame.pointerStrength;
  const yaw = reducedMotion ? 0 : clamp(Math.sin(time * 0.28) * 0.117 + frame.pointerX * strength * 0.074, -0.174, 0.174);
  const pitch = reducedMotion ? 0 : Math.sin(time * 0.19) * 0.010 + frame.pointerY * strength * 0.061;
  const weights = normalizedWeights(frame, reducedMotion, scenes, layerLimit);
  const swirl = reducedMotion ? 0 : clamp(frame.swirl ?? 0, 0, 1);
  const handoff = reducedMotion ? 0 : clamp(frame.handoff ?? 0, 0, 1);
  const verticalFlow = reducedMotion ? 0 : clamp(frame.verticalFlow ?? 0, -1, 1);
  const flight = Math.abs(verticalFlow);
  const blendScatter = Math.sin(Math.PI * Math.min(0.5, 1 - Math.max(...weights)));
  const scatter = frame.swirl === undefined ? Math.max(flight, blendScatter) : Math.max(flight, swirl);
  const opacity = frame.swirl !== undefined ? 1 - Math.max(.12 * flight, .10 * swirl)
    : frame.verticalFlow === undefined ? 1 - 0.98 * smooth(clamp((scatter - 0.12) / 0.88, 0, 1))
    : (1 - flight) ** 1.28;
  const focalCenters = frame.focalCenters ?? defaultFocalCenters;
  const portrait = 1 - softRange(aspect, .63, 1.43);
  return {
    aspect,
    cover: Math.max(1, aspect / forestAspect) * 1.13 * (frame.coverScale ?? 1),
    focalX: portrait * weights.reduce((sum, weight, scene) => sum + (focalCenters[scene]?.[0] ?? 0) * weight, 0),
    focalY: portrait * weights.reduce((sum, weight, scene) => sum + (focalCenters[scene]?.[1] ?? 0) * weight, 0),
    sizeScale: clamp(1.06 + .18 * width / 920, 1.10, 1.25),
    time,
    strength,
    weights,
    scatter,
    swirl,
    handoff,
    verticalFlow,
    opacity,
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
in vec3 aPointB;
in vec3 aColorB;
in vec2 aStyleB;
in vec3 aRevealB;
in vec3 aPointC;
in vec3 aColorC;
in vec2 aStyleC;
in vec3 aRevealC;
in vec3 aPointD;
in vec3 aColorD;
in vec2 aStyleD;
in vec3 aRevealD;
uniform vec4 uRotation;
uniform vec3 uLayout;
uniform vec2 uFocal;
uniform vec4 uWeights;
uniform vec2 uTransition;
uniform float uSwirl;
uniform float uHandoff;
uniform float uVerticalFlow;
uniform vec3 uPointer;
uniform vec3 uReveal;
uniform vec2 uViewportScale;
uniform vec4 uPulses[${forestPulseLimit}];
uniform vec4 uPulseShapes[${forestPulseLimit}];
uniform int uPulseCount;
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

// Spread destinations past the viewport corners, with no rectangular boundary.
vec3 swirlDestination(float time, vec3 seed) {
  float phase = time * (1.7 + 2.7 * seed.z) + 6.283 * seed.y;
  float angle = 6.283 * seed.x;
  vec2 drift = vec2(cos(angle), sin(angle)) * (sqrt(seed.y) * ${forestSwirlRadius});
  drift += vec2(0.23 * sin(phase + 6.283 * seed.x), 0.24 * cos(phase * 0.83 + 4.0 * seed.z));
  float turn = 0.42 * sin(time * 1.6 + drift.y * 1.9) + 0.68 * seed.z - 0.34;
  float c = cos(turn), s = sin(turn);
  vec2 spread = vec2(uLayout.x / ${forestAspect.toFixed(2)}, 1.0) / (uLayout.y * uViewportScale);
  return vec3(uFocal + vec2(drift.x * c - drift.y * s, drift.x * s + drift.y * c) * spread,
              (seed.z - 0.5) * 1.30 + 0.24 * sin(phase * 0.56));
}

void main() {
  vec3 seed = pointSeed();
  float scatter = uTransition.x;
  // The same weights drive position and paint, even after an interrupted switch.
  vec3 position = aPointA * uWeights.x + aPointB * uWeights.y + aPointC * uWeights.z + aPointD * uWeights.w;
  vec2 style = aStyleA * uWeights.x + aStyleB * uWeights.y + aStyleC * uWeights.z + aStyleD * uWeights.w;
  vec3 color = aColorA * uWeights.x + aColorB * uWeights.y + aColorC * uWeights.z + aColorD * uWeights.w;
  float flying = style.y * uMotion * (1.0 - uHandoff);
  if (uVerticalFlow != 0.0) {
    float spread = abs(uVerticalFlow);
    position += vec3(
      spread * ((seed.x - 0.5) * 0.56 + position.x * 0.09),
      uVerticalFlow * (0.47 + seed.y * 1.21),
      spread * (seed.z - 0.5) * 0.46
    );
  } else if (uSwirl == 0.0) {
    vec3 direction = (seed - 0.5) * vec3(1.02, 0.87, 1.28);
    vec2 turn = vec2(-position.y, position.x) * (0.20 + seed.x * 0.19);
    position += scatter * (direction + vec3(position.xy * 0.14 + turn, 0.05));
  }
  if (uSwirl > 0.0) {
    position = mix(position, swirlDestination(uTime, seed), uSwirl);
    vec3 gleam = vec3(0.14, 0.17, 0.15) + 0.12 * seed.x * (0.66 + 0.34 * sin(uTime * 2.7 + seed.z * 16.0));
    color = mix(color, max(color * 1.10, gleam), uSwirl);
    style.x += 0.16 * uSwirl * seed.y;
  }
  if (uHandoff > 0.0) {
    // Both pages use the same seeded field at the document boundary.
    float glint = pow(seed.z, 3.2) * (0.76 + 0.24 * sin(uTime * 1.8 + seed.x * 17.0));
    color = mix(color, vec3(0.24, 0.27, 0.21) + vec3(0.32, 0.25, 0.16) * glint, uHandoff);
    style.x = mix(style.x, 0.91 + 0.54 * seed.y, uHandoff);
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

  vec2 cursorDelta = (projected.xy - uPointer.xy) * metric;
  float brush = exp(-dot(cursorDelta, cursorDelta) * 14.0) * uPointer.z;
  vec2 shift = brush * (cursorDelta / (0.11 + length(cursorDelta)) * 0.035 + (seed.yz - 0.5) * 0.020);
  float pressure = brush * 0.05;
  for (int i = 0; i < uPulseCount; i++) {
    vec4 pulse = uPulses[i];
    vec2 offset = (projected.xy - pulse.xy) * metric;
    float distance = length(offset);
    bool wide = pulse.w < 0.0;
    if (!wide && distance > 0.44) continue;
    vec2 heading = offset / max(distance, 0.00001);
    vec2 tripleHeading = heading * vec2(4.0 * heading.x * heading.x - 3.0, 3.0 - 4.0 * heading.y * heading.y);
    vec4 shape = uPulseShapes[i];
    float stretch = 1.0 + dot(shape.xy, heading) + dot(shape.zw, tripleHeading);
    float width = wide ? ${widePulseWidth} : ${localPulseWidth};
    float crest = 1.0 - smoothstep(0.0, width, abs(distance - pulse.z * stretch));
    float range = wide ? 1.0 : 1.0 - smoothstep(0.28, 0.38, distance / stretch);
    float force = crest * range * abs(pulse.w);
    shift += force * offset / (0.09 + distance) * 0.047;
    pressure += force * (0.052 + seed.y * 0.038);
  }
  shift /= 1.0 + length(shift) * 2.15;
  pressure = min(pressure, 0.29);
  projected.xy += shift / metric * mix(0.72, 1.15, smoothstep(-0.65, 0.8, projected.z));
  vec2 fullClip = projected.xy * uViewportScale;
  gl_Position = vec4(fullClip, clamp(-projected.z * 0.36, -0.95, 0.95), 1.0);
  float revealDistance = length((projected.xy - uReveal.xy) * metric);
  float reveal = (1.0 - smoothstep(0.06, 0.46, revealDistance)) * uReveal.z * (1.0 - style.y);
  if (reveal > 0.0) {
    vec3 surfaceColor = aRevealA * uWeights.x + aRevealB * uWeights.y + aRevealC * uWeights.z + aRevealD * uWeights.w;
    color = mix(color, surfaceColor, reveal);
  }

  float depthSize = pow(${cameraDistance.toFixed(2)} / max(1.45, ${cameraDistance.toFixed(2)} - projected.z), 0.38);
  float diameter = clamp(style.x * uLayout.z * depthSize * (1.0 + pressure * 0.42), 0.59, 4.1);
  gl_PointSize = mix(diameter, clamp(diameter * 5.2, 6.2, 17.0), flying) * uDensity;
  float alpha = pow(uTransition.y, mix(0.85, 1.40, seed.x)) * (0.72 + 0.28 * seed.z);
  alpha *= mix(1.0, 0.63 + 0.37 * pow(0.5 + 0.5 * sin(uTime * 2.4 + seed.x * 21.3), 2.0), flying);
  // Preserve the feather on wandering motes and let the swirl travel through the viewport boundary.
  vec2 spaceToEdge = (vec2(1.0) - abs(fullClip)) / uViewportScale * metric;
  float edge = min(spaceToEdge.x, spaceToEdge.y);
  float spill = max(smoothstep(0.025, 0.24, scatter - uSwirl), flying);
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
  const length = forestSceneLength(scenes);
  return length ? createForestRenderer(canvas, scenes, length / floatsPerPoint, reducedMotion) : null;
}

export function createForestSwarm(canvas, pointCount) {
  // The procedural vertices come from gl_VertexID and need no scene buffers.
  return createForestRenderer(canvas, [], pointCount, false);
}

function createForestRenderer(canvas, scenes, count, reducedMotion) {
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
  const attributes = gl.createVertexArray();
  gl.bindVertexArray(attributes);

  function upload(points) {
    if (!points) return null;
    const buffer = gl.createBuffer();
    if (!buffer) return null;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
    if (gl.getError() !== gl.NO_ERROR) {
      gl.deleteBuffer(buffer);
      return null;
    }
    return buffer;
  }
  const buffers = scenes.map(upload);
  if (scenes.some((points, index) => points && !buffers[index])) {
    buffers.forEach(buffer => { if (buffer) gl.deleteBuffer(buffer); });
    gl.deleteVertexArray(attributes);
    gl.deleteProgram(program);
    return null;
  }

  const layouts = Array.from('ABCD', side => {
    return [['Point', 3, 0], ['Color', 3, 12], ['Style', 2, 24], ['Reveal', 3, 32]]
      .map(([name, size, offset]) => [gl.getAttribLocation(program, 'a' + name + side), size, offset]);
  });
  const boundLayers = Array(shaderLayers).fill(null);
  const layerWeights = new Float32Array(shaderLayers);
  function bindLayer(slot, buffer, weight) {
    layerWeights[slot] = weight;
    if (boundLayers[slot] === buffer) return;
    boundLayers[slot] = buffer;
    if (buffer) gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const [location, size, offset] of layouts[slot]) {
      if (buffer) {
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, floatsPerPoint * Float32Array.BYTES_PER_ELEMENT, offset);
      } else {
        gl.disableVertexAttribArray(location);
      }
    }
  }
  const uniform = Object.fromEntries(['uRotation', 'uLayout', 'uFocal', 'uWeights', 'uTransition', 'uSwirl', 'uHandoff', 'uVerticalFlow', 'uPointer', 'uReveal', 'uViewportScale', 'uPulses[0]', 'uPulseShapes[0]', 'uPulseCount', 'uTime', 'uDensity', 'uMotion']
    .map(name => [name, gl.getUniformLocation(program, name)]));
  const pulses = new Float32Array(forestPulseLimit * 4);
  const pulseShapes = new Float32Array(forestPulseLimit * 4);
  let width = 1, height = 1, sceneWidth = 1, sceneHeight = 1, density = 1, destroyed = false;
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  return {
    setScene(index, points) {
      if (destroyed || gl.isContextLost() || !Number.isInteger(index) || index < 0 || index >= forestSceneLimit ||
          !validForestScene(points, count * floatsPerPoint)) return false;
      const buffer = upload(points);
      if (!buffer) return false;
      if (buffers[index]) gl.deleteBuffer(buffers[index]);
      buffers[index] = buffer;
      return true;
    },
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
      gl.bindVertexArray(attributes);
      const reduced = frame.reducedMotion ?? reducedMotion;
      const view = forestView(sceneWidth, sceneHeight, frame, reduced, buffers, shaderLayers);
      let slot = 0;
      for (let index = 0; index < buffers.length; index++) {
        if (view.weights[index] > 0) bindLayer(slot++, buffers[index], view.weights[index]);
      }
      while (slot < shaderLayers) bindLayer(slot++, null, 0);
      const activePulses = reduced ? [] : prepareForestPulses(frame.pulses, view.time, view.aspect);
      activePulses.forEach(({ x, y, radius, amplitude, shape }, index) => {
        pulses.set([x, y, radius, amplitude], index * 4);
        pulseShapes.set(shape, index * 4);
      });
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform4f(uniform.uRotation, view.yawCos, view.yawSin, view.pitchCos, view.pitchSin);
      gl.uniform3f(uniform.uLayout, view.aspect, view.cover, view.sizeScale);
      gl.uniform2f(uniform.uFocal, view.focalX, view.focalY);
      gl.uniform4fv(uniform.uWeights, layerWeights);
      gl.uniform2f(uniform.uTransition, view.scatter, view.opacity);
      gl.uniform1f(uniform.uSwirl, view.swirl);
      gl.uniform1f(uniform.uHandoff, view.handoff);
      gl.uniform1f(uniform.uVerticalFlow, view.verticalFlow);
      gl.uniform3f(uniform.uPointer, frame.pointerX, frame.pointerY, view.strength);
      gl.uniform3f(uniform.uReveal, frame.revealX ?? frame.pointerX, frame.revealY ?? frame.pointerY, reduced ? 0 : frame.revealStrength ?? view.strength);
      gl.uniform2f(uniform.uViewportScale, sceneWidth / width, sceneHeight / height);
      if (activePulses.length) {
        gl.uniform4fv(uniform['uPulses[0]'], pulses, 0, activePulses.length * 4);
        gl.uniform4fv(uniform['uPulseShapes[0]'], pulseShapes, 0, activePulses.length * 4);
      }
      gl.uniform1i(uniform.uPulseCount, activePulses.length);
      gl.uniform1f(uniform.uTime, view.time);
      gl.uniform1f(uniform.uDensity, density);
      gl.uniform1f(uniform.uMotion, Number(!reduced));
      gl.drawArrays(gl.POINTS, 0, count);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      gl.deleteVertexArray(attributes);
      buffers.forEach(buffer => { if (buffer) gl.deleteBuffer(buffer); });
      gl.deleteProgram(program);
    }
  };
}
