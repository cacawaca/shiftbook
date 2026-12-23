import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseOrder, writeOrder } from '../src/orders/format.js';
import { touchesLimit } from '../src/orders/limits.js';
import { project } from './support/project.js';

const order = (fields) => parseOrder(writeOrder({ title: 'X', goal: 'g', proof: ['true-check'], ...fields }));

test('edits outside the limits are refused, inside they are not', (t) => {
  const p = project(t, { 'src/a.js': '', 'db/x.sql': '' });
  const o = order({ change: ['src/**', 'db'], neverChange: ['src/gen/**'] });
  const edit = (path, more) => touchesLimit(o, p.root, { tool_name: 'Edit', tool_input: { file_path: path }, cwd: p.root, ...more });
  for (const path of ['src/a.js', 'src/new/b.js', join(p.root, 'db', 'x.sql'), './src/../src/a.js']) assert.equal(edit(path), null, path);
  for (const path of ['README.md', 'src/gen/x.js', 'src/../README.md', join(p.base, 'other.txt'), '.shiftbook/orders/x.md']) assert.ok(edit(path), path);
  assert.equal(edit(join(p.base, 'scratch', 'n.txt'), { scratchpad_dir: join(p.base, 'scratch') }), null);
  assert.match(edit('README.md'), /src\/\*\*/);
});

test('without a list of allowed paths only "never" counts', (t) => {
  const p = project(t);
  const o = order({ neverChange: ['db/**'] });
  const edit = (path) => touchesLimit(o, p.root, { tool_name: 'Write', tool_input: { file_path: path }, cwd: p.root });
  assert.equal(edit('anything.md'), null);
  assert.equal(edit(join(p.base, 'elsewhere.md')), null);
  assert.ok(edit('db/x.sql'));
});

test('forbidden commands are found inside longer ones, and look-alikes are not', (t) => {
  const p = project(t);
  const o = order({ neverRun: ['git push', 'npm publish'] });
  const run = (command) => touchesLimit(o, p.root, { tool_name: 'Bash', tool_input: { command } });
  for (const c of ['git push', 'npm test && git push -f origin main', 'git -C sub push', 'if x; then git push; fi', 'bash -c "git push"', 'echo $(git push)', 'sudo npm publish', '/usr/bin/git push']) assert.ok(run(c), c);
  for (const c of ['git status', 'echo "git push"', 'grep -r "npm publish" docs', 'git log --grep=push', 'npm run publish-docs']) assert.equal(run(c), null, c);
});

test('the agent cannot confirm the order or change its stored copy by a command', (t) => {
  const p = project(t);
  const run = (command) => touchesLimit(order({}), p.root, { tool_name: 'Bash', tool_input: { command } });
  for (const c of ['shiftbook order accept', 'node x/cli/shiftbook.js order close', 'claude -p "/shiftbook:order accept"', 'sed -i s/a/b/ .shiftbook/orders/x.md', 'echo {} > ~/.claude/shiftbook/orders/x/current.json', 'rm -r ~/.claude/shiftbook/bell/']) assert.ok(run(c), c);
  for (const c of ['shiftbook order show', 'shiftbook order prove', 'cat .shiftbook/orders/x.md', 'npm test']) assert.equal(run(c), null, c);
});
