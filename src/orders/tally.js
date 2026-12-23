import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { requestCost } from '../ledger/cost.js';
import { homeDir, readJson } from './files.js';
import { usedBy } from './used.js';

/** Every order that was ever confirmed here, oldest first. */
export function allOrders(home = homeDir()) {
  let projects = [];
  try { projects = readdirSync(join(home, 'orders')); } catch { return []; }
  return projects.flatMap((project) => {
    const folder = join(home, 'orders', project);
    return readdirSync(folder).filter((name) => name.endsWith('.json') && name !== 'rung.json').map((name) => {
      const record = readJson(join(folder, name));
      if (!record?.order) return null;
      return { ...record, used: record.used ?? usedBy(folder) };
    }).filter(Boolean);
  }).sort((a, b) => a.confirmed.at - b.confirmed.at);
}

/**
 * What one order took, from its confirmation to its last accepted proof, or to its end if there is none.
 * @param {object[]} talks conversations of the ledger
 */
export function tally(record, talks, table, now = Date.now()) {
  const runs = (record.history ?? []).filter((run) => run.verdict === 'accepted' || run.verdict === 'failed');
  const first = runs.findIndex((run) => run.verdict === 'accepted');
  const accepted = first >= 0;
  const from = record.confirmed.at;
  const to = accepted ? runs.findLast((run) => run.verdict === 'accepted').at : record.closed ?? now;
  const sessions = new Set(record.used.map((u) => u.session));
  const steps = talks.filter((talk) => sessions.has(talk.session)).flatMap((talk) => talk.steps.filter((step) => !step.copy && step.t >= from && step.t <= to));
  return {
    title: record.order.title, from, to, accepted, open: !record.closed, tries: accepted ? first + 1 : runs.length, sessions: sessions.size,
    requests: steps.length, cost: steps.length ? steps.reduce((sum, step) => sum + requestCost(step, table).total, 0) : null,
  };
}

export const ENOUGH = 5; // accepted orders

/** Money spent on orders that were given up counts too: it was paid for the accepted ones to exist. */
export function totals(rows) {
  const finished = rows.filter((row) => row.accepted || !row.open);
  const accepted = finished.filter((row) => row.accepted);
  const known = finished.filter((row) => row.cost !== null);
  const enough = accepted.length >= ENOUGH;
  return {
    finished: finished.length, accepted: accepted.length, open: rows.length - finished.length, unknownCost: finished.length - known.length, enough,
    costPerAccepted: enough && known.length === finished.length ? known.reduce((sum, row) => sum + row.cost, 0) / accepted.length : null,
    redoRate: enough ? accepted.filter((row) => row.tries > 1).length / accepted.length : null,
  };
}
