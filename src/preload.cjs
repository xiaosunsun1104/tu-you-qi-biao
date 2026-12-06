const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('stickers', {
  list: () => ipcRenderer.invoke('library:list'),
  choose: () => ipcRenderer.invoke('library:choose'),
  drop: files => ipcRenderer.invoke('library:drop', Array.from(files, file => webUtils.getPathForFile(file)).filter(Boolean)),
  link: url => ipcRenderer.invoke('library:link', url),
  favorite: id => ipcRenderer.invoke('library:favorite', id),
  remove: id => ipcRenderer.invoke('library:remove', id),
  save: id => ipcRenderer.invoke('library:save', id),
  show: id => ipcRenderer.invoke('library:show', id),
  copy: (id, png) => ipcRenderer.invoke('library:copy', id, png),
  export: ids => ipcRenderer.invoke('library:export', ids),
  drag: id => ipcRenderer.send('library:drag', id),
  cache: (platform, choose) => ipcRenderer.invoke('extract:cache', platform, choose),
  fromClipboard: () => ipcRenderer.invoke('extract:clipboard'),
  openDouyin: () => ipcRenderer.invoke('extract:douyin'),
  onExtract: callback => ipcRenderer.on('extract:received', (_event, result) => callback(result)),
  captureSources: () => ipcRenderer.invoke('capture:sources'),
  armCapture: id => ipcRenderer.invoke('capture:arm', id),
  capturePng: (png, platform) => ipcRenderer.invoke('capture:png', png, platform),
  captureGif: (width, height, frames, platform) => ipcRenderer.invoke('capture:gif', width, height, frames, platform),
});
