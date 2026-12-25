const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('airzip', {
  // Window
  minimize: () => ipcRenderer.invoke('window:minimize'),
  maximize: () => ipcRenderer.invoke('window:maximize'),
  close: () => ipcRenderer.invoke('window:close'),
  getSystemTheme: () => ipcRenderer.invoke('theme:getSystem'),
  onSystemThemeChanged: (cb) => ipcRenderer.on('theme:systemChanged', (_e, theme) => cb(theme)),
  onWindowMaximized: (cb) => ipcRenderer.on('window:maximized', (_e, max) => cb(max)),

  // CLI / Right-click launch events
  onCliCommand: (cb) => ipcRenderer.on('cli:command', (_e, cmd) => cb(cmd)),

  // Dialogs
  openArchiveDialog: () => ipcRenderer.invoke('dialog:openArchive'),
  selectFolderDialog: (defaultPath) => ipcRenderer.invoke('dialog:selectFolder', defaultPath),
  selectFilesToCompress: (type) => ipcRenderer.invoke('dialog:selectFilesToCompress', type),
  saveArchiveDialog: (defaultPath, format) => ipcRenderer.invoke('dialog:saveArchive', defaultPath, format),

  // Archive engine
  listArchive: (archivePath, password) => ipcRenderer.invoke('archive:list', { archivePath, password }),
  extract: (opts) => ipcRenderer.invoke('archive:extract', opts),
  compress: (opts) => ipcRenderer.invoke('archive:compress', opts),
  quickZip: (targets) => ipcRenderer.invoke('archive:quickZip', { targets }),
  addFiles: (archivePath, filePaths, password) =>
    ipcRenderer.invoke('archive:addFiles', { archivePath, filePaths, password }),
  deleteEntries: (archivePath, entryPaths, password) =>
    ipcRenderer.invoke('archive:deleteEntries', { archivePath, entryPaths, password }),
  testArchive: (archivePath, password) => ipcRenderer.invoke('archive:test', { archivePath, password }),
  previewEntry: (archivePath, entryPath, password) =>
    ipcRenderer.invoke('archive:previewEntry', { archivePath, entryPath, password }),
  openEntryExternal: (archivePath, entryPath, password) =>
    ipcRenderer.invoke('archive:openEntryExternal', { archivePath, entryPath, password }),
  cancelOperation: () => ipcRenderer.invoke('archive:cancel'),
  onProgress: (cb) => ipcRenderer.on('archive:progress', (_e, data) => cb(data)),

  // Shell & FS
  openPath: (p) => ipcRenderer.invoke('shell:openPath', p),
  showInFolder: (p) => ipcRenderer.invoke('shell:showInFolder', p),
  getPathInfo: (paths) => ipcRenderer.invoke('fs:pathInfo', paths),
  getDroppedFilePath: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch (_) {
      return file.path || '';
    }
  },

  // HUD controls
  onHudUpdate: (cb) => ipcRenderer.on('hud:update', (_e, data) => cb(data)),
  submitHudPassword: (pw) => ipcRenderer.send('hud:password', pw),
  closeHud: () => ipcRenderer.send('hud:close'),

  // Windows Right-Click Context Menu & File Associations
  getContextMenuStatus: () => ipcRenderer.invoke('contextMenu:status'),
  registerContextMenu: () => ipcRenderer.invoke('contextMenu:register'),
  unregisterContextMenu: () => ipcRenderer.invoke('contextMenu:unregister'),
  getFileAssocStatus: () => ipcRenderer.invoke('fileAssoc:status'),
  registerFileAssoc: () => ipcRenderer.invoke('fileAssoc:register'),
  unregisterFileAssoc: () => ipcRenderer.invoke('fileAssoc:unregister')
});
