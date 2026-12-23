import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { hear, LIMITS, newState, newTurn } from './listen.js';

/**
 * What the bell would have done in one stored session. `seen` holds the ids of calls that were already counted,
 * because a resumed session repeats the entries of the old one.
 * @returns {Promise<{ calls: number, turns: number, rings: { rule, count, at, callsLeft }[] }>}
 */
export async function replay(path, { limits = LIMITS, seen = new Set(), onRing } = {}) {
  let state = newState();
  const open = new Map();
  const rings = [];
  let calls = 0;
  let turns = 0;
  for await (const line of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
    if (!line.includes('"tool_use"') && !line.includes('"tool_result"') && !line.includes('"type":"user"')) continue;
    if (line.startsWith('{"type":"api')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    const content = entry.message?.content;
    if (entry.type === 'assistant' && Array.isArray(content)) {
      for (const block of content) if (block.type === 'tool_use' && !seen.has(block.id)) { seen.add(block.id); open.set(block.id, block); }
    } else if (entry.type === 'user' && isPrompt(entry, content)) {
      state = newTurn(state, entry.uuid ?? String(++turns));
      turns++;
    } else if (entry.type === 'user' && Array.isArray(content)) {
      for (const block of content) {
        const call = block.type === 'tool_result' && open.get(block.tool_use_id);
        if (!call) continue;
        open.delete(block.tool_use_id);
        calls++;
        const heard = { tool: call.name, input: call.input, output: asText(block.content) };
        const rang = hear(state, heard, limits);
        if (rang) { rings.push({ ...rang, at: calls }); onRing?.(rang, heard, { path, call: call.id, time: entry.timestamp }); }
      }
    }
  }
  return { calls, turns, rings: rings.map((r) => ({ rule: r.rule, count: r.count, at: r.at, callsLeft: calls - r.at })) };
}

const isPrompt = (entry, content) => !entry.isMeta && (typeof content === 'string' ? !/^<(?:local-command|command-name|task-notification)/.test(content) : Array.isArray(content) && content.some((b) => b.type === 'text') && !content.some((b) => b.type === 'tool_result'));

export function asText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((block) => (typeof block === 'string' ? block : block?.text ?? '')).join('\n');
}
