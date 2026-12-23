import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { change, undo } from '../src/changes.js';
import { conversations, PRICES, readAll } from '../src/ledger/index.js';
import { mergeChanges, propose } from '../src/light/propose.js';
import { readSetup } from '../src/light/setup.js';
import { startUsage } from '../src/light/usage.js';
import { applyChange, revertChange } from '../src/settings.js';
import { scratch, Transcript } from './support/transcript.js';

const DAY = 864e5;
const long = (name) => `- ${name}: ${'does something useful for a certain kind of file '.repeat(8)}`;

function history(t, { sessions = 10, use = () => null } = {}) {
  const projects = scratch(t);
  for (let i = 0; i < sessions; i++) {
    const s = new Transcript({ session: `s${i}`, start: Date.now() - (12 - i) * DAY })
      .attachment({ type: 'skill_listing', names: ['pdf', 'kit:draw'], content: `${long('pdf')}\n${long('kit:draw')}` })
      .attachment({ type: 'mcp_instructions_delta', addedNames: ['my notes', 'plugin:kit:board'], addedBlocks: ['## my notes\n' + 'Use it for notes. '.repeat(60), '## board\n' + 'Boards. '.repeat(90)] })
      .user('hello');
    const call = use(i);
    if (call) s.tool(call.name, call.input ?? {});
    s.answer().save(projects);
  }
  return projects;
}

function setup(t, { hooks = false } = {}) {
  const [configDir, project] = [scratch(t), scratch(t)];
  const plugin = join(configDir, 'plugins', 'cache', 'kit');
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), '{"name":"kit"}');
  if (hooks) { mkdirSync(join(plugin, 'hooks')); writeFileSync(join(plugin, 'hooks', 'hooks.json'), '{}'); }
  writeFileSync(join(configDir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'kit@shop': true, 'off@shop': false } }));
  writeFileSync(join(configDir, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'kit@shop': [{ installPath: plugin }] } }));
  const stateFile = join(configDir, '.claude.json');
  writeFileSync(stateFile, JSON.stringify({ mcpServers: { 'my notes': {} } }));
  return { setup: readSetup({ project, configDir, stateFile }), project };
}

const proposals = async (t, projects, known) => {
  const usage = startUsage(conversations(await readAll({ dir: projects, home: scratch(t) })), PRICES);
  return propose(usage, known).rows.filter((r) => r.proposed);
};

test('proposes what was never used, with the documented setting for each kind', async (t) => {
  const found = await proposals(t, history(t), setup(t).setup);
  assert.deepEqual(mergeChanges(found), {
    enabledPlugins: { 'kit@shop': false }, deniedMcpServers: [{ serverName: 'my notes' }], skillOverrides: { pdf: 'name-only' },
  });
  assert.ok(found.every((r) => r.dollars > 0));
});

test('one use of any part protects it', async (t) => {
  const known = setup(t).setup;
  const names = async (use) => (await proposals(t, history(t, { use }), known)).map((r) => r.name).sort();
  assert.deepEqual(await names((i) => (i === 2 ? { name: 'mcp__plugin_kit_board__add' } : null)), ['my notes', 'pdf']);
  assert.deepEqual(await names((i) => (i === 2 ? { name: 'mcp__my_notes__add' } : null)), ['kit', 'pdf']);
  assert.deepEqual(await names((i) => (i === 2 ? { name: 'Skill', input: { skill: 'draw' } } : null)), ['my notes', 'pdf']);
});

test('does not propose with little history, nor a plugin that works without being called', async (t) => {
  assert.deepEqual(await proposals(t, history(t, { sessions: 5 }), setup(t).setup), []);
  const found = await proposals(t, history(t), setup(t, { hooks: true }).setup);
  assert.ok(!found.some((r) => r.name === 'kit'));
});

test('large built-in tools that were never used are proposed, used ones and basic ones are not', async (t) => {
  const definitions = [['Artifact', 4000], ['Workflow', 900], ['Bash', 900], ['Read', 900]].map(([name, size]) => ({ name, description: 'word '.repeat(size) }));
  const projects = scratch(t);
  for (let i = 0; i < 10; i++) {
    const s = new Transcript({ session: `s${i}`, start: Date.now() - (12 - i) * DAY }).attachment({ type: 'prompt_snapshot', systemPrompt: ['x'], tools: definitions }).user('hi');
    if (i === 3) s.tool('Workflow', {});
    s.answer().save(projects);
  }
  assert.deepEqual(mergeChanges(await proposals(t, projects, setup(t).setup)), { enableArtifact: false });
  assert.deepEqual(applyChange({ permissions: { deny: ['A'], allow: ['B'] } }, { permissions: { deny: ['C'] } }), { permissions: { deny: ['A', 'C'], allow: ['B'] } });
});

test('a server that is not in the settings is left alone', async (t) => {
  const known = setup(t).setup;
  known.servers.clear();
  assert.ok(!(await proposals(t, history(t), known)).some((r) => r.kind === 'server'));
});

test('writing keeps other settings and a copy; undo takes back only its own change', (t) => {
  const [dir, home] = [scratch(t), scratch(t)];
  const path = join(dir, 'settings.local.json');
  const original = '{"permissions":{"allow":["Bash(ls)"]},"enabledPlugins":{"a@b":true},"deniedMcpServers":[{"serverName":"old"}]}';
  writeFileSync(path, original);
  const wanted = { enabledPlugins: { 'a@b': false, 'kit@shop': false }, deniedMcpServers: [{ serverName: 'old' }, { serverName: 'new' }] };
  const { backup } = change({ path, change: wanted, home, label: 'light' });
  assert.equal(readFileSync(backup, 'utf8'), original);
  const written = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(written.permissions, { allow: ['Bash(ls)'] });
  assert.deepEqual(written.deniedMcpServers, [{ serverName: 'old' }, { serverName: 'new' }]);
  assert.equal(change({ path, change: wanted, home, label: 'light' }).changed, false);
  // Edited by hand in between: that must survive.
  writeFileSync(path, JSON.stringify({ ...written, model: 'opus' }));
  assert.equal(undo({ home, match: () => true }).length, 1);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { ...JSON.parse(original), model: 'opus' });
  assert.equal(undo({ home, match: () => true }).length, 0);
});

test('broken settings are not touched', (t) => {
  const [dir, home] = [scratch(t), scratch(t)];
  const path = join(dir, 'settings.json');
  writeFileSync(path, '{ "a": 1, // comment\n }');
  assert.throws(() => change({ path, change: { b: 1 }, home, label: 'x' }), /not valid JSON/);
  assert.equal(readFileSync(path, 'utf8'), '{ "a": 1, // comment\n }');
  assert.deepEqual(readdirSync(home), []);
  assert.ok(!existsSync(join(dir, 'backups')));
});

test('revert is the inverse of apply', () => {
  const samples = [{}, { a: { x: 1 } }, { list: [1, { n: 1 }] }, { a: { y: 2 }, list: [], statusLine: { command: 'old' } }];
  const changes = [{ a: { y: 1 } }, { list: [{ n: 1 }, 2] }, { statusLine: { command: 'new' } }, { flag: true, a: { x: 0, z: 1 } }, { a: { deep: { list: ['n'] } } }];
  for (const before of samples) for (const wanted of changes) assert.deepEqual(revertChange(applyChange(before, wanted), wanted, before), before, JSON.stringify([before, wanted]));
});
