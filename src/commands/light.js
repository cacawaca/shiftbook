import { join, resolve } from 'node:path';
import { change, undo } from '../changes.js';
import { configDir, homeDir } from '../ledger/index.js';
import { ENOUGH, mergeChanges, propose } from '../light/propose.js';
import { readSetup } from '../light/setup.js';
import { startUsage } from '../light/usage.js';
import { dollars, percent, plural, tokens } from '../words.js';
import { stateFile } from './paths.js';
import { load, table } from './shared.js';

export async function run(options) {
  const project = resolve(options.project ?? '.');
  const target = join(project, '.claude', 'settings.local.json');
  if (options.undo) return takeBack(target, options);
  const { talks, table: prices, home } = await load({ ...options, project });
  const usage = startUsage(talks, prices);
  const { rows, enough } = propose(usage, readSetup({ project, configDir: configDir(), stateFile: stateFile() }));
  const proposed = rows.filter((r) => r.proposed);
  const wanted = mergeChanges(proposed);
  if (options.json) { console.log(JSON.stringify({ starts: usage.starts, days: usage.days, startTokens: Math.round(usage.startTokens / usage.starts), rows, settings: wanted, file: target }, null, 2)); return 0; }

  console.log(`${plural(usage.starts, 'conversation')} on ${plural(usage.days, 'day')} (subagents included) started with ~${tokens(usage.startTokens / usage.starts)} tokens each.\nThose starts cost ${dollars(usage.dollars)} at list price, because every request sends them again.\n`);
  const shown = [...proposed, ...rows.filter((r) => !r.proposed)].slice(0, Math.max(20, proposed.length));
  console.log(table([['loaded', 'tokens', 'starts', 'used', 'cost', ''], ...shown.map((r) => [`${r.kind} ${r.name}`, Math.round(r.perStart), r.starts, r.uses, dollars(r.dollars), r.proposed ? 'turn off' : ''])]));
  if (rows.length > shown.length) console.log(`  and ${rows.length - shown.length} more (--json shows all)`);
  const kept = rows.filter((r) => !r.uses && r.keep && r.perStart >= 150);
  if (kept.length) console.log(`\nNever used here, but left alone:\n${kept.slice(0, 8).map((r) => `  ${r.kind} ${r.name}: ${r.keep}`).join('\n')}`);
  if (!enough) { console.log(`\nNo proposal yet: that needs ${ENOUGH.starts} conversations on ${ENOUGH.days} different days, so that "never used" means something.`); return 0; }
  if (!proposed.length) { console.log('\nNothing to turn off.'); return 0; }

  const saved = proposed.reduce((a, r) => a + r.dollars, 0);
  console.log(`\nTurning off ${plural(proposed.length, 'item')} would have saved about ${dollars(saved)} of ${dollars(usage.dollars)} (${percent(saved, usage.dollars)}).${usage.skillsCut ? '\nThe skill list was cut to its size limit, so removing skills may only make room for others: the real saving is smaller.' : ''}`);
  console.log(`\n${options.write ? 'Written to' : 'This would go to'} ${target} (this project, only for you):\n${JSON.stringify(wanted, null, 2)}`);
  if (!options.write) { console.log('\nNothing was changed. Add --write to do it; --undo takes it back.'); return 0; }
  const { changed, backup } = change({ path: target, change: wanted, home, label: 'light' });
  console.log(changed ? `\nDone${backup ? `; the old file is kept as ${backup}` : ''}. It applies to new sessions. Take it back with: shiftbook light --undo` : '\nThese settings were already there.');
  return 0;
}

function takeBack(target, options) {
  const undone = undo({ home: homeDir(), match: (entry) => entry.label === 'light' && entry.path === target });
  if (options.json) console.log(JSON.stringify({ undone: undone.length }));
  else console.log(undone.length ? `Took back ${plural(undone.length, 'change')} in ${target}. Your own edits stayed.` : `shiftbook has not changed ${target}.`);
  return undone.length ? 0 : 1;
}
