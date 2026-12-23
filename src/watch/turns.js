/** Groups the requests of a conversation by the message that started them. */
export function turnsOf(steps) {
  const turns = [];
  for (const step of steps) {
    if (step.human || !turns.length) turns.push([]);
    turns.at(-1).push(step);
  }
  return turns;
}

/**
 * Whether a finished turn looks like the end of a task. All signs must be clear, and at least one must say "done":
 * a commit, a passed check after the last edit, or a task list that has just been emptied.
 * @returns {{ done: boolean, reason: string }}
 */
export function taskBoundary(turn, { background = 0 } = {}) {
  const last = turn.at(-1);
  if (!last || last.stop !== 'end_turn') return { done: false, reason: 'still working' };
  if (background > 0) return { done: false, reason: 'background work is running' };
  if (last.asks) return { done: false, reason: 'the answer ends with a question' };
  const known = (field) => turn.findLast((s) => s[field] !== undefined)?.[field];
  if (known('todos') > 0) return { done: false, reason: 'open tasks' };
  if (known('check') === 'failed') return { done: false, reason: 'the last check failed' };
  const at = (test) => turn.findLastIndex(test);
  const edit = at((s) => s.edited?.length);
  if (at((s) => s.commit) > edit) return { done: true, reason: 'committed' };
  if (edit >= 0 && at((s) => s.check === 'passed') >= edit) return { done: true, reason: 'checks passed' };
  if (known('todos') === 0) return { done: true, reason: 'all tasks done' };
  return { done: false, reason: 'no sign that a task was finished' };
}
