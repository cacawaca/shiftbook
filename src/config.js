import { join } from 'node:path';
import { homeDir, readJson, writeAtomic } from './ledger/store.js';

/** Every part that acts by itself. Each can be switched off: `shiftbook off <name>`. */
export const SWITCHES = {
  guard: 'tells subagents how long their prompt cache lasts, and shortens waits that would outlive it',
  messages: 'says when a new session pays, and what returning to an old one costs',
  order: 'gives an open order to new sessions, refuses edits and commands outside its limits, watches its budget',
  repeat: 'asks for three lines (will do, will not do, proof) before the first edit under an order',
  bell: 'tells the agent to stop and ask when it goes round in circles',
  accept: 'runs the proof of an open order when the work ends, and sends a false "done" back once',
  retry: 'compares going on with a fresh session at higher effort when a proof fails again',
};

const DEFAULTS = Object.fromEntries(Object.keys(SWITCHES).map((name) => [name, true]));
const pathOf = (home) => join(home, 'config.json');

export const loadConfig = (home = homeDir()) => ({ ...DEFAULTS, ...readJson(pathOf(home)) });
export const switchPart = (name, on, home = homeDir()) => writeAtomic(pathOf(home), `${JSON.stringify({ ...readJson(pathOf(home)), [name]: on }, null, 2)}\n`);
