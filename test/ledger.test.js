import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { bill, checkModel, conversations, costByContent, loadPrices, modelKey, priceOf, PRICES, readAll, readTranscript, requestCost, writeAtomic } from '../src/ledger/index.js';
import { imageTokens, skillSizes } from '../src/ledger/parse.js';
import { scratch, Transcript } from './support/transcript.js';

const near = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test('prices follow the published table', () => {
  // The worked example of the pricing page: 10,000 input, 40,000 cache reads, 15,000 output on Opus 5.6 = $0.348 without runtime.
  near(requestCost({ model: 'claude-opus-5-6', u: [10_000, 0, 0, 40_000, 15_000, 0], text: 1, args: 0 }, PRICES).total, 0.04 + 0.008 + 0.3);
  near(priceOf('claude-sonnet-5-5').write1h, 4e-6, 1e-15);
  near(priceOf('claude-haiku-5-5', 90_000).output, 0.5e-6, 1e-15);
  near(priceOf('claude-haiku-5-5', 100_001).output, 2.5e-6, 1e-15);
  near(priceOf('claude-opus-5-5', 0, { fast: true }).output, 40e-6, 1e-15);
});

test('model ids of all providers map to the same row, new models to their family', () => {
  assert.equal(modelKey('us.anthropic.claude-opus-4-5-20251101-v1:0'), 'claude-opus-4-5');
  assert.equal(modelKey('claude-opus-5-5[1m]'), 'claude-opus-5-5');
  assert.equal(modelKey('claude-sonnet-4-20250514'), 'claude-sonnet-4');
  const unknown = priceOf('claude-sonnet-9-1');
  assert.equal(unknown.known, false);
  near(unknown.input, 2e-6, 1e-15);
});

test('prices.json overrides a row and a broken one is named', (t) => {
  const home = scratch(t);
  writeFileSync(join(home, 'prices.json'), '\uFEFF{"models":{"claude-opus-5-5":[1,2,3,4,5]}}');
  near(priceOf('claude-opus-5-5', 0, { table: loadPrices(home) }).output, 5e-6, 1e-15);
  near(priceOf('claude-opus-5-6', 0, { table: loadPrices(home) }).output, 20e-6, 1e-15);
  writeFileSync(join(home, 'prices.json'), '{"models":{"claude-opus-5-5":[1,2]}}');
  assert.throws(() => loadPrices(home), /claude-opus-5-5.*five numbers/);
});

const session = () => new Transcript().user('please fix the login page').answer(['Looking.', { name: 'Read', input: { file_path: '/work/shop/a.js' } }], { output: 300, thinking: 100 })
  .results(['x'.repeat(4000)]).answer(['Fixed.']);

test('one answer stored as several entries is one request', async (t) => {
  const projects = scratch(t);
  session().save(projects);
  const [talk] = conversations(await readAll({ dir: projects, home: scratch(t) }));
  assert.equal(talk.steps.length, 2);
  assert.deepEqual(talk.steps[0].calls, ['read']);
  assert.equal(talk.steps[0].u[5], 100);
  assert.equal(talk.steps[0].human, true);
  assert.equal(talk.steps[1].human, undefined);
});

test('a resumed session that repeats earlier messages is billed once', async (t) => {
  const projects = scratch(t);
  const first = session();
  first.save(projects);
  const resumed = new Transcript({ session: 'resumed' });
  resumed.lines = first.lines.map((l) => ({ ...l, sessionId: 'resumed' }));
  Object.assign(resumed, { context: first.context, cached: first.cached, requestAt: first.requestAt, time: first.time });
  resumed.user('one more thing').answer(['Done.']);
  resumed.save(projects);
  const result = bill(conversations(await readAll({ dir: projects, home: scratch(t) })), PRICES);
  assert.equal(result.requests, 3);
});

test('the split by content adds up to the whole input cost', async (t) => {
  const projects = scratch(t);
  const s = session().wait(2 * 3600_000).user('back again').answer(['Yes.']).tool('Bash', { command: 'ls' }, 'file\n'.repeat(900)).compact().user('go on').answer(['ok']).answer(['ok']);
  s.save(projects);
  const [talk] = conversations(await readAll({ dir: projects, home: scratch(t) }));
  const parts = talk.steps.map((step) => requestCost(step, PRICES).parts);
  const input = parts.reduce((a, p) => a + p.input + p.write5m + p.write1h + p.read, 0);
  near([...costByContent(talk, PRICES).values()].reduce((a, b) => a + b, 0), input, input * 1e-6);
});

test('a pause longer than the cache lifetime is a miss, a short one is not', async (t) => {
  const projects = scratch(t);
  new Transcript({ session: 'short', lifetime: '5m' }).user('a').answer().wait(200_000).user('b').answer().save(projects);
  const only = async () => bill(conversations(await readAll({ dir: projects, home: scratch(t) })), PRICES).misses;
  assert.deepEqual(await only(), { expired: 0, model: 0, other: 0 });
  new Transcript({ session: 'long', lifetime: '5m' }).user('a').answer().wait(400_000).user('b').answer().save(projects);
  const misses = await only();
  near(misses.expired, 50_001 * (5 - 0.2) / 1e6, 0.002);
  assert.equal(misses.other, 0);
});

test('only new bytes are read, a half-written last line waits, and the result is the same as a full read', async (t) => {
  const [projects, home] = [scratch(t), scratch(t)];
  const s = session();
  const path = s.save(projects);
  await readAll({ dir: projects, home });
  const more = new Transcript({ session: s.session });
  Object.assign(more, { context: s.context, cached: s.cached, requestAt: s.requestAt, time: s.time, n: s.n });
  const text = more.user('и ещё одно: проверь «ёжика»').tool('Bash', { command: 'npm test' }, '3 passing').answer(['Готово.']).toString();
  const bytes = Buffer.from(text);
  for (const cut of [bytes.length - 40, bytes.length]) {
    writeFileSync(path, Buffer.concat([Buffer.from(s.toString()), bytes.subarray(0, cut)]));
    await readAll({ dir: projects, home });
  }
  const strip = (records) => JSON.stringify(records.map(({ mtime, ...r }) => r));
  assert.equal(strip(await readAll({ dir: projects, home })), strip(await readAll({ dir: projects, home: scratch(t) })));
  assert.equal(conversations(await readAll({ dir: projects, home }))[0].steps.length, 4);
});

test('a transcript that was rewritten is read from the beginning', async (t) => {
  const [projects, home] = [scratch(t), scratch(t)];
  const s = session();
  const path = s.save(projects);
  await readAll({ dir: projects, home });
  writeFileSync(path, new Transcript({ session: s.session }).user('other').answer().answer().answer().tool('Read', { file_path: 'b' }, 'y'.repeat(9000)).answer().toString());
  assert.equal(conversations(await readAll({ dir: projects, home }))[0].steps.length, 5);
});

test('no message text, command or path reaches the stored ledger', async (t) => {
  const [projects, home] = [scratch(t), scratch(t)];
  new Transcript().user('SECRETGOAL').answer(['SECRETANSWER', { name: 'Bash', input: { command: 'cat SECRETCMD' } }, { name: 'Edit', input: { file_path: '/work/SECRETPATH', old_string: 'SECRETOLD', new_string: '' } }]).results(['SECRETOUT']).save(projects);
  await readAll({ dir: projects, home });
  const stored = readdirSync(join(home, 'ledger')).map((f) => readFileSync(join(home, 'ledger', f), 'utf8')).join('');
  assert.ok(stored.length > 100);
  assert.doesNotMatch(stored, /SECRET/);
});

test('damaged lines and unknown entries are skipped', async (t) => {
  const projects = scratch(t);
  const path = session().save(projects);
  appendFileSync(path, '{"type":"assistant","message":{broken\n[]\nnull\n{"type":"assistant","message":null,"padding":"xxxxxxxxxxxxxxxxxxxxxxxxxxxx"}\n{"parentUuid":null,"type":"user","message":{"content":[null,{"type":"tool_result"}]}}\n');
  assert.equal(conversations(await readAll({ dir: projects, home: scratch(t) }))[0].steps.length, 2);
});

test('many processes writing the same file leave a whole one', async (t) => {
  const path = join(scratch(t), 'state.json');
  const url = new URL('../src/ledger/store.js', import.meta.url).href;
  const code = `const { writeAtomic, readJson } = await import(${JSON.stringify(url)}); for (let i = 0; i < 25; i++) { writeAtomic(${JSON.stringify(path)}, JSON.stringify({ who: process.pid, fill: 'x'.repeat(20000) })); if (!readJson(${JSON.stringify(path)})) process.exit(3); }`;
  const codes = await Promise.all(Array.from({ length: 4 }, () => new Promise((resolve) => { spawn(process.execPath, ['--input-type=module', '-e', code]).on('exit', resolve); })));
  assert.deepEqual(codes, [0, 0, 0, 0]);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).fill.length, 20_000);
  writeAtomic(path, '{}');
});

test('skill list is split by name, also when descriptions have line breaks', () => {
  const sizes = skillSizes({ names: ['a', 'b:c'], content: `- a: ${'word '.repeat(40)}\nmore\n- b:c: short` });
  assert.deepEqual(Object.keys(sizes), ['a', 'b:c']);
  assert.ok(sizes.a > 5 * sizes['b:c']);
});

test('image size comes from the header', () => {
  const png = Buffer.alloc(40);
  png[0] = 0x89;
  png.writeUInt32BE(750, 16);
  png.writeUInt32BE(1000, 20);
  assert.equal(imageTokens({ source: { data: png.toString('base64') } }), 1000);
  assert.equal(imageTokens({ source: { data: 'AAAA' } }), 1500);
});

test('check-model predicts sessions it has not seen', async (t) => {
  const projects = scratch(t);
  for (let i = 0; i < 12; i++) {
    const s = new Transcript({ session: `s${i}`, start: Date.now() - (20 - i) * 3600_000 }).user('start');
    for (let k = 0; k < 8; k++) s.tool('Read', { file_path: `/f${k}` }, 'lorem ipsum '.repeat(100 * (k + i + 1)));
    s.wait(i % 3 ? 0 : 4000_000).user('more').answer().save(projects);
  }
  const { bySession: [side] } = checkModel(conversations(await readAll({ dir: projects, home: scratch(t) })), PRICES);
  assert.ok(Math.abs(side.totalError) < 0.1, String(side.totalError));
});

test('a single transcript can be read without storing anything', async (t) => {
  const path = session().save(scratch(t));
  assert.equal(Object.keys((await readTranscript({ path })).conversations).length, 1);
});
