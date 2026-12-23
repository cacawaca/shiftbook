import { readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { hash, homeDir, readJson, writeAtomic } from '../orders/files.js';
import { newState } from './listen.js';

const KEEP_DAYS = 7;

/** One small file per conversation: a subagent counts for itself. It holds counters and hashes, no text. */
export const conversationOf = ({ session_id: session = '', agent_id: agent = '' }) => hash(`${session}/${agent}`);
const pathOf = (input, home) => join(home, 'bell', `${conversationOf(input)}.json`);

export const loadState = (input, home = homeDir()) => ({ ...newState(), ...readJson(pathOf(input, home)) });
export const saveState = (input, state, home = homeDir()) => writeAtomic(pathOf(input, home), JSON.stringify(state));

export function forgetOld(home = homeDir(), now = Date.now()) {
  let names = [];
  try { names = readdirSync(join(home, 'bell')); } catch { return; }
  for (const name of names) {
    const path = join(home, 'bell', name);
    try { if (statSync(path).mtimeMs < now - KEEP_DAYS * 864e5) rmSync(path); } catch { /* another session was faster */ }
  }
}
