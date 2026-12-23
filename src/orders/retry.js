import { dirname, basename } from 'node:path';
import { contextOf, lifetimeOf } from '../ledger/cost.js';
import { loadPrices } from '../ledger/prices.js';
import { lastRequests } from '../ledger/tail.js';
import { ASSUMED, compare } from '../watch/breakeven.js';
import { loadLearned } from '../watch/learned.js';
import { homeDir } from './files.js';

const NEXT = { low: 'medium', medium: 'high', high: 'xhigh' };

/**
 * Going on in this conversation against a fresh session at the next effort, or null if the numbers are not known.
 * Only what is certain is compared: opening a session, reading up again, and resending the context.
 */
export function secondTry(input, { home = homeDir(), request = lastRequests(input.transcript_path, { enough: (found) => found.some(lifetimeOf) }) } = {}) {
  const [last] = request;
  if (!last) return null;
  const learned = loadLearned(basename(dirname(input.transcript_path)), home) ?? {};
  const context = contextOf(last) + last.u[4];
  const c = compare({ model: last.model, context, lifetime: request.map(lifetimeOf).find(Boolean) ?? '1h' }, learned, loadPrices(home));
  const effort = NEXT[input.effort?.level] ?? null;
  return {
    context, effort, here: c.nextRequest, fresh: c.change, freshRequest: Math.max(0, c.nextRequest - c.perRequest), breakEven: c.breakEven,
    assumed: !learned.relearn, relearn: (learned.relearn ?? ASSUMED.relearn).requests,
  };
}
