const duration = 430;
const backdrop = '#181818';

function prepareArrival() {
  const root = document.documentElement;
  if (root.dataset.memberArrival !== 'waiting') return;
  const app = document.getElementById('app');
  const performancePanel = document.getElementById('performance-panel');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = document.createElement('canvas');
  canvas.id = 'member-arrival';
  canvas.setAttribute('aria-hidden', 'true');

  let frame;
  let deadline;
  const observer = new MutationObserver(revealWhenReady);

  function finish() {
    observer.disconnect();
    motion.removeEventListener('change', stopForReducedMotion);
    window.removeEventListener('pagehide', finish);
    cancelAnimationFrame(frame);
    clearTimeout(deadline);
    canvas.remove();
    delete root.dataset.memberArrival;
  }

  function stopForReducedMotion() {
    if (motion.matches) finish();
  }

  function revealWhenReady() {
    if (root.dataset.memberArrival !== 'waiting') return finish();
    if (app.hidden || performancePanel.hidden || document.body.dataset.studio !== 'performance') return;
    observer.disconnect();

    const ctx = canvas.getContext('2d');
    if (!ctx) return finish();

    const width = root.clientWidth;
    const height = innerHeight;
    const scale = Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    ctx.scale(scale, scale);

    const tile = Math.max(12, Math.ceil(Math.sqrt(width * height / 1450)));
    const columns = Math.ceil(width / tile);
    const rows = Math.ceil(height / tile);
    const centerX = width * .5;
    const centerY = height * .48;
    const longestRadius = Math.hypot(width, height) * .55;
    const pixels = Array.from({ length: columns * rows }, (_, index) => {
      const x = (index % columns + .5) * tile;
      const y = (Math.floor(index / columns) + .5) * tile;
      const radius = Math.hypot(x - centerX, y - centerY);
      return {
        x, y, radius,
        angle: Math.atan2(y - centerY, x - centerX),
        delay: .12 + .2 * radius / longestRadius + Math.random() * .28,
        size: .8 + Math.random() * 1.4,
        brightness: .14 + Math.random() ** 2 * .7,
      };
    });

    function paint(progress) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = backdrop;
      ctx.fillRect(0, 0, width, height);

      ctx.globalCompositeOperation = 'destination-out';
      for (const pixel of pixels) {
        const growth = Math.min(1, (progress - pixel.delay) / .37);
        if (growth <= 0) continue;
        const size = (tile + .5) * growth;
        ctx.fillRect(pixel.x - size / 2, pixel.y - size / 2, size, size);
      }

      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#929984';
      const drift = (1 - progress) ** 2;
      for (const pixel of pixels) {
        const angle = pixel.angle + drift * (.65 + .25 * pixel.brightness);
        const radius = pixel.radius * (1 + drift * .2);
        ctx.globalAlpha = pixel.brightness * (1 - progress);
        ctx.fillRect(centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius, pixel.size, pixel.size);
      }
    }

    paint(0);
    document.body.append(canvas);
    root.dataset.memberArrival = 'playing';
    const started = performance.now();
    function animate(now) {
      const progress = (now - started) / duration;
      if (progress >= 1) return finish();
      paint(progress);
      frame = requestAnimationFrame(animate);
    }
    frame = requestAnimationFrame(animate);
    deadline = setTimeout(finish, duration + 150);
  }

  if (!app || !performancePanel || motion.matches) return finish();
  observer.observe(app, { attributes: true, attributeFilter: ['hidden'] });
  observer.observe(performancePanel, { attributes: true, attributeFilter: ['hidden'] });
  observer.observe(document.body, { attributes: true, attributeFilter: ['data-studio'] });
  observer.observe(root, { attributes: true, attributeFilter: ['data-member-arrival'] });
  motion.addEventListener('change', stopForReducedMotion);
  window.addEventListener('pagehide', finish, { once: true });
  revealWhenReady();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', prepareArrival, { once: true });
} else {
  prepareArrival();
}
