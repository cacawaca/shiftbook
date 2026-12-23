import { addEntry, isRelevant, newRecord } from '../ledger/parse.js';
import { contextOf } from '../ledger/cost.js';
import { tailText } from '../ledger/tail.js';
import { turnsOf } from './turns.js';

const ENOUGH = 3 * 1024 * 1024;

/** The turn that has just ended in a running session, from the end of its transcript only. */
export function lastTurn(path) {
  const record = newRecord();
  for (const line of tailText(path, ENOUGH).text.split('\n')) {
    if (!isRelevant(Buffer.from(line.slice(0, 60)))) continue;
    try { addEntry(record, JSON.parse(line)); } catch { /* the last line may still be being written */ }
  }
  const steps = (record.conversations.main?.steps ?? []).filter((step) => contextOf(step) > 0);
  return steps.length ? turnsOf(steps).at(-1) : null;
}
