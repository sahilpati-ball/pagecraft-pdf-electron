'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('pdfAPI', {
  openPdfDialog: () => ipcRenderer.invoke('pdf:open-dialog'),
  appendPdfDialog: () => ipcRenderer.invoke('pdf:append-dialog'),
  loadPdfPath: (filePath, isAppend = false) =>
    ipcRenderer.invoke('pdf:load-path', filePath, isAppend),
  saveNewPdf: (payload) => ipcRenderer.invoke('pdf:save-new', payload),
  openSavedPdf: () => ipcRenderer.invoke('pdf:open-saved'),
  revealSavedPdf: () => ipcRenderer.invoke('pdf:reveal-saved'),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch (_) {
      return file?.path || '';
    }
  }
});
