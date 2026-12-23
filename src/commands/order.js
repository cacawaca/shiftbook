import { relative } from 'node:path';
import { answer } from '../orders/answer.js';
import { newDraft, projectOf } from '../orders/store.js';
import { say } from '../orders/words.js';

const VERBS = ['new', 'show', 'accept', 'prove', 'close'];

/** A person at a terminal, and not a tool of Claude Code. */
export const attended = (env = process.env, input = process.stdin) => Boolean(input.isTTY) && !env.CLAUDE_CODE_CHILD_SESSION;

/** shiftbook order new|show|accept|prove|close */
export async function run({ args = [], project = process.cwd(), json, ...fields }) {
  const [verb = 'show', ...rest] = args;
  if (!VERBS.includes(verb)) { console.error(`Unknown: order ${verb}. Use one of: ${VERBS.join(', ')}`); return 2; }
  if (verb === 'new') {
    const title = rest.join(' ').trim();
    if (!title) { console.error('Give the order a title: shiftbook order new "Refunds for closed orders"'); return 2; }
    let path;
    try { path = newDraft(projectOf(project), { title, ...draftFields(fields) }); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      console.error(say.exists(error.path));
      return 1;
    }
    console.log(say.draft(relative(process.cwd(), path) || path));
    return 0;
  }
  const done = await answer({ verb, name: rest.join(' ').trim(), from: project, by: 'terminal', attended: attended() });
  if (json) console.log(JSON.stringify(done.result ?? { ok: done.ok, text: done.text }, null, 2));
  else (done.ok || verb === 'prove' ? console.log : console.error)(done.text);
  return done.ok ? 0 : 1;
}

const draftFields = (o) => ({
  goal: o.goal, change: o.change, neverChange: o['never-change'], neverRun: o['never-run'], never: o.never,
  proof: o.proof, ask: o.ask, cost: o.cost, requests: o.requests,
});

const many = { type: 'string', multiple: true };
/** Options for `parseArgs`, to be added to those of the other commands. */
export const OPTIONS = {
  goal: { type: 'string' }, change: many, 'never-change': many, 'never-run': many, never: many, proof: many, ask: many,
  cost: { type: 'string' }, requests: { type: 'string' },
};
