import { modelKey, priceOf } from './prices.js';

export const LIFETIME = { '5m': 300_000, '1h': 3_600_000 };

/** Usage is stored as [input, write5m, write1h, read, output, thinking]. */
export const contextOf = ({ u }) => u[0] + u[1] + u[2] + u[3];

/** Dollars at list price for one request, by class. `thinking` is part of `output`. */
export function requestCost(step, table) {
  const [input, write5m, write1h, read, output, thinking] = step.u;
  const price = priceOf(step.model, contextOf(step), { table, fast: step.fast });
  const visible = Math.max(0, output - thinking);
  const parts = {
    input: input * price.input, write5m: write5m * price.write5m, write1h: write1h * price.write1h, read: read * price.read,
    thinking: thinking * price.output, ...splitVisible(step, visible * price.output),
  };
  return { parts, total: Object.values(parts).reduce((a, b) => a + b, 0), price };
}

function splitVisible(step, dollars) {
  const size = step.text + step.args || 1;
  const text = step.args ? step.text / size : 1;
  return { text: dollars * text, calls: dollars * (1 - text) };
}

/** Which cache lifetime a request used, or null if it wrote nothing. */
export const lifetimeOf = ({ u }) => (u[2] > u[1] ? '1h' : u[1] ? '5m' : null);

/** The lifetime a conversation really had last, learned from what was billed. */
export function lastLifetime(steps) {
  for (let i = steps.length - 1; i >= 0; i--) {
    const lifetime = lifetimeOf(steps[i]);
    if (lifetime) return lifetime;
  }
  return null;
}

const MISS_TOKENS = 3000;
/**
 * Tokens that the cache held before but that had to be written again.
 * @returns {null | { tokens: number, dollars: number, cause: 'expired'|'model'|'other', idle: number, lifetime: string }}
 */
export function cacheMiss(previous, step, table, lifetime = lifetimeOf(previous)) {
  if (!previous || step.compacted) return null;
  const tokens = Math.min(contextOf(previous), contextOf(step)) - step.u[3];
  if (tokens <= MISS_TOKENS) return null;
  const { price } = requestCost(step, table);
  const write = step.u[2] > step.u[1] ? price.write1h : price.write5m;
  const idle = step.t - previous.t;
  const cause = modelKey(previous.model) !== modelKey(step.model) ? 'model' : lifetime && idle > LIFETIME[lifetime] ? 'expired' : 'other';
  return { tokens, dollars: tokens * (write - price.read), cause, idle, lifetime };
}
