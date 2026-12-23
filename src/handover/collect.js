import { existsSync, readdirSync } from 'node:fs';
import { isAbsolute, join, posix } from 'node:path';
import { findChecks } from '../shell/find.js';
import { coreCommand, isOneOff, outcome } from './commands.js';
import { readEntries } from './sessions.js';
import { Work } from './work.js';

const SHELLS = new Set(['Bash', 'PowerShell']);
const EDITORS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const slashes = (path) => path.replace(/\\/g, '/');

const blocks = (entry) => (Array.isArray(entry.message?.content) ? entry.message.content : []);
const textOf = (content) => (typeof content === 'string' ? content
  : Array.isArray(content) ? content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n') : '');

/** The words a person typed, or null for tool results and messages made by the app. */
export function userText(entry) {
  if (entry.type !== 'user' || entry.isMeta || entry.isSidechain || entry.isCompactSummary) return null;
  if (entry.origin?.kind && entry.origin.kind !== 'human') return null;
  if (entry.turnOrigin?.kind && !['human', 'sdk'].includes(entry.turnOrigin.kind)) return null;
  if (blocks(entry).some((b) => b?.type === 'tool_result')) return null;
  const raw = textOf(entry.message?.content);
  const command = /<command-name>\s*([^<]+?)\s*<\/command-name>/.exec(raw);
  if (command) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(raw)?.[1].trim();
    return args ? `${command[1]} ${args}` : null; // a bare /clear or /model says nothing about the task
  }
  const text = raw.replace(/<(system-reminder|local-command-\w+|task-notification|ide_\w+)\b[^>]*>[\s\S]*?<\/\1>/g, '')
    .replace(/^\[Request interrupted by user[^\]]*\]\s*$/gm, '').trim();
  return text || null;
}

/** A message typed while Claude was working is stored as an attachment, not as a message. */
function typedAhead({ type, attachment, isSidechain }) {
  if (type !== 'attachment' || attachment?.type !== 'queued_command' || isSidechain) return null;
  if (attachment.origin?.kind ? attachment.origin.kind !== 'human' : !attachment.humanTurn) return null;
  return textOf(attachment.prompt).trim() || null;
}

// Notices of the app, and commands to the app itself, say nothing about the work.
const NOT_SAID = /^(?:<(?:side-sessions-event|system-reminder|task-notification|agent-message|local-command)|\/(?:model|effort|compact|clear|usage|context|cost|config|status|resume|login|logout|plugin|mcp|permissions|memory|help|fast|exit|shiftbook:handover)\b[^\n]*$)/;

/** What a person said in this entry, whether it was typed in turn or ahead. */
function spoken(entry) {
  const text = userText(entry) ?? typedAhead(entry);
  if (!text || NOT_SAID.test(text)) return null;
  return text.replace(/<\/?pasted_content[^>]*>\s*/g, (tag) => (tag[1] === '/' ? '' : '[pasted] ')).trim() || null;
}

/** Reads one transcript (and those of its subagents) into the facts a hand-over needs. */
export async function collect(path) {
  const state = {
    cwd: null, branch: null, started: null, ended: null, compactions: 0,
    messages: [], answers: [], files: new Map(), failures: new Map(), checks: new Map(), tasks: new Map(), editTimes: [], work: new Work(), main: true,
  };
  await readTranscript(path, state);
  // Files of subagents are part of the result; their failed attempts, checks and own task lists are noise.
  const agent = { ...state, main: false, failures: new Map(), checks: new Map(), tasks: new Map(), work: new Work() };
  for (const file of subagentFiles(join(path.replace(/\.jsonl$/, ''), 'subagents'))) await readTranscript(file, agent);

  const { cwd } = state;
  const files = [...state.files.values()].map((f) => ({ ...f, path: relativeTo(cwd, f.path) }));
  const ended = Date.parse(state.ended) || Date.now();
  const { running, timers, queued } = state.work.open(ended);
  const said = new Set(state.messages.map((m) => m.text));
  return {
    cwd, branch: state.branch, started: state.started, ended: state.ended, compactions: state.compactions,
    messages: state.messages, answers: state.answers, running, timers, queued: queued.filter((text) => !said.has(text.trim()) && !text.trim().startsWith('/')),
    files: files.filter((f) => !isOutside(f.path)).sort((a, b) => b.time.localeCompare(a.time) || a.path.localeCompare(b.path)),
    outside: files.filter((f) => isOutside(f.path) && !TEMPORARY.test(f.path)).sort((a, b) => b.time.localeCompare(a.time)),
    checks: [...state.checks.values()].filter((c) => !TEMPORARY.test(`${c.folder}/`)).sort((a, b) => b.time.localeCompare(a.time))
      .map((c) => ({ ...c, folder: c.folder && relativeTo(cwd, c.folder), editsAfter: state.editTimes.filter((edit) => edit > c.time).length })),
    failures: [...state.failures.values()].filter((f) => f.open),
    todos: [...state.tasks.values()].filter((t) => !['completed', 'deleted'].includes(t.status)),
  };
}

function subagentFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true }).map(String).filter((name) => /agent-[^\\/]*\.jsonl$/.test(name)).map((name) => join(dir, name));
}

const TEMPORARY = /[\\/](?:te?mp|scratchpad|\.claude)[\\/]/i;
const isOutside = (path) => path.startsWith('../') || path.startsWith('/') || /^[a-zA-Z]:\//.test(path);

function relativeTo(cwd, path) {
  const base = slashes(cwd ?? '').replace(/\/$/, '');
  const windows = /^[a-zA-Z]:/.test(base);
  const same = (a, b) => (windows ? a.toLowerCase() === b.toLowerCase() : a === b);
  return base && same(path.slice(0, base.length + 1), `${base}/`) ? path.slice(base.length + 1) : path;
}

async function readTranscript(path, state) {
  const calls = new Map();
  const done = new Set();
  for await (const entry of readEntries(path)) {
    if (state.main) readMeta(entry, state);
    for (const block of blocks(entry)) {
      // The result may already carry the folder that the command changed to.
      if (block?.type === 'tool_use') calls.set(block.id, { ...block, cwd: entry.cwd });
      else if (block?.type === 'tool_result' && calls.has(block.tool_use_id) && !done.has(block.tool_use_id)) {
        done.add(block.tool_use_id);
        onResult(calls.get(block.tool_use_id), block, entry, state);
      }
    }
  }
}

function readMeta(entry, state) {
  if (entry.type === 'queue-operation') { state.work.onQueue(entry); return; }
  state.cwd ??= entry.cwd ?? null;
  if (entry.gitBranch && entry.gitBranch !== 'HEAD') state.branch = entry.gitBranch;
  if (entry.timestamp) {
    state.started ??= entry.timestamp;
    state.ended = entry.timestamp;
  }
  if (entry.subtype === 'compact_boundary') state.compactions++;
  if (entry.type === 'user' && typeof entry.message?.content === 'string') state.work.onNotice(entry.message.content);
  if (entry.attachment?.type === 'queued_command') state.work.onNotice(textOf(entry.attachment.prompt));
  const said = spoken(entry);
  // The same words can be stored twice: when they were typed, and when Claude got them.
  if (said && !state.messages.slice(-3).some((m) => m.text === said)) state.messages.push({ text: said, time: entry.timestamp ?? '' });
  if (entry.type !== 'assistant' || entry.isSidechain || entry.isApiErrorMessage) return;
  const text = textOf(entry.message?.content).trim();
  if (!text) return;
  // One message is stored as several entries when it mixes text and tool calls.
  const { id, stop_reason: stop } = entry.message;
  const last = state.answers.at(-1);
  if (id && last?.id === id) { last.text += `\n\n${text}`; last.ends ||= stop === 'end_turn'; } else {
    // Remarks between tool calls are not worth keeping once a later answer exists.
    if (last && !last.ends) state.answers.pop();
    state.answers.push({ id, text, time: entry.timestamp ?? '', turn: state.messages.length, ends: stop === 'end_turn' });
  }
}

function onResult({ name, input, cwd }, { content, is_error: isError }, entry, state) {
  const result = entry.toolUseResult;
  if (state.main) state.work.onResult({ name, input: input ?? {} }, textOf(content), Boolean(isError), entry);
  if (SHELLS.has(name) && typeof input?.command === 'string') {
    onCommand(input.command, textOf(content), Boolean(isError), { ...entry, cwd: cwd ?? entry.cwd }, state);
    onShellDiff(result?.bashEditDiff, entry, state);
  } else if (EDITORS.has(name) && !isError) onEdit(name, input ?? {}, entry, state);
  else if (name === 'TodoWrite' && !isError && Array.isArray(input?.todos)) {
    state.tasks.clear();
    input.todos.forEach((todo, i) => state.tasks.set(`todo${i}`, { text: todo.content, status: todo.status }));
  } else if (name === 'TaskCreate' && !isError) {
    const id = result?.task?.id ?? /#(\d+)/.exec(textOf(content))?.[1];
    if (id) state.tasks.set(String(id), { text: input?.subject, status: 'pending' });
  } else if (name === 'TaskUpdate' && !isError) {
    const task = state.tasks.get(String(input?.taskId ?? input?.id ?? input?.task_id));
    if (task) Object.assign(task, input.status && { status: input.status }, input.subject && { text: input.subject });
  }
}

// Looking something up can fail without anything being wrong.
const LOOKUP = /^(?:\S*\s)?(?:ls|cat|head|tail|find|grep|rg|which|where|type|stat|test|curl|wget|ping|gh|git (?:log|show|diff|status|branch|remote)|npm (?:view|ls|outdated)|Get-\w+)\b|--?(?:version|help)\b/i;

/** One or two commands that a person could type again; a script written for one moment is not worth a line. */
const isPlain = (command) => command.length <= 160 && !/\n|\b(?:for|while|until|if)\s|^\w+=|^(?:sleep|export|kill|taskkill|set)\b/.test(command) && command.split(/&&|\|\||;|\|/).length <= 2;

function onCommand(command, text, isError, { toolUseResult: result, timestamp: time = '', cwd }, state) {
  const checks = findChecks(command, cwd ?? state.cwd ?? '');
  if (checks.length) {
    const { status, summary } = outcome('npm test', text, isError, Boolean(result?.hiddenRunFailure));
    for (const check of checks) {
      const key = `${check.folder}\n${check.command}`;
      const old = state.checks.get(key);
      if (old?.time > time) continue;
      // One result for several checks says that something failed, not what.
      const shared = checks.length > 1;
      state.checks.set(key, { ...check, status: status === 'failed' && shared ? 'one of several failed' : status, summary: shared ? null : summary, time, turn: state.messages.length, runs: (old?.runs ?? 0) + 1 });
    }
    return;
  }
  const { status, summary } = outcome(command, text, isError, Boolean(result?.hiddenRunFailure));
  const core = coreCommand(command);
  if (status === 'unknown' || isOneOff(command) || LOOKUP.test(core) || !isPlain(core)) return;
  if (status === 'failed') state.failures.set(core, { command: core, summary, time, turn: state.messages.length, open: true });
  else if (state.failures.has(core)) state.failures.get(core).open = false;
}

function changed(path, { cwd, timestamp = '' }, state, { added = 0, removed = 0, created = false, deleted = false }) {
  const full = slashes(isAbsolute(path) || /^[a-zA-Z]:/.test(path) ? path : posix.join(slashes(cwd ?? state.cwd ?? ''), slashes(path)));
  const key = /^[a-zA-Z]:/.test(full) ? full.toLowerCase() : full;
  const file = state.files.get(key) ?? { path: full, edits: 0, added: 0, removed: 0, created: false, deleted: false, time: '' };
  file.edits++;
  file.added += added;
  file.removed += removed;
  file.created ||= created && file.edits === 1;
  file.deleted = deleted;
  if (timestamp > (file.time ?? '')) file.time = timestamp;
  state.files.set(key, file);
  state.editTimes.push(timestamp);
}

const lineCount = (text) => (text ? String(text).replace(/\n$/, '').split('\n').length : 0);

function onEdit(name, input, entry, state) {
  const result = entry.toolUseResult;
  const path = input.file_path ?? input.notebook_path ?? input.path;
  if (typeof path !== 'string') return;
  const hunks = Array.isArray(result?.structuredPatch) ? result.structuredPatch : [];
  const patch = hunks.flatMap((h) => h?.lines ?? []);
  if (patch.length) {
    changed(path, entry, state, { added: patch.filter((l) => l[0] === '+').length, removed: patch.filter((l) => l[0] === '-').length });
  } else if (name === 'Write') {
    changed(path, entry, state, { added: lineCount(input.content ?? input.file_text), created: result?.type === 'create' || /created successfully/i.test(String(result ?? '')) });
  } else {
    changed(path, entry, state, diffSize(input.old_string, input.new_string));
  }
}

/** Added and removed lines without the common start and end. */
function diffSize(before, after) {
  if (typeof before !== 'string' || typeof after !== 'string') return {};
  const a = before.split('\n');
  const b = after.split('\n');
  while (a.length && b.length && a[0] === b[0]) { a.shift(); b.shift(); }
  while (a.length && b.length && a.at(-1) === b.at(-1)) { a.pop(); b.pop(); }
  return { added: b.length, removed: a.length };
}

/** Recent versions of Claude Code record which files a shell command changed. */
function onShellDiff(diff, entry, state) {
  (diff?.changedFiles ?? []).forEach((path, i) => changed(path, entry, state, {
    added: diff.changedLines?.[i]?.added, removed: diff.changedLines?.[i]?.removed,
    created: diff.createdFiles?.includes(path), deleted: diff.deletedFiles?.includes(path),
  }));
}
