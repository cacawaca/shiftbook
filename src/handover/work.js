const ONE_DAY = /^\S+ \S+ \d+ \d+ /; // a fixed day and month: it repeats in a year at the earliest
const HEAD = 600; // characters of a tool result that say how a task was started

/** Follows commands, agents and timers that go on after the call that started them, from what the transcript says. */
export class Work {
  tasks = new Map();
  timers = new Map();
  waiting = []; // messages that were typed but not yet given to Claude

  started(id, task) { this.tasks.set(id, { ...this.tasks.get(id), id, done: false, ...task }); }

  finished(id) {
    const task = this.tasks.get(id);
    if (task) task.done = true;
  }

  onResult({ name, input = {} }, text, isError, { timestamp, toolUseResult }) {
    if (isError) return;
    const result = toolUseResult && typeof toolUseResult === 'object' ? toolUseResult : {};
    const time = Date.parse(timestamp) || 0;
    if (name === 'Agent' || name === 'Task') {
      if (result.agentId && result.status === 'async_launched') this.started(result.agentId, { kind: 'subagent', what: input.description, output: result.outputFile, time });
    } else if (name === 'SendMessage') {
      // A finished agent that gets a message works again.
      if (result.resumedAgentId) this.started(result.resumedAgentId, { kind: 'subagent', what: this.tasks.get(result.resumedAgentId)?.what ?? input.summary, time });
    } else if (name === 'Monitor') {
      if (result.taskId) this.started(result.taskId, { kind: 'monitor', what: input.description ?? input.command, time, ...(!result.persistent && result.timeoutMs && { until: time + result.timeoutMs }) });
    } else if (name === 'TaskStop' || name === 'KillShell') this.finished(input.task_id ?? input.shell_id);
    else if (name === 'CronCreate') {
      if (result.id) this.timers.set(result.id, { id: result.id, when: result.humanSchedule ?? input.cron, what: input.prompt, due: result.recurring && !ONE_DAY.test(input.cron) ? undefined : Date.parse(result.nextFireAt) || undefined });
    } else if (name === 'CronDelete') this.timers.delete(input.id);
    else if (name === 'ScheduleWakeup') this.timers.set('wakeup', { id: 'wakeup', due: time + (Number(input.delaySeconds) || 0) * 1000, what: input.reason ?? input.prompt });
    else {
      const id = result.backgroundTaskId ?? /\bbackground (?:with )?\(?ID: ([\w-]+)/i.exec(text.slice(0, HEAD))?.[1];
      if (id) this.started(id, { kind: 'command', what: input.description ?? input.command, output: outputFile(text), time });
    }
  }

  /** Reads the notices that Claude Code puts into the conversation when a task ends. */
  onNotice(text) {
    for (const [, notice] of String(text).matchAll(/<task-notification>([\s\S]*?)(?:<\/task-notification>|$)/g)) {
      const id = /<task-id>\s*([\w-]+)/.exec(notice)?.[1];
      if (id && /<status>\s*(?:completed|failed|killed|stopped|cancelled|expired|timed)/i.test(notice)) this.finished(id);
    }
  }

  onQueue({ operation, content }) {
    if (operation === 'enqueue') this.waiting.push(String(content ?? ''));
    else if (operation === 'dequeue') this.waiting.shift();
    else if (operation === 'remove') {
      const at = this.waiting.indexOf(String(content ?? ''));
      if (at >= 0) this.waiting.splice(at, 1);
    } else if (operation === 'popAll') this.waiting = [];
    this.onNotice(content ?? '');
  }

  open(until) {
    return {
      running: [...this.tasks.values()].filter((t) => !t.done && !(t.until < until)).map(({ done, until: _, ...t }) => t),
      timers: [...this.timers.values()].filter((t) => t.due === undefined || t.due > until),
      queued: this.waiting.filter((text) => text.trim() && !/^\s*</.test(text)),
    };
  }
}

const outputFile = (text) => /output is being written to:\s*(\S.*?\.output)\b/i.exec(text)?.[1] ?? null;
