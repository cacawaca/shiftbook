import { join } from 'node:path';
import { readJson, writeAtomic } from './files.js';
import { amount, budgetReached } from './words.js';

/** Says once when the budget of an order is reached, and again at each further half of it. */
export function overBudget({ folder, record }, spent) {
  const { budget } = record.order;
  const steps = { requests: stepOf(spent.requests, budget.requests), cost: stepOf(spent.cost, budget.cost) };
  const rung = readJson(join(folder, 'rung.json')) ?? {};
  const kind = ['requests', 'cost'].find((k) => steps[k] > (rung[k] ?? 0));
  if (!kind) return null;
  writeAtomic(join(folder, 'rung.json'), JSON.stringify({ ...rung, [kind]: steps[kind] }));
  return budgetReached({ spent: kind === 'requests' ? spent.requests : amount.cost(spent.cost), limit: amount[kind](budget[kind]) });
}

/** 0 below the budget, 1 from the budget on, 2 from one and a half times the budget on, and so on. */
const stepOf = (spent, limit) => (limit && spent !== null && spent >= limit ? Math.floor((spent / limit - 1) * 2) + 1 : 0);
