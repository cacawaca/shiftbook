import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';

const FIRST = 128 * 1024;
const MOST = 4 * 1024 * 1024;

/** The last `bytes` of a file as text; a cut first line is dropped. */
export function tailText(path, bytes) {
  const file = openSync(path, 'r');
  try {
    const { size } = fstatSync(file);
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    readSync(file, buffer, 0, length, size - length);
    const text = buffer.toString('utf8');
    return { text: length < size ? text.slice(text.indexOf('\n') + 1) : text, whole: length === size };
  } finally { closeSync(file); }
}

/**
 * The last requests of a running conversation, newest first, without reading the whole transcript:
 * [{ id, t, model, u: [input, write5m, write1h, read, output, thinking] }]
 */
export function lastRequests(path, { count = 1, agent = false, enough = (found) => found.length >= count } = {}) {
  for (let bytes = FIRST; ; bytes *= 4) {
    const { text, whole } = tailText(path, bytes);
    const found = parseRequests(text, agent);
    if (whole || bytes >= MOST || enough(found)) return found;
  }
}

function parseRequests(text, agent) {
  const found = new Map();
  for (const line of text.split('\n')) {
    if (line.startsWith('{"type":"api') || !line.includes('"assistant"') || !line.includes('"usage"')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    const usage = entry.type === 'assistant' && entry.message?.usage;
    if (!usage || entry.isApiErrorMessage || entry.message.model === '<synthetic>' || (entry.isSidechain && !agent)) continue;
    const written = usage.cache_creation_input_tokens ?? 0;
    const long = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    const known = found.get(entry.message.id);
    const u = [usage.input_tokens ?? 0, Math.max(0, written - long), long, usage.cache_read_input_tokens ?? 0, usage.output_tokens ?? 0, usage.output_tokens_details?.thinking_tokens ?? 0];
    if (u[0] + u[1] + u[2] + u[3] === 0) continue;
    found.set(entry.message.id, { id: entry.message.id, t: known?.t ?? Date.parse(entry.timestamp), model: entry.message.model, u });
  }
  return [...found.values()].reverse();
}

/** Where the transcript of a subagent lies, seen from the main transcript that hooks are told about. */
export function agentTranscript(mainPath, agentId) {
  if (!/^[\w-]+$/.test(agentId ?? '')) return null;
  const folder = join(mainPath.replace(/\.jsonl$/, ''), 'subagents');
  const name = `agent-${agentId.replace(/^agent-/, '')}.jsonl`;
  if (existsSync(join(folder, name))) return join(folder, name);
  let runs = [];
  try { runs = readdirSync(join(folder, 'workflows')); } catch { return null; }
  return runs.map((run) => join(folder, 'workflows', run, name)).find(existsSync) ?? null;
}

/** The subagent transcript of a session that was written to last, or null. */
export function newestAgent(mainPath) {
  const folder = join(mainPath.replace(/\.jsonl$/, ''), 'subagents');
  let names = [];
  try { names = readdirSync(folder).filter((name) => name.endsWith('.jsonl')); } catch { return null; }
  const files = names.map((name) => ({ path: join(folder, name), time: statSync(join(folder, name)).mtimeMs }));
  return files.sort((a, b) => b.time - a.time)[0]?.path ?? null;
}
