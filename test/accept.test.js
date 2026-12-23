import assert from 'node:assert/strict';
import { readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ranNothing, standing, tidy } from '../src/accept/prove.js';
import { proveNow } from '../src/orders/answer.js';
import { findOrder } from '../src/orders/store.js';
import { CHECK, project } from './support/project.js';

const base = { 'check.mjs': CHECK, 'src.txt': 'wrong\n', 'test/a.test.js': "test('a', () => { assert.ok(1); assert.ok(2); });\n" };
const prove = async (p, by = 'hook') => { process.env.SHIFTBOOK_HOME = p.home; delete process.env.NODE_TEST_CONTEXT; return proveNow(findOrder(p.root, p.home), by); };
const now = (p) => { const f = findOrder(p.root, p.home); return standing(f.record, f.root); };

test('failed, accepted, stale: the exit code and the files decide', async (t) => {
  const p = project(t, base);
  p.order();
  assert.equal(now(p).verdict, 'open');
  const bad = await prove(p);
  assert.equal(bad.verdict, 'failed');
  assert.match(bad.details, /src\.txt is wrong[\s\S]*full output: /);
  assert.equal(now(p).verdict, 'failed');
  p.write('src.txt', 'right');
  assert.equal(now(p).verdict, 'stale');
  const good = await prove(p);
  assert.deepEqual([good.verdict, good.logs[0].code], ['accepted', 0]);
  assert.ok(statSync(good.logs[0].log).size > 0);
  p.commit();
  assert.equal(now(p).verdict, 'accepted');
  p.write('other.txt', 'later');
  assert.deepEqual([now(p).verdict, now(p).reasons[0]], ['stale', 'changed since the proof: other.txt']);
});

test('a proof in the shell of the agent does not count', async (t) => {
  const p = project(t, { ...base, 'src.txt': 'right' });
  p.order();
  assert.equal((await prove(p, 'agent')).verdict, 'accepted');
  assert.equal(now(p).verdict, 'open');
});

test('exit code 0 is not enough when the output says otherwise', async (t) => {
  const cases = [["console.log('Tests: 2 failed, 3 passed')", /output reports failures/], ["console.log('# tests 0\\n# pass 0')", /ran no tests/], ["console.log('fine')", /did not print "42 ok"/, '`node p.mjs` -> exit 0, prints "42 ok"']];
  for (const [code, why, proof = 'node p.mjs'] of cases) {
    const p = project(t, { 'p.mjs': code });
    p.order({ proof: [proof] });
    const { verdict, reasons } = await prove(p);
    assert.equal(verdict, 'failed');
    assert.match(reasons.join(), why);
  }
  assert.ok(!ranNothing('# tests 0\n# tests 5'));
  assert.ok(!ranNothing('running 0 tests\nrunning 12 tests\n'));
  assert.ok(!ranNothing('ok'));
});

test('what cannot be decided is "not provable" and not a failure of the work', async (t) => {
  const p = project(t, base);
  p.order({ proof: ['no-such-program-x'] });
  assert.equal((await prove(p)).verdict, 'unprovable');
  const q = project(t, { 'grow.mjs': "import { appendFileSync } from 'node:fs'; appendFileSync('grow.mjs', '//')" });
  q.order({ proof: ['node grow.mjs'] });
  const { verdict, reasons } = await prove(q);
  assert.deepEqual([verdict, /changed while the proof was running/.test(reasons.join())], ['unprovable', true]);
  const r = project(t, base);
  r.order({ proof: [], byEye: ['the colours'] });
  assert.equal((await prove(r)).verdict, 'unprovable');
});

test('new files from the proof itself are named and do not make it stale', async (t) => {
  const p = project(t, { 'p.mjs': "import { writeFileSync } from 'node:fs'; writeFileSync('report.txt', 'x')" });
  p.order({ proof: ['node p.mjs'] });
  const { verdict, notes } = await prove(p);
  assert.deepEqual([verdict, notes], ['accepted', ['the proof itself created: report.txt']]);
  assert.equal(now(p).verdict, 'accepted');
});

test('a change outside the limits fails the order, whichever program made it, also after a commit', async (t) => {
  const p = project(t, { ...base, 'src.txt': 'right', 'lib/x.js': '' });
  p.order({ change: ['src.txt'] });
  p.write('lib/x.js', 'sneaky').commit();
  const { verdict, reasons } = await prove(p);
  assert.equal(verdict, 'failed');
  assert.match(reasons.join(), /outside the limits.*lib\/x\.js/);
});

test('changed checks are named, new tests are not', async (t) => {
  const p = project(t, { ...base, 'src.txt': 'right', 'package.json': '{"scripts":{"test":"node check.mjs"}}' });
  p.order();
  p.write('test/new.test.js', 'x').write('package.json', '{"scripts":{"test":"node check.mjs"},"dependencies":{"a":"1"}}');
  assert.deepEqual((await prove(p)).notes, []);
  p.write('test/a.test.js', "test.skip('a', () => { assert.ok(1); });\n").write('check.mjs', `${CHECK}//`).write('package.json', '{"scripts":{"test":"true"}}');
  const [note] = (await prove(p)).notes;
  for (const part of [/check\.mjs \(changed\)/, /a\.test\.js \(assertions: 2 -> 1, 1 more skipped\)/, /package\.json/]) assert.match(note, part);
  rmSync(join(p.root, 'test/a.test.js'));
  assert.match((await prove(p)).notes[0], /a\.test\.js \(deleted\)/);
});

test('a proof that the agent wrote itself is named', async (t) => {
  const p = project(t, { 'a.txt': '' });
  p.order({ proof: ['node test/new.mjs'] });
  p.write('test/new.mjs', '');
  const { verdict, notes } = await prove(p);
  assert.deepEqual([verdict, /new\.mjs \(written after you confirmed/.test(notes[0])], ['accepted', true]);
});

test('a script that begins to hide failures after the order was confirmed fails it', async (t) => {
  const p = project(t, { 'package.json': '{"scripts":{"test":"node check.mjs"}}', 'check.mjs': CHECK, 'src.txt': 'wrong' });
  p.order({ proof: ['npm test'] });
  p.write('package.json', '{"scripts":{"test":"node check.mjs || true"}}');
  const { verdict, reasons } = await prove(p);
  assert.equal(verdict, 'failed');
  assert.match(reasons.join(), /can no longer be trusted/);
});

test('old output is deleted, the newest runs stay', (t) => {
  const p = project(t, {}, { repo: false });
  const logs = [1, 1, 2, 3].map((run, i) => ({ log: join(p.root, `${run}-${i}.log`) }));
  for (const { log } of logs) writeFileSync(log, '');
  assert.deepEqual(tidy(logs, 2), logs.slice(2));
  assert.deepEqual(readdirSync(p.root), ['2-2.log', '3-3.log']);
});
