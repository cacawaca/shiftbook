import { SIZES, startParts, costByContent } from '../ledger/content.js';
import { OPTIONAL_TOOLS, serverKey } from '../ledger/parse.js';

const pluginOf = { skill: (name) => /^([^:]+):/.exec(name)?.[1] ?? null, server: (key) => /^plugin_([^_]+)_/.exec(key)?.[1] ?? null };
const entry = (map, id, fields) => {
  if (!map.has(id)) map.set(id, { id, ...fields, starts: 0, tokens: 0, dollars: 0, uses: 0, lastUse: 0, days: new Set() });
  return map.get(id);
};

/**
 * What every skill, MCP server, agent type and optional tool cost at the start of conversations, and how often it was used.
 * @returns {{ items: object[], starts: number, days: number, startTokens: number, dollars: number, skillsCut: boolean }}
 */
export function startUsage(talks, table) {
  const items = new Map();
  const days = new Set();
  let dollars = 0;
  let startTokens = 0;
  let skillsCut = false;
  for (const talk of talks) {
    const perToken = startPrice(talk, table);
    const day = new Date(talk.steps[0].t).toISOString().slice(0, 10);
    days.add(day);
    startTokens += perToken.tokens;
    dollars += perToken.dollars;
    skillsCut ||= Boolean(talk.loaded.skillsCut);
    const load = (id, fields, tokens) => {
      const item = entry(items, id, fields);
      item.starts++;
      item.tokens += tokens;
      item.dollars += tokens * perToken.rate;
      item.days.add(day);
    };
    for (const [name, size] of Object.entries(talk.loaded.skills)) load(`skill ${name}`, { kind: 'skill', name, plugin: pluginOf.skill(name) }, size * SIZES.attachment);
    for (const [name, size] of Object.entries(talk.loaded.agents)) load(`agent ${name}`, { kind: 'agent', name, plugin: pluginOf.skill(name) }, size * SIZES.attachment);
    for (const [name, size] of Object.entries(talk.tools?.own ?? {})) if (OPTIONAL_TOOLS.has(name)) load(`tool ${name}`, { kind: 'tool', name, plugin: null }, size * perToken.toolSize);
    const servers = new Map();
    for (const [key, sizes] of Object.entries(talk.loaded.servers)) servers.set(key, ((sizes.names ?? 0) + (sizes.instructions ?? 0)) * SIZES.attachment);
    for (const [key, size] of Object.entries(talk.tools?.servers ?? {})) servers.set(key, (servers.get(key) ?? 0) + size * perToken.toolSize);
    for (const [key, tokens] of servers) if (key !== '(built-in)') load(`server ${key}`, { kind: 'server', name: key, plugin: pluginOf.server(key) }, tokens);
    countUses(talk, items);
  }
  return { items: [...items.values()].map((i) => ({ ...i, days: i.days.size })), starts: talks.length, days: days.size, startTokens, dollars, skillsCut };
}

/** Dollars per token at the start of one conversation, over all its requests. */
function startPrice(talk, table) {
  const parts = startParts(talk).filter((p) => p.kind.startsWith('start:'));
  const tokens = parts.reduce((a, p) => a + p.tokens, 0);
  let dollars = 0;
  for (const [kind, spent] of costByContent(talk, table)) if (kind.startsWith('start:')) dollars += spent;
  const definitions = parts.find((p) => p.kind === 'start: tool definitions')?.tokens ?? 0;
  const listed = [...Object.values(talk.tools?.own ?? {}), ...Object.values(talk.tools?.servers ?? {})].reduce((a, b) => a + b, 0);
  return { tokens, dollars, rate: tokens ? dollars / tokens : 0, toolSize: listed ? Math.min(2, definitions / listed) : 0 };
}

function countUses({ steps }, items) {
  const use = (id, time) => {
    const item = items.get(id);
    if (item) { item.uses++; item.lastUse = Math.max(item.lastUse, time); }
  };
  for (const step of steps) {
    if (step.copy) continue;
    for (const name of step.servers ?? []) use(`server ${serverKey(name)}`, step.t);
    for (const name of [...step.skills ?? [], ...step.commands ?? []]) {
      use(`skill ${name}`, step.t);
      // A plugin skill can be called without its prefix.
      if (!name.includes(':')) for (const id of items.keys()) if (id.startsWith('skill ') && id.endsWith(`:${name}`)) use(id, step.t);
    }
    for (const name of step.tools ?? []) use(`tool ${name}`, step.t);
    for (const name of step.agents ?? []) use(`agent ${name}`, step.t);
  }
}
