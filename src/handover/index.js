import { homedir } from 'node:os';
import { basename } from 'node:path';
import { collect } from './collect.js';
import { FORMAT, render } from './format.js';
import { redact } from './redact.js';
import { openOrderText } from '../orders/store.js';

const mapStrings = (value, fn) => (typeof value === 'string' ? fn(value)
  : Array.isArray(value) ? value.map((v) => mapStrings(v, fn))
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)])) : value);

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Removes secrets and shortens the home folder, which often contains the user's name. */
export function cleaner({ secrets = false, home = homedir() } = {}) {
  let removed = 0;
  // Git Bash writes the drive as /c/ instead of C:\.
  const homes = [home, home.replace(/\\/g, '/'), home.replace(/\\/g, '/').replace(/^([a-z]):/i, (_, drive) => `/${drive.toLowerCase()}`)].filter((h) => h.length > 1).map((h) => new RegExp(`${escape(h)}(?![\\w-])`, 'gi'));
  const clean = (text) => {
    if (secrets) return text;
    const { text: safe, count } = redact(text);
    removed += count;
    return homes.reduce((t, h) => t.replace(h, '~'), safe);
  };
  return { clean, removed: () => removed };
}

/** An order that cannot be read must not stop a hand-over. */
const openOrder = (read, cwd) => { try { return (cwd && read(cwd, { brief: true })) ?? ''; } catch { return ''; } };

/**
 * Builds the hand-over for a transcript without asking a model.
 * @returns {Promise<{ text: string, words: string, redacted: number, session: object, format: string }>} words: every user message in full
 */
export async function handover(path, { next = '', wordsFile, order = openOrderText, ...options } = {}) {
  const { clean, removed } = cleaner(options);
  const facts = await collect(path);
  const session = mapStrings(facts, clean);
  const text = render(session, { next: clean(next), wordsFile, order: clean(openOrder(order, facts.cwd)) });
  const words = session.messages.map((m, i) => `${i + 1}. [${m.time.slice(0, 16)}]\n${m.text}\n`).join('\n');
  return { text, words, redacted: removed(), session: { id: basename(path, '.jsonl'), ...session }, format: FORMAT };
}
