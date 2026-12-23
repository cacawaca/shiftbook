import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { baseline } from '../accept/prove.js';
import { IGNORE_CASE, mainOfWorktree } from '../staylane/paths.js';
import { hash, homeDir, readJson, writeAtomic } from './files.js';
import { parseOrder, withoutHints, writeOrder } from './format.js';
import { usedBy } from './used.js';
import { openLine, verdict } from './words.js';

const DRAFTS = join('.shiftbook', 'orders');

/** Everything about the order of one project lies in this folder, outside the project. */
export const folderOf = (root, home = homeDir()) => join(home, 'orders', hash(IGNORE_CASE ? resolve(root).toLowerCase() : resolve(root)));
const currentOf = (root, home) => join(folderOf(root, home), 'current.json');

const above = function* (from) { for (let dir = resolve(from); ; dir = dirname(dir)) { yield dir; if (dirname(dir) === dir) return; } };

/**
 * The confirmed, open order that covers a folder. In a linked git worktree the order of the main checkout counts,
 * with the worktree as its root.
 * @returns {{ root: string, folder: string, record: object } | null}
 */
export function findOrder(from, home = homeDir()) {
  if (!existsSync(join(home, 'orders'))) return null; // most projects never have one, and this runs on every call
  for (const dir of above(from)) {
    if (existsSync(currentOf(dir, home))) return load(dir, dir, home);
    const main = existsSync(join(dir, '.git')) ? mainOfWorktree(dir) : null;
    if (main && existsSync(currentOf(main, home))) return load(main, dir, home);
  }
  return null;
}

function load(owner, root, home) {
  const record = readJson(currentOf(owner, home));
  return record?.order ? { root, folder: folderOf(owner, home), record } : null;
}

export const saveOrder = ({ folder, record }) => writeAtomic(join(folder, 'current.json'), JSON.stringify(record));

/** The project folder for a new order: where git starts, or where the command was given. */
export function projectOf(from) {
  for (const dir of above(from)) if (existsSync(join(dir, '.git')) || existsSync(join(dir, DRAFTS))) return dir;
  return resolve(from);
}

/** Drafts, newest first. */
export function drafts(root) {
  const folder = join(root, DRAFTS);
  let names = [];
  try { names = readdirSync(folder).filter((n) => n.endsWith('.md')); } catch { return []; }
  return names.map((n) => join(folder, n)).map((path) => ({ path, name: basename(path, '.md'), time: statSync(path).mtimeMs })).sort((a, b) => b.time - a.time);
}

export function newDraft(root, fields, now = new Date()) {
  const folder = join(root, DRAFTS);
  mkdirSync(folder, { recursive: true });
  hideFromGit(root);
  const slug = fields.title.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'order';
  const path = join(folder, `${now.toISOString().slice(0, 10)}-${slug}.md`);
  writeFileSync(path, writeOrder(fields), { flag: 'wx' });
  return path;
}

/** Orders are private to this computer unless the user deletes this file. */
function hideFromGit(root) {
  const path = join(root, '.shiftbook', '.gitignore');
  if (!existsSync(path)) writeFileSync(path, '*\n');
}

/**
 * Stores what the user has just confirmed: the text itself, so that later changes of the file do not count, and the
 * state of the project at this moment. Must only be called for a command that the user typed.
 */
export function confirmOrder(path, { root, how, home = homeDir(), now = Date.now() }) {
  const text = readFileSync(path, 'utf8');
  const order = parseOrder(text, { root });
  if (order.problems.length) return { problems: order.problems };
  const replaced = findOrder(root, home);
  if (replaced?.root === root) closeOrder(replaced, now);
  hideFromGit(root);
  const record = { v: 1, id: `${now}`, file: path, text, sign: signOf(text), order, confirmed: { at: now, how }, baseline: baseline(root), logs: [] };
  const found = { root, folder: folderOf(root, home), record };
  saveOrder(found);
  return { found, replaced: replaced?.root === root ? replaced.record.order.title : null };
}

/** Line ends and spaces at the end do not make another order. */
const signOf = (text) => hash(text.replace(/^\uFEFF/, '').replace(/[ \t]*\r?\n/g, '\n').trim());

/** Was the file changed or deleted after the user confirmed it? */
export function fileChanged(record) {
  try { return signOf(readFileSync(record.file, 'utf8')) !== record.sign; } catch { return true; }
}

export function closeOrder({ folder, record }, now = Date.now()) {
  writeAtomic(join(folder, `${record.id}.json`), JSON.stringify({ ...record, used: usedBy(folder), closed: now }));
  for (const name of ['current.json', 'used', 'rung.json']) rmSync(join(folder, name), { recursive: true, force: true });
}

/**
 * For the hand-over note: the open order of a project as text, or null. A new session gets the whole order from the
 * hook at its start anyway, so `brief` (one line with the last result) is enough there.
 */
export function openOrderText(from, { home = homeDir(), brief = false } = {}) {
  const { record } = findOrder(from, home) ?? {};
  if (!record) return null;
  return brief ? openLine(record.order.title, verdict[record.proof?.verdict ?? 'open'], record.proof?.verdict === 'accepted' ? '' : record.proof?.reasons.join('; ')) : withoutHints(record.text);
}
