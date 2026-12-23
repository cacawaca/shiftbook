/**
 * Glob matching on paths relative to the project root, with `/` separators.
 *   *      any characters except /        **     any number of folders
 *   ?      one character except /         {a,b}  either
 * Brackets and parentheses are ordinary characters, because folders such as app/[id] and app/(shop) are common.
 * If the last part has no wildcard, the pattern also covers everything inside it: `src/auth` = `src/auth/**`.
 */
export function matchGlob(pattern, path, { ignoreCase = false } = {}) {
  const fold = (s) => (ignoreCase ? s.normalize('NFC').toLowerCase() : s.normalize('NFC'));
  const parts = fold(path).split('/');
  return expandBraces(fold(pattern)).some((alternative) => {
    const segments = alternative.split('/').filter((s, i, all) => s !== '' && !(s === '**' && all[i - 1] === '**'));
    if (!segments.length) return false;
    const last = segments.at(-1);
    if (alternative.endsWith('/')) return matchParts([...segments, '**', '*'], parts);
    return matchParts(segments, parts) || (!/[*?]/.test(last) && matchParts([...segments, '**'], parts));
  });
}

/** Turns user input into a clean pattern. @throws {Error} when it cannot match anything inside the project */
export function normalizePattern(input) {
  let pattern = input.trim().replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
  if (/^[A-Za-z]:|^\/|^~/.test(pattern)) throw new Error(`"${input}" is an absolute path. Write patterns relative to the project root.`);
  const folder = pattern.endsWith('/');
  const out = [];
  for (const part of pattern.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') out.push(part);
    else if (!out.length || out.at(-1).includes('*')) throw new Error(`"${input}" leads outside the project.`);
    else out.pop();
  }
  if (!out.length) throw new Error(`"${input}" is empty. To allow everything, use "**".`);
  expandBraces(out.join('/')); // reports a pattern with too many alternatives now, not during a check
  pattern = out.join('/') + (folder ? '/' : '');
  return pattern;
}

const MAX_ALTERNATIVES = 1000;

export function expandBraces(pattern) {
  let queue = [pattern];
  const done = [];
  while (queue.length) {
    const next = [];
    for (const item of queue) {
      const group = findGroup(item);
      if (!group) done.push(item);
      else for (const option of group.options) next.push(item.slice(0, group.start) + option + item.slice(group.end));
    }
    if (done.length + next.length > MAX_ALTERNATIVES) throw new Error(`"${pattern}" has too many {a,b} alternatives.`);
    queue = next;
  }
  return done;
}

/** The first {a,b} group that is closed and has a comma; `{id}` stays an ordinary name. */
function findGroup(text) {
  for (let start = text.indexOf('{'); start >= 0; start = text.indexOf('{', start + 1)) {
    let depth = 0;
    let from = start + 1;
    const options = [];
    for (let i = start; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === ',' && depth === 1) { options.push(text.slice(from, i)); from = i + 1; }
      else if (text[i] === '}' && --depth === 0) {
        if (!options.length) break;
        return { start, end: i + 1, options: [...options, text.slice(from, i)] };
      }
    }
  }
  return null;
}

/** Greedy matching that only ever returns to the latest wildcard, so it cannot take exponential time. */
function wildcard(pattern, input, isStar, same) {
  let p = 0;
  let i = 0;
  let star = -1;
  let mark = 0;
  while (i < input.length) {
    if (p < pattern.length && isStar(pattern[p])) { star = p++; mark = i; }
    else if (p < pattern.length && same(pattern[p], input[i])) { p++; i++; }
    else if (star >= 0) { p = star + 1; i = ++mark; }
    else return false;
  }
  while (p < pattern.length && isStar(pattern[p])) p++;
  return p === pattern.length;
}

const matchParts = (segments, parts) => wildcard(segments, parts, (s) => s === '**', matchName);
const matchName = (pattern, name) => wildcard([...pattern], [...name], (c) => c === '*', (c, d) => c === '?' || c === d);
