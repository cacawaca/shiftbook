import { bill, cacheMiss, contextOf, lastLifetime, LIFETIME, requestCost } from './ledger/index.js';
import { propose } from './light/propose.js';
import { startUsage } from './light/usage.js';
import { compare } from './watch/breakeven.js';
import { decideChange } from './watch/decide.js';
import { learn } from './watch/history.js';
import { taskBoundary, turnsOf } from './watch/turns.js';

const CHECK = 250_000; // milliseconds between two looks at something that is not ready
const LOOK = { output: 200, written: 400 }; // tokens that one more look adds

/** Waits that outlived the cache, and what shorter ones would have cost instead. */
export function replayGuard(talks, table) {
  const out = { fired: 0, needed: 0, saved: 0, lost: 0, topSession: 0 };
  const sessions = new Map();
  for (const { steps, session } of talks) {
    for (let i = 0; i < steps.length - 1; i++) {
      const [step, next] = [steps[i], steps[i + 1]];
      const lifetime = lastLifetime(steps.slice(Math.max(0, i - 5), i + 1));
      if (next.copy || !lifetime || !step.long?.some((l) => l.wait && l.timeout > LIFETIME[lifetime] - 50_000)) continue;
      out.fired++;
      const miss = cacheMiss(step, next, table, lifetime);
      if (miss?.cause !== 'expired') continue;
      out.needed++;
      const { price } = requestCost(next, table);
      // The command itself cannot have lasted longer than its time limit; the rest of the pause had other reasons.
      const waited = Math.min(miss.idle, Math.max(...step.long.filter((l) => l.wait).map((l) => l.timeout)));
      const looks = Math.ceil(waited / CHECK) - 1;
      const cost = looks * (contextOf(step) * price.read + LOOK.output * price.output + LOOK.written * price.write5m);
      const net = miss.dollars - cost;
      if (net > 0) out.saved += net; else out.lost -= net;
      sessions.set(session, (sessions.get(session) ?? 0) + net);
    }
  }
  out.topSession = Math.max(0, ...sessions.values()); // what the best session gained, its own losses taken off
  return out;
}

const FIRST_PART = 0.6;
/** Proposes from the first 60% of the starts of each project and looks at what was used in the rest. */
export function replayLight(talks, table, setupOf) {
  const out = { projects: 0, proposed: 0, wrong: 0, saved: 0, startCost: 0 };
  for (const own of groups(talks)) {
    const cut = Math.floor(own.length * FIRST_PART);
    if (!cut || cut === own.length) continue;
    const setup = setupOf(own[0]);
    const proposed = propose(startUsage(own.slice(0, cut), table), setup).rows.filter((r) => r.proposed);
    if (!proposed.length) continue;
    const later = startUsage(own.slice(cut), table);
    const rows = propose(later, setup).rows;
    out.projects++;
    out.startCost += later.dollars;
    for (const row of proposed) {
      const after = rows.find((r) => r.kind === row.kind && r.name === row.name);
      out.proposed++;
      if (after?.uses) out.wrong++;
      else out.saved += after?.dollars ?? 0;
    }
  }
  return out;
}

function groups(talks) {
  const map = new Map();
  for (const talk of talks) map.set(talk.folder, [...map.get(talk.folder) ?? [], talk]);
  return map.values();
}

/** Every moment at which the watch change would have spoken, judged by what really followed in that session. */
export function replayChange(talks, table) {
  const out = { turns: 0, sessions: 0, spoke: 0, paid: 0, ended: 0, saved: 0, lost: 0 };
  const main = talks.filter((t) => !t.agent);
  for (const talk of main) {
    // The session itself must not teach the rule that judges it.
    const learned = learn(talks.filter((t) => t.session !== talk.session), { folder: talk.folder });
    const before = out.spoke;
    let done = 0;
    let spokeAt = 0;
    for (const turn of turnsOf(talk.steps)) {
      done += turn.length;
      const last = turn.at(-1);
      if (turn.some((s) => s.compacted)) spokeAt = 0;
      if (last.copy) continue;
      out.turns++;
      const context = contextOf(last);
      const state = { model: last.model, context, lifetime: lastLifetime(turn) ?? '1h' };
      if (!decideChange(state, taskBoundary(turn), learned, table).suggest || (spokeAt && context < spokeAt * 1.5)) continue;
      spokeAt = context;
      out.spoke++;
      const rest = talk.steps.slice(done);
      const compaction = rest.findIndex((s) => s.compacted);
      const followed = compaction >= 0 ? compaction : rest.length;
      // Nothing followed: nobody would have opened a new session, so there is neither gain nor loss.
      if (!followed) { out.ended++; continue; }
      const cold = rest[0].t - last.t > LIFETIME[state.lifetime];
      const saving = compare({ ...state, cold }, learned, table).saving(followed);
      if (saving > 0) { out.paid++; out.saved += saving; } else out.lost -= saving;
    }
    if (out.spoke > before) out.sessions++;
  }
  return out;
}

export function replay(talks, table, setupOf) {
  return { total: bill(talks, table).total, guard: replayGuard(talks, table), light: replayLight(talks, table, setupOf), change: replayChange(talks, table) };
}
