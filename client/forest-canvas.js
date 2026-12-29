import { forestView, projectForestPoint } from './forest-cloud.js';
import { forestMoteCount } from './forest-canopy.js';

const stride = 8;
const mix = (a, b, amount) => a + (b - a) * amount;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function createCanvasCloud(canvas, scenes) {
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) return null;
  const count = scenes[0].length / stride;
  const textureCount = count - forestMoteCount;
  const skip = Math.max(1, Math.ceil(textureCount / 65_000));
  const projected = new Float32Array(4);
  let width = 1;
  let height = 1;
  let density = 1;
  let image;
  let lastFrameTime = -1;

  function resize(nextWidth, nextHeight, dpr) {
    width = nextWidth;
    height = nextHeight;
    density = Math.min(dpr, 1.35);
    canvas.width = Math.max(1, Math.round(width * density));
    canvas.height = Math.max(1, Math.round(height * density));
    image = context.createImageData(canvas.width, canvas.height);
    lastFrameTime = -1;
  }

  function render(frame) {
    if (!image || (!frame.reducedMotion && frame.time - lastFrameTime < 1 / 29)) return;
    lastFrameTime = frame.time;
    const view = forestView(width, height, frame, frame.reducedMotion);
    const pixels = image.data;
    const background = new Uint32Array(pixels.buffer);
    background.fill(0xff080808);
    const pixelWidth = image.width;
    const pixelHeight = image.height;
    const [start, end] = scenes;
    const pulses = frame.reducedMotion ? [] : frame.pulses;

    function mark(x, y, red, green, blue, radius, alpha) {
      for (let py = Math.max(0, Math.floor(y - radius)); py < Math.min(pixelHeight, y + radius); py++) {
        for (let px = Math.max(0, Math.floor(x - radius)); px < Math.min(pixelWidth, x + radius); px++) {
          const distance = Math.hypot((px + .5 - x) / radius, (py + .5 - y) / radius);
          const opacity = alpha * clamp(1.37 - distance * 1.24, 0, 1);
          if (opacity < .04) continue;
          const offset = (py * pixelWidth + px) * 4;
          pixels[offset] = mix(pixels[offset], red, opacity);
          pixels[offset + 1] = mix(pixels[offset + 1], green, opacity);
          pixels[offset + 2] = mix(pixels[offset + 2], blue, opacity);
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
      const sourceX = mix(start[i], end[i], view.blend);
      const sourceY = mix(start[i + 1], end[i + 1], view.blend);
      const turn = .295 + grainX * .19;
      let x = sourceX + view.scatter * (grainX * 1.02 + sourceX * .14 - sourceY * turn);
      let y = sourceY + view.scatter * (grainY * .87 + sourceY * .14 + sourceX * turn);
      let depth = mix(start[i + 2], end[i + 2], view.blend) + view.scatter * (grainZ * 1.28 + .05);
      const flight = view.time * (.64 + grainZ * .52) + grainX * 47;
      if (flying) {
        x += (.25 + grainZ * .15) * Math.sin(flight);
        y += (.25 + grainX * .13) * Math.sin(flight * 1.18 + grainY * 7);
        depth += .15 * Math.sin(flight * .53);
      }
      projectForestPoint(x, y, depth, view, projected);
      x = projected[0];
      y = projected[1];
      const dx = (x - frame.pointerX) * view.aspect;
      const dy = y - frame.pointerY;
      const space = dx * dx + dy * dy;
      const pressure = space < .6 ? view.strength * Math.exp(-space * 14) : 0;
      x += pressure * (dx * .10 + grainX * .025) / view.aspect;
      y += pressure * (dy * .10 + grainY * .025);
      let boost = pressure * .08;
      for (const pulse of pulses) {
        const offsetX = (x - pulse.x) * view.aspect;
        const offsetY = y - pulse.y;
        const distance = Math.hypot(offsetX, offsetY);
        const age = Math.max(0, view.time - pulse.time - distance * .23 - (grainX + .5) * .045);
        const reach = .14 + (view.time - pulse.time) * .44;
        if (distance > reach * 2) continue;
        const force = Math.sin(age * 10.1) * Math.exp(-age * 3.65 - (distance / reach) ** 2) * pulse.power;
        x += force * (offsetX * .20 + grainX * .057) / view.aspect;
        y += force * (offsetY * .20 + grainY * .057);
        boost += Math.max(0, force) * .15;
      }
      const px = (x + 1) * pixelWidth * .5;
      const py = (1 - y) * pixelHeight * .5;
      const light = (1 + boost) * 255;
      const red = mix(start[i + 3], end[i + 3], view.blend) * light;
      const green = mix(start[i + 4], end[i + 4], view.blend) * light;
      const blue = mix(start[i + 5], end[i + 5], view.blend) * light;
      const size = mix(start[i + 6], end[i + 6], view.blend) * view.sizeScale * density;
      const radius = Math.max(.54, size * (skip === 1 ? .57 : .69));
      const alpha = view.opacity ** (1.125 + grainX * .55) * (.86 + grainZ * .19);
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
