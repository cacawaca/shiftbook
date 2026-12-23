import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** List prices in US dollars per million tokens. Subscription plans do not publish how they weigh these classes. */
export const PRICES = {
  checked: '2026-12-22',
  source: 'https://platform.claude.com/docs/en/about-claude/pricing',
  models: {
    // input, 5-minute cache write, 1-hour cache write, cache read, output
    'claude-fable-5-2': [8, 10, 16, 0.2, 40],
    'claude-mythos-5-2': [8, 10, 16, 0.2, 40],
    'claude-fable-5-1': [10, 12.5, 20, 0.25, 50],
    'claude-mythos-5-1': [10, 12.5, 20, 0.25, 50],
    'claude-fable-5': [10, 12.5, 20, 1, 50],
    'claude-mythos-5': [10, 12.5, 20, 1, 50],
    'claude-opus-5-6': [4, 5, 8, 0.2, 20],
    'claude-opus-5-5': [4, 5, 8, 0.2, 20],
    'claude-opus-5': [5, 6.25, 10, 0.5, 25],
    'claude-opus-4-8': [5, 6.25, 10, 0.5, 25],
    'claude-opus-4-7': [5, 6.25, 10, 0.5, 25],
    'claude-opus-4-6': [5, 6.25, 10, 0.5, 25],
    'claude-opus-4-5': [5, 6.25, 10, 0.5, 25],
    'claude-opus-4-1': [15, 18.75, 30, 1.5, 75],
    'claude-opus-4': [15, 18.75, 30, 1.5, 75],
    'claude-sonnet-5-6': [2, 2.5, 4, 0.1, 10],
    'claude-sonnet-5-5': [2, 2.5, 4, 0.1, 10],
    'claude-sonnet-5': [2, 2.5, 4, 0.2, 10],
    'claude-sonnet-4-6': [3, 3.75, 6, 0.3, 15],
    'claude-sonnet-4-5': [3, 3.75, 6, 0.3, 15],
    'claude-sonnet-4': [3, 3.75, 6, 0.3, 15],
    'claude-haiku-5-5': [0.1, 0.125, 0.2, 0.01, 0.5],
    'claude-haiku-4-5': [1, 1.25, 2, 0.1, 5],
  },
  // Prompts above `over` tokens pay `times` the price.
  long: { 'claude-haiku-5-5': { over: 100_000, times: 5 } },
  // Fast mode, as a multiple of the normal price; cache multipliers apply on top.
  fast: 2,
};

const FAMILY_DEFAULT = { opus: 'claude-opus-5-6', sonnet: 'claude-sonnet-5-6', haiku: 'claude-haiku-5-5', fable: 'claude-fable-5-2', mythos: 'claude-mythos-5-2' };

/** claude-opus-4-5-20251101[1m] and us.anthropic.claude-opus-4-5-v1:0 both mean claude-opus-4-5 */
export const modelKey = (id = '') => /claude-[a-z]+-\d+(?:-\d{1,2}(?!\d))?/.exec(String(id))?.[0] ?? String(id);

/**
 * Prices per token for one request.
 * @returns {{ input: number, write5m: number, write1h: number, read: number, output: number, known: boolean }}
 */
export function priceOf(model, contextTokens = 0, { table = PRICES, fast = false } = {}) {
  const key = modelKey(model);
  const known = Object.hasOwn(table.models, key);
  const family = Object.keys(FAMILY_DEFAULT).find((name) => key.includes(name)) ?? 'opus';
  const row = table.models[known ? key : FAMILY_DEFAULT[family]] ?? PRICES.models[FAMILY_DEFAULT[family]];
  const long = table.long?.[key];
  const factor = (long && contextTokens > long.over ? long.times : 1) * (fast ? table.fast ?? 1 : 1) / 1e6;
  const [input, write5m, write1h, read, output] = row.map((dollars) => dollars * factor);
  return { input, write5m, write1h, read, output, known };
}

const isRow = (row) => Array.isArray(row) && row.length === 5 && row.every((n) => Number.isFinite(n) && n >= 0);

/** The built-in table with the user's `prices.json` on top: { "models": { "claude-x-1": [in, write5m, write1h, read, out] } } */
export function loadPrices(home) {
  let own;
  try { own = JSON.parse(readFileSync(join(home, 'prices.json'), 'utf8').replace(/^\uFEFF/, '')); } catch (error) {
    if (error.code === 'ENOENT') return PRICES;
    throw new Error(`prices.json cannot be read: ${error.message}`);
  }
  const bad = Object.entries(own.models ?? {}).find(([, row]) => !isRow(row));
  if (bad) throw new Error(`prices.json: "${bad[0]}" needs five numbers: input, 5-minute write, 1-hour write, cache read, output (dollars per million tokens)`);
  return { ...PRICES, ...own, models: { ...PRICES.models, ...own.models }, custom: true };
}
