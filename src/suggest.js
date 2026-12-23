import { join } from 'node:path';
import { readJson, writeAtomic } from './ledger/store.js';
import { dollars, tokens } from './words.js';

const statePath = (home, session) => join(home, 'sessions', `${String(session).replace(/[^\w-]/g, '')}.json`);
const AGAIN = 1.5; // speak again only when the context has grown by this factor

/** Whether this session has not heard the suggestion yet at about this size; remembers it if so. */
export function firstTime(home, session, context) {
  const path = statePath(home, session);
  const old = readJson(path)?.suggestedAt ?? 0;
  if (old && context < old * AGAIN && context > old * 0.5) return false;
  writeAtomic(path, JSON.stringify({ suggestedAt: context }));
  return true;
}

export const changeText = ({ context, decision: d }) => [
  `shiftbook: a good moment for a new session (${d.reason}).`,
  `Every request now resends ${tokens(context)} tokens, about ${dollars(d.nextRequest)}. A new session costs about ${dollars(d.change)} once, including reading up again,`,
  `and saves about ${dollars(d.perRequest)} per request, so it pays back after ~${d.breakEven}. Sessions of this size usually go on for ~${d.expected} more.`,
  'To change: /shiftbook:handover, then /clear. (List prices, estimate.)',
].join('\n');
