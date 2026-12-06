const fs = require('node:fs/promises');
const { COPYFILE_EXCL } = require('node:fs').constants;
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

  async open() {
    await fs.mkdir(this.files, { recursive: true });
    try {
      const data = JSON.parse(await fs.readFile(this.index, 'utf8'));
      if (data.version !== 1 || !Array.isArray(data.entries)) throw new Error('表情库索引无法读取。');
      this.entries = data.entries;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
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

  async add(bytes, name, { persist = true, source } = {}) {
    const image = inspectImage(bytes);
    const id = createHash('sha256').update(bytes).digest('hex');
    const existing = this.entries.find(entry => entry.id === id);
    if (existing) {
      if (source && !existing.sources?.includes(source)) {
        const next = this.entries.map(entry => entry === existing
          ? { ...entry, sources: [...(entry.sources || []), source] } : entry);
        if (persist) await this.commit(next);
        else this.entries = next;
      }
      return { id, duplicate: true };
    }
    const entry = { id, name: safeName(name, image.extension), ...image, size: bytes.length, favorite: false };
    if (source) entry.sources = [source];
    const destination = this.location(entry);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await atomicWrite(destination, temp => fs.writeFile(temp, bytes));
    const updated = [entry, ...this.entries];
    if (persist) await this.commit(updated);
    else this.entries = updated;
    return { id, duplicate: false };
  }

  async addBatch(files, source) {
    const before = this.entries;
    const result = { added: 0, duplicates: 0, skipped: 0 };
    try {
      for await (const file of files) {
        let bytes;
        try {
          bytes = await readImageFile(file);
          inspectImage(bytes);
        } catch {
          result.skipped++;
          continue;
        }
        const added = await this.add(bytes, path.basename(file), { persist: false, source });
        if (added.duplicate) result.duplicates++;
        else result.added++;
        result.firstId ??= added.id;
      }
      if (this.entries !== before) await this.commit(this.entries);
      return { ...result, items: this.list() };
    } catch (error) {
      this.entries = before;
      throw error;
    }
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
    this.requireExternalDestination(destination);
    await atomicWrite(destination, temp => fs.copyFile(this.location(this.get(id)), temp));
  }

  requireExternalDestination(destination) {
    const relative = path.relative(this.root, destination);
    if (relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
      throw new Error('请选择表情库之外的下载位置。');
    }
  }

  async exportFiles(ids, destination) {
    this.requireExternalDestination(destination);
    const entries = [...new Set(ids)].map(id => this.get(id));
    let saved = 0;
    let failed = 0;
    for (const entry of entries) {
      const { name, ext } = path.parse(entry.name);
      for (let copy = 0; ; copy++) {
        const suffix = copy ? ' (' + (copy + 1) + ')' : '';
        const target = path.join(destination, name + suffix + ext);
        try {
          await fs.copyFile(this.location(entry), target, COPYFILE_EXCL);
          saved++;
          break;
        } catch (error) {
          if (error.code === 'EEXIST') continue;
          failed++;
          break;
        }
      }
    }
    return { saved, failed, destination };
  }
}

module.exports = { Library };
