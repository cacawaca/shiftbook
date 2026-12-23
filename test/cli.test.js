import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { projectSlug } from '../src/handover/sessions.js';
import { scratch, Transcript } from './support/transcript.js';

const cli = fileURLToPath(new URL('../cli/shiftbook.js', import.meta.url));

/** A private Claude config folder with some history, so that nothing outside of it can be read or changed. */
function world(t) {
  const config = scratch(t);
  const project = join(config, 'shop');
  mkdirSync(project);
  writeFileSync(join(config, 'settings.json'), '{"model":"opus"}');
  for (let i = 0; i < 10; i++) {
    const s = new Transcript({ session: `s${i}`, cwd: project, start: Date.now() - (11 - i) * 864e5 }).attachment({ type: 'skill_listing', names: ['pdf'], content: `- pdf: ${'words about files '.repeat(30)}` }).user(`task ${i}`);
    for (let k = 0; k < 6; k++) s.tool('Read', { file_path: join(project, `${k}.js`) }, 'x'.repeat(5000));
    s.answer(['Done.']).save(join(config, 'projects'), projectSlug(project));
  }
  const env = { ...process.env, CLAUDE_CONFIG_DIR: config, SHIFTBOOK_HOME: join(config, 'shiftbook'), CLAUDE_CODE_ENTRYPOINT: 'cli' };
  const run = (args, input = '') => spawnSync(process.execPath, [cli, ...args], { cwd: project, env, input, encoding: 'utf8' });
  return { config, project, run, transcript: join(config, 'projects', projectSlug(project), 's9.jsonl') };
}
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));

test('exit codes and help', (t) => {
  const { run } = world(t);
  assert.equal(run(['--help']).status, 0);
  assert.match(run(['--version']).stdout, /^\d+\.\d+\.\d+\n$/);
  for (const args of [[], ['nonsense'], ['bill', '--nope'], ['bill', '--days', 'x'], ['bill', 'extra']]) assert.equal(run(args).status, 2, args.join(' '));
  const { status, stderr } = run(['now', '--project', join('no', 'such')]);
  assert.equal(status, 1);
  assert.match(stderr, /^shiftbook now: no Claude Code session found/);
});

test('every report works as text and as JSON', (t) => {
  const { run } = world(t);
  for (const name of ['bill', 'now', 'light', 'replay', 'check-model']) {
    const text = run([name]);
    assert.equal(text.status, 0, `${name}: ${text.stderr}`);
    assert.doesNotMatch(text.stdout, /NaN|undefined|Infinity|\[object/, name);
    JSON.parse(run([name, '--json']).stdout);
  }
});

test('light changes nothing without --write, and undo restores the file', (t) => {
  const { run, project } = world(t);
  const path = join(project, '.claude', 'settings.local.json');
  assert.match(run(['light']).stdout, /Nothing was changed/);
  assert.ok(!existsSync(path));
  assert.equal(run(['light', '--write']).status, 0);
  assert.deepEqual(json(path), { skillOverrides: { pdf: 'name-only' } });
  assert.equal(run(['light', '--undo']).status, 0);
  assert.deepEqual(json(path), {});
  assert.equal(run(['light', '--undo']).status, 1);
});

test('setup and uninstall leave the settings as they were', (t) => {
  const { run, config } = world(t);
  const settings = join(config, 'settings.json');
  assert.match(run(['setup']).stdout, /Nothing was changed/);
  assert.ok(!existsSync(join(config, 'shiftbook')));
  assert.equal(run(['setup', '--write']).status, 0);
  const { statusLine, model } = json(settings);
  assert.equal(model, 'opus');
  const script = /"(.+)"/.exec(statusLine.command)[1];
  const input = JSON.stringify({ model: { id: 'claude-opus-5-5' }, transcript_path: join(config, 'projects', 'x', 's.jsonl'), context_window: { current_usage: { cache_read_input_tokens: 200_000 } }, prompt_cache: { warm: true } });
  const shown = spawnSync(process.execPath, [script], { input, encoding: 'utf8', env: { ...process.env, SHIFTBOOK_HOME: join(config, 'shiftbook') } });
  assert.match(shown.stdout, /^200k context · next request \$0\.040/);
  assert.equal(run(['uninstall', '--write']).status, 0);
  assert.deepEqual(json(settings), { model: 'opus' });
  assert.ok(!existsSync(join(config, 'shiftbook', 'ledger')));
});

test('setup does not replace a status line that is already there', (t) => {
  const { run, config } = world(t);
  const mine = { statusLine: { type: 'command', command: 'my-line' } };
  writeFileSync(join(config, 'settings.json'), JSON.stringify(mine));
  assert.match(run(['setup', '--write']).stdout, /left alone/);
  assert.deepEqual(json(join(config, 'settings.json')), mine);
});

test('hand-over by command goes to the next session once, and not to a script', (t) => {
  const { run, transcript } = world(t);
  const start = (source) => run(['hook'], JSON.stringify({ hook_event_name: 'SessionStart', source, transcript_path: transcript, session_id: 'new' })).stdout;
  const ask = { hook_event_name: 'UserPromptExpansion', command_name: 'shiftbook:handover', transcript_path: transcript, session_id: 's9' };
  const asked = JSON.parse(run(['hook'], JSON.stringify({ ...ask, command_args: 'write the tests' })).stdout);
  assert.equal(asked.decision, 'block');
  assert.match(asked.reason, /because its cache has expired/);
  assert.equal(start('compact'), '');
  assert.match(JSON.parse(start('clear')).hookSpecificOutput.additionalContext, /write the tests/);
  assert.equal(start('clear'), '');
  assert.match(run(['handover', '--print', 'next thing']).stdout, /next thing/);
});

test('coming back to a big cold session is announced, to a small or warm one not', (t) => {
  const { run } = world(t);
  const resume = (over) => run(['hook'], JSON.stringify({ hook_event_name: 'SessionStart', source: 'resume', transcript_path: '/a/b/c.jsonl', context_tokens: 300_000, prompt_cache_likely_expired: true, estimated_cache_write_usd: 2.4, ...over })).stdout;
  assert.match(JSON.parse(resume()).systemMessage, /300k tokens again, about \$2\.40/);
  assert.equal(resume({ context_tokens: 30_000 }), '');
  assert.equal(resume({ prompt_cache_likely_expired: false }), '');
});

test('the end of a task in a big session is mentioned once', (t) => {
  const { run, config, project } = world(t);
  const folder = projectSlug(project);
  for (let i = 0; i < 6; i++) {
    const s = new Transcript({ session: `big${i}`, cwd: project, first: 320_000, start: Date.now() - (9 - i) * 3600_000 }).user('go');
    for (let k = 0; k < 90; k++) { if (k % 10 === 9) s.answer(['ok']).user('more'); s.tool('Bash', { command: 'ls' }, 'a'); }
    s.answer(['end']).save(join(config, 'projects'), folder);
  }
  run(['setup', '--write']);
  const path = new Transcript({ session: 'now', cwd: project, first: 330_000 }).user('fix').tool('Edit', { file_path: 'a', old_string: 'a', new_string: 'b' }).tool('Bash', { command: 'git commit -am x' }).answer(['Committed.']).save(join(config, 'projects'), folder);
  const stop = (over = {}) => run(['hook'], JSON.stringify({ hook_event_name: 'Stop', transcript_path: path, session_id: 'now', last_assistant_message: 'Committed.', background_tasks: [], ...over })).stdout;
  assert.equal(stop({ background_tasks: [{ id: 'x' }] }), '');
  assert.equal(stop({ last_assistant_message: 'Shall I push?' }), '');
  assert.match(JSON.parse(stop()).systemMessage, /good moment for a new session \(committed\)[\s\S]*\/shiftbook:handover/);
  assert.equal(stop(), '');
});

test('with a warm cache the agent adds its own paragraph, without secrets', (t) => {
  const { run, config, project } = world(t);
  const path = new Transcript({ session: 'warm', cwd: project, start: Date.now() - 60_000 }).user('build it').answer(['Built.']).save(join(config, 'projects'), projectSlug(project));
  const hook = (event, over) => run(['hook'], JSON.stringify({ hook_event_name: event, transcript_path: path, session_id: 'warm', command_name: 'shiftbook:handover', command_args: '', ...over })).stdout;
  assert.equal(JSON.parse(hook('UserPromptExpansion')).decision, undefined);
  assert.equal(hook('Stop', { session_id: 'another', last_assistant_message: 'not mine' }), '');
  assert.match(JSON.parse(hook('Stop', { last_assistant_message: 'We chose cookies. password=hunter2secret' })).systemMessage, /Type \/clear now/);
  assert.equal(hook('Stop', { last_assistant_message: 'later answer' }), '');
  const { hookSpecificOutput: { additionalContext: text } } = JSON.parse(hook('SessionStart', { source: 'clear' }));
  assert.ok(text.indexOf('We chose cookies') < text.indexOf('build it'));
  assert.doesNotMatch(text, /hunter2|not mine|later answer/);
  assert.equal(JSON.parse(hook('UserPromptExpansion', { command_args: 'quick tidy up' })).decision, 'block');
  assert.match(JSON.parse(hook('SessionStart', { source: 'clear' })).hookSpecificOutput.additionalContext, /tidy up/);
});
