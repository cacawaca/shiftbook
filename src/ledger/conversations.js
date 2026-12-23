import { contextOf } from './cost.js';

/**
 * Turns records into a flat list of conversations in time order. Resumed and forked sessions
 * repeat earlier requests; those keep their place in the context but are marked `copy` and not billed again.
 */
export function conversations(records) {
  const all = [];
  for (const record of records) {
    for (const [key, talk] of Object.entries(record.conversations)) {
      const steps = talk.steps.filter((step) => contextOf(step) > 0);
      if (!steps.length) continue;
      all.push({
        session: record.session, folder: record.folder, cwd: record.cwd, agent: record.agent || key !== 'main', key,
        path: record.path, tools: talk.loaded.tools ?? record.tools, loaded: talk.loaded, steps, ended: talk.next,
      });
    }
  }
  all.sort((a, b) => a.steps[0].t - b.steps[0].t);
  const seen = new Set();
  for (const talk of all) {
    talk.steps = talk.steps.map((step) => {
      const copy = seen.has(step.id);
      seen.add(step.id);
      return copy ? { ...step, copy } : step;
    });
  }
  return all;
}

export const billed = (talk) => talk.steps.filter((step) => !step.copy);
