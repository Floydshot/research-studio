import { forestContours } from './forest-contours.js';

const imageWidth = 540;
const imageHeight = 360;
const overscan = 1.08;
const svgNamespace = 'http://www.w3.org/2000/svg';
const contourStyles = {
  trunk: { ink: '#f4eee0', width: 2.8, alpha: .95 },
  focus: { ink: '#f9faef', width: 2.85, alpha: .96 },
  branch: { ink: '#edf3e6', width: 1.31, alpha: .68 },
  secondary: { ink: '#d9e8d6', width: 1.05, alpha: .42 },
  green: { ink: '#8faf87', width: 1.2, alpha: .58 },
  bark: { ink: '#d28c58', width: 1.22, alpha: .67 }
};

const sunbeams = {
  canopy: [
    { start: [362, -18], end: [293, 257], radius: 34, alpha: .10 },
    { start: [500, -11], end: [438, 245], radius: 25, alpha: .10 },
    { start: [90, -8], end: [139, 173], radius: 21, alpha: .068 }
  ],
  redwood: [
    { start: [88, -24], end: [218, 314], radius: 43, alpha: .23 },
    { start: [103, -25], end: [176, 274], radius: 21, alpha: .15 },
    { start: [490, -23], end: [453, 318], radius: 34, alpha: .18 }
  ]
};

const motes = [
  [.18, .64, .11, -.22], [.73, .45, .55, .22], [.36, .34, .33, .71],
  [.04, .31, .87, -.64], [.57, .51, .44, -.43], [.86, .54, .23, .62]
];

const capped = (value, limit) => Math.min(limit, Math.max(-limit, value));
const project = (pointX, pointY, frame) => [
  frame.left + pointX * frame.scale,
  frame.top + pointY * frame.scale
];

function measureContours() {
  const ruler = document.createElementNS(svgNamespace, 'svg');
  ruler.setAttribute('width', '0');
  ruler.setAttribute('height', '0');
  ruler.setAttribute('aria-hidden', 'true');
  ruler.style.position = 'absolute';
  document.body.append(ruler);
  try {
    return Object.fromEntries(Object.entries(forestContours).map(([scene, descriptors]) => [
      scene,
      descriptors.map(({d, kind}) => {
        const path = document.createElementNS(svgNamespace, 'path');
        path.setAttribute('d', d);
        ruler.append(path);
        const length = path.getTotalLength();
        const bounds = path.getBBox();
        const count = Math.max(2, Math.ceil(length / 2.25) + 1);
        const step = length / (count - 1);
        const points = Array.from({length: count}, (_, index) => {
          const point = path.getPointAtLength(index * step);
          return [point.x, point.y];
        });
        path.remove();
        return {
          kind,
          shape: new Path2D(d),
          closed: /[zZ]\s*$/.test(d),
          length,
          step,
          points,
          bounds,
          painted: new Float32Array(count * 3)
        };
      })
    ]));
  } finally {
    ruler.remove();
  }
}

function drawSunbeam(context, frame, beam, time, index, active) {
  const [startX, startY] = project(...beam.start, frame);
  const [endX, endY] = project(...beam.end, frame);
  const dx = endX - startX;
  const dy = endY - startY;
  const length = Math.hypot(dx, dy);
  const normalX = dy / length;
  const normalY = -dx / length;
  const radius = beam.radius * frame.scale;
  const shimmer = active ? .83 + .17 * Math.sin(time * .65 + index * 1.24) : .90;
  const shine = context.createLinearGradient(startX, startY, endX, endY);
  shine.addColorStop(0, 'rgba(255, 213, 135, 0)');
  shine.addColorStop(.24, `rgba(255, 216, 146, ${beam.alpha * shimmer})`);
  shine.addColorStop(.53, `rgba(240, 197, 119, ${beam.alpha * shimmer * .57})`);
  shine.addColorStop(1, 'rgba(235, 185, 98, 0)');
  context.fillStyle = shine;
  for (const [spread, opacity] of [[1, .34], [.64, .40], [.30, .30]]) {
    context.globalAlpha = frame.opacity * opacity;
    const sideX = normalX * radius * spread;
    const sideY = normalY * radius * spread;
    context.beginPath();
    context.moveTo(startX - .15 * sideX, startY - .15 * sideY);
    context.lineTo(startX + .15 * sideX, startY + .15 * sideY);
    context.lineTo(endX + sideX, endY + sideY);
    context.lineTo(endX - sideX, endY - sideY);
    context.closePath();
    context.fill();
  }
}

function drawSunMotes(context, frame, beam, time, index, reduced) {
  const [startX, startY] = project(...beam.start, frame);
  const [endX, endY] = project(...beam.end, frame);
  const dx = endX - startX;
  const dy = endY - startY;
  const length = Math.hypot(dx, dy);
  const normalX = dy / length;
  const normalY = -dx / length;
  for (const [phase, speed, size, lane] of motes) {
    const lifetime = reduced ? phase : (time * speed * .42 + phase + index * .28) % 1;
    if (lifetime < .12 || lifetime > .78) continue;
    const drift = (lane + Math.sin(lifetime * 5 + phase * 6) * .17) *
      beam.radius * frame.scale * (.12 + lifetime * .55);
    const alpha = frame.opacity * Math.sin(Math.PI * (lifetime - .12) / .66) * (.44 + .34 * size);
    const x = startX + dx * lifetime + normalX * drift;
    const y = startY + dy * lifetime + normalY * drift;
    const side = .85 + size * 1.95;
    context.globalAlpha = alpha;
    if (!reduced && size > .38) {
      const trail = 8 + size * 14;
      const tailX = x - dx * trail / length;
      const tailY = y - dy * trail / length;
      const glow = context.createLinearGradient(tailX, tailY, x, y);
      glow.addColorStop(0, 'rgba(239, 174, 76, 0)');
      glow.addColorStop(1, '#eab963');
      context.strokeStyle = glow;
      context.lineWidth = .65 + size * .72;
      context.beginPath();
      context.moveTo(tailX, tailY);
      context.lineTo(x, y);
      context.stroke();
    }
    context.fillStyle = size > .5 ? '#ffe4a3' : '#f0b660';
    context.fillRect(x - side / 2, y - side / 2, side, side);
  }
}

function pulseSources(batch, frame) {
  const active = [];
  for (let index = 0; index + 3 < batch.length; index += 4) {
    const [x, y, age, strength] = [batch[index], batch[index + 1], batch[index + 2], batch[index + 3]];
    if (strength > 0) active.push({
      x: (1 + x) * frame.width / 2,
      y: (1 - y) * frame.height / 2,
      age,
      strength
    });
  }
  return active;
}

function contactPoints(path, sources, frame) {
  const contacts = [];
  const reach = 95 + frame.height * .17;
  for (const source of sources) {
    let nearest = 0;
    let squaredDistance = Infinity;
    for (let i = 0; i < path.points.length; i++) {
      const [x, y] = path.points[i];
      const dx = x * frame.scale + frame.left - source.x;
      const dy = y * frame.scale + frame.top - source.y;
      const candidate = dx * dx + dy * dy;
      if (candidate < squaredDistance) {
        nearest = i;
        squaredDistance = candidate;
      }
    }
    if (squaredDistance > 3 * reach * reach) continue;
    const elapsed = source.age - Math.sqrt(squaredDistance) / 560;
    if (elapsed < 0) continue;
    contacts.push({
      nearest,
      travel: elapsed * (195 + frame.height * .22),
      span: 21 + source.age * 20,
      amp: source.strength * Math.exp(-squaredDistance / (reach * reach) - elapsed * 1.32)
    });
  }
  return contacts;
}

function bendContour(path, frame, pointer, motion, sources) {
  const contacts = contactPoints(path, sources, frame);
  const radius = Math.max(62, Math.min(115, frame.height * .17));
  const pointerX = (1 + pointer.x) * frame.width / 2;
  const pointerY = (1 - pointer.y) * frame.height / 2;
  const step = path.step * frame.scale;
  const length = path.length * frame.scale;
  const last = path.points.length - 1;

  for (let i = 0; i <= last; i++) {
    const [pointX, pointY] = path.points[i];
    const x = frame.left + pointX * frame.scale;
    const y = frame.top + pointY * frame.scale;
    const dx = x - pointerX;
    const dy = y - pointerY;
    const local = Math.exp(-(dx * dx + dy * dy) / (radius * radius)) * pointer.strength;
    let shiftX = local * (dx * .07 + motion.x * 8.5);
    let shiftY = local * (dy * .07 - motion.y * 8.5);
    let accent = local * .77;

    if (contacts.length) {
      const first = path.points[path.closed && i === 0 ? last - 1 : Math.max(0, i - 1)];
      const next = path.points[path.closed && i === last ? 1 : Math.min(last, i + 1)];
      const tangentX = next[0] - first[0];
      const tangentY = next[1] - first[1];
      const normal = Math.hypot(tangentX, tangentY) || 1;
      for (const {nearest, travel, span, amp} of contacts) {
        const distance = Math.abs(i - nearest) * step;
        const lead = (path.closed ? Math.min(distance, length - distance) : distance) - travel;
        const curve = lead / span;
        if (Math.abs(curve) > 2.4) continue;
        const response = amp * Math.exp(-curve * curve);
        const drift = 11 * response * Math.cos(curve * 1.65);
        shiftX -= tangentY * drift / normal;
        shiftY += tangentX * drift / normal;
        accent += response;
      }
    }

    path.painted[i * 3] = x + capped(shiftX, 19);
    path.painted[i * 3 + 1] = y + capped(shiftY, 19);
    path.painted[i * 3 + 2] = accent;
  }
}

function outlineFromPoints(path, frame) {
  const shape = new Path2D();
  const vertices = path.painted;
  shape.moveTo((vertices[0] - frame.left) / frame.scale, (vertices[1] - frame.top) / frame.scale);
  for (let i = 3; i < vertices.length; i += 3) {
    const x = (vertices[i] - frame.left) / frame.scale;
    const y = (vertices[i + 1] - frame.top) / frame.scale;
    const previous = path.points[i / 3 - 1];
    const next = path.points[i / 3];
    // SVG length sampling omits the gap between disjoint subpaths.
    if (Math.hypot(next[0] - previous[0], next[1] - previous[1]) > path.step * 2.5) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  if (path.closed) shape.closePath();
  return shape;
}

function strokeAccents(context, path, frame) {
  const core = new Path2D();
  const glint = new Path2D();
  const vertices = path.painted;
  for (let i = 3; i < vertices.length; i += 3) {
    const light = Math.min(vertices[i - 1], vertices[i + 2]);
    if (light < .18 || Math.hypot(vertices[i] - vertices[i - 3], vertices[i + 1] - vertices[i - 2]) >
      (path.step * frame.scale + 5) * 2.5) continue;
    const target = light > .48 ? glint : core;
    target.moveTo((vertices[i - 3] - frame.left) / frame.scale, (vertices[i - 2] - frame.top) / frame.scale);
    target.lineTo((vertices[i] - frame.left) / frame.scale, (vertices[i + 1] - frame.top) / frame.scale);
  }
  context.globalAlpha = frame.opacity * .78;
  context.strokeStyle = '#d7e8d4';
  context.lineWidth = (contourStyles[path.kind].width + .35) / frame.scale;
  context.stroke(core);
  context.globalAlpha = frame.opacity * .92;
  context.strokeStyle = '#fff2c6';
  context.lineWidth = (contourStyles[path.kind].width + .85) / frame.scale;
  context.stroke(glint);
}

function drawContour(context, path, frame, pointer, motion, sources) {
  const style = contourStyles[path.kind];
  if (!style || !path.length) return;
  const moving = pointer.strength > .006 || sources.length > 0;
  if (moving) bendContour(path, frame, pointer, motion, sources);
  const outline = moving ? outlineFromPoints(path, frame) : path.shape;
  if (path.kind === 'trunk') {
    context.globalAlpha = frame.opacity;
    context.globalCompositeOperation = 'destination-out';
    context.fillStyle = '#000';
    context.fill(outline);
    context.globalCompositeOperation = 'source-over';
    const {x, width} = path.bounds;
    const copper = context.createLinearGradient(x, 0, x + width, 0);
    copper.addColorStop(0, 'rgba(83, 40, 22, .30)');
    copper.addColorStop(.26, 'rgba(154, 77, 42, .30)');
    copper.addColorStop(.66, 'rgba(102, 48, 23, .36)');
    copper.addColorStop(1, 'rgba(56, 27, 16, .26)');
    context.globalAlpha = frame.opacity;
    context.fillStyle = copper;
    context.fill(outline);
  }
  if (path.kind === 'trunk' || path.kind === 'focus') {
    context.globalAlpha = frame.opacity * .51;
    context.strokeStyle = '#0a100e';
    context.lineWidth = (style.width + 2.05) / frame.scale;
    context.stroke(outline);
  }
  context.globalAlpha = frame.opacity * style.alpha;
  context.strokeStyle = style.ink;
  context.lineWidth = style.width / frame.scale;
  context.stroke(outline);
  if (moving) strokeAccents(context, path, frame);
}

function contourTrail() {
  let scene;
  let recent = [];
  return (activeScene, time, pointer, motion, frame, reduced) => {
    if (scene !== activeScene || reduced) recent = [];
    scene = activeScene;
    recent = recent.filter(mark => time - mark.at < .9);
    const speed = Math.hypot(motion.x, motion.y) * pointer.strength;
    const x = (1 + pointer.x) * frame.width / 2;
    const y = (1 - pointer.y) * frame.height / 2;
    const last = recent.at(-1);
    const moved = !last || (time - last.at > .20 && Math.hypot(x - last.x, y - last.y) > 42);
    if (!reduced && speed > .43 && moved) recent.push({
      at: time, x, y, strength: Math.min(.60, .24 + speed * .24)
    });
    return recent.map(mark => ({ ...mark, age: time - mark.at }));
  };
}

export function createForestOverlay(canvas) {
  const context = canvas?.getContext('2d');
  if (!context) return () => {};
  const contours = measureContours();
  const tracePointer = contourTrail();
  const restingPointer = {x: 0, y: 0, strength: 0};
  const restingMotion = {x: 0, y: 0};
  return ({scene, width, height, density, time, pointer, motion, waves, blend, reduced, frameShiftY = 0}) => {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    if (!contours[scene]?.length || blend <= 0 || !width || !height || !density) return;
    const logicalWidth = width / density;
    const logicalHeight = height / density;
    const scale = overscan * Math.max(logicalWidth / imageWidth, logicalHeight / imageHeight);
    const frame = {
      width: logicalWidth,
      height: logicalHeight,
      opacity: blend,
      scale,
      left: (logicalWidth - imageWidth * scale) / 2,
      top: (logicalHeight - imageHeight * scale) / 2 - frameShiftY * logicalHeight / 2
    };

    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.setTransform(density, 0, 0, density, 0, 0);
    const beams = sunbeams[scene] ?? [];
    beams.forEach((beam, index) => drawSunbeam(context, frame, beam, time, index, !reduced));
    context.setTransform(scale * density, 0, 0, scale * density, frame.left * density, frame.top * density);
    const aim = reduced || !pointer ? restingPointer : pointer;
    const velocity = reduced || !motion ? restingMotion : motion;
    const sources = reduced || !waves ? [] : pulseSources(waves, frame);
    sources.push(...tracePointer(scene, time, aim, velocity, frame, reduced));
    for (const path of contours[scene]) drawContour(context, path, frame, aim, velocity, sources);
    context.setTransform(density, 0, 0, density, 0, 0);
    beams.forEach((beam, index) => drawSunMotes(context, frame, beam, time, index, reduced));
    context.globalAlpha = 1;
  };
}
