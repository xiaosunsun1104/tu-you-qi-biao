const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { inspectImage, safeName, readImageFile } = require('./images.cjs');

async function atomicWrite(target, write) {
  const temp = path.join(path.dirname(target), '.stickerdesk-' + randomUUID() + '.tmp');
  try {
    await write(temp);
    await fs.rename(temp, target);
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

class Library {
  constructor(root) {
    this.root = root;
    this.index = path.join(root, 'library.json');
    this.files = path.join(root, 'images');
    this.entries = [];
  }

  async open(starters) {
    await fs.mkdir(this.files, { recursive: true });
    try {
      const data = JSON.parse(await fs.readFile(this.index, 'utf8'));
      if (data.version !== 1 || !Array.isArray(data.entries)) throw new Error('表情库索引无法读取。');
      this.entries = data.entries;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      for (const name of starters.names) {
        await this.add(await readImageFile(path.join(starters.directory, name)), name, { persist: false });
      }
      await this.commit(this.entries);
    }
  }

  async commit(entries) {
    const data = JSON.stringify({ version: 1, entries }, null, 2) + '\n';
    await atomicWrite(this.index, temp => fs.writeFile(temp, data, 'utf8'));
    this.entries = entries;
  }

  get(id) {
    const entry = this.entries.find(item => item.id === id);
    if (!entry || !/^[0-9a-f]{64}$/.test(entry.id) || path.win32.basename(entry.name) !== entry.name) {
      throw new Error('找不到这个表情。');
    }
    return entry;
  }

  location(entry) {
    return path.join(this.files, entry.id, entry.name);
  }

  list() {
    return this.entries.map(entry => ({ ...entry, url: 'sticker://library/' + entry.id }));
  }

  async add(bytes, name, { persist = true } = {}) {
    const image = inspectImage(bytes);
    const id = createHash('sha256').update(bytes).digest('hex');
    if (this.entries.some(entry => entry.id === id)) return { id, duplicate: true };
    const entry = { id, name: safeName(name, image.extension), ...image, size: bytes.length, favorite: false };
    const destination = this.location(entry);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await atomicWrite(destination, temp => fs.writeFile(temp, bytes));
    const updated = [entry, ...this.entries];
    if (persist) await this.commit(updated);
    else this.entries = updated;
    return { id, duplicate: false };
  }

  async toggleFavorite(id) {
    const entry = this.get(id);
    await this.commit(this.entries.map(item => item.id === id ? { ...item, favorite: !item.favorite } : item));
    return !entry.favorite;
  }

  async remove(id) {
    const entry = this.get(id);
    await this.commit(this.entries.filter(item => item.id !== id));
    await fs.rm(path.dirname(this.location(entry)), { recursive: true, force: true }).catch(() => {});
  }

  async save(id, destination) {
    const relative = path.relative(this.root, destination);
    if (relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
      throw new Error('请选择表情库之外的下载位置。');
    }
    await atomicWrite(destination, temp => fs.copyFile(this.location(this.get(id)), temp));
  }
}

module.exports = { Library };
