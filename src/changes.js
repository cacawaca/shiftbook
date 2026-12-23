import { join } from 'node:path';
import { applyChange, readSettings, revertChange, saveSettings } from './settings.js';
import { readJson, writeAtomic } from './ledger/store.js';

const logPath = (home) => join(home, 'changes.json');
const readLog = (home) => readJson(logPath(home)) ?? [];

/** Changes a settings file, keeps a copy, and remembers what was changed so that it can be taken back. */
export function change({ path, change: wanted, home, label }) {
  const before = readSettings(path);
  const after = applyChange(before, wanted);
  if (JSON.stringify(after) === JSON.stringify(before)) return { changed: false, backup: null };
  const backup = saveSettings(path, after, home);
  const old = Object.fromEntries(Object.keys(wanted).filter((key) => before[key] !== undefined).map((key) => [key, before[key]]));
  writeAtomic(logPath(home), JSON.stringify([...readLog(home), { label, path, change: wanted, before: old, backup, at: new Date().toISOString() }], null, 2));
  return { changed: true, backup };
}

/** Takes back changes that match, newest first. Edits made by hand since then stay. */
export function undo({ home, match }) {
  const log = readLog(home);
  const undone = [];
  const kept = [];
  for (const entry of log.toReversed()) {
    if (!match(entry)) { kept.unshift(entry); continue; }
    const now = readSettings(entry.path);
    const after = revertChange(now, entry.change, entry.before);
    if (JSON.stringify(now) !== JSON.stringify(after)) saveSettings(entry.path, after, home);
    undone.push(entry);
  }
  if (undone.length) writeAtomic(logPath(home), JSON.stringify(kept, null, 2));
  return undone;
}
