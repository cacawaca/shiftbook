import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { undo } from '../changes.js';
import { homeDir, readJson } from '../ledger/index.js';
import { plural } from '../words.js';

const OWN = ['ledger', 'sessions', 'handover', 'learned.json', 'where.json', 'statusline.mjs', 'changes.json', 'config.json', 'prices.json', 'orders', 'bell'];

export async function run(options) {
  const home = homeDir();
  const log = readJson(join(home, 'changes.json')) ?? [];
  if (!existsSync(home)) { console.log(`Nothing to remove: ${home} does not exist.`); return 0; }
  const files = [...new Set(log.map((entry) => entry.path))];
  if (!options.write) {
    console.log([`shiftbook uninstall --write would do this:`, ...files.map((f) => `  take back its changes in ${f}`), `  delete what shiftbook stored in ${home}, except the copies of your settings in backups`, '', 'Nothing was changed.'].join('\n'));
    return 0;
  }
  const undone = undo({ home, match: () => true });
  for (const name of OWN) rmSync(join(home, name), { recursive: true, force: true });
  console.log(`Took back ${plural(undone.length, 'change')} to settings and deleted the stored data. Copies of your old settings: ${join(home, 'backups')}\nTo remove the plugin as well: claude plugin uninstall shiftbook`);
  return 0;
}
