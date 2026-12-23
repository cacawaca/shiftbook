import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { guardWait, safeWait, tellAgent } from '../src/guard.js';
import { runParts } from '../src/hooks.js';
import { agentTranscript, lastRequests } from '../src/ledger/tail.js';
import { isWait } from '../src/ledger/waits.js';
import { scratch, Transcript } from './support/transcript.js';

test('recognises commands that only wait', () => {
  for (const command of ['sleep 600', 'until grep -q ok log; do sleep 30; done', "timeout 590 bash -c 'until [ -f x ]; do sleep 5; done'", 'cd a && sleep 4m', 'for i in $(seq 40); do test -f a && break; sleep 15; done; tail a', 'Start-Sleep -Seconds 300', 'while (-not (Test-Path x)) { Start-Sleep 5 }']) assert.ok(isWait(command), command);
});

test('leaves work and short pauses alone', () => {
  for (const command of ['npm test', 'npm start & sleep 5; curl localhost', 'echo "sleep 600"', 'git commit -m "for a while; sleep 900"', '# sleep 600\nls', 'cat sleep.txt', 'node sleep-600.js', '', undefined]) assert.ok(!isWait(command), String(command));
});

const wait = (over = {}, input = {}) => ({ tool_name: 'Bash', tool_input: { command: 'until [ -f x ]; do sleep 5; done', timeout: 600_000, description: 'wait', ...input }, ...over });
const known = (lifetime, context = 100_000, requestAt = 0) => ({ now: 10_000, env: {}, state: () => ({ lifetime, context, requestAt }) });

test('shortens a wait that outlives the cache and changes nothing else', () => {
  const { hookSpecificOutput: out } = guardWait(wait(), known('5m'));
  assert.deepEqual(out.updatedInput, { command: 'until [ -f x ]; do sleep 5; done', timeout: 240_000, description: 'wait' });
  assert.equal(out.permissionDecision, undefined);
  assert.match(out.additionalContext, /run the same wait again with a timeout of 240000/);
});

test('stays silent when there is nothing to protect', () => {
  const silent = (input, options) => assert.equal(guardWait(input, options), null);
  silent(wait(), known('1h'));
  silent(wait({}, { timeout: 200_000 }), known('5m'));
  silent(wait({}, { timeout: undefined }), known('5m'));
  silent(wait({}, { run_in_background: true }), known('5m'));
  silent(wait({}, { command: 'npm run build' }), known('5m'));
  silent(wait(), known('5m', 5_000));
  silent(wait(), { env: {}, state: () => null });
  silent(wait(), { ...known('5m'), env: { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' } });
  silent({ tool_name: 'Read', tool_input: {} }, known('5m'));
  silent({}, known('5m'));
});

test('TaskOutput is shortened too, unless it does not block', () => {
  const call = (input) => guardWait({ tool_name: 'TaskOutput', tool_input: { task_id: 'a', ...input } }, known('5m'));
  assert.equal(call({ timeout: 600_000 }).hookSpecificOutput.updatedInput.timeout, 240_000);
  assert.equal(call({ timeout: 600_000, block: false }), null);
  assert.equal(call({}), null);
});

test('time already used since the last request is taken off, and an old transcript is not trusted', () => {
  assert.equal(safeWait({ lifetime: '5m', requestAt: 0, now: 0 }), 250_000);
  assert.equal(safeWait({ lifetime: '5m', requestAt: 0, now: 100_000 }), 150_000);
  assert.equal(safeWait({ lifetime: '5m', requestAt: 0, now: 280_000 }), 60_000);
  assert.equal(safeWait({ lifetime: '5m', requestAt: 0, now: 9_000_000 }), 250_000);
  assert.equal(safeWait({ lifetime: '5m', requestAt: NaN, now: 5 }), 250_000);
});

test('the lifetime comes from the transcript of the agent that calls, not from the main one', (t) => {
  const projects = scratch(t);
  const main = new Transcript({ session: 'm', lifetime: '1h' }).user('go').answer().save(projects);
  new Transcript({ session: 'm', agent: 'a1', lifetime: '5m' }).user('wait').answer().save(projects);
  const call = (agent) => guardWait(wait({ transcript_path: main, ...(agent && { agent_id: agent }) }), { env: {} });
  assert.equal(call(), null);
  assert.ok(call('a1').hookSpecificOutput.updatedInput.timeout <= 250_000);
  assert.equal(call('unknown'), null);
  assert.equal(agentTranscript(main, '../../etc/passwd'), null);
});

test('agents are told once at the start, unless their cache lasts an hour', (t) => {
  const projects = scratch(t);
  const main = new Transcript({ session: 'm' }).user('go').answer().save(projects);
  assert.match(tellAgent({ transcript_path: main }).hookSpecificOutput.additionalContext, /at most 4 minutes/);
  new Transcript({ session: 'm', agent: 'a1', lifetime: '1h' }).user('x').answer().save(projects);
  assert.equal(tellAgent({ transcript_path: main }), null);
});

test('the last request is found behind megabytes of later output', (t) => {
  const s = new Transcript().user('go').answer().tool('Read', { file_path: 'a' }, 'x'.repeat(1_500_000));
  const [last] = lastRequests(s.save(scratch(t)));
  assert.equal(last.model, 'claude-opus-5-5');
  assert.equal(last.id, `msg-${s.session}-main-1`);
});

const cli = fileURLToPath(new URL('../bin/shiftbook.js', import.meta.url));
test('a hook never fails, whatever it is given', (t) => {
  const home = scratch(t);
  const broken = join(home, 'broken.jsonl');
  writeFileSync(broken, 'not json\n{"type":"assistant"');
  for (const name of ['PreToolUse', 'SubagentStart', 'Stop', 'SessionStart', 'UserPromptExpansion', 'constructor', undefined]) {
    const base = { hook_event_name: name, session_id: 's', command_name: 'shiftbook:handover' };
    for (const input of ['', '{', '[]', 'null', JSON.stringify(wait({ ...base, transcript_path: broken, source: 'clear' })), JSON.stringify(wait({ ...base, transcript_path: join(home, 'missing', 'x.jsonl'), source: 'resume' }))]) {
      const { status, stdout, stderr } = spawnSync(process.execPath, [cli, 'hook'], { input, encoding: 'utf8', env: { ...process.env, SHIFTBOOK_HOME: home, SHIFTBOOK_DEBUG: '' } });
      assert.equal(status, 0);
      assert.equal(stderr, '');
      if (stdout) JSON.parse(stdout);
    }
  }
});

test('several parts share one process: the stricter decision wins and nothing is approved', async () => {
  const say = (own, rest = {}) => ({ run: async () => ({ ...rest, hookSpecificOutput: own }) });
  const seen = [];
  const parts = {
    PreToolUse: [
      { name: 'broken', run: async () => { throw new Error('x'); } },
      say({ updatedInput: { command: 'b' }, additionalContext: 'one' }), { name: 'later', run: async (input) => { seen.push(input.tool_input.command); return null; } },
      say({ permissionDecision: 'allow', additionalContext: 'two' }, { systemMessage: 'm' }),
    ],
  };
  const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'a' } };
  assert.deepEqual(await runParts(input, parts), { systemMessage: 'm', hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'one\n\ntwo', updatedInput: { command: 'b' } } });
  assert.deepEqual(seen, ['b']);
  parts.PreToolUse.push(say({ permissionDecision: 'ask', permissionDecisionReason: 'why ask' }), say({ permissionDecision: 'deny', permissionDecisionReason: 'why not' }));
  const { hookSpecificOutput: out } = await runParts(input, parts);
  assert.equal(out.permissionDecision, 'deny');
  assert.equal(out.permissionDecisionReason, 'why not');
  assert.equal(out.updatedInput, undefined);
  parts.PreToolUse = [{ name: 'other tool', tools: /^Read$/, run: async () => ({ systemMessage: 'no' }) }];
  assert.equal(await runParts(input, parts), null);
});
