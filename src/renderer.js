const $ = selector => document.querySelector(selector);
const $$ = selector => Array.from(document.querySelectorAll(selector));
const api = window.stickers;
const preview = $('#preview');
const linkDialog = $('#link-dialog');
const status = $('#status');
const formatSize = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });

let items = [];
let selectedId;
let filter = 'all';
let platform = 'qq';
let statusTimer;
let dragDepth = 0;

async function call(method, ...args) {
  const response = await api[method](...args);
  if (!response.ok) throw new Error(response.error);
  return response.value;
}

function announce(message, error = false) {
  clearTimeout(statusTimer);
  status.classList.toggle('error', error);
  status.textContent = message;
  status.hidden = false;
  statusTimer = setTimeout(() => { status.hidden = true; }, error ? 8000 : 4600);
}

async function perform(button, action) {
  if (button) button.disabled = true;
  try {
    await action();
  } catch (error) {
    announce(error.message, true);
  } finally {
    if (button) button.disabled = false;
  }
}

function selected() {
  return items.find(item => item.id === selectedId);
}

function renderCards() {
  const query = $('#search').value.trim().toLocaleLowerCase('zh-CN');
  const matching = items.filter(item => {
    if (!item.name.toLocaleLowerCase('zh-CN').includes(query)) return false;
    if (filter === 'favorite') return item.favorite;
    if (filter === 'animated') return item.animated;
    if (filter === 'static') return !item.animated;
    return true;
  });

  const active = document.activeElement?.dataset?.item;
  const cards = matching.map(item => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'card';
    card.dataset.item = item.id;
    card.setAttribute('aria-pressed', String(item.id === selectedId));
    card.title = item.name;

    const art = document.createElement('span');
    art.className = 'card-image';
    const image = new Image();
    image.alt = '';
    image.src = item.url;
    image.loading = 'lazy';
    image.draggable = false;
    art.append(image);
    if (item.animated) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = item.extension.toUpperCase() + ' 动图';
      art.append(badge);
    }

    const label = document.createElement('span');
    label.className = 'card-label';
    const name = document.createElement('span');
    name.className = 'card-name';
    name.textContent = item.name.replace(/\.[^.]+$/, '');
    label.append(name);
    if (item.favorite) {
      const star = document.createElement('span');
      star.className = 'card-star';
      star.textContent = '★';
      star.setAttribute('aria-label', '已收藏');
      label.append(star);
    }
    card.append(art, label);
    return card;
  });
  $('#cards').replaceChildren(...cards);
  if (active) cards.find(card => card.dataset.item === active)?.focus({ preventScroll: true });
  $('#empty').hidden = cards.length > 0;
  $('#empty').textContent = items.length ? '没有符合条件的表情包。' : '表情库空空的，导入一些图片吧。';
  $('#library-count').textContent = matching.length === items.length
    ? items.length + ' 个表情包'
    : '显示 ' + matching.length + ' / ' + items.length + ' 个表情包';
}

function renderGuide() {
  const item = selected();
  if (!item) return;
  const paste = item.animated
    ? '复制原文件后，试试在聊天框粘贴，或把预览拖进去。'
    : '复制图片后，在聊天框按 Ctrl+V 粘贴。也可以把预览拖进去。';
  const fallback = item.animated ? ' 动图播放效果取决于客户端。' : '';
  const guides = {
    qq: paste + fallback,
    wechat: paste + fallback,
    douyin: '进入私信的图片上传入口，选择下载好的原图。' + (item.animated ? ' 动图格式与播放效果取决于客户端。' : ''),
    other: paste + ' 若不支持，下载原图后在客户端选择文件。' + fallback,
  };
  $('#platform-hint').textContent = guides[platform];
}

function renderSelection() {
  const item = selected();
  $('#selection').hidden = !item;
  $('#preview-empty').hidden = Boolean(item);
  if (!item) {
    preview.removeAttribute('src');
    return;
  }
  if (preview.getAttribute('src') !== item.url) {
    preview.hidden = false;
    $('#preview-error').hidden = true;
    preview.src = item.url;
  }
  preview.alt = item.name;
  $('#format').textContent = item.extension.toUpperCase() + (item.animated ? ' · 动图' : '');
  $('#file-name').textContent = item.name;
  $('#file-name').title = item.name;
  const size = item.size >= 1024 * 1024
    ? formatSize.format(item.size / (1024 * 1024)) + ' MB'
    : formatSize.format(item.size / 1024) + ' KB';
  $('#file-info').textContent = (item.animated ? '动图' : '静态图') + ' · ' + size;
  const favorite = $('#favorite');
  favorite.textContent = item.favorite ? '★' : '☆';
  favorite.setAttribute('aria-pressed', String(item.favorite));
  favorite.setAttribute('aria-label', item.favorite ? '取消收藏' : '收藏');
  favorite.title = favorite.getAttribute('aria-label');
  $('#copy').textContent = item.animated ? '复制原文件' : '复制图片';
  renderGuide();
}

function update(next, id = selectedId) {
  items = next;
  selectedId = items.some(item => item.id === id) ? id : items[0]?.id;
  renderCards();
  renderSelection();
}

function showImport(result) {
  if (!result) return;
  if (result.firstId) {
    $('#search').value = '';
    $('#search').dispatchEvent(new Event('input'));
    $('[data-filter="all"]').click();
  }
  update(result.items, result.firstId ?? selectedId);
  const summary = [];
  if (result.added) summary.push('已导入 ' + result.added + ' 张图片');
  if (result.duplicates) summary.push('已跳过 ' + result.duplicates + ' 张重复图片');
  summary.push(...result.failures.slice(0, 3));
  if (result.failures.length > 3) summary.push('另有 ' + (result.failures.length - 3) + ' 张无法导入');
  if (summary.length) announce(summary.join('\n'), result.failures.length > 0);
}

function pngForClipboard() {
  if (!preview.complete || !preview.naturalWidth) throw new Error('无法复制，图片预览尚未加载。');
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 2048 / Math.max(preview.naturalWidth, preview.naturalHeight));
  canvas.width = Math.max(1, Math.round(preview.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(preview.naturalHeight * scale));
  canvas.getContext('2d').drawImage(preview, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

$('#choose').addEventListener('click', event => perform(event.currentTarget, async () => showImport(await call('choose'))));
$('#search').addEventListener('input', renderCards);
$('#cards').addEventListener('click', event => {
  const card = event.target.closest('[data-item]');
  if (!card) return;
  selectedId = card.dataset.item;
  for (const button of $$('.card')) button.setAttribute('aria-pressed', String(button === card));
  renderSelection();
});
for (const button of $$('[data-filter]')) {
  button.addEventListener('click', () => {
    filter = button.dataset.filter;
    for (const option of $$('[data-filter]')) option.setAttribute('aria-pressed', String(option === button));
    renderCards();
  });
}
for (const button of $$('[data-platform]')) {
  button.addEventListener('click', () => {
    platform = button.dataset.platform;
    for (const option of $$('[data-platform]')) option.setAttribute('aria-pressed', String(option === button));
    renderGuide();
  });
}

$('#favorite').addEventListener('click', event => perform(event.currentTarget, async () => {
  update(await call('favorite', selectedId));
}));
$('#remove').addEventListener('click', event => perform(event.currentTarget, async () => {
  const result = await call('remove', selectedId);
  if (result) {
    update(result);
    announce('已从表情库移除。');
  }
}));
$('#save').addEventListener('click', event => perform(event.currentTarget, async () => {
  const file = await call('save', selectedId);
  if (file) announce('已下载原图\n' + file);
}));
$('#show-file').addEventListener('click', () => perform(null, () => call('show', selectedId)));
$('#copy').addEventListener('click', event => perform(event.currentTarget, async () => {
  const item = selected();
  const kind = await call('copy', item.id, item.animated ? undefined : pngForClipboard());
  announce(kind === 'file' ? '已复制原文件，可粘贴到支持文件的聊天框。' : '已复制图片，可粘贴到聊天框。');
}));
preview.addEventListener('dragstart', event => {
  event.preventDefault();
  if (selectedId) api.drag(selectedId);
});
preview.addEventListener('error', () => {
  if (!preview.getAttribute('src')) return;
  preview.hidden = true;
  $('#preview-error').hidden = false;
});

$('#open-link').addEventListener('click', () => {
  $('#link-form').reset();
  $('#link-error').hidden = true;
  linkDialog.showModal();
  $('#link').focus();
});
$('#cancel-link').addEventListener('click', () => linkDialog.close());
linkDialog.addEventListener('cancel', event => {
  if ($('#submit-link').disabled) event.preventDefault();
});
$('#link-form').addEventListener('submit', async event => {
  event.preventDefault();
  const errorMessage = $('#link-error');
  const submit = $('#submit-link');
  const cancel = $('#cancel-link');
  errorMessage.hidden = true;
  submit.disabled = cancel.disabled = true;
  submit.textContent = '下载中…';
  try {
    const result = await call('link', $('#link').value);
    linkDialog.close();
    showImport(result);
  } catch (error) {
    errorMessage.textContent = error.message;
    errorMessage.hidden = false;
  } finally {
    submit.disabled = cancel.disabled = false;
    submit.textContent = '下载并导入';
  }
});

function containsFiles(event) {
  return event.dataTransfer.types.includes('Files');
}
document.addEventListener('dragenter', event => {
  event.preventDefault();
  if (!containsFiles(event) || linkDialog.open) return;
  if (++dragDepth === 1) $('#drop-overlay').hidden = false;
});
document.addEventListener('dragover', event => {
  event.preventDefault();
  if (containsFiles(event) && !linkDialog.open) event.dataTransfer.dropEffect = 'copy';
});
document.addEventListener('dragleave', event => {
  if (dragDepth && --dragDepth === 0) $('#drop-overlay').hidden = true;
});
document.addEventListener('drop', event => {
  event.preventDefault();
  dragDepth = 0;
  $('#drop-overlay').hidden = true;
  const files = event.dataTransfer.files;
  if (files.length && !linkDialog.open) {
    perform(null, async () => {
      const response = await api.drop(files);
      if (!response.ok) throw new Error(response.error);
      showImport(response.value);
    });
  }
});

perform(null, async () => update(await call('list')));
