import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { writeAtomic } from './ledger/store.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function readSettings(path) {
  if (!existsSync(path)) return {};
  const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
  if (!text.trim()) return {};
  let data;
  try { data = JSON.parse(text); } catch (error) { throw new Error(`${path} is not valid JSON, so it was left alone (${error.message})`); }
  if (!isObject(data)) throw new Error(`${path} does not hold a JSON object, so it was left alone`);
  return data;
}

const WHOLE = new Set(['statusLine']); // belongs together: never mixed with an older value

/** Adds changes to settings: objects are merged at every level, lists get what they do not have yet, other values are set. */
export function applyChange(settings, change) {
  const out = structuredClone(settings);
  for (const [key, value] of Object.entries(change)) {
    const old = out[key];
    if (Array.isArray(value)) out[key] = [...old ?? [], ...value.filter((v) => !(old ?? []).some((o) => same(o, v)))];
    else if (isObject(value) && !WHOLE.has(key)) out[key] = applyChange(isObject(old) ? old : {}, value);
    else out[key] = value;
  }
  return out;
}

/** Takes one change back and leaves everything that was edited since. `before` is what the settings were. */
export function revertChange(settings, change, before = {}) {
  const out = structuredClone(settings);
  for (const [key, value] of Object.entries(change)) {
    const old = before?.[key];
    if (Array.isArray(value)) {
      const added = value.filter((v) => !(old ?? []).some((o) => same(o, v)));
      out[key] = (out[key] ?? []).filter((v) => !added.some((a) => same(a, v)));
      if (!out[key].length && old === undefined) delete out[key];
    } else if (isObject(value) && !WHOLE.has(key)) {
      out[key] = revertChange(isObject(out[key]) ? out[key] : {}, value, old);
      if (!Object.keys(out[key]).length && old === undefined) delete out[key];
    } else if (same(out[key], value)) {
      if (old === undefined) delete out[key];
      else out[key] = old;
    }
  }
  return out;
}

/** Writes settings after copying the old file. Returns the path of the copy, or null if there was no file. */
export function saveSettings(path, settings, home, now = new Date()) {
  let backup = null;
  if (existsSync(path)) {
    const folder = join(home, 'backups');
    mkdirSync(folder, { recursive: true });
    backup = join(folder, `${now.toISOString().replace(/[:.]/g, '-')}-${basename(path)}`);
    copyFileSync(path, backup);
  }
  writeAtomic(path, `${JSON.stringify(settings, null, 2)}\n`);
  return backup;
}
