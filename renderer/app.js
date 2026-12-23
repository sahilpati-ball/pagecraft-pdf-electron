'use strict';

// Configure pdf.js worker locally (no CDN, works 100% offline).
if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    '../node_modules/pdfjs-dist/build/pdf.worker.min.js';
}

const State = {
  // Map<sourceId, { doc: PDFDocumentProxy, fileName: string }>
  sources: new Map(),
  // Ordered list of active pages in the working document
  // { id, sourceId, sourceName, pageIndex, rotation, isAppended }
  pages: [],
  selectedIdx: 0,
  originalName: '',
  originalPath: '',
  dirty: false,
  nextPageUid: 1,
  renderToken: 0
};

const DOM = {
  btnOpen: document.getElementById('btn-open'),
  btnOpenEmpty: document.getElementById('btn-open-empty'),
  btnAppend: document.getElementById('btn-append'),
  btnRotateLeft: document.getElementById('btn-rotate-left'),
  btnRotateRight: document.getElementById('btn-rotate-right'),
  btnDelete: document.getElementById('btn-delete'),
  btnSave: document.getElementById('btn-save'),

  banner: document.getElementById('banner'),
  bannerIcon: document.getElementById('banner-icon'),
  bannerText: document.getElementById('banner-text'),
  bannerClose: document.getElementById('banner-close'),
  btnOpenSaved: document.getElementById('btn-open-saved'),
  btnRevealSaved: document.getElementById('btn-reveal-saved'),

  emptyState: document.getElementById('empty-state'),
  editorView: document.getElementById('editor-view'),
  thumbnailsList: document.getElementById('thumbnails-list'),
  pageCountBadge: document.getElementById('page-count-badge'),

  btnPrevPage: document.getElementById('btn-prev-page'),
  btnNextPage: document.getElementById('btn-next-page'),
  previewPageLabel: document.getElementById('preview-page-label'),
  previewRotationPill: document.getElementById('preview-rotation-pill'),
  previewSourcePill: document.getElementById('preview-source-pill'),
  previewCanvas: document.getElementById('preview-canvas'),
  previewLoading: document.getElementById('preview-loading'),

  dropzone: document.getElementById('dropzone'),
  dragOverlay: document.getElementById('drag-overlay'),
  dragOverlayText: document.getElementById('drag-overlay-text'),

  statusFile: document.getElementById('status-file'),
  statusDirty: document.getElementById('status-dirty')
};

/* ── Banner Helpers ─────────────────────────────────── */
function showBanner(kind, message, showSavedActions = false) {
  DOM.banner.classList.remove('hidden', 'error', 'success', 'info');
  DOM.banner.classList.add(kind);
  DOM.bannerIcon.textContent = kind === 'error' ? '⚠' : kind === 'success' ? '✓' : 'ℹ';
  DOM.bannerText.textContent = message;
  DOM.btnOpenSaved.classList.toggle('hidden', !showSavedActions);
  DOM.btnRevealSaved.classList.toggle('hidden', !showSavedActions);
}

function hideBanner() {
  DOM.banner.classList.add('hidden');
}

/* ── Toolbar & Status Sync ──────────────────────────── */
function syncControls() {
  const hasDoc = State.pages.length > 0;
  DOM.emptyState.classList.toggle('hidden', hasDoc);
  DOM.editorView.classList.toggle('hidden', !hasDoc);

  DOM.btnAppend.disabled = !hasDoc;
  DOM.btnRotateLeft.disabled = !hasDoc;
  DOM.btnRotateRight.disabled = !hasDoc;
  DOM.btnDelete.disabled = !hasDoc;
  DOM.btnSave.disabled = !hasDoc;

  DOM.pageCountBadge.textContent = String(State.pages.length);
  DOM.statusDirty.classList.toggle('hidden', !State.dirty);

  if (hasDoc) {
    DOM.statusFile.textContent = `${State.originalName} — ${State.pages.length} ${
      State.pages.length === 1 ? 'page' : 'pages'
    }`;
    DOM.btnPrevPage.disabled = State.selectedIdx <= 0;
    DOM.btnNextPage.disabled = State.selectedIdx >= State.pages.length - 1;

    const current = State.pages[State.selectedIdx];
    DOM.previewPageLabel.textContent = `Page ${State.selectedIdx + 1} of ${State.pages.length}`;
    DOM.previewRotationPill.textContent = `${current.rotation}°`;
    DOM.previewSourcePill.textContent = current.sourceName;
  } else {
    DOM.statusFile.textContent = 'No file opened';
  }
}

/* ── Load / Append Source PDF ───────────────────────── */
async function registerPdfResult(result, isAppend) {
  if (!result || result.canceled) return;
  if (!result.ok) {
    showBanner('error', result.error || 'Could not open that file.');
    return;
  }

  if (!window.pdfjsLib) {
    showBanner('error', 'PDF preview library failed to load. Please reinstall dependencies with npm install.');
    return;
  }

  let pdfDoc;
  try {
    const dataCopy = new Uint8Array(result.bytes);
    pdfDoc = await window.pdfjsLib.getDocument({ data: dataCopy }).promise;
  } catch (_) {
    showBanner('error', `"${result.fileName}" could not be rendered. It may be damaged or unsupported.`);
    return;
  }

  if (!isAppend) {
    for (const entry of State.sources.values()) {
      try {
        await entry.doc.destroy();
      } catch (_) {}
    }
    State.sources.clear();
    State.pages = [];
    State.selectedIdx = 0;
    State.originalName = result.fileName;
    State.originalPath = result.filePath;
    State.dirty = false;
  }

  State.sources.set(result.sourceId, { doc: pdfDoc, fileName: result.fileName });

  const startIndex = State.pages.length;
  for (let i = 0; i < result.pageCount; i += 1) {
    State.pages.push({
      id: State.nextPageUid++,
      sourceId: result.sourceId,
      sourceName: result.fileName,
      pageIndex: i,
      rotation: result.pageRotations[i] || 0,
      isAppended: isAppend
    });
  }

  if (isAppend) {
    State.dirty = true;
    State.selectedIdx = startIndex;
    showBanner(
      'success',
      `Added ${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'} from "${result.fileName}" to the end.`
    );
  } else {
    hideBanner();
  }

  syncControls();
  await renderAllThumbnails();
  await renderSelectedPreview();
}

/* ── Rendering ──────────────────────────────────────── */
async function renderPageToCanvas(pageItem, canvas, targetWidth) {
  const source = State.sources.get(pageItem.sourceId);
  if (!source) return;

  const pdfPage = await source.doc.getPage(pageItem.pageIndex + 1);
  const unscaled = pdfPage.getViewport({ scale: 1, rotation: pageItem.rotation });
  const scale = targetWidth / unscaled.width;
  const viewport = pdfPage.getViewport({ scale, rotation: pageItem.rotation });

  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await pdfPage.render({ canvasContext: ctx, viewport }).promise;
}

async function renderAllThumbnails() {
  DOM.thumbnailsList.innerHTML = '';

  const jobs = [];
  State.pages.forEach((pageItem, idx) => {
    const card = document.createElement('div');
    card.className = `thumb-card${idx === State.selectedIdx ? ' active' : ''}`;
    card.dataset.index = String(idx);

    const wrap = document.createElement('div');
    wrap.className = 'thumb-canvas-wrap';
    const canvas = document.createElement('canvas');
    wrap.appendChild(canvas);

    const meta = document.createElement('div');
    meta.className = 'thumb-meta';

    const label = document.createElement('span');
    label.textContent = `Page ${idx + 1}`;
    meta.appendChild(label);

    const badges = document.createElement('div');
    badges.className = 'thumb-badges';
    if (pageItem.rotation !== 0) {
      const rot = document.createElement('span');
      rot.className = 'mini-badge';
      rot.textContent = `${pageItem.rotation}°`;
      badges.appendChild(rot);
    }
    if (pageItem.isAppended) {
      const added = document.createElement('span');
      added.className = 'mini-badge added';
      added.textContent = 'Added';
      badges.appendChild(added);
    }
    meta.appendChild(badges);

    card.appendChild(wrap);
    card.appendChild(meta);

    card.addEventListener('click', () => selectPage(idx));
    DOM.thumbnailsList.appendChild(card);

    jobs.push(renderPageToCanvas(pageItem, canvas, 180));
  });

  await Promise.allSettled(jobs);
}

async function renderSelectedPreview() {
  if (State.pages.length === 0) return;
  const token = ++State.renderToken;
  const pageItem = State.pages[State.selectedIdx];

  DOM.previewLoading.classList.remove('hidden');
  try {
    const source = State.sources.get(pageItem.sourceId);
    if (!source) return;
    const pdfPage = await source.doc.getPage(pageItem.pageIndex + 1);
    if (token !== State.renderToken) return;

    const unscaled = pdfPage.getViewport({ scale: 1, rotation: pageItem.rotation });
    const stageWidth = Math.max(420, (DOM.previewCanvas.parentElement?.clientWidth || 760) - 80);
    const targetWidth = Math.min(920, stageWidth);
    const scale = targetWidth / unscaled.width;
    const viewport = pdfPage.getViewport({ scale, rotation: pageItem.rotation });

    DOM.previewCanvas.width = Math.max(1, Math.round(viewport.width));
    DOM.previewCanvas.height = Math.max(1, Math.round(viewport.height));

    const ctx = DOM.previewCanvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, DOM.previewCanvas.width, DOM.previewCanvas.height);

    await pdfPage.render({ canvasContext: ctx, viewport }).promise;
  } catch (_) {
    showBanner('error', 'Could not render preview for this page.');
  } finally {
    if (token === State.renderToken) {
      DOM.previewLoading.classList.add('hidden');
    }
  }
}

/* ── Editing Actions ────────────────────────────────── */
async function selectPage(idx) {
  if (idx < 0 || idx >= State.pages.length) return;
  State.selectedIdx = idx;
  DOM.thumbnailsList.querySelectorAll('.thumb-card').forEach((card, i) => {
    card.classList.toggle('active', i === idx);
  });
  syncControls();
  await renderSelectedPreview();
}

async function rotateCurrentPage(delta) {
  if (State.pages.length === 0) return;
  const page = State.pages[State.selectedIdx];
  page.rotation = ((page.rotation + delta) % 360 + 360) % 360;
  State.dirty = true;
  syncControls();

  const card = DOM.thumbnailsList.querySelector(`[data-index="${State.selectedIdx}"]`);
  if (card) {
    const canvas = card.querySelector('canvas');
    if (canvas) await renderPageToCanvas(page, canvas, 180);
    const badges = card.querySelector('.thumb-badges');
    if (badges) {
      badges.innerHTML = '';
      if (page.rotation !== 0) {
        const rot = document.createElement('span');
        rot.className = 'mini-badge';
        rot.textContent = `${page.rotation}°`;
        badges.appendChild(rot);
      }
      if (page.isAppended) {
        const added = document.createElement('span');
        added.className = 'mini-badge added';
        added.textContent = 'Added';
        badges.appendChild(added);
      }
    }
  }
  await renderSelectedPreview();
  showBanner('info', `Rotated page ${State.selectedIdx + 1} to ${page.rotation}°.`);
}

async function deleteCurrentPage() {
  if (State.pages.length === 0) return;
  if (State.pages.length === 1) {
    showBanner('error', 'A PDF must keep at least 1 page. You cannot delete the only remaining page.');
    return;
  }

  const deletedNumber = State.selectedIdx + 1;
  State.pages.splice(State.selectedIdx, 1);
  if (State.selectedIdx >= State.pages.length) {
    State.selectedIdx = State.pages.length - 1;
  }
  State.dirty = true;
  syncControls();
  await renderAllThumbnails();
  await renderSelectedPreview();
  showBanner('info', `Deleted page ${deletedNumber}. ${State.pages.length} pages remaining.`);
}

async function handleOpen() {
  const result = await window.pdfAPI.openPdfDialog();
  await registerPdfResult(result, false);
}

async function handleAppend() {
  const result = await window.pdfAPI.appendPdfDialog();
  await registerPdfResult(result, true);
}

async function handleSave() {
  if (State.pages.length === 0) return;

  const pagePlan = State.pages.map((p) => ({
    sourceId: p.sourceId,
    pageIndex: p.pageIndex,
    rotation: p.rotation
  }));

  const result = await window.pdfAPI.saveNewPdf({
    pagePlan,
    originalName: State.originalName,
    originalPath: State.originalPath
  });

  if (!result || result.canceled) return;
  if (!result.ok) {
    showBanner('error', result.error || 'Could not save the new PDF.');
    return;
  }

  State.dirty = false;
  syncControls();
  showBanner(
    'success',
    `Saved new PDF "${result.fileName}" (${result.pageCount} ${
      result.pageCount === 1 ? 'page' : 'pages'
    }). Original file was left untouched.`,
    true
  );
}

/* ── Event Listeners ────────────────────────────────── */
DOM.btnOpen.addEventListener('click', handleOpen);
DOM.btnOpenEmpty.addEventListener('click', handleOpen);
DOM.btnAppend.addEventListener('click', handleAppend);
DOM.btnRotateLeft.addEventListener('click', () => rotateCurrentPage(-90));
DOM.btnRotateRight.addEventListener('click', () => rotateCurrentPage(90));
DOM.btnDelete.addEventListener('click', deleteCurrentPage);
DOM.btnSave.addEventListener('click', handleSave);

DOM.btnPrevPage.addEventListener('click', () => selectPage(State.selectedIdx - 1));
DOM.btnNextPage.addEventListener('click', () => selectPage(State.selectedIdx + 1));

DOM.bannerClose.addEventListener('click', hideBanner);
DOM.btnOpenSaved.addEventListener('click', async () => {
  const res = await window.pdfAPI.openSavedPdf();
  if (!res.ok) showBanner('error', res.error);
});
DOM.btnRevealSaved.addEventListener('click', async () => {
  const res = await window.pdfAPI.revealSavedPdf();
  if (!res.ok) showBanner('error', res.error);
});

// Drag & Drop support (with friendly error handling for non-PDF files)
let dragDepth = 0;
DOM.dropzone.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth += 1;
  DOM.dragOverlayText.textContent =
    State.pages.length > 0 ? 'Drop PDF to add to the end' : 'Drop PDF to open';
  DOM.dragOverlay.classList.remove('hidden');
});

DOM.dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
});

DOM.dropzone.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    DOM.dragOverlay.classList.add('hidden');
  }
});

DOM.dropzone.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  DOM.dragOverlay.classList.add('hidden');

  const files = e.dataTransfer?.files;
  if (!files || files.length === 0) return;

  const file = files[0];
  const filePath = window.pdfAPI.getPathForFile(file);
  if (!filePath) {
    showBanner('error', 'Could not read the dropped file path. Please use the Open PDF button.');
    return;
  }

  const isAppend = State.pages.length > 0;
  const result = await window.pdfAPI.loadPdfPath(filePath, isAppend);
  await registerPdfResult(result, isAppend);
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    handleOpen();
  } else if (e.ctrlKey && e.key.toLowerCase() === 's') {
    if (State.pages.length > 0) {
      e.preventDefault();
      handleSave();
    }
  } else if (State.pages.length > 0) {
    if (e.key === 'ArrowLeft') {
      selectPage(State.selectedIdx - 1);
    } else if (e.key === 'ArrowRight') {
      selectPage(State.selectedIdx + 1);
    } else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) {
      rotateCurrentPage(e.shiftKey ? -90 : 90);
    } else if (e.key === 'Delete') {
      deleteCurrentPage();
    }
  }
});

syncControls();
