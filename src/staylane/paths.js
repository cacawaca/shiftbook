import { lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';

const WINDOWS = process.platform === 'win32';
/** The default file systems of Windows and macOS treat SRC and src as the same folder. */
export const IGNORE_CASE = WINDOWS || process.platform === 'darwin';

/**
 * Every place inside `root` that writing to `target` could touch, as relative paths with `/`.
 * null means that at least one of them is outside, or that the name is a trick.
 *
 * @param {string} root
 * @param {string} target absolute, or relative to `cwd`
 */
export function placesInside(root, target, cwd = root) {
  if (target.includes('\0')) return null;
  const path = WINDOWS ? fromWindowsForms(target) : target;
  const absolute = isAbsolute(path) ? path : `${cwd}${sep}${path}`;

  // `link/../x` means different files to a program that tidies the path first and to one that follows the
  // link first. Both must be inside.
  const real = [followLinks(resolve(absolute)), followLinks(absolute)].map((p) => p && inside(realpathOfExisting(root), p));
  if (real.includes(null)) return null;

  // The name itself counts too: some editors replace a link instead of writing through it.
  const named = inside(resolve(root), resolve(absolute));
  const places = new Set(named === null ? real : [...real, named]);
  if (WINDOWS && [...places].some(hasWindowsTrick)) return null;
  return [...places];
}

function inside(root, path) {
  const rel = relative(root, path);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

/** /c/project (Git Bash) and \\?\C:\project are other spellings of C:\project. */
function fromWindowsForms(path) {
  return path.replace(/^[\\/]{2}[?.][\\/](?=[A-Za-z]:)/, '').replace(/^\/([A-Za-z])(?=\/|$)/, '$1:').replace(/^([A-Za-z]:)$/, '$1\\');
}

// `secret.txt::$DATA`, `secret.txt.` and `secret.txt ` can open secret.txt while not matching its name.
const hasWindowsTrick = (rel) => rel.includes(':') || rel.split('/').some((part) => /[. ]$/.test(part));

/**
 * Resolves links one part at a time. Unlike realpath, it also works for files that do not exist yet and for
 * broken links. null means that the links go in a circle.
 */
function followLinks(path, budget = { left: 64 }) {
  const { root } = parse(path);
  let current = root;
  const rest = path.slice(root.length).split(WINDOWS ? /[\\/]+/ : /\/+/).filter((p) => p && p !== '.');
  while (rest.length) {
    const part = rest.shift();
    if (part === '..') { current = dirname(current); continue; }
    const next = join(current, part);
    let link = null;
    try { if (lstatSync(next).isSymbolicLink()) link = readlinkSync(next); } catch { /* does not exist: nothing to follow */ }
    if (link === null) { current = next; continue; }
    if (--budget.left < 0) return null;
    current = followLinks(isAbsolute(link) ? link : `${current}${sep}${link}`, budget);
    if (current === null) return null;
  }
  return realpathOfExisting(current);
}

/** The true spelling (letter case, 8.3 names) of the part that exists, plus the rest as it is. */
function realpathOfExisting(path) {
  const missing = [];
  for (let current = path; ;) {
    try { return join(realpathSync.native(current), ...missing); } catch { /* go one folder up */ }
    const parent = dirname(current);
    if (parent === current) return path;
    missing.unshift(current.slice(parent.length).replace(/^[\\/]/, ''));
    current = parent;
  }
}

/** The main checkout that a linked git worktree belongs to, or null. */
export function mainOfWorktree(folder) {
  try {
    const gitdir = /^gitdir: (.+)$/m.exec(readFileSync(join(folder, '.git'), 'utf8'))?.[1].trim();
    const main = /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(gitdir ?? '')?.[1];
    if (!main) return null;
    // Git keeps a link in both directions. Checking it stops a hand-made .git file from moving the root.
    const back = readFileSync(join(gitdir, 'gitdir'), 'utf8').trim();
    return samePath(dirname(back), folder) ? main : null;
  } catch { return null; }
}

export function samePath(a, b) {
  const clean = (p) => { const r = realpathOfExisting(resolve(p)); return IGNORE_CASE ? r.toLowerCase() : r; };
  return clean(a) === clean(b);
}
