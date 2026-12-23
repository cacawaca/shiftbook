import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { OPTIONS as ORDER_OPTIONS } from './commands/order.js';

const HELP = `shiftbook: every AI coding session is a watch, not an endless conversation

Usage: shiftbook <command> [options]

  hello            start here: what shiftbook does, with numbers from your own history
  setup            read the history once and add the status line
  on, off [part]   switch a part on or off; without a name, list the parts

Cost
  now              context size, cost of the next request, cache state of the newest session here
  bill             where the money went, by class, content, model and cache losses
  light            what loads at every start of this project but was never used, and how to turn it off
  handover [text]  write a hand-over for the next session of this project; text = what to do next

Orders
  order new "title"   write a draft in .shiftbook/orders; or let Claude write it with /shiftbook:order <task>
  order accept [name] confirm it. Only in your own terminal, or typed in Claude Code
  order show | prove | close
  report           what each order cost and how many tries it took

Checks on shiftbook itself
  replay           what it would have done on your own history, and how often wrongly
  bell             how often the bell would have rung
  check-model      test the cost model on your own history
  uninstall        take back every change to settings and delete shiftbook's own folder

Options
  --days <n>         how far back to look (default 30)
  --project <dir>    project folder (default: here; for bill and replay: all projects)
  --session <file>   transcript to use, for now and handover
  --write            light, setup, uninstall: really change files (without it they only show the change)
  --undo             light: take back what light has written for this project
  --print            handover: print it and leave nothing for the next session
  --no-redact        handover: keep secrets and home paths
  --json             data instead of text
  --help, --version

Options for "order new"; all but --goal, --cost and --requests more than once
  --goal <text>   --change <paths>   --never-change <paths>   --never-run <command>   --never <text>
  --proof <command>   --ask <text>   --cost <dollars>   --requests <n>

All reading is local; nothing is sent anywhere. Dollars are list prices, not what a subscription charges.
Exit codes: 0 ok, 1 nothing found, not possible or not accepted, 2 wrong usage`;

const COMMANDS = {
  now: () => import('./commands/now.js'), bill: () => import('./commands/bill.js'), light: () => import('./commands/light.js'),
  handover: () => import('./commands/handover.js'), replay: () => import('./commands/replay.js'), 'check-model': () => import('./commands/checkmodel.js'),
  setup: () => import('./commands/setup.js'), uninstall: () => import('./commands/uninstall.js'), statusline: () => import('./commands/statusline.js'),
  order: () => import('./commands/order.js'), bell: () => import('./commands/bell.js'), report: () => import('./commands/report.js'), hello: () => import('./commands/hello.js'),
  on: () => import('./commands/switch.js'), off: () => import('./commands/switch.js'),
};

const OPTIONS = {
  ...ORDER_OPTIONS,
  days: { type: 'string', default: '30' }, project: { type: 'string' }, session: { type: 'string' }, write: { type: 'boolean', default: false },
  undo: { type: 'boolean', default: false }, print: { type: 'boolean', default: false }, 'no-redact': { type: 'boolean', default: false },
  json: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h', default: false }, version: { type: 'boolean', short: 'V', default: false },
};

const usage = (message) => { console.error(`${message}\nTry: shiftbook --help`); return 2; };

export async function main(argv) {
  let parsed;
  try { parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true }); } catch (error) { return usage(error.message); }
  const { values, positionals: [name, ...rest] } = parsed;
  if (values.version) { console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version); return 0; }
  if (values.help || !name) { (name || values.help ? console.log : console.error)(HELP); return values.help ? 0 : 2; }
  if (!Object.hasOwn(COMMANDS, name)) return usage(`Unknown command: ${name}`);
  const most = { handover: Infinity, order: Infinity, on: 1, off: 1 }[name] ?? 0;
  if (rest.length > most) return usage(`Unexpected argument: ${rest[most]}`);
  const days = Number(values.days);
  if (!(days > 0)) return usage('--days needs a positive number');
  try {
    return await (await COMMANDS[name]()).run({ ...values, days, text: rest.join(' '), args: rest, on: name === 'on' }) ?? 0;
  } catch (error) {
    console.error(`shiftbook ${name}: ${error.message}`);
    return 1;
  }
}
