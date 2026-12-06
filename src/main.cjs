const { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, net, protocol, session, shell } = require('electron');
const electron = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Library } = require('./library.cjs');
const { readImageFile, readImageUrl } = require('./images.cjs');

const assets = path.join(__dirname, '..', 'assets');
const starters = ['小心心.png', '打个招呼.gif', '收到.png', '好耶.png'];
let window;
let library;
let queue = Promise.resolve();

protocol.registerSchemesAsPrivileged([
  { scheme: 'sticker', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

function invoke(name, handler) {
  ipcMain.handle(name, (event, ...args) => {
    if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame) {
      return { ok: false, error: '操作来源无效。' };
    }
    const result = queue.then(() => handler(...args));
    queue = result.catch(() => {});
    return result.then(value => ({ ok: true, value }), error => ({
      ok: false,
      error: error.code ? '无法访问文件，请检查路径和权限。' : error.message || '操作失败，请重试。',
    }));
  });
}

async function importFiles(paths) {
  let added = 0;
  let duplicates = 0;
  let firstId;
  const failures = [];
  for (const file of paths) {
    try {
      const item = await library.add(await readImageFile(file), path.basename(file));
      if (item.duplicate) duplicates++;
      else added++;
      firstId ??= item.id;
    } catch (error) {
      failures.push(path.basename(file) + '：' + (error.code ? '无法读取文件。' : error.message));
    }
  }
  return { items: library.list(), added, duplicates, failures, firstId };
}

function registerActions() {
  invoke('library:list', () => library.list());
  invoke('library:choose', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      title: '导入表情包',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: ['png', 'apng', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }],
    });
    if (!canceled) return importFiles(filePaths);
  });
  invoke('library:drop', paths => importFiles(paths.filter(file => typeof file === 'string' && path.isAbsolute(file))));
  invoke('library:link', async url => {
    const { bytes, name } = await readImageUrl(url);
    const { id, duplicate } = await library.add(bytes, name);
    return {
      items: library.list(), added: duplicate ? 0 : 1, duplicates: duplicate ? 1 : 0, failures: [], firstId: id,
    };
  });
  invoke('library:favorite', async id => {
    await library.toggleFavorite(id);
    return library.list();
  });
  invoke('library:remove', async id => {
    const { name } = library.get(id);
    const { response } = await dialog.showMessageBox(window, {
      type: 'question',
      buttons: ['取消', '移除'],
      defaultId: 0,
      cancelId: 0,
      title: '移除表情包',
      message: '从表情库移除「' + name + '」？',
      detail: '你最初导入的文件和已下载的副本会保留。',
    });
    if (response === 1) {
      await library.remove(id);
      return library.list();
    }
  });
  invoke('library:save', async id => {
    const entry = library.get(id);
    const { canceled, filePath } = await dialog.showSaveDialog(window, {
      title: '下载原图',
      defaultPath: path.join(app.getPath('downloads'), entry.name),
      filters: [{ name: entry.extension.toUpperCase() + ' 图片', extensions: [entry.extension] }],
      properties: ['showOverwriteConfirmation'],
    });
    if (canceled || !filePath) return undefined;
    const target = path.extname(filePath).toLowerCase() === '.' + entry.extension
      ? filePath : filePath + '.' + entry.extension;
    if (target !== filePath) {
      const { response } = await dialog.showMessageBox(window, {
        type: 'question',
        title: '确认下载文件名',
        message: '将以原图格式保存为「' + path.basename(target) + '」。',
        detail: '如果已有同名文件，将被替换。',
        buttons: ['取消', '保存'],
        cancelId: 0,
        defaultId: 0,
      });
      if (response === 0) return undefined;
    }
    await library.save(id, target);
    return target;
  });
  invoke('library:show', id => shell.showItemInFolder(library.location(library.get(id))));
  invoke('library:copy', async (id, thumbnail) => {
    const entry = library.get(id);
    if (entry.animated) {
      const uri = pathToFileURL(library.location(entry)).href;
      await clipboard.write([new electron.ClipboardItem({ 'text/uri-list': uri + '\r\n' })]);
      return 'file';
    }
    if (typeof thumbnail !== 'string' || thumbnail.length > 32 * 1024 * 1024 ||
        !thumbnail.startsWith('data:image/png;base64,')) throw new Error('无法复制，图片预览尚未加载。');
    const image = nativeImage.createFromDataURL(thumbnail);
    if (image.isEmpty()) throw new Error('无法复制这张图片。');
    if (electron.ClipboardItem) {
      await clipboard.write([new electron.ClipboardItem({
        'image/png': new Blob([image.toPNG()], { type: 'image/png' }),
      })]);
    } else {
      clipboard.writeImage(image);
    }
    return 'image';
  });
  ipcMain.on('library:drag', (event, id) => {
    if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame) return;
    try {
      const file = library.location(library.get(id));
      event.sender.startDrag({ file, icon: path.join(assets, 'drag.png') });
    } catch {
      // An item may have disappeared between selection and drag.
    }
  });
}

async function start() {
  app.setAppUserModelId('io.github.xiaosunsun1104.tuyouqibiao');
  const profile = app.getPath('userData');
  library = new Library(path.join(profile, 'stickers'));
  await library.open({ directory: assets, names: starters });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  protocol.handle('sticker', async request => {
    const url = new URL(request.url);
    if (url.host !== 'library' || !/^\/[0-9a-f]{64}$/.test(url.pathname)) return new Response(null, { status: 404 });
    try {
      const entry = library.get(url.pathname.slice(1));
      const response = await net.fetch(pathToFileURL(library.location(entry)).href);
      if (!response.ok) return new Response(null, { status: 404 });
      return new Response(response.body, {
        headers: {
          'Content-Type': entry.mime,
          'Content-Length': String(entry.size),
          'Access-Control-Allow-Origin': '*',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  registerActions();
  window = new BrowserWindow({
    title: '图有其表',
    width: 1170,
    height: 790,
    minWidth: 900,
    minHeight: 640,
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#f7f9f6', symbolColor: '#20322e', height: 44 },
    backgroundColor: '#f7f9f6',
    icon: path.join(assets, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.once('ready-to-show', () => window.show());
  await window.loadFile(path.join(__dirname, 'index.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(start).catch(error => {
    dialog.showErrorBox('图有其表无法打开', error.message);
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
}
