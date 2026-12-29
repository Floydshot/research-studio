import { forestContours } from './forest-contours.js';

const sourceWidth = 540;
const sourceHeight = 360;
const svgNamespace = 'http://www.w3.org/2000/svg';
const profiles = {
  focus: {step:2.05, width:2.95, count:5.3, tone:.47},
  trunk: {step:2.4, width:3.7, count:3.6, tone:.43},
  branch: {step:2.65, width:2.7, count:3.0, tone:.40},
  green: {step:2.85, width:3.3, count:3.1, tone:.37},
  bark: {step:3.2, width:2.85, count:2.7, tone:.34},
  secondary: {step:3.45, width:2.5, count:2.1, tone:.33},
  cabin: {step:1.75, width:1.65, count:4.3, tone:.44}
};
const sceneNames = ['canopy', 'redwood', 'treehouse'];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const measured = new Map();

function seededRandom(seed) {
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
}

function measureScene(scene) {
  if (measured.has(scene)) return measured.get(scene);
  const ruler = document.createElementNS(svgNamespace, 'svg');
  ruler.setAttribute('width', '0');
  ruler.setAttribute('height', '0');
  ruler.setAttribute('aria-hidden', 'true');
  ruler.style.position = 'absolute';
  document.body.append(ruler);
  try {
    const traces = forestContours[scene].map(({d, kind}) => {
      const path = document.createElementNS(svgNamespace, 'path');
      path.setAttribute('d', d);
      ruler.append(path);
      const length = path.getTotalLength();
      const profile = profiles[kind];
      const count = Math.max(2, Math.ceil(length / profile.step) + 1);
      const step = length / (count - 1);
      const guide = Array.from({length:count}, (_, index) => {
        const {x, y} = path.getPointAtLength(index * step);
        return [x, y];
      });
      path.remove();
      return {guide, kind, step, profile};
    });
    measured.set(scene, traces);
    return traces;
  } finally {
    ruler.remove();
  }
}

function featureDepth(sceneIndex, kind, x, y) {
  if (sceneIndex === 0) {
    const emphasis = kind === 'focus' ? .13 : kind === 'secondary' ? -.20 : -.04;
    return clamp((y - .43) * 1.34 + emphasis, -.62, .65);
  }
  if (sceneIndex === 2) {
    if (kind === 'secondary') return -.55 + y * .21;
    if (kind === 'cabin') return .55 + y * .12;
    if (kind === 'green') return x < .55 ? .32 + y * .31 : -.23 + y * .50;
    return .28 + y * .32;
  }
  if (kind === 'secondary') return -.54 + .46 * y;
  if (kind === 'green') return y > .48 ? -.11 + .78 * y : -.31 + .32 * y;
  if (kind === 'branch' && x > .62 && x < .70) return .10 + y * .14;
  const near = x < .13 ? .52 : x < .43 ? .28 : x < .62 ? .57 : x < .84 ? .48 : .12;
  return near + .07 * y;
}

export function sampleContourPoints(sceneIndex, aspect = 1.5) {
  const index = Number.isInteger(sceneIndex) && sceneIndex >= 0 && sceneIndex < sceneNames.length ? sceneIndex : 0;
  const scene = sceneNames[index];
  const random = seededRandom(index === 0 ? 0x274fc519 : index === 1 ? 0x3b0e98ad : 0x71a1b925);
  const density = aspect < .85 ? .82 : 1;
  const points = [];

  for (const {guide, kind, step, profile} of measureScene(scene)) {
    const phase = random() * 6.28;
    const drift = random() * 6.28;
    for (let sample = 1; sample < guide.length - 1; sample++) {
      const [x, y] = guide[sample];
      const [beforeX, beforeY] = guide[sample - 1];
      const [afterX, afterY] = guide[sample + 1];
      if (Math.hypot(x - beforeX, y - beforeY) > step * 2.2 ||
          Math.hypot(x - afterX, y - afterY) > step * 2.2) continue;
      const length = Math.hypot(afterX - beforeX, afterY - beforeY) || 1;
      const tangentialX = (afterX - beforeX) / length;
      const tangentialY = (afterY - beforeY) / length;
      const along = sample * step;
      // Groups of illuminated pixels alternate with gaps along each organic ridge.
      const pattern = .59 * Math.sin(along * .107 + phase) + .41 * Math.cos(along * .043 + drift);
      const ridge = clamp((pattern + .59) / 1.42, 0, 1);
      const scatter = profile.width * (.64 + ridge * .49);
      const foreground = index === 0 ? (y > 203 && x > 145 && x < 467 ? 1.18 : .74) : 1;
      const packetWeight = density * profile.count * foreground * (.18 + .82 * ridge);
      const count = Math.floor(packetWeight + random());
      const skew = Math.sin(along * .091 + drift) * scatter * .27;

      for (let dot = 0; dot < count; dot++) {
        const slope = (random() - .5) * (step * 2.4 + scatter);
        const radial = (random() - .5) * 2 * scatter + skew;
        const u = (x + slope * tangentialX - radial * tangentialY) / sourceWidth;
        const v = (y + slope * tangentialY + radial * tangentialX) / sourceHeight;
        if (u < 0 || u > 1 || v < 0 || v > 1) continue;
        const spread = Math.abs(radial - skew) / scatter;
        const bright = clamp(profile.tone + ridge * .13 + (random() - .30) * .28 - spread * .12, .17, .85);
        const depth = clamp(featureDepth(index, kind, u, v) + (random() - .5) * .055, -.62, .65);
        points.push([u, v, depth, bright]);
      }
    }
  }

  return points;
}
