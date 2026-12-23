import { createHash } from 'node:crypto';
import { readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, writeAtomic } from '../ledger/store.js';

const VALID = 24 * 3600_000;
const WORDS_KEPT = 7 * 24 * 3600_000;
const base = (home, folder) => join(home, 'handover', createHash('sha1').update(folder).digest('hex').slice(0, 20));
const slot = (home, folder) => `${base(home, folder)}.json`;

/** Where the full wording of the user's messages is kept, for a successor that needs it. */
export const wordsPath = (home, folder) => `${base(home, folder)}-messages.md`;

/** Leaves a hand-over for the next session of the project; a newer one replaces an older one. */
export function leave(home, folder, { words, ...note }) {
  const path = slot(home, folder);
  if (words !== undefined) writeAtomic(wordsPath(home, folder), words);
  writeAtomic(path, JSON.stringify({ ...note, at: note.at ?? Date.now() }, null, 2));
  forget(join(home, 'handover'));
  return path;
}

/** The hand-over that waits for the next session, if any. */
export const waiting = (home, folder) => readJson(slot(home, folder));

/** Changes a hand-over that is still waiting. Returns false if it was taken or replaced meanwhile. */
export function amend(home, folder, from, change) {
  const path = slot(home, folder);
  const note = readJson(path);
  if (!note || note.from !== from) return false;
  writeAtomic(path, JSON.stringify(change(note), null, 2));
  return true;
}

function forget(dir, now = Date.now()) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    try { if (now - statSync(path).mtimeMs > WORDS_KEPT) rmSync(path); } catch { /* another session was faster */ }
  }
}

/** Takes the hand-over out of its place, so that exactly one session gets it, even if two start together. */
export function take(home, folder, now = Date.now()) {
  const path = slot(home, folder);
  const mine = `${path}.${process.pid}.taken`;
  try { renameSync(path, mine); } catch { return null; }
  const note = readJson(mine);
  rmSync(mine, { force: true });
  return note && now - note.at < VALID ? note : null;
}
