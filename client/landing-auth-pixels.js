function textLines(element) {
  const text = element.firstChild;
  if (!text || text.nodeType !== Node.TEXT_NODE) return [];
  const range = document.createRange();
  const lines = [];
  for (let index = 0; index < text.length; index++) {
    range.setStart(text, index);
    range.setEnd(text, index + 1);
    const rect = range.getBoundingClientRect();
    if (!rect.width) continue;
    const previous = lines.at(-1);
    if (previous?.top === rect.top) previous.text += text.data[index];
    else lines.push({text:text.data[index], left:rect.left, top:rect.top, height:rect.height});
  }
  return lines;
}

export function createMembersAssembly(dialog, trigger, reducedMotion) {
  const canvas = dialog.querySelector('.landing-login-particles');
  let context;
  let raster;
  let rasterContext;
  let frame;
  let moving = [];

  function finish() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    for (const {element} of moving) element.style.removeProperty('--member-pixel-clip');
    moving = [];
    dialog.removeAttribute('data-assembling');
    canvas.removeAttribute('data-burst-active');
  }

  function sample(element, rect) {
    raster.width = Math.ceil(rect.width);
    raster.height = Math.ceil(rect.height);
    rasterContext.fillStyle = '#fff';
    if (element.matches('input')) {
      rasterContext.strokeStyle = '#fff';
      rasterContext.lineWidth = 1.65;
      rasterContext.beginPath();
      if (rasterContext.roundRect) rasterContext.roundRect(1, 1, rect.width - 2, rect.height - 2, 5);
      else rasterContext.rect(1, 1, rect.width - 2, rect.height - 2);
      rasterContext.stroke();
    } else {
      const style = getComputedStyle(element);
      rasterContext.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const metrics = rasterContext.measureText('Mg');
      for (const line of textLines(element)) {
        const x = line.left - rect.left;
        const baseline = line.top - rect.top + (line.height + metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2;
        rasterContext.fillText(line.text, x, baseline);
        if (style.textDecorationLine.includes('underline')) {
          rasterContext.fillRect(x, baseline + 3, rasterContext.measureText(line.text).width, 1);
        }
      }
    }
    const {width, height} = raster;
    const {data} = rasterContext.getImageData(0, 0, width, height);
    const points = [];
    // Sample one bright pixel per two-by-two tile, retaining the actual shapes.
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        let alpha = 52;
        let point;
        for (let dy = 0; dy < 2 && y + dy < height; dy++) {
          for (let dx = 0; dx < 2 && x + dx < width; dx++) {
            const value = data[4 * ((y + dy) * width + x + dx) + 3];
            if (value <= alpha) continue;
            alpha = value;
            point = {x:rect.left + x + dx, y:rect.top + y + dy};
          }
        }
        if (point) points.push(point);
      }
    }
    return points;
  }

  function capture(keys) {
    if (reducedMotion.matches) return [];
    raster ??= document.createElement('canvas');
    rasterContext ??= raster.getContext('2d', {willReadFrequently:true});
    if (!rasterContext) return [];
    const parts = [];
    for (const element of dialog.querySelectorAll('[data-member-pixel]')) {
      const key = element.dataset.memberPixel;
      if (keys && !keys.includes(key)) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width < 3 || rect.height < 3) continue;
      const points = sample(element, rect);
      if (points.length) parts.push({element, key, rect, points});
    }
    return parts;
  }

  function play(previous = [], keys) {
    finish();
    const parts = capture(keys);
    if (!parts.length) return;
    context ??= canvas.getContext('2d');
    if (!context) return;

    const panel = dialog.getBoundingClientRect();
    const button = trigger.getBoundingClientRect();
    const view = document.documentElement;
    const left = Math.max(0, panel.left - 20);
    const top = Math.max(0, Math.min(panel.top, ...previous.map(({rect}) => rect.top)) - 26);
    const right = view.clientWidth;
    const bottom = Math.min(view.clientHeight, Math.max(button.bottom, panel.bottom) + 10);
    const width = right - left;
    const height = bottom - top;
    if (width <= 0 || height <= 0) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.ceil(width * ratio);
    canvas.height = Math.ceil(height * ratio);
    Object.assign(canvas.style, {
      left:`${left - panel.left}px`, top:`${top - panel.top}px`, width:`${width}px`, height:`${height}px`
    });
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.fillStyle = '#fafaff';

    const oldPoints = previous.flatMap(part => part.points);
    const morph = oldPoints.length > 0;
    const duration = morph ? 650 : 1200;
    const dots = parts.flatMap(part => {
      const source = previous.find(before => before.key === part.key)?.points ?? oldPoints;
      return part.points.map((target, index) => {
        const start = source.length ? source[Math.floor(index / part.points.length * source.length)]
          : Math.random() < .18 ? {x:button.left + button.width * .64, y:button.top + button.height * .45}
            : {x:right - 2 - Math.random() * 7, y:target.y + (Math.random() - .5) * 55};
        const distanceFromRight = Math.max(0, panel.right - target.x) / panel.width;
        return {target, start, curve:(Math.random() - .5) * (morph ? 47 : 82),
          delay:distanceFromRight * (morph ? 44 : 350) + Math.random() * (morph ? 36 : 105),
          travel:morph ? 285 + Math.random() * 105 : 440 + Math.random() * 220,
          size:1.05 + Math.random() * 1.6};
      });
    });
    moving = parts;
    for (const {element} of moving) element.style.setProperty('--member-pixel-clip', '100%');
    dialog.setAttribute('data-assembling', '');
    canvas.setAttribute('data-burst-active', '');

    let started;
    function draw(now) {
      started ??= now - 20;
      const elapsed = now - started;
      if (elapsed >= duration) {
        finish();
        return;
      }
      const reveal = Math.min(1, Math.max(0, (elapsed - duration * .47) / (duration * .5)));
      const front = panel.right - panel.width * reveal;
      for (const {element, rect} of moving) {
        const clip = Math.max(0, Math.min(rect.width, front - rect.left));
        element.style.setProperty('--member-pixel-clip', `${clip}px`);
      }

      context.clearRect(0, 0, width, height);
      for (const {target, start, curve, delay, travel, size} of dots) {
        const age = elapsed - delay;
        if (age < 0 && !morph) continue;
        const progress = Math.min(1, Math.max(0, age / travel));
        const flight = progress * progress * (3 - 2 * progress);
        const arc = Math.sin(progress * Math.PI) * curve;
        const x = start.x + (target.x - start.x) * flight;
        const y = start.y + (target.y - start.y) * flight + arc;
        const trail = Math.max(0, progress - .065);
        const echo = trail * trail * (3 - 2 * trail);
        const arrival = x > front ? Math.max(0, age - travel) / 125 : 0;
        const opacity = (morph ? 1 : Math.min(1, age / 45)) * Math.max(0, 1 - arrival);
        context.globalAlpha = Math.min(1, opacity);
        context.fillRect(x - left, y - top, progress === 1 ? 1.35 : size, progress === 1 ? 1.35 : size);
        if (progress < .72 && size > 1.85) {
          context.globalAlpha = .32 * Math.min(1, opacity);
          context.fillRect(start.x + (target.x - start.x) * echo - left, start.y + (target.y - start.y) * echo + arc - top, 1.3, 1.3);
        }
      }
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);
  }

  reducedMotion.addEventListener('change', finish);
  return {capture, play, finish};
}
