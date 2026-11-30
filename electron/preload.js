const { contextBridge, ipcRenderer, webUtils } = require('electron');

const sub = (ch) => (cb) => {
  const h = (_e, d) => cb(d);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

contextBridge.exposeInMainWorld('bridge', {
  analyse: (arg) => ipcRenderer.invoke('pp:analyse', arg),
  pathForFile: (file) => webUtils.getPathForFile(file),
  cancel: () => ipcRenderer.invoke('pp:cancel'),
  onJob: sub('pp:job'),
  trackBase: (id) => `app://tracks/${id}/`,
  library: () => ipcRenderer.invoke('pp:library'),
  deleteTrack: (id) => ipcRenderer.invoke('pp:delete', id),
  setupStatus: () => ipcRenderer.invoke('pp:setup-status'),
  onSetup: sub('pp:setup'),
  retrySetup: () => ipcRenderer.invoke('pp:setup-retry'),
  removeEngineData: () => ipcRenderer.invoke('pp:remove-engine'),
  copyDiagnostics: () => ipcRenderer.invoke('pp:diagnostics'),
  onUpdate: sub('pp:update'),
  openExternal: (url) => ipcRenderer.send('pp:open-external', url),
});
