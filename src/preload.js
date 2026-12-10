/* preload.js — minimal, whitelisted bridge. No Node APIs leak into pages. */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('InspectionShell', {
  info: () => ipcRenderer.invoke('shell:info'),
  chooseDataDir: () => ipcRenderer.invoke('shell:choose-data-dir'),
  choosePhotoDir: () => ipcRenderer.invoke('shell:choose-photo-dir'),
  openDataDir: () => ipcRenderer.invoke('shell:open-data-dir'),
  isDesktop: true,
});
