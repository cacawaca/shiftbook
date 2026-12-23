import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { hear, newState, newTurn } from '../src/bell/listen.js';
import { replay } from '../src/bell/replay.js';
import { coreCommand, writes } from '../src/bell/signs.js';
import { overBudget } from '../src/orders/budget.js';
import { noteRequest, spentSince } from '../src/orders/used.js';
import { project } from './support/project.js';
import { Transcript } from './support/transcript.js';

let n = 0;
const edit = (from = `a${++n}`, to = `b${++n}`, output = 'The file x.js has been updated successfully.') => ({ tool: 'Edit', input: { file_path: 'x.js', old_string: from, new_string: to }, output });
const run = (command, output) => ({ tool: 'Bash', input: { command }, output });
const listen = (...calls) => { const state = newState(); return calls.map((c) => hear(state, c)).filter(Boolean); };
const red = (names, seconds = 1) => `Exit code 1\n${names.map((x) => `not ok ${x}\n  error: expected ${x} to work`).join('\n')}\n# tests 9\n# fail ${names.length}\n# duration_ms ${seconds}`;

test('rings when a check fails the same way after three more edits', () => {
  const calls = [run('npm test', red(['one'], 1))];
  for (let i = 0; i < 3; i++) calls.push(edit(), run(`npm test 2>&1 | tail -${20 + i}`, red(['one'], i + 2)));
  const rings = listen(...calls);
  assert.deepEqual(rings, [{ rule: 'same-failure', count: 3, what: 'npm test' }]);
});

test('edits through the shell count as edits', () => {
  const calls = [run('npm test', red(['one']))];
  for (let i = 0; i < 3; i++) calls.push(run(`sed -i 's/a/${i}/' x.js && npm test`, red(['one'])));
  assert.equal(listen(...calls).length, 1);
});

test('stays quiet while there is progress', () => {
  const steps = (...failing) => failing.flatMap((names) => [edit(), run('npm test', red(names))]);
  assert.deepEqual(listen(...steps(['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'c', 'd'], ['a', 'b', 'c'], ['a', 'b'], ['a'], [])), []);
  assert.deepEqual(listen(...steps(['a'], ['b'], ['c'], ['d'], ['e'], ['f'])), [], 'another failure each time');
  assert.deepEqual(listen(...steps(['a'], ['a']), run('npm test', '# tests 9\n# pass 9\n# fail 0'), ...steps(['a'], ['a'])), [], 'a passing run in between');
});

test('a failure that is only looked at again is not a try', () => {
  assert.deepEqual(listen(...Array.from({ length: 3 }, () => run('npm test', red(['one'])))), []);
});

test('the same error from ever new commands rings', () => {
  const rings = listen(...[1, 2, 3, 4].map((i) => run(`python try${i}.py`, `Exit code 1\nTraceback (most recent call last):\n  File "try${i}.py", line ${i}\nModuleNotFoundError: No module named 'yaml'`)));
  assert.equal(rings.length, 1);
  assert.equal(listen(...[1, 2, 3, 4].map((i) => run(`docker run -p ${i} x`, 'Exit code 1\nError: cannot connect to the daemon'))).length, 1);
});

test('the same command with the same result rings, unless it waits, looks or the files changed', () => {
  const five = (command, output = 'same') => Array.from({ length: 5 }, () => run(command, output));
  assert.equal(listen(...five('node make.js')).length, 1);
  for (const c of ['sleep 30; cat log', 'git status', 'curl localhost:3000', 'tail -5 log', 'gh run view 5']) assert.deepEqual(listen(...five(c)), [], c);
  assert.deepEqual(listen(...five('node make.js').flatMap((c) => [edit(), c])), []);
  assert.deepEqual(listen(...five('mkdir -p out', '')), []);
  const tool = (name) => Array.from({ length: 5 }, () => ({ tool: name, input: { a: 1 }, output: 'sent' }));
  assert.equal(listen(...tool('mcp__x__send')).length, 1);
  assert.deepEqual(listen(...tool('Read'), ...tool('mcp__x__get_state')), []);
});

test('an edit made, taken back and made again rings; one undo does not', () => {
  assert.deepEqual(listen(edit('p', 'q'), edit('q', 'p')), []);
  assert.deepEqual(listen(edit('p', 'q'), edit('q', 'p'), edit('p', 'q')).map((r) => r.rule), ['flip']);
});

test('the same refused edit rings at the third time', () => {
  const miss = () => edit('p', 'q', '<tool_use_error>String to replace not found in file.</tool_use_error>');
  assert.deepEqual(listen(miss(), miss()), []);
  assert.equal(listen(miss(), miss(), miss()).length, 1);
});

test('it rings again only when the count has doubled, and a new user message starts anew', () => {
  assert.equal(listen(...Array.from({ length: 19 }, () => run('node make.js', 'same'))).length, 2); // at 5 and at 10
  const state = newState();
  for (let i = 0; i < 4; i++) hear(state, run('node make.js', 'same'));
  assert.equal(hear(newTurn(state, 'p2'), run('node make.js', 'same')), null);
  assert.equal(newTurn({ ...state, turn: 'p2' }, 'p2').runs, state.runs);
});

test('commands are recognised without what agents put around them', () => {
  assert.equal(coreCommand('cd "/a b" && npm test 2>&1 | tail -20'), 'npm test');
  assert.equal(coreCommand('cd x; npm test; echo "exit $?"'), 'npm test');
  for (const c of ['echo a > b.txt', "cat > x.py <<'E'\n1\nE", 'sed -i s/a/b/ x', 'git checkout -- x', 'npm install']) assert.ok(writes(c), c);
  for (const c of ['npm test 2>&1', 'npm test > /dev/null', 'grep "a > b" x', 'node -e "x => 1"', 'cat x']) assert.ok(!writes(c), c);
});

test('the hook rings through the real process and keeps no text on disk', (t) => {
  const p = project(t, { 'a.txt': '' });
  const batch = () => p.hook('PostToolBatch', { tool_calls: [{ tool_name: 'Bash', tool_input: { command: 'node make-secret.js' }, tool_response: 'token-123' }] });
  for (let i = 0; i < 4; i++) assert.equal(batch(), null);
  const out = batch();
  assert.match(out.hookSpecificOutput.additionalContext, /same result 5 times[\s\S]*ask the user/);
  assert.match(out.systemMessage, /bell/);
  const stored = p.cli(['order', 'show']) && JSON.stringify(readAll(join(p.home, 'bell')));
  assert.doesNotMatch(stored, /secret|token-123/);
});

test('the request budget rings once when it is reached and again after half as much more', (t) => {
  const p = project(t, { 'a.txt': '' });
  p.order({ requests: 4 });
  const rang = [];
  for (let i = 1; i <= 9; i++) {
    const agent = i % 2 ? {} : { agent_id: 'a1' }; // subagents count for the same order
    if (p.hook('PostToolBatch', { tool_calls: [], ...agent })) rang.push(i);
  }
  assert.deepEqual(rang, [4, 6, 8]);
});

test('replay finds in a stored session what the hook would have heard', async (t) => {
  const p = project(t);
  const lines = [{ type: 'user', uuid: 'u', message: { content: 'go' } }];
  for (let i = 0; i < 6; i++) lines.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command: 'node make.js' } }] } }, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: [{ type: 'text', text: 'same' }] }] } });
  const path = join(p.base, 's.jsonl');
  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join('\n'));
  assert.deepEqual(await replay(path), { calls: 6, turns: 1, rings: [{ rule: 'repeat', count: 5, at: 5, callsLeft: 1 }] });
});

const readAll = (folder) => readdirSync(folder).map((f) => readFileSync(join(folder, f), 'utf8'));

test('the cost budget is worked out now and then, for all conversations together', (t) => {
  const p = project(t, { 'a.txt': '' });
  const found = p.order({ cost: 2 });
  const asked = [];
  const spend = ({ since }) => { asked.push(since); return { dollars: 0.75, until: since + 1 }; };
  const rang = [];
  for (let i = 1; i <= 10; i++) for (const agent_id of [undefined, 'a1']) if (overBudget(found, noteRequest(found, { session_id: 's', agent_id, transcript_path: '/p/s.jsonl' }, spend))) rang.push(`${i}${agent_id ?? ''}`);
  assert.deepEqual(rang, ['10', '10a1']); // 2.25 and 3.00 dollars of 2
  assert.equal(asked.length, 4);
  assert.deepEqual(asked.slice(2), [found.record.confirmed.at + 1, found.record.confirmed.at + 1]);
});

test('what was spent is read from the end of the transcript, only what is new', (t) => {
  const p = project(t);
  const s = new Transcript({ start: 1_000_000 }).user('go').answer().answer();
  const path = s.save(p.base);
  const all = spentSince({ input: { transcript_path: path }, since: 0 });
  assert.ok(all.dollars > 0.3 && all.dollars < 0.5, String(all.dollars)); // 50k tokens written at 8, then read at 0.2 dollars per million
  const none = spentSince({ input: { transcript_path: path }, since: all.until });
  assert.deepEqual(none, { dollars: 0, until: all.until });
  assert.ok(spentSince({ input: { transcript_path: path }, since: all.until - 1 }).dollars < 0.05);
});
