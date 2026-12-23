import { SIZES } from '../ledger/content.js';
import { contextOf } from '../ledger/cost.js';
import { turnsOf } from './turns.js';

export const median = (values) => quantile(values, 0.5);
export function quantile(values, q) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor((sorted.length - 1) * q)] : null;
}

const LOOKING = ['command', 'read', 'search', 'mcp', 'agent', 'web'];
const RECENT = 24 * 3600_000;
const MOST_REQUESTS = 25;

/**
 * What a new session read before it changed anything, when the same project had been worked on in the day before.
 * An upper bound for relearning: some of that reading belongs to the new work.
 */
export function orientation(talk) {
  let tokens = 0;
  let requests = 0;
  let output = 0;
  for (const step of talk.steps.slice(0, MOST_REQUESTS)) {
    for (const kind of LOOKING) tokens += (step.add[kind] ?? 0) * SIZES[kind];
    if (step.edited?.length || (requests && step.human)) return { tokens, requests, output, edited: Boolean(step.edited?.length) };
    requests++;
    output += step.u[4];
  }
  return { tokens, requests, output, edited: false };
}

/** Earlier fresh starts, remaining work after a finished turn, and the size of a start, from main conversations. */
export function learn(talks, { folder } = {}) {
  const main = talks.filter((t) => !t.agent);
  const starts = [];
  const sizes = [];
  const remaining = [];
  const lastSeen = new Map();
  for (const talk of main) {
    const [first] = talk.steps;
    const before = lastSeen.get(talk.folder);
    lastSeen.set(talk.folder, Math.max(before ?? 0, talk.steps.at(-1).end));
    if (first.copy) continue; // a resumed or forked session does not start from zero
    sizes.push({ folder: talk.folder, tokens: contextOf(first), cached: first.u[3] });
    const look = orientation(talk);
    if (before && first.t - before < RECENT && look.edited) starts.push({ folder: talk.folder, ...look });
    let left = talk.steps.length;
    for (const turn of turnsOf(talk.steps)) {
      left -= turn.length;
      const compaction = talk.steps.slice(talk.steps.length - left).findIndex((s) => s.compacted);
      remaining.push({ context: contextOf(turn.at(-1)), requests: compaction >= 0 ? compaction : left });
    }
  }
  const here = (list, least) => (list.filter((x) => x.folder === folder).length >= least ? list.filter((x) => x.folder === folder) : list);
  const relevant = here(starts, 3);
  const start = here(sizes, 3);
  return {
    relearn: relevant.length >= 3
      ? { tokens: median(relevant.map((s) => s.tokens)), requests: median(relevant.map((s) => s.requests)), output: median(relevant.map((s) => s.output)), samples: relevant.length }
      : null,
    start: start.length ? { tokens: median(start.map((s) => s.tokens)), cached: median(start.map((s) => s.cached)) } : null,
    remaining,
  };
}

/** Requests that usually follow a finished turn at about this context size. */
export function expectedRequests(remaining, context, q = 0.5) {
  const near = remaining.filter((r) => r.context >= context * 0.6 && r.context <= context * 1.67);
  return near.length >= 5 ? { requests: quantile(near.map((r) => r.requests), q), samples: near.length } : null;
}
