'use strict';

const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('fs/promises');
const path = require('path');
const { PDFDocument, degrees } = require('pdf-lib');

let mainWindow = null;

// Stores validated source PDFs by ID so we never re-read or overwrite originals.
const sourceBuffers = new Map();
// Normalized absolute paths of all opened/appended source files (protected from overwrite).
const protectedPaths = new Set();
// Last saved file path (so user can open it directly from the app).
let lastSavedPath = null;
let nextSourceId = 1;

function normalizePath(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function buildSuggestedSaveName(originalName) {
  const parsed = path.parse(originalName || 'document.pdf');
  const base = parsed.name.replace(/-edited$/i, '') || 'document';
  return `${base}-edited.pdf`;
}

function hasPdfHeader(buffer) {
  if (!buffer || buffer.length < 5) return false;
  return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
}

/**
 * Validates and registers a PDF from disk. Returns friendly errors for non-PDFs.
 */
async function loadAndRegisterPdf(filePath, isAppend = false) {
  if (!filePath || typeof filePath !== 'string') {
    return { ok: false, error: 'Please choose a valid file.' };
  }

  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch (_) {
    return { ok: false, error: 'That file could not be found. It may have been moved or deleted.' };
  }

  if (!stat.isFile()) {
    return { ok: false, error: 'Please select a PDF file, not a folder.' };
  }

  const fileName = path.basename(filePath);
  const ext = path.extname(filePath).toLowerCase();

  let buffer;
  try {
    buffer = await fs.readFile(filePath);
  } catch (_) {
    return { ok: false, error: `Could not read "${fileName}". Check that you have permission to open it.` };
  }

  if (buffer.length === 0) {
    return { ok: false, error: `"${fileName}" is empty and cannot be opened as a PDF.` };
  }

  if (!hasPdfHeader(buffer)) {
    const extNote = ext && ext !== '.pdf' ? ` (${ext} files are not supported)` : '';
    return {
      ok: false,
      error: `"${fileName}" is not a valid PDF file${extNote}. Please choose a real .pdf document.`
    };
  }

  let pdfDoc;
  try {
    pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
  } catch (err) {
    const msg = err && err.message ? err.message.toLowerCase() : '';
    if (msg.includes('encrypt') || msg.includes('password')) {
      return {
        ok: false,
        error: `"${fileName}" is password-protected. Please unlock it first before editing.`
      };
    }
    return {
      ok: false,
      error: `"${fileName}" appears to be corrupted or is not a valid PDF file.`
    };
  }

  const pageCount = pdfDoc.getPageCount();
  if (pageCount < 1) {
    return { ok: false, error: `"${fileName}" has no pages to edit.` };
  }

  const pageRotations = pdfDoc.getPages().map((page) => {
    const angle = page.getRotation().angle || 0;
    return ((angle % 360) + 360) % 360;
  });

  // Reset stored sources when opening a brand-new base document.
  if (!isAppend) {
    sourceBuffers.clear();
    protectedPaths.clear();
    lastSavedPath = null;
  }

  const sourceId = `src-${nextSourceId++}`;
  sourceBuffers.set(sourceId, buffer);
  protectedPaths.add(normalizePath(filePath));

  return {
    ok: true,
    sourceId,
    fileName,
    filePath,
    pageCount,
    pageRotations,
    bytes: new Uint8Array(buffer)
  };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 860,
    minHeight: 600,
    backgroundColor: '#0B101A',
    title: 'PageCraft PDF — Desktop Editor',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/* ═══════════════════════════════════════════════════
   IPC HANDLERS
   ═══════════════════════════════════════════════════ */

ipcMain.handle('pdf:open-dialog', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open PDF Document',
    properties: ['openFile'],
    filters: [
      { name: 'PDF Documents', extensions: ['pdf'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  return loadAndRegisterPdf(result.filePaths[0], false);
});

ipcMain.handle('pdf:append-dialog', async () => {
  if (sourceBuffers.size === 0) {
    return { ok: false, error: 'Open a PDF first before adding a second PDF to the end.' };
  }

  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Add Second PDF to End',
    properties: ['openFile'],
    filters: [
      { name: 'PDF Documents', extensions: ['pdf'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  return loadAndRegisterPdf(result.filePaths[0], true);
});

ipcMain.handle('pdf:load-path', async (_event, filePath, isAppend) => {
  if (isAppend && sourceBuffers.size === 0) {
    isAppend = false;
  }
  return loadAndRegisterPdf(filePath, Boolean(isAppend));
});

ipcMain.handle('pdf:save-new', async (_event, payload) => {
  const pagePlan = Array.isArray(payload?.pagePlan) ? payload.pagePlan : [];
  const originalName = typeof payload?.originalName === 'string' ? payload.originalName : 'document.pdf';
  const originalDir =
    typeof payload?.originalPath === 'string' && payload.originalPath
      ? path.dirname(payload.originalPath)
      : app.getPath('documents');

  if (pagePlan.length === 0) {
    return { ok: false, error: 'Cannot save an empty PDF. Keep at least one page.' };
  }

  const suggestedPath = path.join(originalDir, buildSuggestedSaveName(originalName));

  const saveDialog = await dialog.showSaveDialog(mainWindow, {
    title: 'Save as New PDF (Originals Are Protected)',
    defaultPath: suggestedPath,
    filters: [{ name: 'PDF Documents', extensions: ['pdf'] }]
  });

  if (saveDialog.canceled || !saveDialog.filePath) {
    return { canceled: true };
  }

  let targetPath = saveDialog.filePath;
  if (path.extname(targetPath).toLowerCase() !== '.pdf') {
    targetPath = `${targetPath}.pdf`;
  }

  // SAFETY RULE: Never overwrite the original or any appended source PDF.
  if (protectedPaths.has(normalizePath(targetPath))) {
    return {
      ok: false,
      error:
        'To protect your original file, PageCraft PDF never overwrites source PDFs. Please choose a different filename or folder.'
    };
  }

  try {
    const outDoc = await PDFDocument.create();
    const loadedSources = new Map();

    for (const item of pagePlan) {
      if (!loadedSources.has(item.sourceId)) {
        const srcBuf = sourceBuffers.get(item.sourceId);
        if (!srcBuf) {
          return { ok: false, error: 'One of the source PDFs is no longer available. Please reopen it.' };
        }
        const loaded = await PDFDocument.load(srcBuf);
        loadedSources.set(item.sourceId, loaded);
      }

      const srcDoc = loadedSources.get(item.sourceId);
      const [copiedPage] = await outDoc.copyPages(srcDoc, [item.pageIndex]);
      const normalizedAngle = ((Number(item.rotation) || 0) % 360 + 360) % 360;
      copiedPage.setRotation(degrees(normalizedAngle));
      outDoc.addPage(copiedPage);
    }

    const pdfBytes = await outDoc.save();
    await fs.writeFile(targetPath, pdfBytes);
    lastSavedPath = targetPath;

    return {
      ok: true,
      filePath: targetPath,
      fileName: path.basename(targetPath),
      pageCount: outDoc.getPageCount()
    };
  } catch (_) {
    return {
      ok: false,
      error: 'Could not save the new PDF. Make sure the destination folder is writable and not open in another app.'
    };
  }
});

ipcMain.handle('pdf:open-saved', async () => {
  if (!lastSavedPath) {
    return { ok: false, error: 'Save a new PDF first before opening it.' };
  }
  const errText = await shell.openPath(lastSavedPath);
  if (errText) {
    return { ok: false, error: `Could not open the saved file: ${errText}` };
  }
  return { ok: true };
});

ipcMain.handle('pdf:reveal-saved', async () => {
  if (!lastSavedPath) {
    return { ok: false, error: 'Save a new PDF first.' };
  }
  shell.showItemInFolder(lastSavedPath);
  return { ok: true };
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
