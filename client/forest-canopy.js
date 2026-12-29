export const canopyAspect = 540 / 360;

const lens = Math.tan(31 * Math.PI / 180);
const pitchSin = Math.sin(.115);
const pitchCos = Math.cos(.115);
const eyeY = 2.4;
const eyeZ = -3;
const tau = Math.PI * 2;
const clip = (value, min, max) => Math.min(max, Math.max(min, value));
const smooth = value => value * value * (3 - 2 * value);

function sourceLuminance(data, width, height) {
  const luminance = new Float32Array(width * height);
  const summed = new Float64Array((width + 1) * (height + 1));
  const stride = width + 1;
  for (let y = 0; y < height; y++) {
    let running = 0;
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const pixel = index * 4;
      const value = (.2126 * data[pixel] + .7152 * data[pixel + 1] + .0722 * data[pixel + 2]) / 255;
      luminance[index] = value;
      running += value;
      const sumIndex = (y + 1) * stride + x + 1;
      summed[sumIndex] = running + summed[sumIndex - stride];
    }
  }
  return { luminance, summed };
}

function localMean(summed, width, height, x, y, radius) {
  const left = Math.max(0, x - radius);
  const right = Math.min(width, x + radius + 1);
  const top = Math.max(0, y - radius);
  const bottom = Math.min(height, y + radius + 1);
  const stride = width + 1;
  const sum = summed[bottom * stride + right] - summed[top * stride + right] -
    summed[bottom * stride + left] + summed[top * stride + left];
  return sum / ((right - left) * (bottom - top));
}

function seededRandom() {
  let state = 0x58ca936f;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

export async function createCanopy(quality = 1, scene = 'canopy') {
  const redwood = scene === 'redwood';
  const source = new Image();
  source.src = redwood ? '/media/forest-redwood.jpg' : '/media/forest-canopy.png';
  await source.decode();
  const width = 540;
  const height = 360;
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  const context = surface.getContext('2d');
  if (!context) throw new Error('Canopy image sampling is unavailable.');
  context.drawImage(source, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const { luminance, summed } = sourceLuminance(data, width, height);
  const random = seededRandom();
  const density = .18 + .55 * clip(quality, .18, 1);
  const points = new Float32Array(width * height * 6);
  let count = 0;

  for (let y = 0; y < height; y++) {
    const rowFraction = (y + .5) / height;
    const distant = 1 - rowFraction;
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const light = luminance[index];
      const softLight = localMean(summed, width, height, x, y, 4);
      const mistLight = localMean(summed, width, height, x, y, 11);
      const detail = clip(light - softLight, -.15, .16);
      const silhouette = clip(softLight - mistLight, -.18, .18);
      const contourLight = smooth(clip((softLight * .7 + light * .3 - .15) / .48, 0, 1));
      const canopyHighlight = Math.max(0, silhouette) * 3;
      const probability = density * (.68 + .46 * contourLight) + .17 * canopyHighlight;
      const sample = random();
      const jitterX = (random() - .5) * .68;
      const jitterY = (random() - .5) * .68;
      const sizeNoise = random();
      const phase = random() * tau;
      if (sample > probability || data[index * 4 + 3] === 0) continue;

      // Lighter patches in the canopy and the blurred mist recede independently.
      const pixel = index * 4;
      const vegetation = (data[pixel + 1] - (data[pixel] + data[pixel + 2]) * .5) / 255;
      const depth = 9.2 + 19.5 * distant ** .83 +
        6.7 * mistLight - 6.9 * vegetation - 2.7 * detail;

      // Undo the neutral camera transform so the source silhouette projects
      // intact at rest while different depths produce parallax during movement.
      const cameraX = ((x + .5 + jitterX) * 2 / width - 1) * canopyAspect * lens * depth;
      const cameraY = (1 - (y + .5 + jitterY) * 2 / height) * lens * depth;
      points[count++] = cameraX;
      points[count++] = eyeY + pitchCos * cameraY + pitchSin * depth;
      points[count++] = eyeZ - pitchSin * cameraY + pitchCos * depth;
      points[count++] = clip((light - .04) * 1.10 + .84 * silhouette + .20 * detail, .06, .95);
      points[count++] = .78 + sizeNoise * .27 + contourLight * .135 + canopyHighlight * .15;
      points[count++] = phase;
    }
  }
  return points.subarray(0, count);
}
