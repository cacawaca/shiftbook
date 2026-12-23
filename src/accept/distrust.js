import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hides } from '../orders/words.js';
import { analyze } from '../shell/analyze.js';
import { parse } from '../shell/shell.js';

const DECIDERS = new Set(['exit', 'trap', 'eval', 'exec', 'source', '.', 'return']);
const EMPTY_PASS = /(?:^|\s)(--passWithNoTests|--pass-with-no-tests|--allow-empty|--if-present|--no-error-on-unmatched-pattern)(?=\s|=|$)/;

/**
 * Why the exit code of a proof command does not have to be the exit code of the check, or null if it can be trusted.
 * Stricter than truexit: a proof may only be simple commands joined with &&, because whoever reads the order
 * must see at once what decides.
 * @returns {{ why: string, fixed: string|null } | null}
 */
export function distrust(command, { root } = {}) {
  const why = shapeOf(command) ?? emptyPass(command);
  if (why) {
    const repairs = [analyze(command).fixed, command.split(/\s*\|(?!\|)/)[0], command.replace(EMPTY_PASS, '').trim()];
    return { why, fixed: repairs.find((c) => c && c !== command && !shapeOf(c) && !emptyPass(c)) ?? null };
  }
  const inScript = root ? scriptOf(command, root) : null;
  return inScript ? { why: inScript, fixed: null } : null;
}

function shapeOf(command, depth = 0) {
  let list;
  try { list = parse(command); } catch { return hides.unreadable; }
  if (!list.items.length) return hides.unreadable;
  if (list.items.some((chain) => chain.background)) return hides.background;
  if (list.items.length > 1) return hides.several;
  const [chain] = list.items;
  if (chain.ops.includes('||')) return hides.or;
  for (const pipeline of chain.pipelines) {
    if (pipeline.negated) return hides.not;
    if (pipeline.commands.length > 1) return hides.pipe;
    const [part] = pipeline.commands;
    if (part.type !== 'simple' || !part.words.length) return hides.block;
    const argv = part.words.map((w) => w.value);
    if (DECIDERS.has(argv[0])) return hides.word(argv[0]);
    const flag = /^(?:.*\/)?(?:ba|z|da)?sh$/.test(argv[0]) ? argv.findIndex((a, i) => i > 0 && /^-[a-z]*c$/.test(a)) : -1;
    if (flag > 0 && argv[flag + 1] !== undefined) {
      const inner = depth > 3 ? hides.unreadable : shapeOf(argv[flag + 1], depth + 1);
      if (inner) return inner;
    }
  }
  return null;
}

const emptyPass = (command) => { const flag = EMPTY_PASS.exec(command)?.[1]; return flag ? hides.empty(flag) : null; };

/** `npm test` is only as honest as the script behind it. */
function scriptOf(command, root) {
  let scripts;
  try { ({ scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8').replace(/^\uFEFF/, ''))); } catch { return null; }
  if (!scripts || typeof scripts !== 'object') return null;
  for (const name of scriptNames(command)) {
    const body = scripts[name];
    if (typeof body !== 'string') continue;
    // Package managers run scripts with sh or cmd, where `set -e` works; everything else is judged as usual.
    const { status, findings } = analyze(body, { errexit: true, fix: false });
    if (status === 'masked') return hides.script(name, findings[0].message);
    if (/(?:\|\||;)\s*(?:true|:|exit 0)\s*$/.test(body)) return hides.script(name, hides.or);
    const empty = emptyPass(body);
    if (empty) return hides.script(name, empty);
  }
  return null;
}

/** Names of package.json scripts that a command starts. */
export function scriptNames(command) {
  const names = [];
  for (const [, verb, name] of command.matchAll(/\b(?:npm|pnpm|yarn|bun)\s+(?:-\S+\s+)*(run(?:-script)?\s+(?:-\S+\s+)*)?([\w:.-]+)/g)) {
    const real = !verb && ['t', 'tst'].includes(name) ? 'test' : name;
    names.push(`pre${real}`, real, `post${real}`);
  }
  return names;
}
