import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runParts } from '../src/hooks.js';
import { secondTry } from '../src/orders/retry.js';
import { closeOrder, findOrder, saveOrder } from '../src/orders/store.js';
import { allOrders, tally, totals } from '../src/orders/tally.js';
import { freshTry } from '../src/orders/words.js';
import { CHECK, project } from './support/project.js';
import { Transcript } from './support/transcript.js';

const step = (id, t, more) => ({ id, t, model: 'claude-opus-5-6', u: [0, 0, 100_000, 0, 1000, 0], text: 1, args: 0, ...more }); // $0.82
const record = (more) => ({ order: { title: 'X' }, confirmed: { at: 100 }, used: [{ session: 's' }], history: [], ...more });

test('an order costs what its sessions spent until the last accepted proof', () => {
  const talks = [
    { session: 's', steps: [step('a', 50), step('b', 150), step('c', 250), step('d', 900)] },
    { session: 's', agent: true, steps: [step('e', 160), step('b', 170, { copy: true })] },
    { session: 'other', steps: [step('f', 160)] },
  ];
  const history = [{ at: 120, verdict: 'unprovable' }, { at: 200, verdict: 'failed' }, { at: 300, verdict: 'accepted' }];
  const row = tally(record({ history }), talks);
  assert.deepEqual([row.accepted, row.tries, row.requests, row.to], [true, 2, 3, 300]);
  assert.ok(Math.abs(row.cost - 3 * 0.82) < 1e-9);
  assert.equal(tally(record({ closed: 1000 }), talks).requests, 4);
  assert.equal(tally(record({ used: [] }), talks).cost, null);
});

test('totals wait for enough orders and count what was given up', () => {
  const row = (more) => ({ accepted: true, open: false, tries: 1, cost: 2, ...more });
  const few = totals([row(), row(), row({ accepted: false, cost: 9 })]);
  assert.deepEqual([few.enough, few.costPerAccepted, few.redoRate, few.accepted], [false, null, null, 2]);
  const five = [row(), row(), row(), row({ tries: 3 }), row(), row({ accepted: false, cost: 5 }), row({ accepted: false, open: true, cost: 99 })];
  assert.deepEqual([totals(five).costPerAccepted, totals(five).redoRate, totals(five).open], [3, 0.2, 1]);
  assert.equal(totals([...five, row({ cost: null })]).costPerAccepted, null, 'an unknown cost is not zero');
});

test('closing keeps the sessions of an order, and the report shows it', (t) => {
  const p = project(t, { 'a.txt': '' });
  const found = p.order();
  const path = new Transcript({ session: 's', cwd: p.root, start: Date.now() }).user('go').answer().save(join(p.base, 'projects'), 'f');
  p.hook('PostToolBatch', { tool_calls: [], transcript_path: path });
  closeOrder(findOrder(p.root, p.home));
  const [kept] = allOrders(p.home);
  assert.deepEqual([kept.id, kept.used[0].session, kept.used[0].folder, kept.used[0].requests], [found.record.id, 's', 'f', 1]);
  const env = { CLAUDE_CONFIG_DIR: p.base };
  assert.match(p.cli(['report'], env).stdout, /Work +closed, not accepted[\s\S]*Not enough orders yet/);
  assert.doesNotMatch(p.cli(['report'], env).stdout, /NaN|undefined|saved/);
  assert.equal(JSON.parse(p.cli(['report', '--json'], env).stdout).finished, 1);
  assert.match(p.cli(['report'], { ...env, SHIFTBOOK_HOME: join(p.base, 'none') }).stdout, /No orders/);
});

test('the second try compares prices and prints a command, one effort higher', (t) => {
  const p = project(t);
  const at = (context, effort) => secondTry({ transcript_path: '/p/f/s.jsonl', effort: { level: effort } }, { home: p.home, request: [{ id: 'a', t: 1, model: 'claude-opus-5-6', u: [0, 0, 1000, context, 0, 0] }] });
  const big = at(400_000, 'medium');
  assert.ok(Math.abs(big.here - 401_000 * 0.2e-6) < 1e-9);
  assert.ok(big.freshRequest < big.here && big.breakEven > 0 && big.fresh > 0.3);
  assert.match(freshTry(big), /cheaper after ~\d+ requests[\s\S]*claude --effort high "/);
  assert.match(freshTry(at(20_000, 'medium')), /not cheaper/);
  assert.doesNotMatch(freshTry(at(400_000, 'max')), /--effort/);
  assert.equal(secondTry({ transcript_path: '/p/f/s.jsonl' }, { home: p.home, request: [] }), null);
});

test('it is offered only when the proof fails again, and never starts anything', (t) => {
  const p = project(t, { 'check.mjs': CHECK, 'src.txt': 'wrong' });
  p.order();
  const path = new Transcript({ session: 's', cwd: p.root }).user('go').answer().save(p.base, 'f');
  const work = () => p.hook('PostToolBatch', { transcript_path: path, tool_calls: [{ tool_name: 'Edit', tool_input: {}, tool_response: 'ok' }] });
  const stop = (message = 'Done.') => p.hook('Stop', { transcript_path: path, last_assistant_message: message, effort: { level: 'high' } });
  work();
  assert.doesNotMatch(stop().systemMessage, /fresh session/);
  work();
  const again = stop();
  assert.match(again.systemMessage, /failed[\s\S]*fresh session[\s\S]*--effort xhigh/);
  assert.equal(again.hookSpecificOutput, undefined);
  work();
  assert.doesNotMatch(stop('Not done: the rate is outside the limits. May I change it? I left it alone.').systemMessage, /fresh session/);
});

test('each part can be switched off alone', async (t) => {
  const p = project(t, { 'check.mjs': CHECK, 'src.txt': 'wrong' });
  p.order({ change: ['src.txt'] });
  const outside = { tool_name: 'Edit', tool_input: { file_path: join(p.root, 'check.mjs') } };
  const loop = () => { let out; for (let i = 0; i < 5; i++) out = p.hook('PostToolBatch', { prompt_id: 'x', tool_calls: [{ tool_name: 'Bash', tool_input: { command: 'node make.js' }, tool_response: 'same' }] }); return out; };
  const off = (name) => assert.equal(p.cli(['off', name]).status, 0);
  assert.match(loop().systemMessage, /bell/);
  off('bell');
  assert.equal(loop(), null);
  assert.ok(p.hook('PreToolUse', outside));
  off('order');
  assert.equal(p.hook('PreToolUse', outside), null);
  assert.equal(p.hook('SessionStart', { source: 'startup' }), null);
  assert.ok(p.hook('Stop', { last_assistant_message: 'Done.' }));
  off('accept');
  p.hook('PostToolBatch', { tool_calls: [{ tool_name: 'Edit', tool_input: {}, tool_response: 'ok' }] });
  assert.equal(p.hook('Stop', { last_assistant_message: 'Done.' }), null);
  assert.match(p.cli(['on']).stdout, /off {2}bell/);
  p.cli(['on', 'bell']);
  assert.equal(JSON.parse(p.cli(['on', '--json']).stdout).bell, true);
  assert.equal(p.cli(['off', 'nonsense']).status, 2);
});

test('a part that throws does not stop the others', async () => {
  const parts = { Stop: [{ name: 'a', run() { throw new Error('x'); } }, { name: 'b', run: () => ({ systemMessage: 'b' }) }] };
  assert.deepEqual(await runParts({ hook_event_name: 'Stop' }, parts), { systemMessage: 'b' });
});

test('hello works with and without a history', (t) => {
  const p = project(t);
  const env = { CLAUDE_CONFIG_DIR: p.base };
  assert.match(p.cli(['hello'], env).stdout, /No numbers of your own yet[\s\S]*Acceptance/);
  new Transcript({ session: 's', cwd: p.root }).user('go').tool('Read', {}, 'x').answer().save(join(p.base, 'projects'), 'f');
  const { stdout, status } = p.cli(['hello'], env);
  assert.equal(status, 0);
  assert.match(stdout, /Your last 30 days/);
  assert.doesNotMatch(stdout, /NaN|undefined|Infinity/);
});

test('a hand-over names the open order in one line', (t) => {
  const p = project(t, { 'a.txt': '' });
  const found = p.order({ title: 'Refunds' });
  saveOrder({ ...found, record: { ...found.record, proof: { verdict: 'failed', reasons: ['`npm test` ended with exit code 1'] } } });
  const path = new Transcript({ session: 's', cwd: p.root }).user('please go on with the refunds').answer().save(p.base, 'f');
  const text = p.cli(['handover', '--print', '--session', path]).stdout;
  assert.match(text, /## Open order, confirmed by the user\n"Refunds"\. Last result of its proof: failed \(`npm test` ended with exit code 1\)/);
  closeOrder(findOrder(p.root, p.home));
  assert.doesNotMatch(p.cli(['handover', '--print', '--session', path]).stdout, /Open order/);
  writeFileSync(join(found.folder, 'current.json'), '{');
  assert.equal(p.cli(['handover', '--print', '--session', path]).status, 0);
});

test('uninstall removes everything of its own', (t) => {
  const p = project(t, { 'a.txt': '' });
  p.order();
  p.hook('PostToolBatch', { tool_calls: [] });
  p.cli(['off', 'bell']);
  assert.equal(p.cli(['uninstall', '--write'], { CLAUDE_CONFIG_DIR: p.base }).status, 0);
  assert.deepEqual(allOrders(p.home), []);
  assert.equal(JSON.parse(p.cli(['on', '--json']).stdout).bell, true);
});
