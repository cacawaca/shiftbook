import { checkModel } from '../ledger/index.js';
import { load } from './shared.js';

const signed = (x) => `${x >= 0 ? '+' : ''}${(100 * x).toFixed(1)}%`;
const line = (name, r) => (r ? `  ${name}: total ${signed(r.totalError)}, half of the conversations within ${(100 * r.medianError).toFixed(1)}%, nine of ten within ${(100 * r.p90Error).toFixed(1)}% (${r.conversations} conversations)` : `  ${name}: not enough history`);

export async function run(options) {
  const { talks, table } = await load(options);
  const result = checkModel(talks, table);
  if (options.json) { console.log(JSON.stringify(result, null, 2)); return 0; }
  console.log([
    `Fitted on one half of ${result.requests} requests, then asked to predict the bill of the other half:`,
    line('other conversations', result.byConversation), line('other sessions, first half', result.bySession[0]), line('other sessions, second half', result.bySession[1]),
    '', 'The prediction knows the prices, the clock, the size of the first request, the size after a compaction and the thinking tokens.',
    'Everything else comes from the length of the texts. So this tests the bookkeeping, not what you or the model would have done differently.',
  ].join('\n'));
  return result.byConversation ? 0 : 1;
}
