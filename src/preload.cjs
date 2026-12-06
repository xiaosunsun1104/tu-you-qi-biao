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
  drag: id => ipcRenderer.send('library:drag', id),
});
