import { cacheMiss, contextOf, lastLifetime, requestCost } from './cost.js';
import { costByContent } from './content.js';
import { billed } from './conversations.js';
import { modelKey } from './prices.js';

const add = (target, key, value) => { target[key] = (target[key] ?? 0) + value; };

/** The bill of a set of conversations, in dollars at list price. */
export function bill(talks, table) {
  const out = { total: 0, requests: 0, conversations: talks.length, sessions: 0, classes: {}, models: {}, agents: 0, content: {}, misses: { expired: 0, model: 0, other: 0 }, unknownModels: [] };
  const sessions = new Map();
  const unknown = new Set();
  for (const talk of talks) {
    let previous = null;
    for (const step of talk.steps) {
      if (step.copy) { previous = step; continue; }
      const { parts, total, price } = requestCost(step, table);
      out.requests++;
      out.total += total;
      for (const [name, dollars] of Object.entries(parts)) add(out.classes, name, dollars);
      add(out.models, modelKey(step.model), total);
      if (!price.known) unknown.add(modelKey(step.model));
      if (talk.agent) out.agents += total;
      add(sessionOf(sessions, talk.session), 'dollars', total);
      const miss = previous && cacheMiss(previous, step, table, lastLifetime(talk.steps.slice(Math.max(0, talk.steps.indexOf(previous) - 5), talk.steps.indexOf(previous) + 1)));
      if (miss) out.misses[miss.cause] += miss.dollars;
      previous = step;
    }
    for (const [kind, dollars] of costByContent(talk, table)) add(out.content, kind, dollars);
  }
  const ranked = [...sessions.values()].map((s) => s.dollars ?? 0).sort((a, b) => b - a);
  out.sessions = ranked.length;
  out.topTenth = ranked.slice(0, Math.ceil(ranked.length / 10)).reduce((a, b) => a + b, 0);
  out.unknownModels = [...unknown];
  return out;
}

function sessionOf(sessions, id) {
  if (!sessions.has(id)) sessions.set(id, {});
  return sessions.get(id);
}

export const contextNow = (talk) => contextOf(talk.steps.at(-1));
export const spent = (talk, table) => billed(talk).reduce((sum, step) => sum + requestCost(step, table).total, 0);
