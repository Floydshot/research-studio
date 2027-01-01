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

export function create(address, title, {isReport = false, onError} = {}) {
  const url = sourceUrl(address);
  if (!url) return null;

  const node = element('div', 'research-pdf-viewer');
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', title);
  const toolbar = element('div', 'research-pdf-toolbar');
  const previous = element('button', 'research-earnings-step', '‹');
  const next = element('button', 'research-earnings-step', '›');
  previous.type = 'button';
  next.type = 'button';
  const unit = isReport ? 'Seite' : 'Folie';
  previous.setAttribute('aria-label', 'Vorige '+unit);
  next.setAttribute('aria-label', 'Nächste '+unit);
  const count = element('output', '', unit+' 1');
  const status = element('p', 'research-pdf-status deep-research-muted', 'PDF wird geladen …');
  status.setAttribute('role', 'status');
  const viewportNode = element('div', 'research-pdf-viewport');
  viewportNode.setAttribute('aria-busy', 'true');
  toolbar.append(previous, count, next);
  node.append(toolbar, status, viewportNode);

  let engine;
  let loadingTask;
  let loading;
  let report;
  let renderTask;
  let disposed = false;
  let renderVersion = 0;
  let pageNumber = 1;
  let lastWidth;

  function updateControls() {
    previous.disabled = !report || pageNumber <= 1;
    next.disabled = !report || pageNumber >= report.numPages;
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
      const viewport = slide.getViewport({ scale: width / naturalViewport.width });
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

  previous.addEventListener('click', () => showPage(pageNumber - 1));
  next.addEventListener('click', () => showPage(pageNumber + 1));
  const sizeObserver = new ResizeObserver(entries => {
    if (lastWidth && !node.isConnected) {
      destroy();
      return;
    }
    const width = Math.floor(entries[0].contentRect.width);
    if (width <= 0 || lastWidth === width) return;
    lastWidth = width;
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
    renderTask?.cancel();
    void loadingTask?.destroy().catch(() => {});
  }

  return { node, showPage, destroy };
}
