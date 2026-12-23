import { bill } from '../ledger/index.js';
import { dollars, percent } from '../words.js';
import { load, table } from './shared.js';

const CLASSES = {
  read: 'reading the cached conversation again', write5m: 'writing the cache, 5 minutes', write1h: 'writing the cache, 1 hour', input: 'input without cache',
  thinking: 'thinking', calls: 'tool calls written by the model', text: 'visible answers',
};
const MISSES = { expired: 'cache expired during a pause', model: 'model was switched', other: 'something else changed' };

const ranked = (values) => Object.entries(values).sort((a, b) => b[1] - a[1]);
const rows = (values, total, names = {}) => table(ranked(values).filter(([, v]) => v / total >= 0.001).map(([key, v]) => [names[key] ?? key, dollars(v), percent(v, total)]));

export async function run(options) {
  const { talks, table: prices } = await load(options);
  const result = bill(talks, prices);
  if (options.json) { console.log(JSON.stringify({ days: options.days, prices: { checked: prices.checked, source: prices.source }, ...result }, null, 2)); return 0; }
  const { total } = result;
  const lost = Object.values(result.misses).reduce((a, b) => a + b, 0);
  console.log([
    `Last ${options.days} days: ${dollars(total)} at list price, ${result.requests} requests in ${result.sessions} sessions.`,
    `Subagents made ${percent(result.agents, total)} of it, the most expensive tenth of the sessions ${percent(result.topTenth, total)}.`,
    '', 'What was paid for', rows(result.classes, total, CLASSES),
    '', 'What the resent context consisted of (estimate; answers and thinking when written are not in it)', rows(result.content, total),
    '', `Rebuilding a cache that was already paid for: ${percent(lost, total)}`, ...(lost ? [rows(result.misses, total, MISSES)] : []),
    '', 'Models', rows(result.models, total),
    '', `Prices of ${prices.checked}${prices.custom ? ' with your prices.json' : ''}. Plans do not publish how they weigh these classes, so a share here is not a share of your limit.`,
    ...(result.unknownModels.length ? [`No price known for ${result.unknownModels.join(', ')}: counted like the nearest model.`] : []),
  ].join('\n'));
  return 0;
}
