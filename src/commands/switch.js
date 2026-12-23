import { join } from 'node:path';
import { loadConfig, SWITCHES, switchPart } from '../config.js';
import { homeDir } from '../ledger/index.js';

/** shiftbook on|off [part]. Without a part it lists them all. */
export function run({ on, args: [name], json }) {
  if (name && !Object.hasOwn(SWITCHES, name)) { console.error(`There is no part "${name}". Parts: ${Object.keys(SWITCHES).join(', ')}`); return 2; }
  const home = homeDir();
  if (name) switchPart(name, on, home);
  const config = loadConfig(home);
  if (json) { console.log(JSON.stringify(Object.fromEntries(Object.keys(SWITCHES).map((n) => [n, Boolean(config[n])])), null, 2)); return 0; }
  if (name) console.log(`${name} is ${on ? 'on' : 'off'}, from the next hook on (kept in ${join(home, 'config.json')}).`);
  else console.log(Object.entries(SWITCHES).map(([n, what]) => `  ${config[n] ? 'on ' : 'off'}  ${n.padEnd(9)} ${what}`).join('\n'));
  return 0;
}
