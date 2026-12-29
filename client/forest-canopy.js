import { sampleContourPoints } from './forest-points.js';

export const forestAspect = 2.08;
const width = 728;
const height = Math.round(width / forestAspect);
export const forestMoteCount = 106;
export const forestPointStride = 15;
const scenes = [
  {path:'/media/forest-canopy.png', anchor:.994, balance:[.95, 1.07, .90], saturation:.94, detail:.10, reveal:1.55},
  {path:'/media/forest-redwood.jpg', anchor:.76, balance:[1.06, 1.02, .94], saturation:.83, detail:.58, reveal:1.44},
  {path:'/media/forest-treehouse.jpg', anchor:.56, balance:[1.04, 1.05, .96], saturation:1.06, detail:.70, reveal:1.48}
];
const featureAnchors = [
  [[.635,.733,.50], [.405,.865,.53]],
  [[.050,.53,.50], [.371,.55,.31], [.505,.54,.56], [.746,.54,.49], [.645,.61,.20]],
  [[.348,.63,.57], [.727,.78,.28]]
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

function canopyCrown(u, v, x, y, width, thickness, arc) {
  const along = (u - x) / width;
  const vertical = (v - y - arc * along * along) / thickness;
  return smooth((1.16 - Math.hypot(along, vertical)) / .48);
}

function stem(u, v, centre, radius, foot) {
  const skirt = radius * (1 + .68 * smooth((v - foot + .26) / .26));
  return smooth((1.13 - Math.abs(u - centre) / skirt) / .46) *
    (1 - smooth((v - foot + .011) / .067));
}

function featureStrengths(sceneIndex, u, v) {
  if (sceneIndex === 0) {
    const mainBark = stem(u, v, .627 - .008 * Math.sin(v * 14), .047, .960) * smooth((v - .664) / .09);
    const smallBark = stem(u, v, .399, .026, 1.01) * smooth((v - .804) / .065);
    return [
      Math.max(canopyCrown(u, v, .635, .611, .219, .103, .071), mainBark),
      Math.max(canopyCrown(u, v, .405, .787, .123, .083, .062), smallBark)
    ];
  }
  if (sceneIndex === 1) {
    return [
      stem(u, v, .039 - .018 * v, .057, .726),
      stem(u, v, .372 - .017 * v, .036, .765),
      stem(u, v, .507 - .007 * v, .055, .850),
      stem(u, v, .741 + .025 * v, .061, .850),
      .73 * stem(u, v, .642, .024, .79)
    ];
  }
  const cabin = Math.pow(Math.abs((u - .332) / .166), 3) + Math.pow(Math.abs((v - .678) / .158), 3);
  const leftFork = stem(u, v, .349 - (.612 - v) * .46, .061, .62);
  const rightFork = stem(u, v, .370 + (.610 - v) * .76, .073, .64);
  const upright = stem(u, v, .35 - .058 * (v - .63), .078, 1) * smooth((v - .344) / .16);
  const green = ((u - .776) / .169) ** 2 + ((v - .823) / .215) ** 2;
  return [
    Math.max(smooth((1.15 - cabin) / .45), leftFork * .86, rightFork * .88, upright * .86),
    .74 * smooth((1.14 - green) / .58)
  ];
}

function featurePlacement(sceneIndex, sourceTop, sourceHeight) {
  const croppedY = v => (v - sourceTop) / sourceHeight;
  const anchors = featureAnchors[sceneIndex].map(([u, v, depth]) => [2 * u - 1, 1 - 2 * croppedY(v), depth]);
  return (points, i, u, v) => {
    const strengths = featureStrengths(sceneIndex, u, sourceTop + v * sourceHeight);
    let best = -1;
    let strongest = 0;
    let next = 0;
    for (let group = 0; group < strengths.length; group++) {
      const value = strengths[group];
      if (value > strongest) {
        next = strongest;
        strongest = value;
        best = group;
      } else if (value > next) next = value;
    }
    if (strongest < .05) {
      points[i + 11] = 0;
      points[i + 12] = .14;
      points[i + 13] = -.37;
      points[i + 14] = .14;
      return;
    }
    const [x, y, depth] = anchors[best];
    points[i + 11] = x;
    points[i + 12] = y;
    points[i + 13] = depth;
    const agreement = smooth((strongest - next) / .22);
    points[i + 14] = .14 + strongest * (.57 + .27 * agreement);
  };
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

function putPoint(points, i, data, scene, placeFeature, u, v, depth, light, tint, size, pixel, exposure, colorStrength, kind = 0) {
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
  placeFeature(points, i, u, v);
}

export async function sampleForest(sceneIndex, pointCount) {
  const scene = scenes[sceneIndex];
  const source = new Image();
  source.src = scene.path;
  await source.decode();
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  const context = surface.getContext('2d');
  if (!context) throw new Error('Forest image sampling is unavailable.');
  // All scenes share one optical aspect. Change the crop rather than
  // rescaling the canopies, tower-like redwoods or cabin proportions.
  const cropHeight = Math.min(source.naturalHeight, source.naturalWidth / forestAspect);
  const top = (source.naturalHeight - cropHeight) * scene.anchor;
  const sourceTop = top / source.naturalHeight;
  const sourceHeight = cropHeight / source.naturalHeight;
  const originalY = v => sourceTop + v * sourceHeight;
  const placeFeature = featurePlacement(sceneIndex, sourceTop, sourceHeight);
  context.drawImage(source, 0, top, source.naturalWidth, cropHeight, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const { luminance, sums } = readLuminance(data);
  const random = seededRandom(0xf13ca975 + sceneIndex * 39077);
  const contours = sampleContourPoints(sceneIndex)
    .filter(([,v]) => v >= sourceTop && v <= sourceTop + sourceHeight)
    .map(([u,v,depth,light]) => [u,(v-sourceTop)/sourceHeight,depth,light]);
  const depthAt = contourDepthField(contours);
  const detailed = Math.floor(pointCount * .074);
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
    const depth = depthAt(u, v, sourceDepth(sceneIndex, u, photoY, broad));
    const fade = edgeFade(u, v);
    const signal = Math.max(0, light + detail * .79 + edge * .54 - .08);
    const textureLight = smooth((Math.abs(detail) * .75 + Math.abs(edge) - .014) / .16);
    const mist = sceneIndex === 0 ? 1 - .29 * (1 - smooth((photoY - .13) / .44)) * (1 - textureLight) : 1;
    const spark = random();
    const accent = .35 * textureLight * (spark > .84 ? 1 : .16);
    const pixel = index * 4;
    const leaf = (data[pixel + 1] - .55 * data[pixel] - .45 * data[pixel + 2]) / 255;
    const silver = sceneIndex === 0 ? foregroundCanopyLight(u, photoY, leaf, light, textureLight) : 0;
    const glow = silver * (.11 + .16 * textureLight + .16 * spark ** 3);
    const tone = clamp((.016 + (1.33 * signal ** 1.20 + accent + glow) * mist) * fade ** .71, .006, .97);
    const size = .83 + .44 * random() + .21 * Math.min(1, tone * 2) + .43 * accent;
    const exposure = (.96 + .28 * textureLight) * fade ** .69;
    selected.push([u, v, depth, tone, .018 * silver, size, pixel, exposure, scene.saturation * (1 - .67 * silver)]);
  }

  for (let i = 0; i < detailed; i++) {
    const pick = i * contours.length / detailed;
    const [u, v, contourDepth, light] = contours[Math.floor(pick)];
    const index = clamp(Math.floor(v * height), 0, height - 1) * width + clamp(Math.floor(u * width), 0, width - 1);
    const depth = .80 * depthAt(u, v, sourceDepth(sceneIndex, u, originalY(v), luminance[index])) + .20 * contourDepth;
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
  for (let i = 0; i < selected.length; i++) putPoint(results, i * forestPointStride, data, scene, placeFeature, ...selected[i]);
  for (let i = 0; i < forestMoteCount; i++) {
    const bright = random() ** 2;
    const light = .076 + .77 * bright;
    putPoint(results, (selected.length + i) * forestPointStride, data, scene, placeFeature, .03 + .94 * random(), .07 + .86 * random(),
      -.32 + .98 * random(), light, .052 + .19 * bright, 1.04 + 1.84 * bright, 0, 0, 0, 1);
  }
  return results;
}
