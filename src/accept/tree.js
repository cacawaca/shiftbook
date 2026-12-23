import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';

const OWN = '.shiftbook/';
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', 'vendor', '.shiftbook', '.venv', 'venv', '__pycache__', 'target', 'bin', 'obj']);
const MOST_FILES = 20_000;
const MOST_BYTES = 300e6;

const run = (root, args, input) => spawnSync('git', ['--no-optional-locks', '-c', 'core.quotepath=off', '-c', 'core.safecrlf=false', ...args], { cwd: root, input, encoding: 'utf8', maxBuffer: 1 << 29, windowsHide: true });

function git(root, args, input) {
  const { error, status, stdout, stderr } = run(root, args, input);
  if (error || status !== 0) throw new Error((error?.message ?? stderr).trim().split('\n')[0]);
  return stdout;
}

/**
 * The content of the project as { path: id }, whatever is staged or committed: a commit alone changes nothing here.
 * Ignored files are not part of it.
 * @returns {{ head: string|null, git: boolean, files: Map<string, string> }}
 */
export function snapshot(root) {
  // One process for two questions. Without a commit yet, the second answer is an error or the word itself.
  const [inside, head] = (run(root, ['rev-parse', '--is-inside-work-tree', 'HEAD']).stdout ?? '').split('\n');
  if (inside !== 'true') return { git: false, head: null, files: walk(root) };
  return { git: true, head: /^[0-9a-f]{40,}$/.test(head) ? head : null, files: gitFiles(root) };
}

function gitFiles(root) {
  const files = new Map();
  const look = new Set();
  for (const line of split(git(root, ['ls-files', '-s', '-v', '-z']))) {
    const [, tag, id, path] = /^(\S) \d+ ([0-9a-f]+) \d\t(.*)$/s.exec(line) ?? [];
    if (!path || path.startsWith(OWN)) continue;
    files.set(path, id);
    // assume-unchanged and skip-worktree make git blind for a file, so it is read here in any case.
    if (tag !== 'H') look.add(path);
  }
  for (const line of split(git(root, ['ls-files', '-t', '-m', '-d', '-o', '--exclude-standard', '-z']))) {
    const path = line.slice(2);
    if (path && !path.startsWith(OWN)) look.add(path);
  }
  const plain = [];
  for (const path of look) {
    const id = special(join(root, path));
    if (id === null) files.delete(path);
    else if (id) files.set(path.replace(/\/$/, ''), id);
    else plain.push(path);
  }
  if (plain.length) {
    const ids = git(root, ['hash-object', '--stdin-paths'], `${plain.join('\n')}\n`).split('\n');
    plain.forEach((path, i) => files.set(path, ids[i]));
  }
  return files;
}

const split = (text) => text.split('\0').filter(Boolean);

/** null: does not exist. A string: the id of a link or of a repository inside. undefined: an ordinary file. */
function special(path) {
  let info;
  try { info = lstatSync(path); } catch { return null; }
  if (info.isSymbolicLink()) { const target = readlinkSync(path).replaceAll('\\', '/'); return createHash('sha1').update(`blob ${Buffer.byteLength(target)}\0${target}`).digest('hex'); }
  if (!info.isDirectory()) return undefined;
  try { return git(path, ['rev-parse', 'HEAD']).trim() + digest(gitFiles(path)).slice(0, 8); } catch { return 'folder'; }
}

function walk(root) {
  const files = new Map();
  let bytes = 0;
  const visit = (folder, prefix) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (entry.isDirectory()) { if (!SKIP.has(entry.name)) visit(join(folder, entry.name), `${path}/`); continue; }
      if (!entry.isFile()) continue;
      const content = readFileSync(join(folder, entry.name));
      bytes += content.length;
      if (files.size >= MOST_FILES || bytes > MOST_BYTES) throw new Error('the project is not in git and too large to read as a whole');
      files.set(path, createHash('sha1').update(content).digest('hex'));
    }
  };
  visit(root, '');
  return files;
}

export function digest(files) {
  const sum = createHash('sha256');
  for (const path of [...files.keys()].sort()) sum.update(`${path}\0${files.get(path)}\n`);
  return sum.digest('hex');
}

/** What must be stored to compare with this state later: a commit plus the files that differ from it. */
export function pack(root, state) {
  if (!state.head) return { head: null, files: [...state.files] };
  const base = committed(root, state.head);
  const files = [...state.files].filter(([path, id]) => base.get(path) !== id);
  for (const path of base.keys()) if (!state.files.has(path)) files.push([path, null]);
  return { head: state.head, files };
}

export function unpack(root, { head, files }) {
  const all = head ? committed(root, head) : new Map();
  for (const [path, id] of files) if (id) all.set(path, id); else all.delete(path);
  return all;
}

const trees = new Map();

/** The files of a commit. They never change, so they are read once in this process. */
function committed(root, commit) {
  const key = `${root}\n${commit}`;
  if (!trees.has(key)) trees.set(key, readCommit(root, commit));
  return new Map(trees.get(key));
}

function readCommit(root, commit) {
  const files = new Map();
  // Without --full-tree the paths are relative to `root`, like those of ls-files.
  for (const line of split(git(root, ['ls-tree', '-r', '-z', commit]))) {
    const [, id, path] = /^\d+ \w+ ([0-9a-f]+)\t(.*)$/s.exec(line) ?? [];
    if (path && !path.startsWith(OWN)) files.set(path, id);
  }
  return files;
}

/** @returns {{ path: string, how: 'added'|'changed'|'removed' }[]} */
export function differences(before, after) {
  const out = [];
  for (const [path, id] of after) if (before.get(path) !== id) out.push({ path, how: before.has(path) ? 'changed' : 'added' });
  for (const path of before.keys()) if (!after.has(path)) out.push({ path, how: 'removed' });
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** An older version of a file, if git still has it. */
export function oldText(root, id) {
  try { return git(root, ['cat-file', 'blob', id]); } catch { return null; }
}
