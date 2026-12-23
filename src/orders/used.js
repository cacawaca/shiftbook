import { readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { requestCost } from '../ledger/cost.js';
import { loadPrices } from '../ledger/prices.js';
import { agentTranscript, lastRequests } from '../ledger/tail.js';
import { conversationOf } from '../bell/state.js';
import { homeDir, readJson, writeAtomic } from './files.js';

const COST_EVERY = 5; // requests

/** Dollars at list price of the requests that this conversation has made after `since`, read from the end of its transcript. */
export function spentSince({ input, since }) {
  const path = input.agent_id ? agentTranscript(input.transcript_path, input.agent_id) : input.transcript_path;
  if (!path) return null;
  const table = loadPrices(homeDir());
  const fresh = lastRequests(path, { agent: Boolean(input.agent_id), enough: (found) => found.some((r) => r.t <= since) }).filter((r) => r.t > since);
  return { dollars: fresh.reduce((sum, r) => sum + requestCost(r, table).total, 0), until: Math.max(since, ...fresh.map((r) => r.t)) };
}

/**
 * Notes one request under an order. Every conversation writes only its own file, so subagents that work at the same time
 * do not disturb each other. The cost is worked out now and then, and only if the order has a budget in dollars.
 * @returns {{ requests: number, cost: number|null }} of all conversations; cost is null when it was not looked at now
 */
export function noteRequest({ folder, record }, input, spend = spentSince) {
  const path = join(folder, 'used', `${conversationOf(input)}.json`);
  const own = readJson(path) ?? {
    session: input.session_id, folder: basename(dirname(input.transcript_path ?? '')), requests: 0, cost: 0, until: record.confirmed.at,
  };
  own.requests++;
  const look = record.order.budget.cost && own.requests % COST_EVERY === 0;
  if (look) {
    const { dollars = 0, until = own.until } = spend({ input, since: own.until }) ?? {};
    Object.assign(own, { cost: own.cost + dollars, until });
  }
  writeAtomic(path, JSON.stringify(own));
  const all = usedBy(folder);
  return { requests: sum(all, 'requests'), cost: look ? sum(all, 'cost') : null };
}

const sum = (all, key) => all.reduce((total, one) => total + (one[key] ?? 0), 0);

export function usedBy(folder) {
  let names = [];
  try { names = readdirSync(join(folder, 'used')).filter((name) => name.endsWith('.json')); } catch { return []; }
  return names.map((name) => readJson(join(folder, 'used', name))).filter(Boolean);
}
