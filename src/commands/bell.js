import { listTranscripts } from '../ledger/index.js';
import { replay } from '../bell/replay.js';
import { plural } from '../words.js';

/** How often the bell would have rung in stored sessions, newest first, until `most` bytes are read. */
export async function countRings({ days, most = Infinity }) {
  const since = Date.now() - days * 864e5;
  const sum = { sessions: 0, calls: 0, rang: 0, rings: {} };
  const seen = new Set();
  let bytes = 0;
  for (const { path, size } of listTranscripts().filter((f) => f.mtime >= since).sort((a, b) => b.mtime - a.mtime)) {
    if ((bytes += size) > most) { sum.partly = true; break; }
    const { calls, rings } = await replay(path, { seen });
    if (!calls) continue;
    sum.sessions++;
    sum.calls += calls;
    if (rings.length) sum.rang++;
    for (const { rule } of rings) sum.rings[rule] = (sum.rings[rule] ?? 0) + 1;
  }
  return { ...sum, total: Object.values(sum.rings).reduce((a, b) => a + b, 0) };
}

/** Prints numbers only, no text from sessions. */
export async function run({ days, json }) {
  const sum = await countRings({ days });
  if (!sum.sessions) throw new Error(`no Claude Code sessions of the last ${days} days found`);
  console.log(json ? JSON.stringify(sum, null, 2) : [
    `In ${sum.sessions} sessions and subagents with ${sum.calls} tool calls the bell would have rung ${plural(sum.total, 'time')}, in ${sum.rang} of them.`,
    ...Object.entries(sum.rings).map(([rule, n]) => `  ${rule}: ${n}`),
  ].join('\n'));
  return 0;
}
