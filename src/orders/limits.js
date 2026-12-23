import { join, resolve } from 'node:path';
import { parse } from '../shell/shell.js';
import { matchGlob } from '../staylane/glob.js';
import { IGNORE_CASE, placesInside } from '../staylane/paths.js';
import { writes } from '../bell/signs.js';
import { configDir, homeDir } from './files.js';
import { FORBIDDEN, forbiddenCommand, ORDER_ITSELF, OUTSIDE, outside, usersCommand } from './words.js';

const EDITS = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit']);
const OWN = '.shiftbook';
const options = { ignoreCase: IGNORE_CASE };

/** null if a path of the project may change, otherwise why not. "Never" wins. */
export function judgePath(order, path) {
  const never = order.neverChange.find((p) => matchGlob(p, path, options));
  if (never) return FORBIDDEN(never);
  return !order.change.length || order.change.some((p) => matchGlob(p, path, options)) ? null : OUTSIDE;
}

export const brokenLimits = (order, paths) => paths.filter((path) => judgePath(order, path));

/** Why a tool call would break the order, as the text for the agent, or null. */
export function touchesLimit(order, root, { tool_name: tool, tool_input: args, cwd = root, scratchpad_dir: scratchpad }) {
  if (EDITS.has(tool)) return editLimit(order, root, args?.file_path ?? args?.notebook_path, cwd, scratchpad);
  if ((tool === 'Bash' || tool === 'PowerShell') && typeof args?.command === 'string') return commandLimit(order, args.command);
  return null;
}

function editLimit(order, root, target, cwd, scratchpad) {
  if (typeof target !== 'string' || !target) return null;
  const inside = (folder) => folder && placesInside(resolve(folder), target, cwd) !== null;
  if (inside(join(homeDir(), 'orders'))) return outside({ path: target, why: ORDER_ITSELF, order });
  const places = placesInside(root, target, cwd);
  if (!places) {
    // Claude's own notes, plans and scratch files are not the project. Without a list of allowed paths only "never" counts.
    if (!order.change.length || [scratchpad, join(configDir(), 'plans'), join(configDir(), 'projects')].some(inside)) return null;
    return outside({ path: target, why: OUTSIDE, order });
  }
  for (const path of places) {
    if (path.toLowerCase().startsWith(`${OWN}/`)) return outside({ path, why: ORDER_ITSELF, order });
    const why = judgePath(order, path);
    if (why) return outside({ path, why, order });
  }
  return null;
}

const ORDER_COMMAND = /\bshiftbook(?:-orders)?(?:\.js)?["']?\s+order\s+(?:accept|close)\b|\/shiftbook:order\s+(?:accept|close)\b/;
const ORDER_PLACES = /\.shiftbook\b|[\\/]shiftbook[\\/]+(?:orders|bell)\b/;

function commandLimit(order, command) {
  if (ORDER_COMMAND.test(command) || (ORDER_PLACES.test(command) && writes(command))) return usersCommand();
  if (!order.neverRun.length) return null;
  const run = commandsIn(command);
  const rule = order.neverRun.find((r) => { const wanted = r.trim().split(/\s+/); return run.some((argv) => startsWith(argv, wanted)); });
  return rule ? forbiddenCommand(rule) : null;
}

/** `git push` also covers `git -C x push --force`: flags between the words do not matter. */
function startsWith(argv, wanted) {
  if (argv[0]?.replaceAll('\\', '/').split('/').pop().replace(/\.(?:exe|cmd|bat|ps1)$/i, '') !== wanted[0]) return false;
  let at = 1;
  for (const word of wanted.slice(1)) {
    at = argv.indexOf(word, at) + 1;
    if (!at) return false;
  }
  return true;
}

/** Every simple command in a shell text as its words, also inside groups, conditions and `bash -c`. */
function commandsIn(text, depth = 0) {
  if (depth > 3) return [];
  let list;
  try { list = parse(text); } catch { return text.split(/[\n;|&()]+/).map((part) => part.trim().split(/\s+/)); }
  const found = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (node.type === 'simple') {
      let argv = node.words.map((w) => w.value);
      while (['sudo', 'env', 'command', 'nohup', 'time', 'exec'].includes(argv[0]) || /^\w+=/.test(argv[0] ?? '')) argv = argv.slice(1);
      found.push(argv);
      const flag = /^(?:.*\/)?(?:ba|z|da)?sh$/.test(argv[0] ?? '') ? argv.findIndex((a, i) => i > 0 && /^-[a-z]*c$/.test(a)) : -1;
      if (flag > 0 && argv[flag + 1]) found.push(...commandsIn(argv[flag + 1], depth + 1));
      for (const word of [...node.words, ...node.assignments]) for (const sub of word.subs ?? []) found.push(...commandsIn(text.slice(sub.start, sub.end), depth + 1));
      return;
    }
    for (const key of ['items', 'pipelines', 'commands', 'body', 'branches']) visit(node[key]);
  };
  visit(list);
  return found;
}
