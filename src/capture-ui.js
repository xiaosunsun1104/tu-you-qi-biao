const captureDialog = $('#capture-dialog');
const captureVideo = $('#capture-video');
const canvasSelection = $('#capture-selection');
const captureInfo = $('#capture-info');
const btnPreview = $('#capture-start');
const btnStill = $('#capture-still');
const btnRecord = $('#capture-record');
const sourceList = $('#capture-source');

let stream;
let firstPoint;
let region;
let capturePlatform;
let recording = false;

function drawSelection() {
  const ctx = canvasSelection.getContext('2d');
  const { width, height } = canvasSelection;
  ctx.clearRect(0, 0, width, height);
  if (!region) return;
  ctx.fillStyle = '#101e188c';
  ctx.fillRect(0, 0, width, height);
  ctx.clearRect(region.x, region.y, region.width, region.height);
  ctx.strokeStyle = '#85ffc1';
  ctx.lineWidth = Math.max(2, width / 400);
  ctx.strokeRect(region.x, region.y, region.width, region.height);
}

function stopPreview() {
  for (const track of stream?.getTracks() || []) track.stop();
  stream = undefined;
  captureVideo.srcObject = null;
  $('#capture-stage').hidden = true;
  btnStill.disabled = btnRecord.disabled = true;
  firstPoint = region = undefined;
}

async function refreshSources() {
  sourceList.disabled = btnPreview.disabled = true;
  captureInfo.textContent = '正在查找可用窗口…';
  try {
    const sources = await call('captureSources');
    sourceList.replaceChildren(...sources.map(source => new Option(source.name, source.id)));
    if (capturePlatform === 'wechat') {
      const wechat = sources.find(source => /微信|weixin|wechat/i.test(source.name));
      if (wechat) sourceList.value = wechat.id;
    }
    captureInfo.textContent = sources.length
      ? '若窗口未列出，请先把它打开，再点刷新。'
      : '没有找到可用窗口，请打开客户端后刷新。';
  } catch (error) {
    captureInfo.textContent = error.message;
  } finally {
    sourceList.disabled = btnPreview.disabled = !sourceList.options.length;
  }
}

async function openCapture(platform) {
  capturePlatform = platform;
  $('#capture-title').textContent = platform === 'wechat' ? '圈选微信聊天里的表情' : '圈选窗口中的表情';
  captureDialog.showModal();
  await refreshSources();
}

async function showPreview() {
  stopPreview();
  captureInfo.textContent = '正在连接窗口…';
  btnPreview.disabled = true;
  try {
    await call('armCapture', sourceList.value);
    const current = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 15, max: 20 } },
      audio: false,
    });
    if (!captureDialog.open) {
      current.getTracks().forEach(track => track.stop());
      return;
    }
    stream = current;
    captureVideo.srcObject = stream;
    await captureVideo.play();
    if (!captureDialog.open) return;
    const track = current.getVideoTracks()[0];
    track.addEventListener('ended', () => {
      stopPreview();
      captureInfo.textContent = '窗口共享已结束，请重新打开预览。';
    }, { once: true });
    canvasSelection.width = captureVideo.videoWidth;
    canvasSelection.height = captureVideo.videoHeight;
    drawSelection();
    $('#capture-stage').hidden = false;
    captureInfo.textContent = '在预览上按住鼠标拖动，把表情圈出来。';
  } catch {
    stopPreview();
    captureInfo.textContent = '无法读取这个窗口。请保持窗口打开，或改选所在的屏幕。';
  } finally {
    btnPreview.disabled = !sourceList.options.length;
  }
}

function point(event) {
  const rect = canvasSelection.getBoundingClientRect();
  return {
    x: Math.round(Math.max(0, Math.min(rect.width, event.clientX - rect.left)) / rect.width * canvasSelection.width),
    y: Math.round(Math.max(0, Math.min(rect.height, event.clientY - rect.top)) / rect.height * canvasSelection.height),
  };
}

function setRegion(event) {
  if (!firstPoint) return;
  const next = point(event);
  region = {
    x: Math.min(firstPoint.x, next.x),
    y: Math.min(firstPoint.y, next.y),
    width: Math.abs(firstPoint.x - next.x),
    height: Math.abs(firstPoint.y - next.y),
  };
  drawSelection();
}

function cropCanvas(limit) {
  const scale = Math.min(1, limit / Math.max(region.width, region.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(region.width * scale));
  canvas.height = Math.max(1, Math.round(region.height * scale));
  return canvas;
}

function sample(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(captureVideo, region.x, region.y, region.width, region.height, 0, 0, canvas.width, canvas.height);
  return ctx;
}

async function capture(animate) {
  if (recording || !region || !stream) return;
  recording = true;
  const controls = [btnStill, btnRecord, btnPreview, sourceList, $('#capture-refresh'), $('#capture-close')];
  controls.forEach(control => { control.disabled = true; });
  try {
    let result;
    if (animate) {
      const seconds = Number($('#capture-duration').value);
      const frames = [];
      const canvas = cropCanvas(400);
      const start = performance.now();
      const total = seconds * 10;
      captureInfo.textContent = '正在录制圈选区域…';
      for (let index = 0; index < total; index++) {
        await new Promise(resolve => setTimeout(resolve, Math.max(0, start + index * 100 - performance.now())));
        if (!stream || captureVideo.readyState < 2) throw new Error('窗口预览已中断，请重新录制。');
        const pixels = sample(canvas).getImageData(0, 0, canvas.width, canvas.height).data;
        frames.push(new Uint8Array(pixels.buffer));
      }
      captureInfo.textContent = '正在生成 GIF…';
      result = await call('captureGif', canvas.width, canvas.height, frames, capturePlatform);
    } else {
      const canvas = cropCanvas(1600);
      sample(canvas);
      result = await call('capturePng', canvas.toDataURL('image/png'), capturePlatform);
    }
    captureDialog.close();
    showImport(result);
  } catch (error) {
    captureInfo.textContent = error.message;
  } finally {
    recording = false;
    controls.forEach(control => { control.disabled = false; });
    if (!stream) btnStill.disabled = btnRecord.disabled = true;
  }
}

$('#capture-any').addEventListener('click', () => openCapture('window'));
$('#capture-wx').addEventListener('click', () => openCapture('wechat'));
$('#capture-refresh').addEventListener('click', refreshSources);
$('#capture-close').addEventListener('click', () => captureDialog.close());
btnPreview.addEventListener('click', showPreview);
btnStill.addEventListener('click', () => capture(false));
btnRecord.addEventListener('click', () => capture(true));
captureDialog.addEventListener('close', stopPreview);
captureDialog.addEventListener('cancel', event => {
  if (recording) event.preventDefault();
});
canvasSelection.addEventListener('pointerdown', event => {
  if (recording || event.button !== 0) return;
  firstPoint = point(event);
  canvasSelection.setPointerCapture(event.pointerId);
  setRegion(event);
});
canvasSelection.addEventListener('pointermove', setRegion);
canvasSelection.addEventListener('pointerup', event => {
  setRegion(event);
  firstPoint = undefined;
  const valid = region && region.width >= 4 && region.height >= 4;
  btnStill.disabled = btnRecord.disabled = !valid || recording;
  if (valid) captureInfo.textContent = '已选中 ' + region.width + ' × ' + region.height + ' 像素。';
});
canvasSelection.addEventListener('pointercancel', () => { firstPoint = undefined; });
