import { contextOf, LIFETIME, lifetimeOf, requestCost } from './cost.js';
import { SIZES } from './content.js';
import { modelKey } from './prices.js';

const KINDS = Object.keys(SIZES);
const SYSTEM_CACHED = 15_000; // what usually stays cached when the conversation is rebuilt

/** Growth of the context between two requests, with the estimated sizes of what was added. */
function growths(talks) {
  const rows = [];
  for (const { steps } of talks) {
    for (let i = 1; i < steps.length; i++) {
      const [previous, step] = [steps[i - 1], steps[i]];
      const growth = contextOf(step) - contextOf(previous);
      if (step.compacted || step.copy || growth < -500) continue;
      const x = new Float64Array(KINDS.length);
      KINDS.forEach((kind, k) => { x[k] = step.add[kind] ?? 0; });
      x[0] = Math.max(0, previous.u[4] - previous.u[5]);
      x[1] = previous.u[5];
      rows.push({ x, growth });
    }
  }
  return rows;
}

const predict = (x, w) => x.reduce((sum, v, i) => sum + v * w[i], 0);

/** Non-negative least squares by coordinate descent, leaving out the 3% worst rows in each round. */
export function fitSizes(rows) {
  const n = KINDS.length;
  const w = Float64Array.from(KINDS, (kind) => SIZES[kind]);
  let kept = rows;
  for (let round = 0; round < 4; round++) {
    const a = Array.from({ length: n }, () => new Float64Array(n));
    const b = new Float64Array(n);
    for (const { x, growth } of kept) {
      for (let i = 0; i < n; i++) {
        if (!x[i]) continue;
        b[i] += x[i] * growth;
        for (let j = 0; j < n; j++) a[i][j] += x[i] * x[j];
      }
    }
    for (let pass = 0; pass < 300; pass++) {
      for (let i = 0; i < n; i++) {
        if (!a[i][i]) continue;
        let gradient = b[i];
        for (let j = 0; j < n; j++) if (j !== i) gradient -= a[i][j] * w[j];
        w[i] = Math.max(0, gradient / a[i][i]);
      }
    }
    const errors = rows.map((row) => ({ row, error: Math.abs(row.growth - predict(row.x, w)) })).sort((p, q) => p.error - q.error);
    kept = errors.slice(0, Math.max(1, Math.floor(errors.length * 0.97))).map((e) => e.row);
  }
  return w;
}

/** Answer tokens per estimated token. */
function outputRatio(talks) {
  let real = 0;
  let estimated = 0;
  for (const { steps } of talks) for (const s of steps) { real += Math.max(0, s.u[4] - s.u[5]); estimated += s.text + s.args; }
  return estimated ? real / estimated : 1;
}

/**
 * Predicts the bill of a conversation from its content and its clock alone. Given: the size of the first request,
 * the size right after a compaction, and the thinking tokens, which leave no text to measure.
 */
function predictBill({ steps }, w, ratio, table) {
  let actual = 0;
  let predicted = 0;
  let context = 0;
  let lifetime = null;
  steps.forEach((step, i) => {
    const cost = requestCost(step, table).total;
    lifetime = lifetimeOf(step) ?? lifetime ?? '5m';
    if (!i) { context = contextOf(step); if (!step.copy) { actual += cost; predicted += cost; } return; }
    const previous = steps[i - 1];
    const before = context;
    const x = KINDS.map((kind) => step.add[kind] ?? 0);
    x[0] = Math.max(0, previous.text + previous.args) * ratio;
    x[1] = previous.u[5];
    context = step.compacted ? contextOf(step) : context + predict(x, w);
    const cold = step.compacted || step.t - previous.t > LIFETIME[lifetime] || modelKey(step.model) !== modelKey(previous.model);
    const read = cold ? Math.min(SYSTEM_CACHED, context) : Math.min(before, context);
    const written = context - read;
    const output = step.u[5] + (step.text + step.args) * ratio;
    const u = lifetime === '1h' ? [0, 0, written, read, output, step.u[5]] : [0, written, 0, read, output, step.u[5]];
    if (step.copy) return;
    actual += cost;
    predicted += requestCost({ ...step, u }, table).total;
  });
  return { actual, predicted };
}

const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;

function holdOut(train, test, table) {
  if (!train.length || !test.length) return null;
  const w = fitSizes(growths(train));
  const ratio = outputRatio(train);
  const bills = test.filter((t) => t.steps.length >= 5).map((t) => predictBill(t, w, ratio, table));
  const actual = bills.reduce((a, b) => a + b.actual, 0);
  const predicted = bills.reduce((a, b) => a + b.predicted, 0);
  const errors = bills.filter((b) => b.actual > 0.01).map((b) => Math.abs(b.predicted / b.actual - 1)).sort((a, b) => a - b);
  if (!errors.length) return null;
  return { conversations: bills.length, actual, predicted, totalError: predicted / actual - 1, medianError: quantile(errors, 0.5), p90Error: quantile(errors, 0.9) };
}

/** Fits the size model on one half of the history and predicts the other half. */
export function checkModel(talks, table) {
  const order = [...new Set(talks.map((t) => t.session))].sort(); // ids are random, so this is a fixed shuffle
  const half = new Map(order.map((id, i) => [id, i % 2]));
  const w = fitSizes(growths(talks));
  return {
    requests: talks.reduce((n, t) => n + t.steps.filter((s) => !s.copy).length, 0), sessions: order.length,
    byConversation: holdOut(talks.filter((_, i) => i % 2 === 0), talks.filter((_, i) => i % 2 === 1), table),
    bySession: [0, 1].map((side) => holdOut(talks.filter((t) => half.get(t.session) === side), talks.filter((t) => half.get(t.session) !== side), table)),
    sizes: Object.fromEntries(KINDS.map((kind, i) => [kind, { fitted: w[i], builtIn: SIZES[kind] }])),
  };
}
