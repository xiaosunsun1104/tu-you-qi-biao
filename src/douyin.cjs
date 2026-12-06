const { BrowserWindow, Menu, dialog } = require('electron');
const { readImageUrl, MAX_BYTES } = require('./images.cjs');

const homepage = 'https://www.douyin.com/';

function isDouyinPage(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'douyin.com' || url.hostname.endsWith('.douyin.com'));
  } catch {
    return false;
  }
}

function chooseMedia() {
  return new Promise(resolve => {
    const timeout = setTimeout(() => finish(), 20000);
    const previous = document.body.style.cursor;
    document.body.style.cursor = 'crosshair';
    function finish(value) {
      clearTimeout(timeout);
      document.body.style.cursor = previous;
      window.removeEventListener('click', click, true);
      window.removeEventListener('keydown', cancel, true);
      resolve(value);
    }
    function click(event) {
      event.preventDefault();
      event.stopImmediatePropagation();
      for (const element of event.composedPath()) {
        if (!(element instanceof Element)) continue;
        if (element instanceof HTMLImageElement) return finish(element.currentSrc || element.src);
        const picture = element.querySelector('img');
        const bounds = picture?.getBoundingClientRect();
        if (bounds && bounds.left <= event.clientX && event.clientX <= bounds.right &&
            bounds.top <= event.clientY && event.clientY <= bounds.bottom) {
          return finish(picture.currentSrc || picture.src);
        }
        const background = getComputedStyle(element).backgroundImage;
        const match = /^url\("(.+)"\)$/.exec(background);
        if (match) return finish(match[1]);
        if (element === document.body || element.matches('main, section')) break;
      }
      finish('');
    }
    function cancel(event) {
      if (event.key === 'Escape') finish();
    }
    window.addEventListener('click', click, true);
    window.addEventListener('keydown', cancel, true);
  });
}

async function readVisibleMedia(contents, value) {
  if (!isDouyinPage(contents.getURL())) throw new Error('请在抖音官网打开私信后再提取。');
  const url = new URL(value, contents.getURL());
  if (url.protocol === 'https:') {
    return readImageUrl(url.href, (target, options) => contents.session.fetch(target, {
      ...options,
      credentials: 'include',
      referrer: homepage,
    }));
  }
  if (!['blob:', 'data:'].includes(url.protocol) || url.href.length > 45 * 1024 * 1024) {
    throw new Error('无法读取这条消息中的图片资源。');
  }
  const script = async (address, max) => {
    const result = await fetch(address);
    const blob = await result.blob();
    if (blob.size > max) return '';
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  };
  const encoded = await contents.executeJavaScript('(' + script + ')(' + JSON.stringify(url.href) + ',' + MAX_BYTES + ')');
  if (typeof encoded !== 'string' || !encoded || encoded.length > Math.ceil(MAX_BYTES / 3) * 4) {
    throw new Error('图片资源为空或超过 32 MB。');
  }
  return { bytes: Buffer.from(encoded, 'base64'), name: '抖音表情' };
}

function openDouyin(onCapture) {
  const browser = new BrowserWindow({
    title: '抖音私信 · 图有其表',
    width: 1120,
    height: 790,
    webPreferences: {
      partition: 'persist:douyin-stickers',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const contents = browser.webContents;
  contents.session.setPermissionRequestHandler((_web, _permission, callback) => callback(false));
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, url) => { if (!isDouyinPage(url)) event.preventDefault(); });
  contents.on('will-redirect', (event, url) => { if (!isDouyinPage(url)) event.preventDefault(); });
  let busy = false;

  async function extract(address) {
    if (busy || !address) return;
    busy = true;
    try {
      const { bytes, name } = await readVisibleMedia(contents, address);
      await onCapture(bytes, name);
      if (!browser.isDestroyed()) browser.setTitle('已提取 · 抖音私信');
    } catch (error) {
      if (!browser.isDestroyed()) dialog.showMessageBox(browser, {
        type: 'warning', title: '图片提取失败', message: error.message,
      });
    } finally {
      busy = false;
    }
  }

  let picking = false;
  async function pick() {
    if (picking || busy || !isDouyinPage(contents.getURL())) return;
    picking = true;
    try {
      browser.setTitle('点选一个表情 · Esc 取消');
      const address = await contents.executeJavaScript('(' + chooseMedia + ')()', true);
      if (address === '') {
        dialog.showMessageBox(browser, { message: '请直接点击私信里能看到的表情图片。' });
      } else if (address) {
        await extract(address);
      }
    } catch {
      if (!browser.isDestroyed()) dialog.showMessageBox(browser, { message: '当前网页无法点选图片，请重新打开私信。' });
    } finally {
      picking = false;
      if (!browser.isDestroyed()) browser.setTitle('抖音私信 · 图有其表');
    }
  }

  browser.setMenu(Menu.buildFromTemplate([
    { label: '提取表情', submenu: [{ label: '点选页面上的表情', accelerator: 'Ctrl+Shift+E', click: pick }] },
    { label: '网页', submenu: [{ label: '抖音首页', click: () => browser.loadURL(homepage).catch(() => {}) }, { role: 'reload' }] },
  ]));
  contents.on('context-menu', (_event, params) => {
    if (!params.srcURL || params.mediaType !== 'image' || !isDouyinPage(contents.getURL())) return;
    Menu.buildFromTemplate([{ label: '提取这张图片', click: () => extract(params.srcURL) }]).popup({ window: browser });
  });
  browser.loadURL(homepage).catch(() => {
    if (!browser.isDestroyed()) dialog.showMessageBox(browser, { message: '无法打开抖音官网，请检查网络后重试。' });
  });
  return browser;
}

module.exports = { openDouyin };
