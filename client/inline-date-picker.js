(() => {
  const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const dayLabel = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' });
  const dayLength = 86400000;

  function dateAt(year, month, day) {
    const date = new Date(0);
    date.setUTCFullYear(year, month, day);
    return date;
  }

  function today() {
    const now = new Date();
    return dateAt(now.getFullYear(), now.getMonth(), now.getDate());
  }

  function button(text, label) {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = text;
    if (label) control.setAttribute('aria-label', label);
    return control;
  }

  for (const input of document.querySelectorAll('input[data-inline-calendar]')) {
    const toggle = button('', 'Open calendar');
    toggle.className = 'inline-date-toggle';
    toggle.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="4" y="6" width="16" height="14" rx="2"/><path d="M4 10h16M8 3v5m8-5v5"/></svg>';
    toggle.setAttribute('aria-expanded', 'false');
    input.after(toggle);

    const calendar = document.createElement('div');
    calendar.id = `${input.id}-calendar`;
    calendar.className = 'inline-calendar';
    calendar.hidden = true;
    toggle.setAttribute('aria-controls', calendar.id);
    input.closest('.inline-date-field').after(calendar);

    const previous = button('‹', 'Previous month');
    const next = button('›', 'Next month');
    const month = document.createElement('strong');
    month.setAttribute('aria-live', 'polite');
    const header = document.createElement('div');
    header.className = 'inline-calendar-heading';
    header.append(previous, month, next);
    const weekdays = document.createElement('div');
    weekdays.className = 'inline-calendar-grid';
    weekdays.setAttribute('aria-hidden', 'true');
    for (const day of ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']) {
      const label = document.createElement('span');
      label.textContent = day;
      weekdays.append(label);
    }
    const days = document.createElement('div');
    days.className = 'inline-calendar-grid';
    days.setAttribute('role', 'group');
    days.setAttribute('aria-label', 'Days of the month');
    calendar.append(header, weekdays, days);

    let activeDate;
    const isoDate = date => date.toISOString().slice(0, 10);
    const chosenDate = () => window.TreehousePurchases.parseDate(input.value.trim());

    function render(focusDay = false) {
      const year = activeDate.getUTCFullYear();
      const monthIndex = activeDate.getUTCMonth();
      const selected = chosenDate();
      const now = isoDate(today());
      const offset = (dateAt(year, monthIndex, 1).getUTCDay() + 6) % 7;
      const count = dateAt(year, monthIndex + 1, 0).getUTCDate();
      month.textContent = monthLabel.format(activeDate);
      days.replaceChildren();
      let activeButton;
      for (let day = 1; day <= count; day++) {
        const date = dateAt(year, monthIndex, day);
        const iso = isoDate(date);
        const control = button(String(day), dayLabel.format(date));
        control.dataset.date = iso;
        control.tabIndex = day === activeDate.getUTCDate() ? 0 : -1;
        control.setAttribute('aria-pressed', String(iso === selected));
        if (iso === now) control.setAttribute('aria-current', 'date');
        if (day === 1) control.style.gridColumnStart = String(1 + offset);
        if (control.tabIndex === 0) activeButton = control;
        days.append(control);
      }
      if (focusDay) activeButton.focus();
    }

    function close(refocus = false) {
      calendar.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'Open calendar');
      if (refocus) toggle.focus();
    }

    function moveMonth(step) {
      activeDate = dateAt(activeDate.getUTCFullYear(), activeDate.getUTCMonth() + step, 1);
      render();
    }

    toggle.addEventListener('click', () => {
      if (!calendar.hidden) return close();
      const value = chosenDate();
      activeDate = value ? new Date(`${value}T00:00:00Z`) : today();
      calendar.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
      toggle.setAttribute('aria-label', 'Close calendar');
      render(true);
    });
    previous.addEventListener('click', () => moveMonth(-1));
    next.addEventListener('click', () => moveMonth(1));
    days.addEventListener('click', event => {
      const value = event.target.closest('button[data-date]')?.dataset.date;
      if (!value) return;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      close(true);
    });
    days.addEventListener('keydown', event => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
      const iso = event.target.dataset.date;
      if (!step || !iso) return;
      event.preventDefault();
      activeDate = new Date(Date.parse(`${iso}T00:00:00Z`) + step * dayLength);
      render(true);
    });
    input.addEventListener('input', () => { if (!calendar.hidden) close(); });
    input.form?.addEventListener('reset', () => close());
    const dialog = input.closest('dialog');
    dialog?.addEventListener('close', () => close());
    dialog?.addEventListener('keydown', event => {
      if (calendar.hidden || event.key !== 'Escape') return;
      event.preventDefault();
      close(calendar.contains(event.target));
    });
  }
})();
