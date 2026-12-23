import { join } from 'node:path';
import { conversations } from '../ledger/conversations.js';
import { homeDir, readAll, readJson, writeAtomic } from '../ledger/store.js';
import { learn } from './history.js';

const path = (home) => join(home, 'learned.json');
const MOST = 3000;

/** Hooks and the status line cannot read the whole history, so what they need from it is kept in one small file. */
export function saveLearned(talks, home = homeDir()) {
  const all = learn(talks);
  const folders = {};
  for (const folder of new Set(talks.map((t) => t.folder))) {
    const { relearn, start } = learn(talks, { folder });
    folders[folder] = { relearn, start };
  }
  const data = { v: 1, at: Date.now(), relearn: all.relearn, start: all.start, remaining: all.remaining.slice(-MOST), folders };
  writeAtomic(path(home), JSON.stringify(data));
  return data;
}

export function loadLearned(folder, home = homeDir()) {
  const data = readJson(path(home));
  if (data?.v !== 1) return null;
  return { relearn: data.folders[folder]?.relearn ?? data.relearn, start: data.folders[folder]?.start ?? data.start, remaining: data.remaining, at: data.at };
}

const STALE = 12 * 3600_000;
/** Brings the small file up to date. The first full reading is left to `shiftbook setup`, because it can take a minute. */
export async function refresh(home = homeDir(), now = Date.now()) {
  const old = readJson(path(home));
  if (!old || now - old.at < STALE) return false;
  // Claimed first, so that sessions started together do not all do the same work.
  writeAtomic(path(home), JSON.stringify({ ...old, at: now }));
  saveLearned(conversations(await readAll({ home, since: now - 45 * 864e5 })), home);
  return true;
}
