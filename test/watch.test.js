import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { handover } from '../src/handover/index.js';
import { MOST_CHARACTERS } from '../src/handover/format.js';
import { leave, take } from '../src/handover/pass.js';
import { conversations, PRICES, readAll } from '../src/ledger/index.js';
import { fromStatusLine, measure, statusLine } from '../src/meter.js';
import { findChecks } from '../src/shell/find.js';
import { compare } from '../src/watch/breakeven.js';
import { decideChange } from '../src/watch/decide.js';
import { learn } from '../src/watch/history.js';
import { taskBoundary, turnsOf } from '../src/watch/turns.js';
import { scratch, Transcript } from './support/transcript.js';

const lastTurnOf = async (t, transcript) => {
  const projects = scratch(t);
  transcript.save(projects);
  return turnsOf(conversations(await readAll({ dir: projects, home: scratch(t) }))[0].steps).at(-1);
};
const edit = { name: 'Edit', input: { file_path: '/work/shop/a.js', old_string: 'a', new_string: 'b' } };
const begin = () => new Transcript().user('fix it').answer([edit]).results();

test('a task counts as finished after a commit or passed checks, not before', async (t) => {
  const ends = async (transcript) => taskBoundary(await lastTurnOf(t, transcript)).reason;
  assert.equal(await ends(begin().tool('Bash', { command: 'git commit -m done' }).answer(['Committed.'])), 'committed');
  assert.equal(await ends(begin().tool('Bash', { command: 'npm test' }, 'Tests: 4 passed, 4 total').answer(['All pass.'])), 'checks passed');
  assert.equal(await ends(begin().tool('Bash', { command: 'npm test' }, 'Tests: 1 failed, 3 passed').answer(['One fails.'])), 'the last check failed');
  assert.equal(await ends(begin().tool('Bash', { command: 'git commit -m x' }).answer(['Shall I push it?'])), 'the answer ends with a question');
  assert.equal(await ends(begin().tool('Bash', { command: 'git commit -m x' }).tool(edit.name, edit.input).answer(['More to do.'])), 'no sign that a task was finished');
  assert.equal(await ends(begin().tool('Bash', { command: 'git commit -m x' }).answer([edit])), 'still working');
  assert.equal(await ends(begin().tool('TodoWrite', { todos: [{ status: 'completed' }, { status: 'pending' }] }).tool('Bash', { command: 'git commit -m x' }).answer(['ok'])), 'open tasks');
  assert.equal(taskBoundary(await lastTurnOf(t, begin().tool('Bash', { command: 'git commit -m x' }).answer(['ok'])), { background: 1 }).done, false);
});

const learned = { relearn: { tokens: 15_000, requests: 10, output: 3000 }, start: { tokens: 50_000, cached: 0 } };

test('break-even: more context pays back sooner, a cold cache at once, a small context never', () => {
  const at = (context, more) => compare({ model: 'claude-opus-5-5', context, ...more }, learned, PRICES);
  // By hand for 300k: change = 52.5k*8 + 15k*8 + 10*60k*0.2 + 3k*20 = $0.72; per request (300k-67.5k)*0.2 = $0.0465.
  assert.ok(Math.abs(at(300_000).change - 0.72) < 1e-9);
  assert.equal(at(300_000).breakEven, Math.ceil(0.72 / 0.0465));
  assert.ok(at(600_000).breakEven < at(300_000).breakEven);
  assert.equal(at(300_000, { cold: true }).breakEven, 0);
  assert.equal(at(60_000).breakEven, Infinity);
  for (const n of [1, 5, 100]) assert.equal(at(300_000).saving(n) > 0, n >= at(300_000).breakEven);
});

test('suggests only at a boundary, with history, and when it pays', () => {
  const state = { model: 'claude-opus-5-5', context: 300_000 };
  const remaining = Array.from({ length: 9 }, () => ({ context: 300_000, requests: 60 }));
  const done = { done: true, reason: 'committed' };
  const ask = (boundary, rest, s = state) => decideChange(s, boundary, { ...learned, remaining: rest }, PRICES).suggest;
  assert.equal(ask(done, remaining), true);
  assert.equal(ask({ done: false, reason: 'x' }, remaining), false);
  assert.equal(ask(done, []), false);
  assert.equal(ask(done, remaining.map((r) => ({ ...r, requests: 18 }))), false);
  assert.equal(ask(done, remaining, { ...state, context: 70_000 }), false);
});

test('relearning is measured from sessions that followed another one within a day', async (t) => {
  const projects = scratch(t);
  for (let i = 0; i < 5; i++) {
    new Transcript({ session: `s${i}`, start: Date.now() - (6 - i) * 7200_000 }).user('go on').tool('Read', { file_path: '/a' }, 'x'.repeat(8000)).tool('Read', { file_path: '/b' }, 'x'.repeat(8000)).answer([edit]).results().answer().save(projects);
  }
  const { relearn, start } = learn(conversations(await readAll({ dir: projects, home: scratch(t) })), { folder: '-work-shop' });
  assert.equal(relearn.samples, 4);
  assert.ok(relearn.tokens > 4000 && relearn.tokens < 8000, String(relearn.tokens));
  assert.equal(relearn.requests, 2);
  assert.ok(start.tokens >= 50_000);
});

test('the hand-over holds the facts, without secrets and home paths', async (t) => {
  const key = ['sk', 'ant', 'api03', 'a1B2'.repeat(8)].join('-');
  const s = new Transcript({ cwd: join(homedir(), 'shop') }).user(`Fix the login. The key is ${key}`).answer([{ name: 'Edit', input: { file_path: join(homedir(), 'shop', 'src', 'login.js'), old_string: 'a', new_string: 'b' } }]).results()
    .tool('Bash', { command: 'npm test' }, 'Tests: 1 failed, 3 passed').user('Use cookies, not tokens').answer(['One test still fails: logout.']);
  const { text, redacted } = await handover(s.save(scratch(t)), { next: `finish logout with ${key}` });
  for (const part of ['Fix the login', 'src/login.js', 'FAILED', 'Use cookies, not tokens', 'One test still fails', 'finish logout']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes(key) && !text.includes(homedir()));
  assert.equal(redacted, 2);
  assert.ok(text.indexOf('Next step') < text.indexOf('Fix the login'));
});

test('a hand-over of a huge session still fits into a hook', async (t) => {
  const s = new Transcript();
  for (let i = 0; i < 60; i++) s.user(`Замечание ${i}: ${'очень важно '.repeat(200)}`).tool('Write', { file_path: `/work/shop/${'deep/'.repeat(20)}${i}.js`, content: 'x' }).answer(['итог '.repeat(2000)]);
  const { text } = await handover(s.save(scratch(t)));
  assert.ok(text.length <= MOST_CHARACTERS, String(text.length));
  assert.ok(text.includes('Замечание 59'));
  assert.ok(text.includes('1. (first request) Замечание 0'));
});

test('a hand-over is given to exactly one session, and not after a day', (t) => {
  const home = scratch(t);
  const path = leave(home, '-work-shop', { text: 'old' });
  leave(home, '-work-shop', { text: 'new' });
  assert.equal(take(home, '-other'), null);
  assert.equal(take(home, '-work-shop').text, 'new');
  assert.equal(take(home, '-work-shop'), null);
  assert.ok(!existsSync(path));
  leave(home, '-work-shop', { text: 'stale', at: Date.now() - 25 * 3600_000 });
  assert.equal(take(home, '-work-shop'), null);
});

const input = (over = {}) => ({
  model: { id: 'claude-opus-5-5' }, transcript_path: '/x/projects/-work-shop/s.jsonl',
  context_window: { current_usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 5000, cache_read_input_tokens: 295_000 } },
  prompt_cache: { ttl: '1h', warm: true, expires_at: 10_000 }, ...over,
});

test('the status line shows size, price and cache, and stays short', (t) => {
  const home = scratch(t);
  const line = (over, now = 7_000_000) => statusLine(measure(fromStatusLine(input(over), now), home));
  assert.equal(line(), '300k context · next request $0.060 · cache 50 min');
  assert.equal(line({}, 11_000_000), '300k context · next request $2.40 · cache cold');
  assert.equal(fromStatusLine({ context_window: { current_usage: null } }), null);
  assert.equal(fromStatusLine({}), null);
});

test('the hand-over lists what is still running, and not what has ended', async (t) => {
  const s = new Transcript({ start: Date.now() - 3 * 3600_000 }).user('publish them');
  const started = (id, description) => { s.answer([{ name: 'Bash', input: { command: 'x', description, run_in_background: true } }]).results([`Command running in background with ID: ${id}. Output is being written to: /tmp/tasks/${id}.output. You will be notified`]); };
  started('job1', 'publish slowly');
  started('job2', 'was stopped');
  started('job3', 'has finished');
  s.push({ type: 'attachment', attachment: { type: 'queued_command', prompt: '<task-notification>\n<task-id>job3</task-id>\n<status>completed</status>\n</task-notification>', origin: { kind: 'task-notification' } } });
  s.tool('TaskStop', { task_id: 'job2' });
  s.answer([{ name: 'Agent', input: { description: 'review it' } }]).results(['started']);
  s.lines.at(-1).toolUseResult = { status: 'async_launched', agentId: 'agent7', outputFile: '/tmp/tasks/agent7.output' };
  s.push({ type: 'queue-operation', operation: 'enqueue', content: 'and then tell Ann' });
  const { text } = await handover(s.answer(['Waiting.']).save(scratch(t)));
  assert.match(text, /command `job1`: publish slowly.*Output: \/tmp\/tasks\/job1\.output/);
  assert.match(text, /subagent `agent7`: review it/);
  assert.match(text, /not yet handled\n- and then tell Ann/);
  assert.doesNotMatch(text, /job2|job3/);
});

test('every message of the user is kept in order, also those typed while Claude worked, but not notices of the app', async (t) => {
  const s = new Transcript().user('Publish all of it when it is ready').answer(['ok']);
  s.push({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'never on a Friday', origin: { kind: 'human' }, humanTurn: true } }).answer(['ok']);
  s.user('<system-reminder>\nThe session ended').user('/model claude-opus-5-6').user('now build the second wave instead of the first').answer(['ok']);
  for (let i = 0; i < 9; i++) s.user(`go on ${i}`).answer(['ok']);
  const { text, words } = await handover(s.save(scratch(t)));
  const at = ['1. (first request) Publish all of it when it is ready', '2. never on a Friday', '3. (see above) now build', '12. go on 8'].map((part) => text.indexOf(part));
  assert.ok(at.every((x, i) => x > 0 && (!i || x > at[i - 1])), String(at));
  assert.match(text, /## Latest longer instruction \(message 3 of 12\)\nnow build the second wave/);
  assert.match(text, /ask again before anything/);
  assert.doesNotMatch(text, /The session ended|\/model/);
  assert.ok(words.includes('never on a Friday'));
});

test('checks show the real command, its folder and only the last result', async (t) => {
  const s = new Transcript({ cwd: '/work/shop' }).user('test');
  const run = 'A="/work/shop"; cd "$A/api" && export X=1; for i in 1 2; do echo $i; done; npm test 2>&1 | tail -40; echo "exit $?"';
  s.tool('Bash', { command: run }, 'Tests: 1 failed, 3 passed').tool('Bash', { command: run }, 'Tests: 4 passed, 4 total');
  s.tool('Bash', { command: 'npm view left-pad version' }, 'Exit code 1\nnot found', { error: true }).tool('Bash', { command: 'docker compose up -d' }, 'Exit code 1\nport is taken', { error: true }).answer(['ok']);
  const { text } = await handover(s.save(scratch(t)));
  assert.match(text, /## Last result of each check\n- `npm test` in api: passed \(Tests: 4 passed, 4 total\)\n/);
  assert.doesNotMatch(text, /1 failed|left-pad/);
  assert.match(text, /- `docker compose up -d`: port is taken/);
});

test('finds checks in shell code and gives up on what it cannot know', () => {
  const found = (command) => findChecks(command, '/p').map((c) => `${c.command} @ ${c.folder}`);
  assert.deepEqual(found("bash -c 'cd web && npx tsc --noEmit'; (cd api; pytest -q); npm run lint"), ['npx tsc --noEmit @ /p/web', 'pytest -q @ /p/api', 'npm run lint @ /p']);
  assert.deepEqual(found('for d in a b; do (cd "$d" && node --test); done'), ['node --test @ null']);
  assert.deepEqual(found('echo "npm test"; ls'), []);
  assert.deepEqual(found('case $x in a) npm test;; esac'), []);
});

test('the format file can be replaced: it needs only render()', () => {
  const source = readFileSync(new URL('../src/handover/format.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^import /m);
});
