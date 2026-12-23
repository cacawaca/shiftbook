import { estimateTokens } from '../ledger/tokens.js';
import { applyChange } from '../settings.js';

/** How much history is needed before "never used" means anything. */
export const ENOUGH = { starts: 8, days: 3 };
const WORTH = 150; // tokens per start; below this a change is not worth anybody's attention

const total = (items, field) => items.reduce((a, i) => a + i[field], 0);

/**
 * Finds what loads at every start of this project but was never used here, and the setting that turns it off.
 * Only settings documented for one project are used:
 * enabledPlugins, disabledMcpjsonServers, deniedMcpServers, skillOverrides, enableArtifact, permissions.deny.
 */
export function propose(usage, setup) {
  const groups = new Map();
  for (const item of usage.items) {
    const key = item.plugin && setup.plugins.has(item.plugin) ? `plugin ${item.plugin}` : item.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const rows = [...groups].map(([key, items]) => describe(key, items, setup)).filter((r) => r.kind !== 'agent');
  const enough = usage.starts >= ENOUGH.starts && usage.days >= ENOUGH.days;
  for (const row of rows) {
    // Something added a day ago has had no chance to be used.
    const tried = row.starts >= ENOUGH.starts && row.days >= ENOUGH.days;
    row.proposed = Boolean(enough && tried && !row.uses && row.change && !row.keep && row.perStart >= (row.kind === 'skill' ? 40 : WORTH));
  }
  rows.sort((a, b) => b.dollars - a.dollars || b.perStart - a.perStart);
  return { rows, enough };
}

function describe(key, items, { plugins, servers }) {
  const starts = Math.max(...items.map((i) => i.starts));
  const row = {
    name: items[0].name, kind: items[0].kind, starts, days: Math.max(...items.map((i) => i.days)), uses: total(items, 'uses'),
    dollars: total(items, 'dollars'), perStart: total(items, 'tokens') / starts, change: null,
  };
  if (key.startsWith('plugin ')) {
    const name = key.slice('plugin '.length);
    const { id, works } = plugins.get(name);
    return { ...row, name, kind: 'plugin', change: { enabledPlugins: { [id]: false } }, ...(works.length && { keep: `has ${works.join(', ')}, which work without being called` }) };
  }
  if (row.kind === 'server') {
    const known = servers.get(row.name);
    if (!known) return { ...row, keep: 'comes from the app, claude.ai or a plugin: turn it off in /mcp or in the app' };
    return { ...row, name: known.name, change: known.source === 'project' ? { disabledMcpjsonServers: [known.name] } : { deniedMcpServers: [{ serverName: known.name }] } };
  }
  // A tool that is denied before the start is not described to Claude at all.
  if (row.kind === 'tool') return { ...row, change: row.name === 'Artifact' ? { enableArtifact: false } : { permissions: { deny: [row.name] } } };
  if (row.kind === 'skill') {
    if (row.name.includes(':')) return { ...row, keep: 'belongs to a plugin that is not in your settings' };
    // The name stays visible, so Claude can still find the skill.
    const stays = Math.min(1, (estimateTokens(row.name) + 2) / row.perStart);
    return { ...row, dollars: row.dollars * (1 - stays), change: { skillOverrides: { [row.name]: 'name-only' } } };
  }
  return row;
}

/** One settings object from all proposed changes. */
export const mergeChanges = (rows) => rows.reduce((all, { change }) => applyChange(all, change), {});
