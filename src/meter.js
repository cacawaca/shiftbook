import { basename, dirname } from 'node:path';
import { contextOf, lastLifetime, LIFETIME } from './ledger/cost.js';
import { loadPrices } from './ledger/prices.js';
import { homeDir } from './ledger/store.js';
import { decideChange } from './watch/decide.js';
import { loadLearned } from './watch/learned.js';
import { dollars, minutes, tokens } from './words.js';

const NOTHING_LEARNED = { relearn: null, start: null, remaining: [] };

/** State of the main conversation from the JSON that Claude Code gives to a status line. */
export function fromStatusLine(input, now = Date.now()) {
  const usage = input.context_window?.current_usage;
  const context = usage ? (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) : 0;
  if (!context) return null;
  const cache = input.prompt_cache ?? {};
  const left = cache.expires_at ? cache.expires_at * 1000 - now : null;
  return {
    model: input.model?.id ?? '', context: context + (usage.output_tokens ?? 0), lifetime: cache.ttl ?? '1h', fast: Boolean(input.fast_mode),
    cold: left === null ? cache.warm === false : left <= 0, left, folder: input.transcript_path ? basename(dirname(input.transcript_path)) : null,
  };
}

/** The same from a transcript, for use outside of Claude Code. */
export function fromSteps(steps, folder, now = Date.now()) {
  const last = steps.at(-1);
  const lifetime = lastLifetime(steps) ?? '5m';
  const left = last.t + LIFETIME[lifetime] - now;
  return { model: last.model, context: contextOf(last) + last.u[4], lifetime, fast: Boolean(last.fast), cold: left <= 0, left, folder };
}

/** Numbers for now, and whether a new session would pay if the task at hand is finished. */
export function measure(state, home = homeDir()) {
  const learned = loadLearned(state.folder, home) ?? NOTHING_LEARNED;
  const change = decideChange(state, { done: true, reason: 'if this task is finished' }, learned, loadPrices(home));
  return { ...state, change, learned: learned !== NOTHING_LEARNED };
}

export function statusLine(m) {
  const cache = m.cold ? 'cache cold' : m.left > 0 ? `cache ${minutes(m.left)}` : 'cache warm';
  const parts = [`${tokens(m.context)} context`, `next request ${dollars(m.change.nextRequest)}`, cache];
  if (m.change.suggest) parts.push(m.cold ? `new session ${dollars(m.change.change)}: /shiftbook:handover` : `task done? new session pays after ~${m.change.breakEven} requests: /shiftbook:handover`);
  return parts.join(' · ');
}
