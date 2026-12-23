import { dirname, basename } from 'node:path';
import { conversations, readTranscript } from '../ledger/index.js';
import { fromSteps, measure } from '../meter.js';
import { dollars, minutes, tokens } from '../words.js';
import { newestSession } from './shared.js';

export async function run(options) {
  const file = newestSession(options);
  const talk = conversations([await readTranscript(file)]).find((t) => !t.agent);
  if (!talk) throw new Error('this session has no requests yet');
  const m = measure(fromSteps(talk.steps, file.folder ?? basename(dirname(file.path))));
  if (options.json) { console.log(JSON.stringify(m, null, 2)); return 0; }
  const { change: c } = m;
  const out = [
    `Context: ${tokens(m.context)} tokens. All of it is sent again with every request.`,
    m.cold ? `Cache: expired. The next request writes it again: ${dollars(c.nextRequest)}.` : `Cache: warm for ${minutes(m.left)} more (${m.lifetime} lifetime). The next request costs ${dollars(c.nextRequest)} before it does anything.`,
  ];
  if (c.perRequest <= 0) out.push('A new session would not be smaller, so there is nothing to gain.');
  else {
    out.push(`A new session from a hand-over: ${dollars(c.change)} once, then ${dollars(c.perRequest)} less per request. Pays back ${c.breakEven ? `after ~${c.breakEven} requests` : 'at once'}.`);
    if (c.expected !== undefined) out.push(`Your sessions of this size usually go on for ~${c.expected} requests.`);
    if (c.suggest) out.push('If the task is finished, change now: /shiftbook:handover, then /clear.');
  }
  if (!m.learned) out.push('Based on assumptions until `shiftbook setup --write` has read your history.');
  console.log(out.join('\n'));
  return 0;
}
