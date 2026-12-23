import { posix } from 'node:path';
import { checkLabel } from './checks.js';
import { parse } from './shell.js';

const slashes = (path) => path.replace(/\\/g, '/');
const isAbsolute = (path) => /^(?:\/|[a-zA-Z]:)/.test(path);
const MOST = 100; // characters of a check that are worth showing

/**
 * The tests, builds and linters inside a command, without the shell code around them, and the folder each runs in.
 * @returns {{ command: string, folder: string|null }[]} folder: null if it depends on something only the shell knows
 */
export function findChecks(command, cwd = '') {
  const found = [];
  try {
    visitList(parse(String(command)), { src: String(command), folder: slashes(cwd), vars: {} }, found);
  } catch { return []; } // syntax the parser does not know: better nothing than half a script
  const seen = new Set();
  return found.filter(({ command: text, folder }) => !seen.has(`${folder}\n${text}`) && seen.add(`${folder}\n${text}`));
}

function visitList(list, state, found) {
  for (const chain of list.items) {
    for (const pipeline of chain.pipelines) {
      for (const node of pipeline.commands) visit(node, pipeline.commands.length > 1 ? { ...state } : state, found);
    }
  }
}

function visit(node, state, found) {
  if (node.type === 'subshell') visitList(node.body, { ...state, vars: { ...state.vars } }, found);
  else if (node.type === 'brace' || node.type === 'loop') visitList(node.body, state, found);
  else if (node.type === 'if') for (const list of [...node.conditions, ...node.branches]) visitList(list, state, found);
  else if (node.type === 'simple') simple(node, state, found);
}

function simple(node, state, found) {
  if (!node.words.length) {
    for (const { value } of node.assignments) {
      const [, name, text] = /^([\p{L}\p{N}_]+)=([\s\S]*)$/u.exec(value) ?? [];
      if (name) state.vars[name] = expand(text, state.vars);
    }
    return;
  }
  const words = node.words.map((w) => expand(w.value, state.vars));
  if (['cd', 'pushd', 'Set-Location'].includes(words[0])) { state.folder = move(state.folder, words.slice(1).find((w) => !w.startsWith('-'))); return; }
  const inner = /^(?:.*\/)?(?:ba|z)?sh$/.test(words[0]) ? words.findIndex((w) => /^-[a-z]*c$/.test(w)) : -1;
  if (inner > 0 && words[inner + 1]) { visitList(parse(words[inner + 1]), { ...state, vars: { ...state.vars } }, found); return; }
  if (!checkLabel(words)) return;
  const text = words.map(short).join(' ');
  found.push({ command: text.length > MOST ? `${text.slice(0, MOST)}...` : text, folder: state.folder });
}

/** A word of a command as a person would say it: long paths by their last part, spaces in quotes. */
function short(word) {
  const plain = /[\\/]/.test(word) && (word.length > 40 || /[$~]/.test(word)) ? `.../${slashes(word).split('/').filter(Boolean).at(-1)}` : word.replace(/\s+/g, ' ');
  return /[\s;&|]/.test(plain) ? `"${plain}"` : plain;
}

const expand = (text, vars) => text.replace(/\$\{?([\p{L}\p{N}_]+)\}?/gu, (all, name) => vars[name] ?? all);

function move(from, to) {
  if (to === undefined || /[$`*]/.test(to) || to === '-') return null;
  const path = slashes(to).replace(/^\/([a-z])\//i, '$1:/'); // Git Bash writes C:\ as /c/
  if (path.startsWith('~')) return path;
  return isAbsolute(path) ? posix.normalize(path) : from === null ? null : posix.normalize(posix.join(from, path));
}
