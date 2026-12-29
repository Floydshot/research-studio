import { sampleContourPoints } from './forest-points.js';

export const forestAspect = 2.08;
const width = 728;
const height = Math.round(width / forestAspect);
export const forestMoteCount = 106;
export const forestPointStride = 11;
const scenes = [
  {path:'/media/forest-canopy.png', anchor:.994, balance:[.95, 1.07, .90], saturation:.94, detail:.10, reveal:1.55},
  {path:'/media/forest-redwood.jpg', anchor:.76, balance:[1.06, 1.02, .94], saturation:.83, detail:.58, reveal:1.44},
  {path:'/media/forest-treehouse.jpg', anchor:.56, balance:[1.04, 1.05, .96], saturation:1.06, detail:.70, reveal:1.48},
  {path:'/media/forest-oak.png', balance:[.96, 1.05, .91], saturation:.89, detail:.39, reveal:1.46},
  {path:'/media/forest-quartz-run.avif', anchor:.35, balance:[1.05, 1.04, .94], saturation:.98, reveal:1.44, photoOnly:true, toneGamma:.81},
  {path:'/media/forest-new-guinea.jpg', anchor:0, balance:[1.05, 1.03, .92], saturation:1.06, reveal:1.47, photoOnly:true, toneGamma:.78},
  {path:'/media/forest-mountain-canopy.jpg', anchor:.17, balance:[.95, 1.03, 1.04], saturation:.94, reveal:1.42, photoOnly:true, toneGamma:.82},
  {path:'/media/forest-rainforest-recovery.webp', anchor:.39, balance:[.99, 1.05, .95], saturation:.94, reveal:1.43, photoOnly:true}
];
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const smooth = value => {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
};

function seededRandom(seed) {
  let state = seed;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

function readLuminance(data) {
  const luminance = new Float32Array(width * height);
  const sums = new Float32Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const pixel = index * 4;
      const light = (.2126 * data[pixel] + .7152 * data[pixel + 1] + .0722 * data[pixel + 2]) / 255;
      luminance[index] = light;
      row += light;
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1] + row;
    }
  }
  return { luminance, sums };
}

function meanLight(sums, x, y, radius) {
  const left = Math.max(0, x - radius);
  const right = Math.min(width, x + radius + 1);
  const top = Math.max(0, y - radius);
  const bottom = Math.min(height, y + radius + 1);
  const stride = width + 1;
  return (sums[bottom * stride + right] - sums[bottom * stride + left] -
    sums[top * stride + right] + sums[top * stride + left]) / ((right - left) * (bottom - top));
}

function edgeFade(u, v) {
  const edge = Math.min(u, v, 1 - u, 1 - v);
  return .84 + .16 * smooth(edge / .035);
}

function foregroundCanopyLight(u, v, leaf, light, texture) {
  const wide = (u - .635) / .220;
  const small = (u - .405) / .122;
  const crown = Math.max(
    smooth(1 - (wide * wide * .83 + ((v - .607 - .073 * wide * wide) / .093) ** 2)),
    smooth(1 - (small * small * .83 + ((v - .780 - .063 * small * small) / .075) ** 2))
  );
  const crownInk = crown * smooth((leaf - .011) / .103) * (.54 + texture * .46);
  const nearBark = Math.exp(-((u - .623 + .008 * Math.sin(v * 14)) ** 2) / .00178) *
    smooth((v - .70) / .13) * (1 - smooth((v - .928) / .046));
  const smallBark = Math.exp(-((u - .397) ** 2) / .00066) *
    smooth((v - .818) / .090);
  const barkInk = Math.max(nearBark, smallBark) * smooth((light - .047) / .173) * (.31 + .65 * texture);
  return Math.max(crownInk, barkInk * .85);
}

function oakShape(u, v) {
  const across = Math.abs(u - .50) / .485;
  const canopyTop = .018 + .52 * across ** 2.45;
  const canopyBase = .85 - .04 * across;
  const crown = smooth((v - canopyTop + .021) / .16) *
    smooth((canopyBase - v + .019) / .17) * smooth((1.04 - across) / .24);
  const trunk = Math.exp(-((u - .502 + .005 * Math.sin(v * 7)) ** 2) / .0027) *
    smooth((v - .58) / .18) * (1 - smooth((v - .950) / .045));
  return Math.max(crown, trunk);
}

function oakBarkLight(u, v, light, greenBias, texture) {
  const root = smooth((v - .857) / .106);
  const center = .493 + .008 * root;
  const width = .023 + .025 * root;
  const stem = (1 - smooth((Math.abs(u - center) - .52 * width) / (.63 * width))) *
    smooth((v - .744) / .096) * (1 - smooth((v - .961) / .020));
  // Follow the photographed wood rather than the much lighter meadow on
  // either side or the green leaves over the fork of the trunk.
  const bark = smooth((light - .024) / .071) * (1 - smooth((light - .155) / .17)) *
    (1 - smooth((greenBias - .019) / .062));
  return stem * bark * (.145 + .27 * texture);
}

function samplingSurface(width, height) {
  if (typeof document === 'undefined') return new OffscreenCanvas(width, height);
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  return surface;
}

async function decodePhoto(path) {
  if (typeof document === 'undefined') {
    const response = await fetch(path);
    if (!response.ok) throw new Error('Forest image could not be loaded.');
    return createImageBitmap(await response.blob());
  }
  const source = new Image();
  source.src = path;
  await source.decode();
  return source;
}

function drawOakPhoto(context, source) {
  const photograph = samplingSurface(source.naturalWidth ?? source.width,
    Math.round((source.naturalHeight ?? source.height) * .984));
  const tiles = photograph.getContext('2d');
  tiles.drawImage(source, 0, 0);
  // Sample nearby photographed hillside and grass where the screenshot has
  // gallery controls. The original source image is kept verbatim.
  const {width: photoWidth, height: photoHeight} = photograph;
  const pixels = tiles.getImageData(0, 0, photoWidth, photoHeight);
  const {data} = pixels;
  for (let y = 0; y < photoHeight; y++) {
    const upperEdge = 1 - smooth((y / photoHeight - .112) / .043);
    const lowerEdge = smooth((y / photoHeight - .895) / .016);
    if (!upperEdge && !lowerEdge) continue;
    for (let x = 0; x < photoWidth; x++) {
      const top = upperEdge * smooth((x / photoWidth - .698) / .031);
      const bottom = lowerEdge * (1 - smooth((x / photoWidth - .045) / .030));
      if (!top && !bottom) continue;
      const xSample = top ? clamp(x, Math.round(photoWidth * .807), photoWidth - 1) : x + Math.round(photoWidth * .083);
      const ySample = top ? y + Math.round(photoHeight * .166) : y;
      const target = 4 * (y * photoWidth + x);
      const nearby = 4 * (ySample * photoWidth + xSample);
      const fade = top || bottom;
      for (let channel = 0; channel < 3; channel++) {
        data[target + channel] = data[target + channel] * (1 - fade) + data[nearby + channel] * fade;
      }
    }
  }
  tiles.putImageData(pixels, 0, 0);

  // Fit the whole tree above the quotation, with the terrain continuing
  // into the rest of the optical frame.
  const framedHeight = height * .66;
  const framedWidth = framedHeight * photoWidth / photoHeight;
  const left = (width - framedWidth) / 2;
  const top = height * .093;
  const meadowHeight = Math.round(photoHeight * .026);
  for (let row = -1; row <= 1; row++) {
    for (let column = -1; column <= 1; column++) {
      context.save();
      context.translate(left + (column === 1 ? 2 * framedWidth : 0), top + (row === 1 ? 2 * framedHeight : 0));
      context.scale(column === 0 ? 1 : -1, row === 0 ? 1 : -1);
      if (row === 1) {
        context.drawImage(photograph, 0, photoHeight - meadowHeight, photoWidth, meadowHeight, 0, 0, framedWidth, framedHeight);
      } else {
        context.drawImage(photograph, 0, 0, framedWidth, framedHeight);
      }
      context.restore();
    }
  }
  return {
    photoX: u => (u * width - left) / framedWidth,
    photoY: v => (v * height - top) / framedHeight
  };
}

function oakTextureHighlights(luminance, sums, framing) {
  const random = seededRandom(0x2d0bfa21);
  const selected = [];
  for (let y = 3; y < height - 3; y++) {
    for (let x = 3; x < width - 3; x++) {
      const u = (x + .5) / width;
      const v = (y + .5) / height;
      const photoX = framing.photoX(u);
      const photoY = framing.photoY(v);
      const crown = oakShape(photoX, photoY);
      if (crown < .09) continue;
      const light = luminance[y * width + x];
      const texture = Math.max(0, light - meanLight(sums, x, y, 4));
      const ridge = smooth((texture - .023) / .16) * crown;
      if (random() >= ridge * .58) continue;
      selected.push([u, v, sourceDepth(3, photoX, photoY, light), .19 + .55 * ridge]);
    }
  }
  return selected;
}

function sourceDepth(sceneIndex, u, v, light) {
  if (sceneIndex === 0) {
    return -.62 + 1.16 * smooth((v - .07) / .79) - .16 * light;
  }
  if (sceneIndex === 2) {
    const cabin = Math.exp(-((u - .332) ** 2 / .021 + (v - .70) ** 2 / .058));
    const trunk = Math.exp(-((u - .368) ** 2) / .026) * (.79 + .18 * Math.sin(v * 7.6));
    const canopy = (1 - smooth((v - .17) / .47)) * (1 - smooth((u - .64) / .32));
    return -.62 + .75 * cabin + .48 * trunk + .29 * canopy + .19 * v - .11 * light;
  }
  if (sceneIndex === 3) {
    return -.53 + .97 * oakShape(u, v) + .43 * smooth((v - .82) / .23) - .12 * light;
  }
  if (scenes[sceneIndex].photoOnly) {
    return -.50 + .94 * smooth(v) - .19 * light;
  }
  const trunk = Math.max(
    Math.exp(-((u - .058) ** 2) / .008),
    .76 * Math.exp(-((u - .373) ** 2) / .003),
    Math.exp(-((u - .503) ** 2) / .007),
    .95 * Math.exp(-((u - .754) ** 2) / .006)
  );
  return -.54 + trunk * (.85 + .25 * v) - .33 * light + .25 * smooth((v - .60) / .38);
}

// A soft depth field pulls the photographed bark and leaves to the same depth
// as their highlights, so the two remain registered as the forest turns.
function contourDepthField(contours) {
  if (!contours.length) return (_u, _v, base) => base;
  const columns = 48;
  const rows = 32;
  const depths = new Float32Array(columns * rows);
  const weights = new Float32Array(columns * rows);
  for (const [u, v, depth, light] of contours) {
    const column = clamp(u * columns | 0, 0, columns - 1);
    const row = clamp(v * rows | 0, 0, rows - 1);
    const weight = .3 + light;
    depths[row * columns + column] += depth * weight;
    weights[row * columns + column] += weight;
  }
  return (u, v, base) => {
    const column = Math.min(columns - 1, (u * columns) | 0);
    const row = Math.min(rows - 1, (v * rows) | 0);
    let sum = 0;
    let total = 0;
    for (let y = Math.max(0, row - 2); y <= Math.min(rows - 1, row + 2); y++) {
      for (let x = Math.max(0, column - 2); x <= Math.min(columns - 1, column + 2); x++) {
        const index = y * columns + x;
        const dx = (x + .5 - u * columns) / 2.45;
        const dy = (y + .5 - v * rows) / 2.45;
        const influence = Math.max(0, 1 - dx * dx - dy * dy);
        sum += depths[index] * influence;
        total += weights[index] * influence;
      }
    }
    return base + (total > 0 ? (sum / total - base) * .70 * (total / (total + 11)) : 0);
  };
}

function putPoint(points, i, data, scene, u, v, depth, light, tint, size, pixel, exposure, colorStrength, kind = 0) {
  points[i] = 2 * u - 1;
  points[i + 1] = 1 - 2 * v;
  points[i + 2] = clamp(depth, -.76, .76);
  points[i + 3] = clamp(light + tint);
  points[i + 4] = clamp(light + tint * .20);
  points[i + 5] = clamp(light - tint * .75);
  points[i + 6] = size;
  points[i + 7] = kind;
  if (kind === 1) {
    points[i + 8] = points[i + 3];
    points[i + 9] = points[i + 4];
    points[i + 10] = points[i + 5];
    points[i + 11] = points[i];
    points[i + 12] = points[i + 1];
    points[i + 13] = points[i + 2];
    return;
  }
  const red = data[pixel] / 255;
  const green = data[pixel + 1] / 255;
  const blue = data[pixel + 2] / 255;
  const forestR = red * scene.balance[0];
  const forestG = green * scene.balance[1];
  const forestB = blue * scene.balance[2];
  const neutral = .2126 * forestR + .7152 * forestG + .0722 * forestB;
  const chroma = colorStrength * clamp((light + .019) / (neutral + .10), 0, 1.65);
  points[i + 3] = clamp(light + tint + chroma * (forestR - neutral));
  points[i + 4] = clamp(light + tint * .20 + chroma * (forestG - neutral));
  points[i + 5] = clamp(light - tint * .75 + chroma * (forestB - neutral));
  // Apply exposure as one gain. Individual-channel clipping would change the
  // original hue where the brightest leaves and bark catch the local light.
  const gain = Math.min(exposure * scene.reveal, .98 / Math.max(red, green, blue, .001));
  points[i + 8] = red * gain;
  points[i + 9] = green * gain;
  points[i + 10] = blue * gain;
}

export async function sampleForest(sceneIndex, pointCount, guides) {
  const scene = scenes[sceneIndex];
  const source = await decodePhoto(scene.path);
  const surface = samplingSurface(width, height);
  const context = surface.getContext('2d');
  if (!context) throw new Error('Forest image sampling is unavailable.');
  const oak = sceneIndex === 3 ? drawOakPhoto(context, source) : null;
  // All scenes share one optical aspect. Change the crop rather than
  // rescaling the canopies, tower-like redwoods or cabin proportions.
  const naturalWidth = source.naturalWidth ?? source.width;
  const naturalHeight = source.naturalHeight ?? source.height;
  const cropWidth = scene.photoOnly ? Math.min(naturalWidth, naturalHeight * forestAspect) : naturalWidth;
  const cropHeight = Math.min(naturalHeight, naturalWidth / forestAspect);
  const left = (naturalWidth - cropWidth) * scene.anchor;
  const top = (naturalHeight - cropHeight) * scene.anchor;
  const sourceTop = top / naturalHeight;
  const sourceHeight = cropHeight / naturalHeight;
  const originalY = oak?.photoY ?? (v => sourceTop + v * sourceHeight);
  if (!oak) context.drawImage(source, left, top, cropWidth, cropHeight, 0, 0, width, height);
  source.close?.();
  const { data } = context.getImageData(0, 0, width, height);
  const { luminance, sums } = readLuminance(data);
  const random = seededRandom(0xf13ca975 + sceneIndex * 39077);
  const contours = oak ? oakTextureHighlights(luminance, sums, oak) : (scene.photoOnly ? [] : guides ?? sampleContourPoints(sceneIndex))
    .filter(([,v]) => v >= sourceTop && v <= sourceTop + sourceHeight)
    .map(([u,v,depth,light]) => [u,(v-sourceTop)/sourceHeight,depth,light]);
  const depthAt = contourDepthField(contours);
  const detailed = contours.length ? Math.floor(pointCount * .074) : 0;
  const textureCount = pointCount - detailed - forestMoteCount;
  const texture = [];
  const reserve = [];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const light = luminance[index];
      const fade = edgeFade((x + .5) / width, (y + .5) / height);
      const priority = fade * (.79 + .26 * smooth((light - .04) / .68));
      const candidates = random() < priority ? texture : reserve;
      candidates.push(index);
    }
  }

  const results = new Float32Array(pointCount * forestPointStride);
  const selected = [];
  for (let i = 0; i < textureCount; i++) {
    const index = i < texture.length ? texture[Math.floor(i * Math.max(1, texture.length / textureCount))] :
      reserve[Math.floor((i - texture.length) * reserve.length / (textureCount - texture.length))];
    const x = index % width;
    const y = Math.floor(index / width);
    const u = (x + .5 + (random() - .5) * 1.08) / width;
    const v = (y + .5 + (random() - .5) * 1.08) / height;
    const light = luminance[index];
    const local = meanLight(sums, x, y, 4);
    const broad = meanLight(sums, x, y, 14);
    const detail = clamp(light - local, -.21, .22);
    const edge = clamp(local - broad, -.20, .22);
    const photoY = originalY(v);
    const photoX = oak?.photoX(u) ?? u;
    const depth = depthAt(u, v, sourceDepth(sceneIndex, photoX, photoY, broad));
    const fade = edgeFade(u, v);
    const liftedLight = scene.toneGamma ? light ** scene.toneGamma : light;
    const signal = Math.max(0, liftedLight + detail * .79 + edge * .54 - .08);
    const textureLight = smooth((Math.abs(detail) * .75 + Math.abs(edge) - .014) / .16);
    const oakForeground = oak ? oakShape(photoX, photoY) : 0;
    const oakSurroundings = oak ? (.10 + .90 * smooth((photoY + .031) / .069)) *
      (1 - .74 * smooth((photoY - .941) / .31)) : 1;
    const mist = sceneIndex === 0 ? 1 - .29 * (1 - smooth((photoY - .13) / .44)) * (1 - textureLight) :
      oak ? (.64 + .52 * oakForeground) * oakSurroundings : 1;
    const spark = random();
    const accent = .35 * textureLight * (spark > .84 ? 1 : .16);
    const pixel = index * 4;
    const leaf = (data[pixel + 1] - .55 * data[pixel] - .45 * data[pixel + 2]) / 255;
    const silver = sceneIndex === 0 ? foregroundCanopyLight(u, photoY, leaf, light, textureLight) :
      oakForeground * smooth((textureLight - .19) / .74) * .68;
    const bark = oak ? oakBarkLight(photoX, photoY, light, (data[pixel + 1] - data[pixel]) / 255, textureLight) : 0;
    const glow = silver * (.11 + .16 * textureLight + .16 * spark ** 3) + bark;
    const tone = clamp((.016 + (1.33 * signal ** 1.20 + accent + glow) * mist) * fade ** .71, .006, .97);
    const size = .83 + .44 * random() + .21 * Math.min(1, tone * 2) + .43 * accent;
    const exposure = (.96 + .28 * textureLight) * fade ** .69;
    selected.push([u, v, depth, tone, .018 * silver + .17 * bark, size, pixel, exposure, scene.saturation * (1 - .67 * silver)]);
  }

  for (let i = 0; i < detailed; i++) {
    const pick = i * contours.length / detailed;
    const [u, v, contourDepth, light] = contours[Math.floor(pick)];
    const index = clamp(Math.floor(v * height), 0, height - 1) * width + clamp(Math.floor(u * width), 0, width - 1);
    const photoX = oak?.photoX(u) ?? u;
    const depth = .80 * depthAt(u, v, sourceDepth(sceneIndex, photoX, originalY(v), luminance[index])) + .20 * contourDepth;
    const feather = edgeFade(u, v);
    const spark = random();
    const tone = sceneIndex === 0 ? clamp((.18 + light * .65 + .29 * spark ** 4) * feather ** .47) :
      clamp((.23 + light * .72 + .38 * spark ** 4) * feather ** .61);
    const offset = detailed > contours.length ? .0038 : .0006;
    const size = sceneIndex === 0 ? .82 + .28 * random() + .41 * spark ** 5 + .15 * light :
      .93 + .34 * random() + .57 * spark ** 5 + .18 * light;
    const exposure = (1.08 + .25 * light) * feather ** .64;
    selected.push([u + (random() - .5) * offset, v + (random() - .5) * offset, depth, tone,
      sceneIndex === 0 ? .015 * (1 - tone) : 0, size, index * 4, exposure, scene.detail]);
  }

  // Keep the pairing between scenes broadly spatial while individual points
  // regroup, including the brightest points on trunks and crowns.
  selected.sort((a, b) => ((a[1] * 44 | 0) + a[0]) - ((b[1] * 44 | 0) + b[0]));
  for (let i = 0; i < selected.length; i++) putPoint(results, i * forestPointStride, data, scene, ...selected[i]);
  for (let i = 0; i < forestMoteCount; i++) {
    const bright = random() ** 2;
    const light = .076 + .77 * bright;
    putPoint(results, (selected.length + i) * forestPointStride, data, scene, .03 + .94 * random(), .07 + .86 * random(),
      -.32 + .98 * random(), light, .052 + .19 * bright, 1.04 + 1.84 * bright, 0, 0, 0, 1);
  }
  return results;
}
