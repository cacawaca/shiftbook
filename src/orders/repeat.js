import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { REPEAT } from './words.js';

const TAIL = 2 * 1024 * 1024;
const PATIENCE = 400; // ms

/**
 * The same for the moment of a tool call. Claude Code writes the transcript a little later than it calls the hook, so "no"
 * is only certain when the call itself is already in it. Otherwise this waits briefly and then says null.
 */
export async function repeatedBefore(path, since, call) {
  for (const end = Date.now() + PATIENCE; ; await new Promise((done) => { setTimeout(done, 40); })) {
    const said = repeatedBack(path, since);
    if (said !== false || (call && arrived(path, call))) return said;
    if (Date.now() >= end) return null;
  }
}

const arrived = (path, call) => { try { return lastPart(path).split('\n').some((line) => line.includes(call) && line.includes('"tool_use"') && line.endsWith('}')); } catch { return false; } };

/**
 * Did the agent write the three lines since `since`? Only its own text counts, not the order that asks for them.
 * null: the transcript cannot tell.
 */
export function repeatedBack(path, since, labels = REPEAT) {
  let text;
  try { text = lastPart(path); } catch { return null; }
  const missing = new Set(labels.map((l) => l.toLowerCase()));
  for (const line of text.split('\n')) {
    if (!line.includes('"assistant"') || !line.includes('"text"') || line.startsWith('{"type":"api')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry.type !== 'assistant' || entry.isSidechain || Date.parse(entry.timestamp) < since || !Array.isArray(entry.message?.content)) continue;
    const said = entry.message.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').replace(/[*_`]/g, '').toLowerCase();
    for (const label of missing) if (new RegExp(`(?:^|\\n)\\W*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\S`).test(said)) missing.delete(label);
    if (!missing.size) return true;
  }
  return false;
}

function lastPart(path) {
  const file = openSync(path, 'r');
  try {
    const { size } = fstatSync(file);
    const bytes = Buffer.alloc(Math.min(size, TAIL));
    readSync(file, bytes, 0, bytes.length, size - bytes.length);
    return bytes.toString('utf8');
  } finally { closeSync(file); }
}
