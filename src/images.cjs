const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_BYTES = 32 * 1024 * 1024;
const FORMAT_ERROR = '无法识别图片。请选择 PNG、JPG、GIF、WebP 或 BMP。';
const SIZE_ERROR = '图片大小超过 32 MB。';
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function gifFrames(bytes) {
  let index = 13 + (bytes[10] & 128 ? 3 * (2 ** ((bytes[10] & 7) + 1)) : 0);
  let frames = 0;
  while (index < bytes.length) {
    const marker = bytes[index++];
    if (marker === 0x3b) return frames;
    if (marker === 0x2c && index + 9 <= bytes.length) {
      const flags = bytes[index + 8];
      index += 10 + (flags & 128 ? 3 * (2 ** ((flags & 7) + 1)) : 0);
      frames++;
    } else if (marker === 0x21 && index < bytes.length) {
      index++;
    } else {
      return 0;
    }
    while (index < bytes.length && bytes[index] !== 0) index += bytes[index] + 1;
    index++;
  }
  return 0;
}

function inspectImage(bytes) {
  if (bytes.length > MAX_BYTES) throw new Error(SIZE_ERROR);
  if (bytes.length >= 45 && bytes.subarray(0, 8).equals(PNG) &&
      bytes.toString('ascii', 12, 16) === 'IHDR' &&
      bytes.readUInt32BE(16) && bytes.readUInt32BE(20)) {
    let animated = false;
    for (let index = 8; index + 12 <= bytes.length;) {
      const length = bytes.readUInt32BE(index);
      const type = bytes.toString('ascii', index + 4, index + 8);
      if (index + length + 12 > bytes.length) break;
      if (type === 'acTL' && length === 8) animated = bytes.readUInt32BE(index + 8) > 1;
      if (type === 'IEND') return { extension: 'png', mime: 'image/png', animated };
      index += length + 12;
    }
  }
  if (bytes.length >= 14 && /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6)) &&
      bytes.readUInt16LE(6) && bytes.readUInt16LE(8)) {
    const frames = gifFrames(bytes);
    if (frames) return { extension: 'gif', mime: 'image/gif', animated: frames > 1 };
  }
  if (bytes.length >= 20 && bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WEBP' && bytes.readUInt32LE(4) + 8 <= bytes.length) {
    const type = bytes.toString('ascii', 12, 16);
    if (['VP8 ', 'VP8L', 'VP8X'].includes(type)) {
      return { extension: 'webp', mime: 'image/webp', animated: type === 'VP8X' && Boolean(bytes[20] & 2) };
    }
  }
  if (bytes.length >= 16 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
      bytes.lastIndexOf(Buffer.from([255, 217])) > 2) {
    return { extension: 'jpg', mime: 'image/jpeg', animated: false };
  }
  if (bytes.length >= 26 && bytes.toString('ascii', 0, 2) === 'BM' &&
      bytes.readUInt32LE(10) < bytes.length) {
    return { extension: 'bmp', mime: 'image/bmp', animated: false };
  }
  throw new Error(FORMAT_ERROR);
}

function safeName(input, extension) {
  const stem = String(input || '表情包')
    .split(/[\\/]/).at(-1)
    .replace(/\.(png|apng|gif|jpe?g|webp|bmp)$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .trim().replace(/^[.]+|[. ]+$/g, '');
  const name = [...stem].slice(0, 80).join('') || '表情包';
  const reserved = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i;
  return (reserved.test(name) ? '_' : '') + name + '.' + extension;
}

async function readImageFile(file) {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size === 0) throw new Error(FORMAT_ERROR);
    if (stat.size > MAX_BYTES) throw new Error(SIZE_ERROR);
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > stat.size) throw new Error('图片在读取时发生变化，请重试。');
    return bytes.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

async function readImageUrl(value, fetchImage = fetch) {
  let url;
  try {
    url = new URL(String(value).trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
  } catch {
    throw new Error('请输入以 http:// 或 https:// 开头的图片直链。');
  }
  try {
    const response = await fetchImage(url, {
      headers: { Accept: 'image/png,image/jpeg,image/gif,image/webp,image/bmp,*/*;q=0.1' },
      signal: AbortSignal.timeout(25000),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error('图片链接返回 HTTP ' + response.status + '。');
    }
    if (Number(response.headers.get('content-length')) > MAX_BYTES) {
      await response.body.cancel();
      throw new Error(SIZE_ERROR);
    }
    const chunks = [];
    let total = 0;
    for await (const chunk of response.body) {
      total += chunk.length;
      if (total > MAX_BYTES) throw new Error(SIZE_ERROR);
      chunks.push(chunk);
    }
    const segment = path.posix.basename(new URL(response.url || url.href).pathname) || '网络图片';
    let name = segment;
    try { name = decodeURIComponent(segment); } catch {}
    return { bytes: Buffer.concat(chunks, total), name };
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') throw new Error('下载超时，请重试。');
    if (error instanceof TypeError) throw new Error('无法连接图片地址，请检查网络和链接。');
    throw error;
  }
}

module.exports = { inspectImage, safeName, readImageFile, readImageUrl, MAX_BYTES };
