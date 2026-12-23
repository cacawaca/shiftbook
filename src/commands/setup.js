import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { change } from '../changes.js';
import { homeDir, writeAtomic } from '../ledger/index.js';
import { readSettings } from '../settings.js';
import { saveLearned } from '../watch/learned.js';
import { plural, tokens } from '../words.js';
import { userSettings } from './paths.js';
import { load } from './shared.js';

const slashes = (path) => path.replace(/\\/g, '/');

// The program moves when a plugin is updated, so the settings point to this small file, and it finds the program.
const LAUNCHER = `import { readFileSync } from 'node:fs';
try {
  const { cli } = JSON.parse(readFileSync(new URL('./where.json', import.meta.url), 'utf8'));
  process.exitCode = await (await import(cli)).main(['statusline']);
} catch { /* shiftbook was removed: show nothing */ }
`;

export const cliUrl = () => new URL('../cli.js', import.meta.url).href;

export async function run(options) {
  const home = homeDir();
  const launcher = join(home, 'statusline.mjs');
  const wanted = { statusLine: { type: 'command', command: `node "${slashes(launcher)}"` } };
  const settings = userSettings();
  const current = readSettings(settings).statusLine;
  const taken = current && !String(current.command).includes('shiftbook');
  if (!options.write) {
    console.log([
      'shiftbook setup --write would do this:', `  1. read your Claude Code history of the last ${options.days} days, about a minute per 4 GB the first time`,
      `  2. keep sizes, counts, names of tools and skills, and hashes of file paths in ${home}; no message text`,
      taken ? `  3. leave your status line alone. To show the numbers in it, add the output of: node "${slashes(launcher)}"` : `  3. add this to ${settings}, after copying the file:\n${JSON.stringify(wanted, null, 2).replace(/^/gm, '     ')}`,
      '', 'Nothing was changed.',
    ].join('\n'));
    return 0;
  }
  let learned = null;
  try { learned = saveLearned((await load({ days: options.days })).talks, home); } catch (error) { console.log(`No history yet: ${error.message}. shiftbook stays quiet until there is some.`); }
  if (learned) console.log(`History read. ${learned.relearn ? `A new session here usually reads ~${tokens(learned.relearn.tokens)} tokens in ${plural(learned.relearn.requests, 'request')} before it starts working (${learned.relearn.samples} earlier starts).` : 'Too few earlier starts to measure relearning, so an assumption is used.'}`);
  writeAtomic(launcher, LAUNCHER);
  writeAtomic(join(home, 'where.json'), JSON.stringify({ cli: cliUrl() }));
  if (/[\\/]_npx[\\/]/.test(fileURLToPath(import.meta.url))) console.log('Started through npx, whose folder can disappear. The status line keeps working if you also install the plugin.');
  if (taken) { console.log(`You already have a status line, so it was left alone. To add the numbers to it, call: node "${slashes(launcher)}"`); return 0; }
  const { changed, backup } = change({ path: resolve(settings), change: wanted, home, label: 'statusline' });
  console.log(changed ? `Status line added to ${settings}${backup ? `; the old file is kept as ${backup}` : ''}.` : 'The status line was already set.');
  return existsSync(launcher) ? 0 : 1;
}
