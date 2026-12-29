import { forestClickOffset, forestColorReveal, forestEdgeFade, forestHoverOffset, forestKickForce, forestPulseLifetime, forestView, moveForestCluster, projectForestPoint } from './forest-cloud.js';
import { forestMoteCount, forestPointStride as stride } from './forest-canopy.js';
const mix = (a, b, amount) => a + (b - a) * amount;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function createCanvasCloud(canvas, scenes) {
  const context = canvas.getContext('2d');
  if (!context) return null;
  const count = scenes[0].length / stride;
  const textureCount = count - forestMoteCount;
  const skip = Math.max(1, Math.ceil(textureCount / 65_000));
  const projected = new Float32Array(4);
  const anchor = new Float32Array(4);
  const cluster = new Float32Array(3);
  const hover = new Float32Array(2);
  const nudge = new Float32Array(2);
  let width = 1;
  let height = 1;
  let scaleX = 1;
  let scaleY = 1;
  let density = 1;
  let image;
  let lastFrameTime = -1;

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
    const view = forestView(width, height, frame, frame.reducedMotion);
    const pixels = image.data;
    pixels.fill(0);
    const pixelWidth = image.width;
    const pixelHeight = image.height;
    const [canopy, redwood, treehouse] = scenes;
    const [canopyWeight, redwoodWeight, treehouseWeight] = view.weights;
    const stableScene = scenes[view.weights.indexOf(1)];
    const pointValue = stableScene ? index => stableScene[index] : index =>
      canopy[index] * canopyWeight + redwood[index] * redwoodWeight + treehouse[index] * treehouseWeight;
    const pulses = frame.reducedMotion ? [] : frame.pulses
      .map(pulse => ({ ...pulse, age: view.time - pulse.time }))
      .filter(pulse => pulse.age > 0 && pulse.age < forestPulseLifetime && pulse.power > 0);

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
      const flying = row >= textureCount && !frame.reducedMotion;
      const sourceX = pointValue(i);
      const sourceY = pointValue(i + 1);
      const turn = .295 + grainX * .19;
      let x = sourceX + view.scatter * (grainX * 1.02 + sourceX * .14 - sourceY * turn);
      let y = sourceY + view.scatter * (grainY * .87 + sourceY * .14 + sourceX * turn);
      let depth = pointValue(i + 2) + view.scatter * (grainZ * 1.28 + .05);
      const flight = view.time * (.64 + grainZ * .52) + grainX * 47;
      if (flying) {
        x += (.25 + grainZ * .15) * Math.sin(flight);
        y += (.25 + grainX * .13) * Math.sin(flight * 1.18 + grainY * 7);
        depth += .15 * Math.sin(flight * .53);
      } else if (pulses.length) {
        const ax = pointValue(i + 11), ay = pointValue(i + 12), az = pointValue(i + 13);
        const response = pointValue(i + 14) * (1 - view.scatter * .76);
        if (response > 0) {
          projectForestPoint(ax, ay, az, view, anchor);
          let force = 0;
          for (const pulse of pulses) {
            force += forestKickForce((anchor[0] - pulse.x) * view.aspect, anchor[1] - pulse.y, pulse.age, pulse.power);
          }
          if (force > 0) {
            moveForestCluster(x, y, depth, ax, ay, az, force, response, cluster);
            x = cluster[0];
            y = cluster[1];
            depth = cluster[2];
          }
        }
      }
      projectForestPoint(x, y, depth, view, projected);
      x = projected[0];
      y = projected[1];
      if (view.strength > 0) {
        const moving = view.strength * (flying ? .30 : 1);
        forestHoverOffset((x - frame.pointerX) * view.aspect, y - frame.pointerY, moving, view.turn, hover);
        x += hover[0] / view.aspect;
        y += hover[1];
      }
      if (pulses.length && !flying) {
        let shiftX = 0;
        let shiftY = 0;
        for (const pulse of pulses) {
          forestClickOffset((x - pulse.x) * view.aspect, y - pulse.y, pulse.age, pulse.power, nudge);
          shiftX += nudge[0];
          shiftY += nudge[1];
        }
        const response = 1 / (1 + Math.hypot(shiftX, shiftY) * 5);
        x += shiftX * response / view.aspect;
        y += shiftY * response;
      }
      const fullX = x * scaleX;
      const fullY = y * scaleY;
      const px = (fullX + 1) * pixelWidth * .5;
      const py = (1 - fullY) * pixelHeight * .5;
      if (px < -7 || py < -7 || px > pixelWidth + 7 || py > pixelHeight + 7) continue;
      const colorDistance = Math.hypot((x - frame.revealX) * view.aspect, y - frame.revealY);
      const reveal = frame.reducedMotion || flying ? 0 : forestColorReveal(colorDistance, frame.revealStrength);
      const red = mix(pointValue(i + 3), pointValue(i + 8), reveal) * 255;
      const green = mix(pointValue(i + 4), pointValue(i + 9), reveal) * 255;
      const blue = mix(pointValue(i + 5), pointValue(i + 10), reveal) * 255;
      const size = pointValue(i + 6) * view.sizeScale * projected[3] ** .38 * density;
      const radius = Math.max(.54, size * (skip === 1 ? .57 : .69));
      const fade = forestEdgeFade(fullX, fullY, scaleX, scaleY, view.aspect, view.scatter, Number(flying));
      const alpha = view.opacity ** (1.125 + grainX * .55) * (.86 + grainZ * .19) * fade;
      if (flying) {
        mark(px - Math.cos(flight) * size * 2.0, py + Math.cos(flight * 1.18 + grainY * 7) * size * 2.0,
          red, green, blue, radius, alpha * .49);
      }
      mark(px, py, red, green, blue, radius, alpha);
    }
    context.putImageData(image, 0, 0);
  }

  return { resize, render, destroy() { image = null; } };
}
