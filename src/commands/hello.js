import { loadConfig } from '../config.js';
import { bill, configDir, homeDir } from '../ledger/index.js';
import { readSetup } from '../light/setup.js';
import { replay } from '../replay.js';
import { dollars, percent, plural } from '../words.js';
import { countRings } from './bell.js';
import { stateFile } from './paths.js';
import { load } from './shared.js';

const BELL_BYTES = 300e6; // a few seconds; `shiftbook bell` reads everything

/** The first minute: where the money went, and for each part what it does, what it would have meant here, what it changes. */
export async function run({ days, json }) {
  const config = loadConfig(homeDir());
  let own = null;
  try { own = await numbers(days); } catch (error) { if (json) throw error; console.log(`No numbers of your own yet: ${error.message}.\n`); }
  if (json) { console.log(JSON.stringify({ days, on: config, ...own }, null, 2)); return 0; }
  const parts = describe(own);
  console.log([
    ...(own ? [
      `Your last ${days} days with Claude Code: ${dollars(own.total)} at list price, in ${plural(own.sessions, 'session')}.`,
      `${percent(own.sent, own.total)} of it paid for sending the conversation to the model, request after request; the rest for what the model wrote. shiftbook works on the first part.`, '',
    ] : ['Every request sends the whole conversation again. In long sessions that costs more than the answers do, and shiftbook works on it.', '']),
    'What it does. The amounts are what it would have saved in your own history: estimates, not a promise.', '',
    ...parts.flatMap(({ name, what, here, changes, on }) => [`${name}${on && !config[on] ? ' (off)' : ''}`, `  ${what}`, ...(here ? [`  Here: ${here}`] : []), `  Changes: ${changes}`]),
    '',
    'Small tasks stay as they are: without an order, nothing is refused and no proof is run.',
    'Next: shiftbook setup --write   reads your history once, so that the advice fits you, and adds the status line',
    '      /shiftbook:order <task>   in Claude Code, for your next task of three files or more',
    '      shiftbook off <part>      parts: ' + Object.keys(config).filter((k) => typeof config[k] === 'boolean').join(', '),
    'Every hook, what it reads and what it may refuse: docs/what-it-does.md',
  ].join('\n'));
  return 0;
}

async function numbers(days) {
  const { talks, table } = await load({ days });
  const { total, sessions, classes } = bill(talks, table);
  const setupOf = (talk) => readSetup({ project: talk.cwd ?? '.', configDir: configDir(), stateFile: stateFile() });
  const { guard, light, change } = replay(talks, table, setupOf);
  const sent = ['read', 'write5m', 'write1h', 'input'].reduce((sum, key) => sum + (classes[key] ?? 0), 0);
  return { total, sessions, sent, guard, light, change, bell: await countRings({ days, most: BELL_BYTES }) };
}

function describe(own) {
  const net = ({ saved, lost = 0 }) => `${dollars(Math.max(0, saved - lost))} (${percent(Math.max(0, saved - lost), own.total)})`;
  const { guard, light, change, bell } = own ?? {};
  // One unusual session must not set the expectation, so it is named apart from the rest.
  const waits = ({ saved, lost, topSession }) => (topSession > (saved - lost) * 0.3
    ? `${net({ saved: saved - topSession, lost })}, and ${dollars(topSession)} more in one unusual session` : net({ saved, lost }));
  return [
    { name: 'Shorter waits', on: 'guard', what: 'Tells subagents how long their cache lasts, so that a long wait does not make them pay for everything again.', here: own && `${plural(guard.needed, 'wait')} outlived the cache; ${waits(guard)}.`, changes: 'the time limit of a command that only waits.' },
    { name: 'New session in time', on: 'messages', what: 'Says when a finished task makes a fresh session cheaper. /shiftbook:handover carries over what matters.', here: own && `it would have spoken ${plural(change.spoke, 'time')}, ${change.paid} of them paid back; ${net(change)}.`, changes: 'nothing; you decide.' },
    { name: 'Light start', what: 'Finds skills, plugins and servers that load every time but are never used in a project.', here: own && (light.proposed ? `${plural(light.proposed, 'proposal')} in ${plural(light.projects, 'project')}, ${light.wrong} of them wrong; ${net(light)}.` : 'not enough history in any project yet.'), changes: 'project settings, only with `shiftbook light --write`; --undo takes it back.' },
    { name: 'Orders', on: 'order', what: 'For larger tasks: goal, limits and proof of done on one page, confirmed by you.', changes: 'edits and commands outside the limits you set are refused.' },
    { name: 'Acceptance', on: 'accept', what: 'When Claude says "done", shiftbook runs the proof from the order itself. A false "done" goes back once.', changes: 'runs the commands you confirmed, without asking again.' },
    { name: 'Bell', on: 'bell', what: 'Tells Claude to stop and ask when it goes round in circles. A safety net, not a saving.', here: own && `${plural(bell.total, 'ring')} in ${bell.partly ? 'your newest ' : ''}${plural(bell.sessions, 'conversation')}.`, changes: 'adds a few lines for Claude, stops nothing.' },
  ];
}
