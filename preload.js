const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  readFolder: (p) => ipcRenderer.invoke('read-folder', p),
  readLog: (p) => ipcRenderer.invoke('read-log', p),
  compressLog: (p) => ipcRenderer.invoke('compress-log', p),
  decryptLogx: (p) => ipcRenderer.invoke('decrypt-logx', p),

  listDirs: () => ipcRenderer.invoke('dirs:list'),
  addDir: (dir) => ipcRenderer.invoke('dirs:add', dir),
  removeDir: (p) => ipcRenderer.invoke('dirs:remove', p),
  renameDir: (p, label) => ipcRenderer.invoke('dirs:rename', p, label),

  reveal: (p) => ipcRenderer.invoke('reveal', p),

  listKeywords: () => ipcRenderer.invoke('kw:list'),
  addKeyword: (w) => ipcRenderer.invoke('kw:add', w),
  removeKeyword: (w) => ipcRenderer.invoke('kw:remove', w)
});
