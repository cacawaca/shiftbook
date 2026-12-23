import { rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { brokenLimits } from '../orders/limits.js';
import { note, reason } from '../orders/words.js';
import { changedChecks, manifestSign } from './checks.js';
import { distrust } from './distrust.js';
import { looksFailed } from './failed.js';
import { readLog, runCommand } from './run.js';
import { differences, digest, pack, snapshot, unpack } from './tree.js';

const KEEP = 5; // runs whose output stays on disk

/** The state of the files at the moment the user confirms an order. */
export function baseline(root) {
  try { return { ...pack(root, snapshot(root)), manifest: manifestSign(root) }; } catch (error) { return { error: error.message }; }
}

/**
 * Runs the proof commands of a confirmed order. The commands come from the stored copy of what the user confirmed,
 * never from the file in the project.
 * @returns {Promise<{ verdict: 'accepted'|'failed'|'unprovable', reasons: string[], notes: string[], details: string, ... }>}
 */
export async function prove(record, { root, folder, by, run = runCommand }) {
  const { order } = record;
  const at = Date.now();
  const result = { at, by, verdict: 'accepted', reasons: [], notes: [], details: '', logs: [] };
  const worse = (verdict, text) => {
    result.reasons.push(text);
    if (result.verdict !== 'failed') result.verdict = verdict;
  };
  let before;
  try { before = snapshot(root); } catch (error) { worse('unprovable', reason.untraceable(error.message)); return result; }

  let base = null;
  if (record.baseline && !record.baseline.error) try { base = unpack(root, record.baseline); } catch { /* the commit is gone */ }
  if (base) {
    const changes = differences(base, before.files);
    const out = brokenLimits(order, changes.map((c) => c.path));
    if (out.length) worse('failed', reason.outside(some(out)));
    const checks = changedChecks(root, base, changes, order.proof.map((p) => p.command));
    if (record.baseline.manifest !== manifestSign(root)) checks.push(note.script());
    if (checks.length) result.notes.push(note.checksChanged(some(checks)));
  }
  if (order.byEye.length) result.notes.push(note.byEye(order.byEye.join('; ')));
  if (!order.proof.length) worse('unprovable', reason.onlyEye());

  for (const [i, proof] of order.proof.entries()) {
    const doubt = distrust(proof.command, { root }); // the script in package.json may have changed since
    if (doubt) { worse('failed', reason.hides(proof.command, doubt.why)); continue; }
    const log = join(folder, 'runs', `${at}-${i + 1}.log`);
    const ran = await run(proof.command, { cwd: root, log, minutes: proof.minutes });
    const text = readLog(log);
    const [kind, why] = judge(proof, ran, text);
    result.logs.push({ command: proof.command, code: ran.code, ms: ran.ms, log });
    if (!kind) { result.reasons.push(reason.passed(proof.command, (ran.ms / 1000).toFixed(1))); continue; }
    worse(kind, why);
    result.details ||= `${tail(text)}\n${note.log(log)}`;
  }

  try {
    const after = snapshot(root);
    result.tree = digest(after.files);
    result.files = pack(root, after);
    const moved = differences(before.files, after.files);
    const touched = moved.filter((m) => m.how !== 'added');
    if (touched.length) worse('unprovable', reason.moved(some(touched.map((m) => m.path))));
    else if (moved.length) result.notes.push(note.made(some(moved.map((m) => m.path))));
  } catch (error) { worse('unprovable', reason.untraceable(error.message)); }
  return result;
}

function judge({ command, exit, prints, minutes }, ran, text) {
  if (ran.timedOut) return ['unprovable', reason.timeout(command, minutes)];
  if (ran.code === null) return ['unprovable', reason.killed(command, ran.signal)];
  if (ran.code !== exit && (ran.code === 127 || ran.code === 126)) return ['unprovable', reason.missing(command, ran.code)];
  if (ran.code !== exit) return ['failed', reason.exit(command, ran.code, exit)];
  const absent = prints.find((p) => !text.includes(p));
  if (absent !== undefined) return ['failed', reason.output(command, absent)];
  if (exit === 0 && looksFailed(text)) return ['failed', reason.liar(command)];
  if (exit === 0 && ranNothing(text)) return ['failed', reason.noTests(command)];
  return [];
}

const NOTHING = [/^(?:# |ℹ )tests 0$/m, /^No tests? (?:files? )?found, exiting with code 0/mi, /^Ran 0 tests? in/m, /^\s*0 passing\b/m, /^collected 0 items$/m, /^running 0 tests$/m, /^\?\s+\S+\s+\[no test files\]$/m];
const SOMETHING = /^(?:# |ℹ )tests [1-9]|^Ran [1-9]\d* tests? in|^\s*[1-9]\d* passing\b|^collected [1-9]|^running [1-9]\d* tests?$|^ok\s+\S+\s|\b[1-9]\d* passed\b/m;
/** Only with a summary that says so; silence proves nothing in either direction. */
export const ranNothing = (text) => NOTHING.some((re) => re.test(text)) && !SOMETHING.test(text);

/**
 * How things stand without running anything.
 * @returns {{ verdict: 'open'|'accepted'|'failed'|'unprovable'|'stale', reasons: string[], notes: string[] }}
 */
export function standing(record, root) {
  const last = record.proof;
  if (!last) return { verdict: 'open', reasons: [reason.unproven()], notes: [] };
  if (!last.tree) return last;
  let now;
  try { now = snapshot(root).files; } catch (error) { return { verdict: 'unprovable', reasons: [reason.untraceable(error.message)], notes: [] }; }
  if (digest(now) === last.tree) return last;
  let changed = [];
  try { changed = differences(unpack(root, last.files), now).map((c) => c.path); } catch { /* the commit is gone */ }
  return { verdict: 'stale', reasons: [reason.edited(some(changed) || '?')], notes: last.notes };
}

/** Deletes the output of older runs. */
export function tidy(logs, keep = KEEP) {
  const runs = [...new Set(logs.map((l) => basename(l.log).split('-')[0]))];
  const old = new Set(runs.slice(0, -keep));
  return logs.filter((l) => {
    if (!old.has(basename(l.log).split('-')[0])) return true;
    rmSync(l.log, { force: true });
    return false;
  });
}

const some = (list, most = 6) => (list.length > most ? `${list.slice(0, most).join(', ')} and ${list.length - most} more` : list.join(', '));

/** The lines that matter: what fails is near the end in most tools. */
function tail(text, lines = 25, chars = 2500) {
  return text.trimEnd().split(/\r?\n/).slice(-lines).map((l) => l.slice(0, 300)).join('\n').slice(-chars);
}

