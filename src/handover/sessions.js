import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const MAX_NAME = 200; // longer folder names are cut and get a hash

export const defaultDir = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');

/** Claude Code names a project's folder after its path: C:\my app -> C--my-app */
export const projectSlug = (path) => resolve(path).replace(/[^a-zA-Z0-9]/g, '-');

/** Sessions of one project, newest first. */
export function listSessions(project, dir = defaultDir()) {
  const slug = projectSlug(project).toLowerCase();
  const folders = readdirSync(dir).filter((name) => (slug.length > MAX_NAME
    ? name.toLowerCase().startsWith(slug.slice(0, MAX_NAME)) : name.toLowerCase() === slug));
  return folders.flatMap((folder) => readdirSync(join(dir, folder))
    .filter((name) => name.endsWith('.jsonl'))
    .map((name) => ({ id: basename(name, '.jsonl'), path: join(dir, folder, name), mtime: statSync(join(dir, folder, name)).mtimeMs })))
    .sort((a, b) => b.mtime - a.mtime);
}

/** A session by file path or by the start of its id, in any project. */
export function findSession(wanted, dir = defaultDir()) {
  if (wanted.endsWith('.jsonl')) return existsSync(wanted) ? [{ id: basename(wanted, '.jsonl'), path: wanted }] : [];
  return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())
    .flatMap((e) => readdirSync(join(dir, e.name)).filter((name) => name.endsWith('.jsonl') && name.startsWith(wanted))
      .map((name) => ({ id: basename(name, '.jsonl'), path: join(dir, e.name, name) })));
}

/** Parsed entries of a transcript, each once: resumed sessions can hold copies. */
export async function* readEntries(path) {
  const seen = new Set();
  const lines = createInterface({ input: createReadStream(path, { highWaterMark: 1 << 20 }), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!/"type":\s*"(?:user|assistant|system|queue-operation|queued_command)"/.test(line)) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // the last line of a running session may be incomplete
    if (!['user', 'assistant', 'system', 'attachment', 'queue-operation'].includes(entry?.type) || (entry.uuid && seen.has(entry.uuid))) continue;
    if (entry.uuid) seen.add(entry.uuid);
    yield entry;
  }
}
