const wheelIdleMs = 155;
const wheelTravel = 20;
const touchTravel = 36;
const editable = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"], [role="combobox"]';
const interactive = `a[href], button, summary, [role="button"], ${editable}`;

export function connectFirmScrollInput({ enabled, surface, step }) {
  let lastWheelEvent = -Infinity;
  let wheelDistance = 0;
  let wheelHandled = false;
  let swipe;

  window.addEventListener('wheel', event => {
    if (!enabled()) {
      lastWheelEvent = -Infinity;
      return;
    }
    // Keep browser zoom and horizontal navigation native.
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
      Math.abs(event.deltaY) <= Math.abs(event.deltaX) || event.target.closest?.(editable)) return;

    event.preventDefault();
    const now = performance.now();
    if (now - lastWheelEvent >= wheelIdleMs) {
      wheelDistance = 0;
      wheelHandled = false;
    }
    lastWheelEvent = now;
    if (wheelHandled) return;

    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? window.innerHeight : 1;
    wheelDistance += event.deltaY * unit;
    if (Math.abs(wheelDistance) < wheelTravel) return;
    wheelHandled = true;
    step(Math.sign(wheelDistance));
  }, { passive: false });

  window.addEventListener('touchstart', event => {
    swipe = undefined;
    const control = event.target.closest?.(interactive);
    if (!enabled() || event.defaultPrevented || event.touches.length !== 1 || (control && control !== surface)) return;
    const { identifier, clientX, clientY } = event.touches[0];
    swipe = { identifier, clientX, clientY };
  }, { passive: true });

  window.addEventListener('touchcancel', () => { swipe = undefined; }, { passive: true });

  window.addEventListener('touchend', event => {
    const start = swipe;
    swipe = undefined;
    if (!start || !enabled() || event.defaultPrevented) return;
    const end = Array.from(event.changedTouches).find(touch => touch.identifier === start.identifier);
    if (!end) return;

    const x = start.clientX - end.clientX;
    const y = start.clientY - end.clientY;
    if (Math.abs(y) < touchTravel || Math.abs(y) <= Math.abs(x) * 1.2) return;
    event.preventDefault();
    step(Math.sign(y));
  }, { passive: false });

  window.addEventListener('keydown', event => {
    const control = event.target.closest?.(interactive);
    if (!enabled() || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
      (control && control !== surface) || (event.shiftKey && event.key !== ' ')) return;

    let direction;
    switch (event.key) {
      case 'ArrowDown':
      case 'PageDown': direction = 1; break;
      case 'ArrowUp':
      case 'PageUp': direction = -1; break;
      case ' ': direction = event.shiftKey ? -1 : 1; break;
      default: return;
    }
    event.preventDefault();
    if (!event.repeat) step(direction);
  });
}
