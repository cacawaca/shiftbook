import { hash } from '../orders/files.js';
import { looksFailed } from '../accept/failed.js';
import { checksIn, coreCommand, failure, isQuestion, looks, waits, writes } from './signs.js';

/** How often something may happen before the bell rings. Tuned on real sessions with `bell replay`. */
export const LIMITS = {
  fixes: 3,   // edits in vain: after each of them the check failed with the same message, and no fewer failures
  errors: 4,  // the same error message from any command, whatever was changed about it
  repeats: 5, // the same successful command with the same output and no edit in between
  flips: 2,   // an edit taken back and made again
  misses: 3,  // the same edit refused again and again
};
const KEEP = 40;
const SAME = 0.8; // part of the messages that must have been there before

export const newState = () => ({ turn: null, edits: 0, fails: {}, errors: {}, runs: {}, flips: {}, misses: {} });

const EDITS = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit']);
// Looking again is cheap and often right; a picture has no text to compare.
const LOOKING = /^(?:Read|Glob|Grep|ToolSearch|TaskOutput|Monitor|ScheduleWakeup|ListAgents)$|(?:get|list|read|show|status|screenshot|wait|snapshot|poll)/i;
const SHELLS = new Set(['Bash', 'PowerShell']);

/**
 * Takes one tool call into the state and says whether the agent goes round in circles.
 * The state holds counters and hashes only, no text of the session.
 * @param {{ tool: string, input: object, output: string }} call
 * @returns {{ rule: 'same-failure'|'same-error'|'repeat'|'flip'|'miss', count: number, what: string } | null}
 */
export function hear(state, { tool, input, output }, limits = LIMITS) {
  if (EDITS.has(tool)) return hearEdit(state, tool, input ?? {}, output, limits);
  if (SHELLS.has(tool) && typeof input?.command === 'string') return hearCommand(state, input, output, limits);
  if (LOOKING.test(tool) || !output.trim()) return null;
  return hearRepeat(state, hash(`${tool}\n${JSON.stringify(input)}`), output, tool, limits);
}

const refused = (output) => /^(?:<tool_use_error>|Error:|Error\b)|^String to replace|has not been read yet|has been modified since/i.test(output);

function hearEdit(state, tool, input, output, limits) {
  const file = input.file_path ?? input.notebook_path ?? '';
  const from = hash(JSON.stringify(input.old_string ?? null));
  const to = hash(JSON.stringify(input.new_string ?? input.content ?? input.new_source ?? input.edits ?? null));
  const id = hash(`${file}\n${from}\n${to}`);
  if (refused(output)) {
    const miss = entry(state.misses, id, () => ({ n: 0 }));
    miss.n++;
    return ring(miss, miss.n, limits.misses, 'miss', file);
  }
  delete state.misses[id];
  state.edits++;
  state.runs = {};
  if (tool !== 'Edit') return null;
  // One pair of texts in one file, no matter in which direction.
  const pair = entry(state.flips, hash(`${file}\n${[from, to].sort().join('\n')}`), () => ({ to: null, n: 0 }));
  if (pair.to === from) pair.n++;
  pair.to = to;
  return ring(pair, pair.n, limits.flips, 'flip', file);
}

function hearCommand(state, input, output, limits) {
  const { command } = input;
  if (waits(command)) { state.runs = {}; return null; }
  if (input.run_in_background || /^Command running in background/.test(output)) return null;
  if (/^(?:<tool_use_error>|Permission|The user doesn't want|Hook )/.test(output)) return null; // it never ran
  if (writes(command)) state.edits++;
  const core = coreCommand(command);
  const checks = checksIn(command);
  const exit = /^(?:Error: )?Exit code (\d+)/.exec(output);
  if (exit ? !(exit[1] === '1' && isQuestion(command)) : looksFailed(output)) {
    const how = failure(output);
    // A failing check is judged with its edits; that it fails again is often the point, as in test-first work.
    return checks.length ? checks.map((name) => hearCheck(state, name, how, limits)).find(Boolean) ?? null : hearError(state, how, core, limits);
  }
  for (const name of checks) delete state.fails[name];
  if (checks.length) state.errors = {};
  if (looks(command) || !output.trim()) return null;
  return hearRepeat(state, hash(core), output, core, limits);
}

function hearRepeat(state, id, output, what, limits) {
  const out = hash(output);
  const run = entry(state.runs, id, () => ({ out, n: 0 }), state.runs[id]?.out !== out);
  run.n++;
  return ring(run, run.n, limits.repeats, 'repeat', what);
}

/** The same check fails with the same message after another edit, and it does not count fewer failures than before. */
function hearCheck(state, name, { lines, count }, limits) {
  const now = lines.map((line) => hash(line, 10));
  const known = state.fails[name];
  const size = count ?? now.length;
  const old = known ? now.filter((line) => known.lines.includes(line)).length : 0;
  const fail = entry(state.fails, name, () => ({ fixes: 0 }), !old || old < now.length * SAME || size < known.size);
  if (fail === known) fail.fixes += state.edits > fail.at ? 1 : 0;
  else Object.assign(fail, { lines: now, size });
  fail.at = state.edits;
  return ring(fail, fail.fixes, limits.fixes, 'same-failure', name);
}

function hearError(state, { lines, telling }, core, limits) {
  if (!telling) return null; // "exit code 1" without a message says too little to compare
  const error = entry(state.errors, hash(lines.toSorted().join('\n')), () => ({ n: 0 }));
  error.n++;
  return ring(error, error.n, limits.errors, 'same-error', core);
}

/** Rings at the limit, and again only when it has doubled, so that it stays a signal. */
function ring(item, count, limit, rule, what) {
  if (count < (item.next?.[rule] ?? limit)) return null;
  item.next = { ...item.next, [rule]: count * 2 };
  return { rule, count, what };
}

function entry(map, key, create, renew = false) {
  const item = map[key] && !renew ? map[key] : create();
  delete map[key];
  map[key] = item; // newest last
  const keys = Object.keys(map);
  if (keys.length > KEEP) delete map[keys[0]];
  return item;
}

/** A new message from the user starts a new count: the user has seen where the work stands. Other fields stay. */
export function newTurn(state, turn) {
  if (!turn || state.turn === turn) return state;
  return { ...state, ...newState(), turn };
}
