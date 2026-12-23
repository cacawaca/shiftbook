import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { distrust } from '../src/accept/distrust.js';
import { attended } from '../src/commands/order.js';
import { parseOrder, withoutHints, writeOrder } from '../src/orders/format.js';
import { repeatedBack } from '../src/orders/repeat.js';
import { fileChanged, findOrder, openOrderText } from '../src/orders/store.js';
import { CHECK, git, project } from './support/project.js';

test('what is written can be read again', () => {
  const text = writeOrder({ title: 'Refunds: part 2', goal: 'Refunds work', change: ['src/{a,b}/**', 'test'], neverChange: ['db/migrations'], neverRun: ['git push'], never: ['add a dependency'], proof: ['npm test', '`node x.js a` -> exit 2, prints "a, b", within 3 min'], byEye: ['the page looks right'], ask: ['the format changes'], cost: 5, requests: 80 });
  const o = parseOrder(text);
  assert.deepEqual(o, {
    title: 'Refunds: part 2', goal: 'Refunds work', change: ['src/{a,b}/**', 'test'], neverChange: ['db/migrations'], neverRun: ['git push'], never: ['add a dependency'],
    proof: [{ command: 'npm test', exit: 0, prints: [], minutes: 10 }, { command: 'node x.js a', exit: 2, prints: ['a, b'], minutes: 3 }],
    byEye: ['the page looks right'], ask: ['the format changes'], budget: { cost: 5, requests: 80 }, problems: [],
  });
});

test('Russian names, CRLF and a BOM are read too', () => {
  const o = parseOrder('\uFEFF# Приказ: Возвраты\r\n\r\n## Цель\r\nВозвраты работают\r\n## Границы\r\n- менять только: src/возврат/**\r\n- не запускать: git push\r\n## Доказательство\r\n- `npm test` → код 0\r\n- на глаз: страница\r\n## Бюджет\r\n- 2,5 $ или $3\r\n- 40 запросов\r\n');
  assert.deepEqual(o.problems, []);
  assert.deepEqual([o.title, o.change, o.neverRun, o.proof[0].command, o.byEye, o.budget.requests], ['Возвраты', ['src/возврат/**'], ['git push'], 'npm test', ['страница'], 40]);
});

test('an empty form is not an order, and its hints do not reach the agent', () => {
  const text = writeOrder({ title: 'X' });
  assert.equal(parseOrder(text).problems.length, 2);
  assert.equal(withoutHints(text), '# Order: X');
});

test('what is not understood is a problem and not a guess', () => {
  const o = parseOrder('# Order: X\n## Goal\ng\n## Limits\n- only src\n- change only: ../other/**\n## Proof of done\n- run the tests\n- `npm test` -> should be fine\n## Budget\n- a lot\n');
  assert.equal(o.problems.length, 4);
});

test('a condition that no program can check is left to the user and not dropped', () => {
  const o = parseOrder('# Order: X\n## Goal\ng\n## Limits\n- never run: `npm run lint` (proves nothing)\n- never run: anything that alters `db/`\n- never run: any command that needs the network\n## Proof of done\n- `npm test` -> exit 0 (the "admin" test is new)\n- `node a.js` -> exit 0, including the new case\n- node -e "[1].map((x) => x)" -> exit 0\n');
  assert.deepEqual([o.problems, o.neverRun, o.never], [[], ['npm run lint'], ['anything that alters `db/`', 'any command that needs the network']]);
  assert.deepEqual(o.byEye, ['`npm test`: the "admin" test is new', '`node a.js`: including the new case']);
  assert.equal(o.proof[2].command, 'node -e "[1].map((x) => x)"');
});

test('a proof command whose exit code can lie is refused', () => {
  for (const c of ['npm test | tail -5', 'npm test || true', 'npm test; echo ok', '! npm test', 'npm test &', '(npm test)', 'if npm test; then echo a; fi', 'bash -c "npm test | cat"', 'npm test && exit 0', 'npx jest --passWithNoTests', 'for i in 1 2; do npm test; done', 'npm test\necho done', '"unclosed']) assert.ok(distrust(c), c);
});

test('honest proof commands are accepted', () => {
  for (const c of ['npm test', 'cd api && npm test', 'CI=1 npx vitest run src/a.test.ts', 'npm test > out.txt 2>&1', 'node -e "a|b; c"', 'bash -c "npm ci && npm test"', 'python -m pytest -k "a or b"', './check.sh $(git rev-parse HEAD)']) assert.equal(distrust(c), null, c);
});

test('a repair is only offered if it would be accepted', () => {
  assert.equal(distrust('npm test | tail -5').fixed, 'npm test');
  assert.equal(distrust('npm test || true').fixed, 'npm test');
  assert.equal(distrust('npx jest --passWithNoTests').fixed, 'npx jest');
});

test('a script in package.json that hides failures is found', (t) => {
  const p = project(t, { 'package.json': JSON.stringify({ scripts: { test: 'jest || true', unit: 'jest', ci: 'npm run lint; jest', empty: 'vitest run --passWithNoTests' } }) });
  const why = (c) => distrust(c, { root: p.root })?.why ?? null;
  assert.match(why('npm test'), /script "test"/);
  assert.match(why('npm t'), /script "test"/);
  assert.match(why('npm run ci'), /script "ci"/);
  assert.match(why('npm run -s empty'), /no test ran/);
  assert.equal(why('npm run unit'), null);
});

test('only a person at a terminal can confirm; a tool call cannot', (t) => {
  const p = project(t, { 'check.mjs': CHECK });
  assert.equal(attended({}, { isTTY: true }), true);
  assert.equal(attended({ CLAUDE_CODE_CHILD_SESSION: '1' }, { isTTY: true }), false);
  assert.equal(attended({}, {}), false);
  p.cli(['order', 'new', 'X', '--goal', 'g', '--proof', 'node check.mjs']);
  const run = p.cli(['order', 'accept']);
  assert.equal(run.status, 1);
  assert.equal(findOrder(p.root, p.home), null);
  for (const env of [{ CLAUDE_CODE_SESSION_ATTENDED: '0' }, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }]) assert.equal(p.hook('UserPromptExpansion', { command_name: 'shiftbook:order', command_args: 'accept' }, env).decision, 'block');
  assert.equal(findOrder(p.root, p.home), null);
  const out = p.hook('UserPromptExpansion', { command_name: 'shiftbook:order', command_args: 'accept' });
  assert.match(out.systemMessage, /node check\.mjs/);
  assert.match(out.hookSpecificOutput.additionalContext, /# Order: X/);
  assert.ok(findOrder(p.root, p.home));
});

test('an order with problems is not confirmed and says why', (t) => {
  const p = project(t, { 'a.txt': '' });
  p.cli(['order', 'new', 'X', '--goal', 'g', '--proof', 'npm test | tail']);
  const out = p.hook('UserPromptExpansion', { command_name: 'shiftbook:order', command_args: 'accept' });
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /last part of the pipe.*Use: npm test/s);
  assert.equal(findOrder(p.root, p.home), null);
});

test('the confirmed text counts, not what the file says later', (t) => {
  const p = project(t, { 'check.mjs': CHECK, 'src.txt': 'wrong' });
  const { path } = p.order();
  writeFileSync(path, p.read('.shiftbook/orders/' + path.split(/[\\/]/).pop()).replace('node check.mjs', 'node -e 0'));
  const { record } = findOrder(p.root, p.home);
  assert.equal(record.order.proof[0].command, 'node check.mjs');
  assert.ok(fileChanged(record));
  assert.match(p.cli(['order', 'prove']).stdout, /failed[\s\S]*changed after you confirmed it/);
});

test('an order covers subfolders and linked worktrees, and not the neighbour', (t) => {
  const p = project(t, { 'a/b.txt': '' });
  p.order();
  assert.equal(findOrder(join(p.root, 'a'), p.home).root, p.root);
  assert.equal(findOrder(p.base, p.home), null);
  const tree = join(p.base, 'tree');
  git(p.root, 'worktree', 'add', '-q', tree);
  assert.equal(findOrder(join(tree, 'a'), p.home).root, tree);
  assert.match(openOrderText(p.root, { home: p.home }), /^# Order: Work/);
  assert.match(openOrderText(p.root, { home: p.home, brief: true }), /"Work".*not proven yet/);
  assert.equal(openOrderText(p.base, { home: p.home }), null);
});

test('drafts do not show up in git', (t) => {
  const p = project(t, { 'a.txt': '' });
  p.order();
  assert.equal(p.git('status', '--porcelain'), '');
});

test('closing keeps the order as a record and ends its effect', (t) => {
  const p = project(t, { 'a.txt': '' });
  const { folder, record } = p.order();
  assert.match(p.hook('UserPromptExpansion', { command_name: 'shiftbook:order', command_args: 'close' }).reason, /closed/);
  assert.equal(findOrder(p.root, p.home), null);
  assert.ok(existsSync(join(folder, `${record.id}.json`)));
});

test('the three lines are found in what the agent said, not in what it was asked', (t) => {
  const p = project(t);
  const path = join(p.base, 't.jsonl');
  const at = (ms) => new Date(ms).toISOString();
  const save = (...lines) => writeFileSync(path, lines.map((l) => JSON.stringify(l)).join('\n'));
  const says = (text, ms) => ({ type: 'assistant', timestamp: at(ms), message: { content: [{ type: 'text', text }] } });
  const lines = '**Will do:** fix it\n- Will not do: anything else\nProof: npm test';
  save({ type: 'user', timestamp: at(2000), message: { content: [{ type: 'text', text: lines }] } });
  assert.equal(repeatedBack(path, 1000), false);
  save(says(lines, 2000));
  assert.equal(repeatedBack(path, 1000), true);
  assert.equal(repeatedBack(path, 3000), false);
  save(says('I will write Will do: Will not do: Proof: soon', 2000));
  assert.equal(repeatedBack(path, 1000), false);
  assert.equal(repeatedBack(join(p.base, 'missing.jsonl'), 0), null);
});

test('the first edit waits for the three lines once and never twice', (t) => {
  const p = project(t, { 'a.txt': '' });
  p.order();
  const path = join(p.base, 't.jsonl');
  const say = (...content) => writeFileSync(path, `${JSON.stringify({ type: 'assistant', timestamp: new Date(Date.now() + 1000).toISOString(), message: { content } })}\n`);
  const edit = { tool_name: 'Edit', tool_use_id: 'toolu_1', tool_input: { file_path: join(p.root, 'a.txt') }, transcript_path: path };
  say({ type: 'text', text: 'ok' });
  assert.equal(p.hook('PreToolUse', edit), null, 'the transcript lags behind, so nothing is known yet');
  say({ type: 'text', text: 'ok' }, { type: 'tool_use', id: 'toolu_1' });
  assert.equal(p.hook('PreToolUse', { ...edit, agent_id: 'sub' }), null);
  assert.equal(p.hook('PreToolUse', edit).hookSpecificOutput.permissionDecision, 'deny');
  p.hook('PostToolBatch', { tool_calls: [] }); // starts the count of a new turn
  assert.equal(p.hook('PreToolUse', edit), null);
});

test('without an order the hooks say nothing', (t) => {
  const p = project(t, { 'a.txt': '' });
  assert.equal(p.hook('SessionStart', { source: 'startup' }), null);
  assert.equal(p.hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: join(p.root, 'a.txt') } }), null);
  assert.equal(p.hook('PostToolBatch', { tool_calls: [{ tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: 'a' }] }), null);
  assert.equal(p.hook('Stop', { last_assistant_message: 'Done, all tests pass.' }), null);
  assert.equal(p.hook('UserPromptExpansion', { command_name: 'shiftbook:order', command_args: 'make refunds work' }), null);
  assert.equal(p.hook('UserPromptExpansion', { command_name: 'shiftbook:handover', command_args: 'accept' }), null);
});

test('a new session gets the open order, a resumed one does not get it twice', (t) => {
  const p = project(t, { 'a.txt': '' });
  p.order();
  for (const source of ['startup', 'clear', 'compact']) assert.match(p.hook('SessionStart', { source }).hookSpecificOutput.additionalContext, /still open[\s\S]*# Order: Work/);
  assert.equal(p.hook('SessionStart', { source: 'resume' }), null);
});

test('a hook never fails, whatever it is given', (t) => {
  const p = project(t, { 'a.txt': '' });
  const { folder } = p.order();
  for (const input of ['', '{', '[]', 'null', '{"hook_event_name":"Nonsense"}']) assert.equal(p.hook('', input), null);
  for (const [event, input] of [['PreToolUse', { tool_name: 'Edit' }], ['PreToolUse', { tool_name: 'Bash', tool_input: 5 }], ['PostToolBatch', { tool_calls: [{}] }], ['PostToolBatch', { tool_calls: 'x' }], ['Stop', {}]]) p.hook(event, input);
  writeFileSync(join(folder, 'current.json'), '{"order":');
  assert.equal(p.hook('Stop', { last_assistant_message: 'done' }), null);
  assert.equal(p.hook('PreToolUse', { tool_name: 'Write', tool_input: { file_path: 'a.txt' } }), null);
});
