import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { claimOf } from '../src/accept/claim.js';
import { CHECK, project } from './support/project.js';

const base = { 'check.mjs': CHECK, 'src.txt': 'wrong\n' };

test('claims are told from questions, refusals and reports', () => {
  for (const m of ['Done. All tests pass.', 'I fixed the bug and the suite passes.', 'The refund flow is implemented.', 'Готово, все тесты проходят.', 'Исправил расчёт.', '**All set!**']) assert.equal(claimOf(m), 'done', m);
  for (const m of ['Should I also change the schema?', 'Done with step 1. Shall I go on?', 'Сделать ещё и экспорт?']) assert.equal(claimOf(m), 'asks', m);
  for (const m of ['The tests still fail.', 'This is not done yet.', 'Не удалось запустить сборку.', 'I stopped because the shell was denied. The test passes only if the value is right.']) assert.equal(claimOf(m), 'denies', m);
  for (const m of ['I looked at the parser; it has three stages.', 'I created src/note.js. I did not run the proof; shiftbook will run it.', 'Once this is done, the export will be fixed too.', '`done` is a flag of the parser.', '']) assert.equal(claimOf(m), 'open', m);
  assert.equal(claimOf('The parser is fixed, but the export is not finished.'), 'mixed');
});

test('at Stop a false claim goes back once, then the user is told', (t) => {
  const p = project(t, base);
  p.order();
  const work = () => p.hook('PostToolBatch', { tool_calls: [{ tool_name: 'Edit', tool_input: { file_path: 'src.txt', old_string: `${Math.random()}`, new_string: 'x' }, tool_response: 'The file has been updated' }] });
  const stop = (message, more) => p.hook('Stop', { last_assistant_message: message, stop_hook_active: false, background_tasks: [], ...more });
  assert.equal(stop('Done.'), null, 'nothing was done in this turn');
  work();
  assert.equal(stop('Which format do you want?'), null);
  assert.equal(stop('Done.', { background_tasks: [{ type: 'shell' }] }), null);
  const back = stop('Done, it works now.');
  assert.equal(back.decision, undefined);
  assert.match(back.hookSpecificOutput.additionalContext, /exit code 1, not 0[\s\S]*src\.txt is wrong/);
  const second = stop('Done, really.', { stop_hook_active: true });
  assert.equal(second.hookSpecificOutput, undefined);
  assert.match(second.systemMessage, /failed/);
  work();
  assert.equal(stop('Done.').hookSpecificOutput, undefined, 'also when another hook resets the flag');
  p.write('src.txt', 'right');
  work();
  assert.match(stop('The fix is in, I did not run anything.').systemMessage, /accepted/);
});

test('at Stop a true claim is accepted without another request, and not checked twice', (t) => {
  const p = project(t, { ...base, 'src.txt': 'right' });
  p.order();
  const work = () => p.hook('PostToolBatch', { tool_calls: [{ tool_name: 'Bash', tool_input: { command: 'node build.js' }, tool_response: 'ok' }] });
  work();
  const out = p.hook('Stop', { last_assistant_message: 'Done.' });
  assert.deepEqual([out.hookSpecificOutput, /accepted/.test(out.systemMessage)], [undefined, true]);
  work();
  assert.equal(p.hook('Stop', { last_assistant_message: 'Done.' }), null);
  p.write('src.txt', 'wrong');
  work();
  const denied = p.hook('Stop', { last_assistant_message: 'The text is not finished.' });
  assert.deepEqual([denied.hookSpecificOutput, /stale/.test(denied.systemMessage)], [undefined, true], 'nothing is run for work that is not finished');
  work();
  const quiet = p.hook('Stop', { last_assistant_message: 'I changed the text.' });
  assert.deepEqual([quiet.hookSpecificOutput, /failed/.test(quiet.systemMessage)], [undefined, true], 'not claiming anything is no way around the proof');
});

test('nothing is written into the project but the draft', (t) => {
  const p = project(t, { ...base, 'src.txt': 'right' });
  p.order();
  p.cli(['order', 'prove']);
  assert.deepEqual(readdirSync(p.root).sort(), ['.git', '.shiftbook', 'check.mjs', 'src.txt']);
  assert.ok(existsSync(join(p.home, 'orders')));
});
