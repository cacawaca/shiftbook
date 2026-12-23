import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { note } from '../orders/words.js';
import { hash } from '../orders/files.js';
import { oldText } from './tree.js';

const TESTS = /(?:^|\/)(?:tests?|__tests__|__snapshots__|specs?|e2e|testdata|fixtures)\/|[._-](?:test|spec|tests|specs)\.\w+$|(?:^|\/)test_[^/]+\.py$|Tests?\.(?:cs|java|kt|swift)$/i;
const SETTINGS = /(?:^|\/)(?:(?:jest|vitest|playwright|cypress|karma|ava|babel|webpack|vite|rollup|eslint|biome|tsconfig)[\w.-]*\.(?:json|[cm]?[jt]s|ya?ml)|\.(?:mocharc|eslintrc|nycrc|babelrc|taprc)[\w.]*|pytest\.ini|conftest\.py|tox\.ini|noxfile\.py|setup\.cfg|pyproject\.toml|mypy\.ini|ruff\.toml|Makefile|GNUmakefile|justfile|Taskfile\.ya?ml|CMakeLists\.txt|\.golangci\.ya?ml|Directory\.Build\.(?:props|targets)|.*\.runsettings)$/i;
const MANIFEST = ['scripts', 'jest', 'vitest', 'mocha', 'ava', 'tap', 'c8', 'nyc', 'eslintConfig', 'babel', 'workspaces'];

/** Can this file decide whether the proof passes, without being the work itself? */
export function isCheckFile(path, commands) {
  return TESTS.test(path) || SETTINGS.test(path) || commands.some((c) => names(c).has(path));
}
const names = (command) => new Set(command.split(/[\s"'=]+/).map((w) => w.replaceAll('\\', '/').replace(/^\.\//, '')));

/** The parts of package.json that decide what `npm test` does; a new dependency is not one of them. */
export function manifestSign(root) {
  try {
    const data = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8').replace(/^\uFEFF/, ''));
    return hash(JSON.stringify(MANIFEST.map((key) => data[key] ?? null)));
  } catch { return null; }
}

/**
 * Checks that were there when the user confirmed the order and are different now. New test files are normal work, but if
 * a proof command names one, the agent has written the proof itself, and the user should know.
 * @returns {string[]} one line for each, with what can be seen of a weakening
 */
export function changedChecks(root, before, changes, commands) {
  const named = (path) => commands.some((c) => names(c).has(path));
  return changes.filter(({ path, how }) => (how === 'added' ? named(path) : isCheckFile(path, commands))).map(({ path, how }) => {
    if (how === 'added') return `${path} (${note.written})`;
    if (how === 'removed') return `${path} (${note.removed})`;
    const old = TESTS.test(path) ? oldText(root, before.get(path)) : null;
    let now = null;
    try { now = readFileSync(join(root, path), 'utf8'); } catch { /* gone in this moment */ }
    const signs = old !== null && now !== null ? weaker(weigh(old), weigh(now)) : [];
    return `${path} (${signs.length ? signs.join(', ') : note.changed})`;
  });
}

const COUNT = {
  tests: /(?:^|[^\w.])(?:it|test)(?:\.\w+)*\s*\(|\bdef test_\w+|\[(?:Fact|Theory|Test|TestMethod)\b|@Test\b|\bfunc Test\w+|#\[(?:tokio::)?test\]/gm,
  assertions: /\b(?:assert|expect|should|require|verify)\w*\b/gi,
  skips: /\.(?:skip|only|todo|fixme)\b|\bx(?:it|describe)\s*\(|\bskip(?:if|unless|test)?\b\s*[=(]|@\S*\b(?:skip|disabled|ignore)\w*|\bt\.Skip|#\[ignore|\[Ignore/gi,
};
const weigh = (text) => Object.fromEntries(Object.entries(COUNT).map(([name, re]) => [name, (text.match(re) ?? []).length]));
const weaker = (old, now) => [
  ...['tests', 'assertions'].filter((k) => now[k] < old[k]).map((k) => note.fewer(k, old[k], now[k])),
  ...(now.skips > old.skips ? [note.skips(now.skips - old.skips)] : []),
];
