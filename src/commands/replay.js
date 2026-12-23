import { configDir } from '../ledger/index.js';
import { readSetup } from '../light/setup.js';
import { replay } from '../replay.js';
import { dollars, percent, plural } from '../words.js';
import { stateFile } from './paths.js';
import { load } from './shared.js';

export async function run(options) {
  const { talks, table } = await load(options);
  const setupOf = (talk) => readSetup({ project: talk.cwd ?? '.', configDir: configDir(), stateFile: stateFile() });
  const result = replay(talks, table, setupOf);
  if (options.json) { console.log(JSON.stringify(result, null, 2)); return 0; }
  const { total, guard, light, change } = result;
  const of = (amount) => `${dollars(amount)} (${percent(amount, total)} of ${dollars(total)})`;
  console.log([
    `What shiftbook would have done in the last ${options.days} days, at list price. Estimates: nobody can replay what you would have typed.`,
    '', 'Cache guard',
    `  ${plural(guard.fired, 'long wait')} concerned, ${guard.needed} of them really outlived the cache. Saved ${of(guard.saved)}, lost ${dollars(guard.lost)} on extra looks.`,
    ...(guard.saved > 1 ? [`  One session makes up ${percent(guard.topSession, guard.saved)} of that.`] : []),
    '', 'Light start (proposed from the first 60% of the starts of a project, judged by the rest)',
    light.proposed ? `  ${plural(light.proposed, 'proposal')} in ${plural(light.projects, 'project')}, ${light.wrong} wrong because the thing was used later. Saved ${of(light.saved)}.` : '  Not enough history in any project.',
    '', 'Watch change',
    `  Spoke ${plural(change.spoke, 'time')} after ${change.turns} turns, in ${plural(change.sessions, 'session')}. ${change.paid} paid back, ${change.spoke - change.paid - change.ended} did not, ${change.ended} came when the session was over anyway.`,
    `  Saved ${of(change.saved)}, lost ${dollars(change.lost)}.`,
  ].join('\n'));
  return 0;
}
