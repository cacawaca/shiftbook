import { priceOf } from '../ledger/prices.js';

/** Used until there are three earlier fresh starts to measure. */
export const ASSUMED = { relearn: { tokens: 20_000, requests: 8, output: 3_000, samples: 0 }, start: { tokens: 45_000, cached: 0 }, handover: 2_500 };

/**
 * Cost of going on compared with opening a new session from a hand-over, for the next `n` requests.
 * What the work itself adds is the same on both sides, so it is left out.
 */
export function compare({ model, context, cold = false, lifetime = '1h', fast = false }, { relearn, start } = {}, table) {
  const learned = relearn ?? ASSUMED.relearn;
  const fresh = start ?? ASSUMED.start;
  const price = priceOf(model, context, { table, fast });
  const write = lifetime === '5m' ? price.write5m : price.write1h;
  const opening = fresh.tokens + ASSUMED.handover;
  const settled = opening + learned.tokens;
  // Changing over: write the new start, then the requests that only look around.
  const change = fresh.cached * price.read + (opening - fresh.cached) * write + learned.tokens * write
    + learned.requests * (opening + learned.tokens / 2) * price.read + learned.output * price.output;
  const rebuild = cold ? context * (write - price.read) : 0;
  const perRequest = (context - settled) * price.read;
  const breakEven = perRequest <= 0 ? Infinity : Math.max(0, Math.ceil((change - rebuild) / perRequest));
  return { change, rebuild, perRequest, breakEven, settled, nextRequest: context * (cold ? write : price.read), saving: (n) => rebuild + n * perRequest - change };
}
