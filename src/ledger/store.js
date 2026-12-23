import { createHash, randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { completeLines } from './lines.js';
import { RECORD_VERSION, addEntry, isRelevant, newRecord } from './parse.js';

export const configDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
export const projectsDir = () => join(configDir(), 'projects');
export const homeDir = () => process.env.SHIFTBOOK_HOME || join(configDir(), 'shiftbook');

/** Writes a file so that a reader, or another session writing at the same time, sees either the old or the new one. */
export function writeAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(temporary, text);
  for (let attempt = 0; ; attempt++) {
    try { renameSync(temporary, path); return; } catch (error) {
      // Windows refuses to replace a file that another process has open at this moment.
      if (attempt >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) { rmSync(temporary, { force: true }); throw error; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 + attempt * 5);
    }
  }
}

export function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

/** Transcripts under the projects folder, each { path, folder, size, mtime, agent }. */
export function listTranscripts(dir = projectsDir()) {
  let entries;
  try { entries = readdirSync(dir, { recursive: true, withFileTypes: true }); } catch { return []; }
  const files = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
    const path = join(entry.parentPath ?? entry.path, entry.name);
    let info;
    try { info = statSync(path); } catch { continue; } // sessions can be cleaned up while we look
    const parts = relative(dir, path).split(sep);
    files.push({ path, folder: parts[0], size: info.size, mtime: info.mtimeMs, agent: parts.includes('subagents') });
  }
  return files;
}

const SEAL = 256;
/** The bytes before `offset`; if they changed, the file was rewritten and not appended to. */
function sealOf(path, offset) {
  const length = Math.min(SEAL, offset);
  const bytes = Buffer.alloc(length);
  const file = openSync(path, 'r');
  try { readSync(file, bytes, 0, length, offset - length); } finally { closeSync(file); }
  return createHash('sha1').update(bytes).digest('hex').slice(0, 16);
}

/** The record of one transcript. With an `old` record only the bytes added since are read. */
export async function readTranscript(file, old = null) {
  const { size, mtimeMs: mtime } = statSync(file.path);
  const known = old?.v === RECORD_VERSION && old.offset <= size;
  if (known && old.size === size && old.mtime === mtime) return old;
  const usable = known && (old.offset === 0 || sealOf(file.path, old.offset) === old.seal);
  const record = usable ? structuredClone(old) : { ...newRecord(), offset: 0 };
  for await (const { line, end } of completeLines(file.path, record.offset)) {
    record.offset = end;
    if (!isRelevant(line)) continue;
    let entry;
    try { entry = JSON.parse(line.toString('utf8')); } catch { continue; }
    if (entry && typeof entry === 'object') addEntry(record, entry);
  }
  const folder = file.folder ?? basename(dirname(file.path));
  return Object.assign(record, { size, mtime, seal: sealOf(file.path, record.offset), folder, agent: Boolean(file.agent), path: file.path });
}

const packPath = (home, folder) => join(home, 'ledger', `${createHash('sha1').update(folder).digest('hex').slice(0, 20)}.json`);
const KEEP_DAYS = 120;

/**
 * Records of all transcripts, one stored file per project. Two sessions doing this at once is harmless:
 * both derive the same records from the same transcripts, and what one overwrites is read again next time.
 */
export async function readAll({ dir = projectsDir(), home = homeDir(), since = 0, folder, save = true, onProgress } = {}) {
  const files = listTranscripts(dir).filter((f) => !folder || f.folder === folder);
  const groups = groupBy(files);
  const total = files.filter((f) => f.mtime >= since).length;
  const records = [];
  let done = 0;
  for (const [name, group] of groups) {
    const path = packPath(home, name);
    const pack = readJson(path) ?? {};
    let changed = false;
    const queue = group.filter((f) => f.mtime >= since).sort((a, b) => b.size - a.size);
    const worker = async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        const key = relative(dir, file.path);
        const old = pack[key];
        try {
          const record = await readTranscript(file, old);
          if (record !== old) { pack[key] = record; changed = true; }
        } catch { /* deleted or unreadable: the rest still counts */ }
        onProgress?.(++done, total);
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    // Records stay for a while after Claude Code has deleted their transcripts.
    for (const [key, record] of Object.entries(pack)) {
      if (record.mtime < Date.now() - KEEP_DAYS * 864e5) { delete pack[key]; changed = true; } else if (record.mtime >= since) records.push(record);
    }
    if (changed && save) {
      try { writeAtomic(path, JSON.stringify(pack)); } catch { /* a full disk or a locked file must not stop a report */ }
    }
  }
  return records;
}

function groupBy(files) {
  const groups = new Map();
  for (const file of files) {
    if (!groups.has(file.folder)) groups.set(file.folder, []);
    groups.get(file.folder).push(file);
  }
  return groups;
}
