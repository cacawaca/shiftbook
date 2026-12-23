import { createHash } from 'node:crypto';
import { isTest, outcome } from '../handover/commands.js';
import { userText } from '../handover/collect.js';
import { estimateTokens } from './tokens.js';
import { isWait } from './waits.js';

export const RECORD_VERSION = 2;

const SHELLS = new Set(['Bash', 'PowerShell']);
const EDITORS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const KINDS = {
  Bash: 'command', PowerShell: 'command', Read: 'read', NotebookRead: 'read', Grep: 'search', Glob: 'search', LS: 'search', LSP: 'search',
  Edit: 'edit', Write: 'edit', MultiEdit: 'edit', NotebookEdit: 'edit', Agent: 'agent', Task: 'agent', WebFetch: 'web', WebSearch: 'web', ToolSearch: 'toolsearch', Skill: 'skill',
};
/** Built-in tools with a place in the start that many projects never need. The list is short on purpose. */
export const OPTIONAL_TOOLS = new Set(['Artifact', 'Workflow', 'ScheduleWakeup', 'NotebookEdit']);
// Lines that start with their type hold bookkeeping, sometimes a second copy of whole messages.
const PREFIX = Buffer.from('{"type":"');
const WANTED = ['assistant"', 'user"', 'system"', 'attachment"', 'api-request-shape"'].map((name) => Buffer.from(name));
const NEVER_SHOWN = new Set(['model', 'date', 'credential_org', 'hook_success', 'hook_cancelled', 'thinking_drop']);

const hash = (text) => createHash('sha1').update(text).digest('base64url').slice(0, 10);
const list = (value) => (Array.isArray(value) ? value : []);

/** Tokens of every string inside plain data, keys included. */
export function estimateData(value) {
  const strings = [];
  const visit = (v) => {
    if (typeof v === 'string') strings.push(v);
    else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { strings.push(k); visit(x); }
  };
  visit(value);
  return estimateTokens(strings.join(' '));
}

/** Tool names, plugin names and instruction headings write the same server differently. */
export const serverKey = (name) => name.replace(/[^A-Za-z0-9_-]/g, '_');
const serverOf = (tool) => /^mcp__(.+?)__/.exec(tool)?.[1] ?? null;
const kindOf = (tool) => KINDS[tool] ?? (serverOf(tool) ? 'mcp' : 'othertool');

/** Whether a raw line can matter; cheap enough to run on every line of a multi-gigabyte history. */
export function isRelevant(line) {
  if (line.length < 40) return false;
  if (!line.subarray(0, PREFIX.length).equals(PREFIX)) return true;
  return WANTED.some((name) => line.subarray(PREFIX.length, PREFIX.length + name.length).equals(name));
}

export const newRecord = () => ({ v: RECORD_VERSION, session: null, cwd: null, conversations: {}, tools: null, cost: null });

const newConversation = () => ({ steps: [], loaded: { skills: {}, servers: {}, agents: {}, memory: {}, tools: null, system: 0, other: 0 }, next: newNext(), calls: {}, todos: {} });
const newNext = () => ({ add: {} });

/** Adds one parsed transcript entry to the record. Only sizes, names of tools, skills and servers, and hashes of paths are kept. */
export function addEntry(record, entry) {
  record.session ??= entry.sessionId ?? null;
  record.cwd ??= entry.cwd ?? null;
  if (entry.type === 'api-request-shape') { record.tools ??= toolSizes(entry.shape?.tools); return; }
  if (!['assistant', 'user', 'system', 'attachment'].includes(entry.type)) return;
  const key = entry.isSidechain ? entry.agentId ?? 'side' : 'main';
  const talk = record.conversations[key] ??= newConversation();
  if (entry.type === 'system') {
    if (entry.subtype === 'compact_boundary') talk.next.compacted = true;
  } else if (entry.type === 'attachment') onAttachment(talk, entry.attachment ?? {});
  else if (entry.type === 'assistant') onAnswer(talk, entry);
  else onUser(talk, entry);
}

const add = (talk, kind, tokens) => { if (tokens) talk.next.add[kind] = (talk.next.add[kind] ?? 0) + tokens; };

function onAnswer(talk, entry) {
  const { message } = entry;
  const usage = message?.usage;
  if (!usage || entry.isApiErrorMessage || message.model === '<synthetic>') return;
  const time = Date.parse(entry.timestamp) || 0;
  let step = talk.steps.findLast((s) => s.id === message.id);
  if (!step) {
    // One answer is stored as several entries; the first opens the step.
    step = { id: message.id, t: time, model: message.model, u: [0, 0, 0, 0, 0, 0], text: 0, args: 0, editArgs: 0, calls: [], ...talk.next };
    talk.next = newNext();
    talk.steps.push(step);
  }
  step.end = time;
  readUsage(step, usage);
  if (entry.effort) step.effort = entry.effort;
  if (message.stop_reason) step.stop = message.stop_reason;
  for (const block of list(message.content)) {
    if (block?.type === 'text') {
      step.text += estimateTokens(block.text ?? '');
      step.asks = /[?？]\s*[)"'*_]*\s*$/.test(block.text ?? '');
    } else if (block?.type === 'tool_use') onCall(talk, step, block);
  }
}

function readUsage(step, usage) {
  const written = usage.cache_creation_input_tokens ?? 0;
  const read = usage.cache_read_input_tokens ?? 0;
  const input = usage.input_tokens ?? 0;
  if (written + read + input > 0) {
    const long = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    step.u.splice(0, 4, input, Math.max(0, written - long), long, read);
  }
  // Early entries of a streamed answer carry a partial count.
  step.u[4] = Math.max(step.u[4], usage.output_tokens ?? 0);
  step.u[5] = Math.max(step.u[5], usage.output_tokens_details?.thinking_tokens ?? 0);
  if (usage.speed === 'fast') step.fast = true;
}

function onCall(talk, step, { id, name, input }) {
  const size = estimateData(input ?? {});
  const kind = kindOf(name);
  step.args += size;
  if (EDITORS.has(name)) step.editArgs += size;
  step.calls.push(kind);
  if (OPTIONAL_TOOLS.has(name)) (step.tools ??= []).push(name);
  if (kind === 'mcp') (step.servers ??= []).push(serverOf(name));
  if (name === 'Skill' && typeof input?.skill === 'string') (step.skills ??= []).push(input.skill);
  if (kind === 'agent') (step.agents ??= []).push(input?.subagent_type ?? 'general-purpose');
  if (SHELLS.has(name) && !input?.run_in_background) {
    const wait = isWait(input?.command);
    if (wait || input?.timeout > 240_000) (step.long ??= []).push({ timeout: input.timeout ?? 120_000, wait });
  }
  const path = input?.file_path ?? input?.notebook_path;
  if (typeof path === 'string') (step[EDITORS.has(name) ? 'edited' : 'opened'] ??= []).push(hash(path.replace(/\\/g, '/').toLowerCase()));
  talk.calls[id] = { kind, name, ...(SHELLS.has(name) && { test: isTest(input?.command ?? ''), commit: /\bgit\b[^|;&\n]*\s(?:commit|push)\b/.test(input?.command ?? '') }) };
  if (name === 'TodoWrite') talk.todos = { open: list(input?.todos).filter((t) => t?.status !== 'completed').length, seen: true };
  if (name === 'TaskUpdate' && ['completed', 'deleted'].includes(input?.status)) talk.todos = { open: Math.max(0, (talk.todos.open ?? 1) - 1), seen: true };
  if (name === 'TaskCreate') talk.todos = { open: (talk.todos.open ?? 0) + 1, seen: true };
}

const textOf = (content) => (typeof content === 'string' ? content : list(content).map((b) => b?.text ?? '').filter(Boolean).join('\n'));

function onUser(talk, entry) {
  const content = entry.message?.content;
  const said = userText(entry);
  if (said !== null) talk.next.human = true;
  const command = typeof content === 'string' ? /<command-name>\s*\/?([^<\s]+)/.exec(content)?.[1] : null;
  if (command) (talk.next.commands ??= []).push(command);
  const from = entry.origin?.kind;
  const kind = entry.isCompactSummary ? 'summary' : from && from !== 'human' ? 'agentreport' : entry.isMeta ? 'reminder' : 'user';
  if (typeof content === 'string') { add(talk, kind, estimateTokens(content)); return; }
  const mixed = list(content).some((b) => b?.type === 'tool_result');
  for (const block of list(content)) {
    if (block?.type === 'text') add(talk, mixed ? 'reminder' : kind, estimateTokens(block.text ?? ''));
    else if (block?.type === 'image') add(talk, 'image', imageTokens(block));
    else if (block?.type === 'tool_result') onResult(talk, block, entry);
  }
}

function onResult(talk, block, entry) {
  const call = talk.calls[block.tool_use_id] ?? { kind: 'othertool' };
  delete talk.calls[block.tool_use_id];
  const text = textOf(block.content);
  add(talk, call.kind, estimateTokens(text));
  for (const part of list(block.content)) if (part?.type === 'image') add(talk, 'image', imageTokens(part));
  talk.next.resultAt = Date.parse(entry.timestamp) || 0;
  const step = talk.steps.at(-1);
  if (!step) return;
  if (call.commit && !block.is_error) step.commit = true;
  if (call.test) {
    const { status } = outcome('npm test', text, Boolean(block.is_error), Boolean(entry.toolUseResult?.hiddenRunFailure));
    if (status !== 'unknown') step.check = status;
  }
  if (/backgrounded|running in (?:the )?background|moved to the background/i.test(text.slice(0, 300))) step.background = true;
  if (talk.todos.seen) step.todos = talk.todos.open;
}

const PER_PIXELS = 750;
/** Images are charged by size; the header of a PNG or JPEG gives it without decoding. */
export function imageTokens(block) {
  const bytes = Buffer.from(String(block.source?.data ?? '').slice(0, 60_000), 'base64');
  const size = bytes[0] === 0x89 && bytes.length > 24 ? [bytes.readUInt32BE(16), bytes.readUInt32BE(20)] : bytes[0] === 0xff ? jpegSize(bytes) : null;
  if (!size) return 1500;
  const scale = Math.min(1, 2576 / Math.max(...size));
  return Math.min(4784, Math.round(size[0] * scale * size[1] * scale / PER_PIXELS));
}

function jpegSize(bytes) {
  for (let i = 2; i < bytes.length - 9;) {
    if (bytes[i] !== 0xff) { i++; continue; }
    const marker = bytes[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [bytes.readUInt16BE(i + 7), bytes.readUInt16BE(i + 5)];
    i += 2 + bytes.readUInt16BE(i + 2);
  }
  return null;
}

function onAttachment(talk, attachment) {
  const { type } = attachment;
  const { loaded } = talk;
  if (NEVER_SHOWN.has(type)) return;
  if (type === 'prompt_snapshot') {
    loaded.system ||= estimateData(attachment.systemPrompt);
    if (attachment.tools?.length) loaded.tools ??= toolSizes(attachment.tools);
    return;
  }
  let size;
  if (type === 'skill_listing') {
    size = addAll(loaded.skills, skillSizes(attachment));
    // The list has a budget; past it, descriptions are shortened or dropped.
    if (/(?:…|\.\.\.)\s*(?:\n|$)/.test(attachment.content ?? '')) loaded.skillsCut = true;
  }
  else if (type === 'agent_listing_delta') size = addAll(loaded.agents, paired(attachment.addedTypes, attachment.addedLines));
  else if (type === 'deferred_tools_delta') size = addServers(loaded, attachment.addedNames, attachment.addedLines, (name) => serverOf(name) ?? '(built-in)', 'names');
  else if (type === 'mcp_instructions_delta') size = addServers(loaded, attachment.addedNames, attachment.addedBlocks, serverKey, 'instructions');
  else if (type === 'instructions') size = addAll(loaded.memory, Object.fromEntries(list(attachment.files).map((f) => [String(f?.type ?? 'file'), estimateTokens(f?.content ?? '')])));
  else {
    const { type: _, uuid, source_uuid, delivery_id, timestamp, ...rest } = attachment;
    size = estimateData(rest);
    if (!talk.steps.length) loaded.other += size;
  }
  add(talk, 'attachment', size);
}

function addAll(target, sizes) {
  let sum = 0;
  for (const [name, size] of Object.entries(sizes)) { target[name] = (target[name] ?? 0) + size; sum += size; }
  return sum;
}

const paired = (names, texts) => Object.fromEntries(list(names).map((name, i) => [String(name), estimateTokens(String(list(texts)[i] ?? name)) + 1]));

function addServers(loaded, names, texts, keyOf, field) {
  let sum = 0;
  list(names).forEach((name, i) => {
    const size = estimateTokens(String(list(texts)[i] ?? name)) + 1;
    const server = loaded.servers[keyOf(String(name))] ??= {};
    server[field] = (server[field] ?? 0) + size;
    sum += size;
  });
  return sum;
}

/** Splits the skill list, "- name: description" with possible line breaks, into tokens per skill. */
export function skillSizes({ content, names }) {
  const text = String(content ?? '');
  const starts = list(names).map((name) => {
    const at = text.startsWith(`- ${name}`) ? 0 : text.indexOf(`\n- ${name}`);
    return { name, at };
  }).filter((s) => s.at >= 0).sort((a, b) => a.at - b.at);
  return Object.fromEntries(starts.map(({ name, at }, i) => [name, estimateTokens(text.slice(at, starts[i + 1]?.at ?? text.length))]));
}

/** Tokens per tool definition: { own: { Bash: 900 }, servers: { github: 4000 } } */
function toolSizes(tools) {
  if (!Array.isArray(tools) || !tools.length) return null;
  const sizes = { own: {}, servers: {} };
  for (const tool of tools) {
    const { name = '?', schema, ...rest } = tool ?? {};
    const size = estimateData(schema ?? { name, ...rest });
    const server = serverOf(name);
    const group = server ? sizes.servers : sizes.own;
    group[server ?? name] = (group[server ?? name] ?? 0) + size;
  }
  return sizes;
}
