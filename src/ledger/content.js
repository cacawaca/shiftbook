import { contextOf, requestCost } from './cost.js';

/**
 * Real tokens per estimated token, fitted on 60,000 requests of Claude 4.7+ models with `check-model`.
 * Tool output is code and paths, so it needs more tokens than prose of the same length.
 */
export const SIZES = {
  output: 1, thinking: 1, command: 1.64, read: 1.54, search: 1.8, edit: 1.69, agent: 1.55, web: 1.59, toolsearch: 1.2, mcp: 1.87, skill: 1.5, othertool: 2.1,
  user: 1.48, reminder: 1.51, agentreport: 1.5, summary: 1.2, image: 1, attachment: 1.14,
};

const START = { skills: 'start: skill list', servers: 'start: MCP names and instructions', agents: 'start: agent list', memory: 'start: memory files', other: 'start: other' };
const sum = (sizes) => Object.values(sizes ?? {}).reduce((a, b) => a + b, 0);
const SYSTEM = 1.3; // tokens per estimated token of the system prompt

/** What the first request consisted of; the tool definitions are what is left after everything that can be measured. */
export function startParts(talk) {
  const { loaded, steps: [first] } = talk;
  const total = contextOf(first);
  const own = { ...first.add };
  const listed = {
    skills: sum(loaded.skills), agents: sum(loaded.agents), memory: sum(loaded.memory), other: loaded.other,
    servers: Object.values(loaded.servers).reduce((a, s) => a + (s.names ?? 0) + (s.instructions ?? 0), 0),
  };
  // Servers may connect after the first request; only what the first request held belongs to the start.
  const scale = Math.min(1, (own.attachment ?? 0) / (sum(listed) || 1)) * SIZES.attachment;
  delete own.attachment;
  const parts = Object.entries(listed).map(([key, size]) => ({ kind: START[key], tokens: size * scale }));
  for (const [kind, size] of Object.entries(own)) parts.push({ kind, tokens: size * (SIZES[kind] ?? 1.5) });
  parts.push({ kind: 'start: system prompt', tokens: (loaded.system || 2000) * SYSTEM });
  const known = parts.reduce((a, p) => a + p.tokens, 0);
  if (known > total) return parts.map((p) => ({ ...p, tokens: p.tokens * total / known }));
  return [{ kind: 'start: tool definitions', tokens: total - known }, ...parts].filter((p) => p.tokens > 0);
}

function addedParts(previous, step) {
  const visible = Math.max(0, previous.u[4] - previous.u[5]);
  const size = previous.text + previous.args || 1;
  const parts = [
    { kind: 'old thinking', tokens: previous.u[5] }, { kind: 'old answers', tokens: visible * previous.text / size },
    { kind: 'old tool calls', tokens: visible * previous.args / size },
  ];
  for (const [kind, tokens] of Object.entries(step.add)) parts.push({ kind, tokens: tokens * (SIZES[kind] ?? 1.5) });
  return parts.filter((p) => p.tokens > 0);
}

/** Overlap of [from, to) with [low, high) */
const overlap = (from, to, low, high) => Math.max(0, Math.min(to, high) - Math.max(from, low));

/**
 * Splits the input cost of a conversation by what the tokens were. A part is charged at the price its position
 * in the prompt was billed at: the cached beginning at the read price, the rest at the write or input price.
 * @returns {Map<string, number>} dollars by kind of content
 */
export function costByContent(talk, table) {
  const dollars = new Map();
  let parts = [];
  let previous = null;
  for (const step of talk.steps) {
    const total = contextOf(step);
    if (!previous) parts = startParts(talk);
    else if (step.compacted) parts = afterCompaction(parts, total);
    else parts = grow(parts, addedParts(previous, step), total - contextOf(previous), total);
    if (!step.copy) charge(parts, step, table, dollars);
    previous = step;
  }
  return dollars;
}

const scaleTo = (parts, total) => {
  const now = parts.reduce((a, p) => a + p.tokens, 0) || 1;
  return parts.map((p) => ({ ...p, tokens: p.tokens * total / now }));
};

function afterCompaction(parts, total) {
  const start = parts.filter((p) => p.kind.startsWith('start:'));
  const size = start.reduce((a, p) => a + p.tokens, 0);
  return size >= total ? scaleTo(start, total) : [...start, { kind: 'kept after compaction', tokens: total - size }];
}

function grow(parts, added, growth, total) {
  if (growth < 0) return scaleTo(parts, total);
  const size = added.reduce((a, p) => a + p.tokens, 0);
  const fitted = size ? added.map((p) => ({ ...p, tokens: p.tokens * Math.min(1.6, growth / size) })) : [];
  const rest = growth - fitted.reduce((a, p) => a + p.tokens, 0);
  return rest > 1 ? [...parts, ...fitted, { kind: 'not explained', tokens: rest }] : [...parts, ...fitted];
}

function charge(parts, step, table, dollars) {
  const { price } = requestCost(step, table);
  const [, write5m, write1h, read] = step.u;
  const ends = [read, read + write1h, read + write1h + write5m, Infinity];
  const prices = [price.read, price.write1h, price.write5m, price.input];
  let from = 0;
  for (const part of parts) {
    const to = from + part.tokens;
    let spent = 0;
    for (let i = 0; i < 4; i++) spent += overlap(from, to, i ? ends[i - 1] : 0, ends[i]) * prices[i];
    dollars.set(part.kind, (dollars.get(part.kind) ?? 0) + spent);
    from = to;
  }
}
