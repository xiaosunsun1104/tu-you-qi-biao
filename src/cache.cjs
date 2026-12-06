const fs = require('node:fs/promises');
const path = require('node:path');

async function subdirectories(root) {
  try {
    return (await fs.readdir(root, { withFileTypes: true }))
      .filter(entry => entry.isDirectory() && !entry.isSymbolicLink())
      .map(entry => path.join(root, entry.name));
  } catch {
    return [];
  }
}

async function cacheLocations(platform, root) {
  const accounts = [root, ...await subdirectories(root)];
  const paths = new Set();
  for (const account of accounts) {
    if (platform === 'qq') {
      const emoji = path.join(account, 'nt_qq', 'nt_data', 'Emoji');
      paths.add(path.join(emoji, 'emoji-recv'));
      paths.add(path.join(emoji, 'emoji-related'));
      paths.add(path.join(emoji, 'personal_emoji', 'Ori'));
    } else {
      paths.add(path.join(account, 'FileStorage', 'CustomEmotion'));
      paths.add(path.join(account, 'FileStorage', 'CustomEmotions'));
      paths.add(path.join(account, 'business', 'emoticon', 'Persist'));
      paths.add(path.join(account, 'business', 'emoticon', 'PersistStore'));
      for (const month of await subdirectories(path.join(account, 'cache'))) {
        paths.add(path.join(month, 'Emoticon'));
      }
    }
  }
  const folder = path.basename(root).toLowerCase();
  const allowed = platform === 'qq' ? ['emoji-recv', 'emoji-related', 'ori'] :
    ['emoticon', 'customemotion', 'customemotions', 'persist', 'persiststore'];
  if (allowed.includes(folder)) paths.add(root);
  return paths;
}

async function* filesIn(directory) {
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const location = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* filesIn(location);
    else if (entry.isFile()) yield location;
  }
}

async function* cacheFiles(platform, roots) {
  const seen = new Set();
  for (const root of roots) {
    const folders = await cacheLocations(platform, root);
    for (const folder of folders) {
      const key = folder.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      for await (const file of filesIn(folder)) yield file;
    }
  }
}

module.exports = { cacheFiles };
