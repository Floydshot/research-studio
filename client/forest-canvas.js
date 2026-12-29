import { forestColorReveal, forestEdgeFade, forestPulseForce, forestSceneLength, forestSceneLimit, forestSwirlRadius, forestView, prepareForestPulses, projectForestPoint, validForestScene } from './forest-cloud.js?v=forest-photo-album';
import { forestAspect, forestMoteCount, forestPointStride as stride } from './forest-canopy.js?v=forest-photo-album';
const mix = (a, b, amount) => a + (b - a) * amount;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function createCanvasCloud(canvas, scenes) {
  const length = forestSceneLength(scenes);
  return length ? createCanvasRenderer(canvas, scenes.slice(), length / stride) : null;
}

export function createCanvasSwarm(canvas, pointCount) {
  return createCanvasRenderer(canvas, [], pointCount);
}

function createCanvasRenderer(canvas, scenes, count) {
  const context = canvas.getContext('2d');
  if (!context) return null;
  const textureCount = count - forestMoteCount;
  const skip = Math.max(1, Math.ceil(textureCount / 65_000));
  const projected = new Float32Array(4);
  let width = 1;
  let height = 1;
  let scaleX = 1;
  let scaleY = 1;
  let density = 1;
  let image;
  let lastFrameTime = -1;

  function setScene(index, points) {
    if (!Number.isInteger(index) || index < 0 || index >= forestSceneLimit || !validForestScene(points, count * stride)) return false;
    scenes[index] = points;
    lastFrameTime = -Infinity;
    return true;
  }

  function resize(canvasWidth, canvasHeight, dpr, sceneWidth = canvasWidth, sceneHeight = canvasHeight) {
    width = sceneWidth;
    height = sceneHeight;
    scaleX = sceneWidth / canvasWidth;
    scaleY = sceneHeight / canvasHeight;
    density = Math.min(dpr, 1.35, Math.sqrt(1_750_000 / (canvasWidth * canvasHeight)));
    const pixelWidth = Math.max(1, Math.round(canvasWidth * density));
    const pixelHeight = Math.max(1, Math.round(canvasHeight * density));
    if (!image || pixelWidth !== canvas.width || pixelHeight !== canvas.height) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      image = context.createImageData(pixelWidth, pixelHeight);
    }
    lastFrameTime = -1;
  }

  function render(frame) {
    if (!image || (!frame.reducedMotion && frame.time - lastFrameTime < 1 / 29)) return;
    lastFrameTime = frame.time;
    const view = forestView(width, height, frame, frame.reducedMotion, scenes);
    const pixels = image.data;
    pixels.fill(0);
    const pixelWidth = image.width;
    const pixelHeight = image.height;
    const active = scenes.flatMap((points, index) => points && view.weights[index] > 0 ? [{ points, weight: view.weights[index] }] : []);
    const pointValue = active.length === 1 ? index => active[0].points[index] : index => {
      let value = 0;
      for (const { points, weight } of active) value += points[index] * weight;
      return value;
    };
    const pulses = frame.reducedMotion ? [] : prepareForestPulses(frame.pulses, view.time, view.aspect);
    const spreadX = view.aspect / (forestAspect * view.cover * scaleX);
    const spreadY = 1 / (view.cover * scaleY);

    function mark(x, y, red, green, blue, radius, alpha) {
      for (let py = Math.max(0, Math.floor(y - radius)); py < Math.min(pixelHeight, y + radius); py++) {
        for (let px = Math.max(0, Math.floor(x - radius)); px < Math.min(pixelWidth, x + radius); px++) {
          const distance = Math.hypot((px + .5 - x) / radius, (py + .5 - y) / radius);
          const opacity = alpha * clamp(1.37 - distance * 1.24, 0, 1);
          if (opacity < .04) continue;
          const offset = (py * pixelWidth + px) * 4;
          const coverage = opacity + (pixels[offset + 3] / 255) * (1 - opacity);
          const blend = opacity / coverage;
          pixels[offset] = mix(pixels[offset], red, blend);
          pixels[offset + 1] = mix(pixels[offset + 1], green, blend);
          pixels[offset + 2] = mix(pixels[offset + 2], blue, blend);
          pixels[offset + 3] = coverage * 255;
        }
      }
    }

    for (let row = 0; row < count; row += row < textureCount - skip ? skip : 1) {
      const i = row * stride;
      const bits = Math.imul((row ^ (row >>> 16)), 0x45d9f3b) >>> 0;
      const grainX = (bits & 1023) / 1023 - .5;
      const grainY = ((bits >>> 10) & 1023) / 1023 - .5;
      const grainZ = (bits >>> 21) / 2047 - .5;
      const flying = row >= textureCount && !frame.reducedMotion && view.handoff < 1;
      let x = pointValue(i);
      let y = pointValue(i + 1);
      let depth = pointValue(i + 2);
      if (view.verticalFlow) {
        const spread = Math.abs(view.verticalFlow);
        x += spread * (grainX * .56 + x * .09);
        y += view.verticalFlow * (.47 + (grainY + .5) * 1.21);
        depth += spread * grainZ * .46;
      } else if (!view.swirl) {
        const turn = .295 + grainX * .19;
        const horizontal = grainX * 1.02 + x * .14 - y * turn;
        y += view.scatter * (grainY * .87 + y * .14 + x * turn);
        x += view.scatter * horizontal;
        depth += view.scatter * (grainZ * 1.28 + .05);
      }
      let gleam = 0;
      if (view.swirl) {
        const phase = view.time * (3.05 + grainZ * 2.7) + 6.283 * (grainY + .5);
        const angle = 6.283 * (grainX + .5);
        const radius = Math.sqrt(grainY + .5) * forestSwirlRadius;
        const driftX = radius * Math.cos(angle) + .23 * Math.sin(phase + angle);
        const driftY = radius * Math.sin(angle) + .24 * Math.cos(phase * .83 + 4 * (grainZ + .5));
        const turn = .42 * Math.sin(view.time * 1.6 + driftY * 1.9) + .68 * grainZ;
        const c = Math.cos(turn), s = Math.sin(turn);
        x = mix(x, view.focalX + (driftX * c - driftY * s) * spreadX, view.swirl);
        y = mix(y, view.focalY + (driftX * s + driftY * c) * spreadY, view.swirl);
        depth = mix(depth, grainZ * 1.30 + .24 * Math.sin(phase * .56), view.swirl);
        gleam = .12 * (grainX + .5) * (.66 + .34 * Math.sin(view.time * 2.7 + (grainZ + .5) * 16));
      }
      const flight = view.time * (.64 + grainZ * .52) + grainX * 47;
      if (flying) {
        x += (.25 + grainZ * .15) * Math.sin(flight);
        y += (.25 + grainX * .13) * Math.sin(flight * 1.18 + grainY * 7);
        depth += .15 * Math.sin(flight * .53);
      }
      projectForestPoint(x, y, depth, view, projected);
      x = projected[0];
      y = projected[1];
      let pressure = 0;
      if (view.strength > 0 || pulses.length) {
        const dx = (x - frame.pointerX) * view.aspect;
        const dy = y - frame.pointerY;
        const pointerDistance = Math.hypot(dx, dy);
        const brush = view.strength * Math.exp(-pointerDistance * pointerDistance * 14);
        let shiftX = brush * (dx / (.11 + pointerDistance) * .035 + grainY * .020);
        let shiftY = brush * (dy / (.11 + pointerDistance) * .035 + grainZ * .020);
        pressure = brush * .05;
        for (const pulse of pulses) {
          const offsetX = (x - pulse.x) * view.aspect;
          const offsetY = y - pulse.y;
          const distance = Math.hypot(offsetX, offsetY);
          const force = forestPulseForce(distance, pulse, offsetX, offsetY);
          const push = force / (.09 + distance) * .047;
          shiftX += offsetX * push;
          shiftY += offsetY * push;
          pressure += force * (.052 + (grainY + .5) * .038);
        }
        pressure = Math.min(pressure, .29);
        const depthFactor = clamp((.65 - projected[2] / .36) / 1.45, 0, 1);
        const responsiveness = .72 + .43 * depthFactor ** 2 * (3 - 2 * depthFactor);
        const response = responsiveness / (1 + Math.hypot(shiftX, shiftY) * 2.15);
        x += shiftX * response / view.aspect;
        y += shiftY * response;
      }
      const fullX = x * scaleX;
      const fullY = y * scaleY;
      const px = (fullX + 1) * pixelWidth * .5;
      const py = (1 - fullY) * pixelHeight * .5;
      if (px < -7 || py < -7 || px > pixelWidth + 7 || py > pixelHeight + 7) continue;
      const colorDistance = Math.hypot((x - (frame.revealX ?? frame.pointerX)) * view.aspect, y - (frame.revealY ?? frame.pointerY));
      const reveal = frame.reducedMotion || flying ? 0 : forestColorReveal(colorDistance, frame.revealStrength ?? view.strength);
      const light = (1 + pressure * .94 * (1 - reveal)) * 255;
      const baseRed = pointValue(i + 3), baseGreen = pointValue(i + 4), baseBlue = pointValue(i + 5);
      let red = mix(mix(baseRed, Math.max(baseRed * 1.10, .14 + gleam), view.swirl), pointValue(i + 8), reveal);
      let green = mix(mix(baseGreen, Math.max(baseGreen * 1.10, .17 + gleam), view.swirl), pointValue(i + 9), reveal);
      let blue = mix(mix(baseBlue, Math.max(baseBlue * 1.10, .15 + gleam), view.swirl), pointValue(i + 10), reveal);
      let particleSize = pointValue(i + 6) + .16 * view.swirl * (grainY + .5);
      if (view.handoff) {
        const glint = (grainZ + .5) ** 3.2 * (.76 + .24 * Math.sin(view.time * 1.8 + (grainX + .5) * 17));
        red = mix(red, .24 + .32 * glint, view.handoff);
        green = mix(green, .27 + .25 * glint, view.handoff);
        blue = mix(blue, .21 + .16 * glint, view.handoff);
        particleSize = mix(particleSize, .91 + .54 * (grainY + .5), view.handoff);
      }
      const size = particleSize * view.sizeScale * projected[3] ** .38 * (1 + pressure * .42) * density;
      const radius = Math.max(.54, size * (skip === 1 ? .57 : .69));
      const fade = forestEdgeFade(fullX, fullY, scaleX, scaleY, view.aspect, view.scatter, Number(flying), view.swirl);
      const alpha = view.opacity ** (1.125 + grainX * .55) * (.86 + grainZ * .19) * fade;
      red *= light;
      green *= light;
      blue *= light;
      if (flying) {
        mark(px - Math.cos(flight) * size * 2.0, py + Math.cos(flight * 1.18 + grainY * 7) * size * 2.0,
          red, green, blue, radius, alpha * .49);
      }
      mark(px, py, red, green, blue, radius, alpha);
    }
    context.putImageData(image, 0, 0);
  }

  return { setScene, resize, render, destroy() { image = null; } };
}
