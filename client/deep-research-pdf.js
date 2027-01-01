const presentationSources = new Map([
  ['https://s2.q4cdn.com', /^\/299287126\/files\/doc_earnings\/20\d{2}\/q[1-4]\/presentation\/[A-Za-z0-9._-]+\.pdf$/i],
  ['https://s21.q4cdn.com', /^\/399680738\/files\/content_files\/Earnings-Presentation-Q[1-4]-20\d{2}\.pdf$/i]
]);

let pdfModule;

function sourceUrl(address) {
  try {
    const url = new URL(address);
    if (url.origin===location.origin && /^\/research\/(?:earnings-pdf|quarterly-pdf\/[A-Z0-9][A-Z0-9.-]{0,20})\/[a-f0-9]{24}\.pdf$/.test(url.pathname)
        && !url.search && !url.hash && !url.username && !url.password) return url.href;
    const allowedPath = presentationSources.get(url.origin);
    if (!allowedPath?.test(url.pathname) || url.username || url.password || url.search || url.hash) return null;
    return url.href;
  } catch {
    return null;
  }
}

function loadPdfModule() {
  pdfModule ??= import('/vendor/pdfjs/pdf.min.mjs').then(pdf => {
    pdf.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
    return pdf;
  }).catch(error => {
    pdfModule = undefined;
    throw error;
  });
  return pdfModule;
}

function element(tag, className = '', text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function create(address, title, {isReport = false, onError, metadata, results} = {}) {
  const url = sourceUrl(address);
  if (!url) return null;

  const node = element('div', 'research-pdf-viewer');
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', title);
  const toolbar = element('div', 'research-pdf-toolbar');
  const controls = element('div', 'research-pdf-controls');
  const previous = element('button', 'research-earnings-step', '‹');
  const next = element('button', 'research-earnings-step', '›');
  const fullscreen = element('button', 'research-earnings-step research-pdf-fullscreen', 'Vollbild');
  previous.type = 'button';
  next.type = 'button';
  fullscreen.type = 'button';
  fullscreen.setAttribute('aria-pressed', 'false');
  const unit = isReport ? 'Seite' : 'Folie';
  previous.setAttribute('aria-label', 'Vorige '+unit);
  next.setAttribute('aria-label', 'Nächste '+unit);
  const count = element('output', '', unit+' 1');
  const status = element('p', 'research-pdf-status deep-research-muted', 'PDF wird geladen …');
  status.setAttribute('role', 'status');
  const viewportNode = element('div', 'research-pdf-viewport');
  viewportNode.tabIndex = 0;
  viewportNode.setAttribute('role', 'group');
  viewportNode.setAttribute('aria-label', unit+' · links zurück, rechts weiter. Im Vollbild mit der Leertaste weiterblättern.');
  viewportNode.setAttribute('aria-busy', 'true');
  controls.append(previous, count, next, fullscreen);
  if (metadata) toolbar.append(metadata);
  toolbar.append(controls);
  node.append(toolbar);
  if (results) node.append(results);
  node.append(status, viewportNode);

  let engine;
  let loadingTask;
  let loading;
  let report;
  let renderTask;
  let disposed = false;
  let renderVersion = 0;
  let pageNumber = 1;
  let lastWidth;
  let lastHeight;
  let fullWindow;
  let expanded = false;

  const isFullscreen = () => document.fullscreenElement===node || Boolean(fullWindow?.open);

  function syncFullscreen() {
    const active = isFullscreen();
    if (disposed || active===expanded) return;
    expanded = active;
    fullscreen.textContent = active ? 'Vollbild beenden' : 'Vollbild';
    fullscreen.setAttribute('aria-pressed', String(active));
    (active ? viewportNode : fullscreen).focus({preventScroll:true});
    if (report) void paint();
  }

  function closeFullWindow() {
    if (!fullWindow) return;
    fullWindow.close();
    fullWindow.replaceWith(node);
    fullWindow = undefined;
    syncFullscreen();
  }

  async function toggleFullscreen() {
    if (fullWindow) {
      closeFullWindow();
      return;
    }
    if (document.fullscreenElement===node) {
      await document.exitFullscreen().catch(()=>{});
      syncFullscreen();
      return;
    }
    try {
      await node.requestFullscreen();
      syncFullscreen();
    } catch {
      if (disposed || !node.isConnected) return;
      const dialog = element('dialog', 'research-pdf-dialog');
      if (typeof dialog.showModal!=='function') return;
      dialog.setAttribute('aria-label', title);
      dialog.addEventListener('cancel',event=>{
        event.preventDefault();
        closeFullWindow();
      });
      node.before(dialog);
      dialog.append(node);
      fullWindow = dialog;
      try {
        dialog.showModal();
      } catch {
        closeFullWindow();
        return;
      }
      syncFullscreen();
    }
  }

  function updateControls() {
    previous.disabled = !report || pageNumber <= 1;
    next.disabled = !report || pageNumber >= report.numPages;
    viewportNode.classList.toggle('is-ready', Boolean(report));
    count.textContent = report ? `${unit} ${pageNumber} / ${report.numPages}` : `${unit} ${pageNumber}`;
  }
  updateControls();

  async function paint() {
    if (!report || disposed) return;
    const version = ++renderVersion;
    renderTask?.cancel();
    viewportNode.setAttribute('aria-busy', 'true');
    try {
      const slide = await report.getPage(pageNumber);
      if (disposed || version !== renderVersion) return;
      const naturalViewport = slide.getViewport({ scale: 1 });
      const width = Math.max(1, viewportNode.clientWidth || node.clientWidth || 320);
      const height = isFullscreen() ? Math.max(1, viewportNode.clientHeight) : Infinity;
      const scale = Math.min(width/naturalViewport.width, height/naturalViewport.height);
      const viewport = slide.getViewport({ scale });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = element('canvas');
      canvas.width = Math.ceil(viewport.width * ratio);
      canvas.height = Math.ceil(viewport.height * ratio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `${title}, ${unit} ${pageNumber} von ${report.numPages}`);
      renderTask = slide.render({
        canvas,
        viewport,
        transform: [ratio, 0, 0, ratio, 0, 0],
        annotationMode: engine.AnnotationMode.DISABLE
      });
      await renderTask.promise;
      if (disposed || version !== renderVersion) return;
      viewportNode.replaceChildren(canvas);
      status.hidden = true;
    } catch (error) {
      if (disposed || version !== renderVersion || error?.name === 'RenderingCancelledException') return;
      viewportNode.replaceChildren();
      status.textContent = unit+' konnte nicht geladen werden.';
      status.hidden = false;
    } finally {
      if (version === renderVersion && !disposed) viewportNode.setAttribute('aria-busy', 'false');
    }
  }

  function load() {
    if (disposed) return;
    loading ??= loadPdfModule().then(async pdf => {
      if (disposed) return;
      engine = pdf;
      loadingTask = engine.getDocument({
        url,
        withCredentials: false,
        isEvalSupported: false,
        enableXfa: false,
        useWasm: false,
        useSystemFonts: true
      });
      report = await loadingTask.promise;
      if (disposed) return;
      pageNumber = Math.min(pageNumber, report.numPages);
      updateControls();
      await paint();
    }).catch(() => {
      if (disposed) return;
      viewportNode.setAttribute('aria-busy', 'false');
      status.textContent = 'Das PDF konnte nicht geladen werden.';
      status.hidden = false;
      onError?.();
    });
  }

  function showPage(number) {
    if (disposed || !Number.isSafeInteger(number) || number < 1) return;
    const target = report ? Math.min(number, report.numPages) : number;
    if (target === pageNumber && loading) return;
    pageNumber = target;
    updateControls();
    if (report) void paint();
    else load();
  }

  function step(direction, event) {
    showPage(pageNumber + direction);
    if (event.detail>0) viewportNode.focus({preventScroll:true});
  }
  previous.addEventListener('click', event => step(-1,event));
  next.addEventListener('click', event => step(1,event));
  fullscreen.addEventListener('click', toggleFullscreen);
  node.addEventListener('fullscreenchange', syncFullscreen);
  viewportNode.addEventListener('click',event=>{
    if (!report) return;
    const rect = viewportNode.getBoundingClientRect();
    step(event.clientX < rect.left+rect.width/2 ? -1 : 1,event);
  });
  viewportNode.addEventListener('keydown',event=>{
    if (!isFullscreen() || event.altKey || event.ctrlKey || event.metaKey || event.key!==' ') return;
    event.preventDefault();
    if (report && !event.repeat) showPage(pageNumber + 1);
  });
  const sizeObserver = new ResizeObserver(entries => {
    if (lastWidth && !node.isConnected) {
      destroy();
      return;
    }
    const bounds = entries[0].contentRect;
    const width = Math.floor(bounds.width);
    const height = isFullscreen() ? Math.floor(bounds.height) : undefined;
    if (width <= 0 || (lastWidth===width && lastHeight===height)) return;
    lastWidth = width;
    lastHeight = height;
    if (report) void paint();
  });
  sizeObserver.observe(viewportNode);

  const visibilityObserver = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    visibilityObserver.disconnect();
    load();
  }, { rootMargin: '200px 0px' });
  visibilityObserver.observe(node);

  function destroy() {
    if (disposed) return;
    disposed = true;
    visibilityObserver.disconnect();
    sizeObserver.disconnect();
    if (document.fullscreenElement===node) void document.exitFullscreen().catch(()=>{});
    fullWindow?.remove();
    renderTask?.cancel();
    void loadingTask?.destroy().catch(() => {});
  }

  return { node, showPage, destroy };
}
