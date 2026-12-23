import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { serverKey } from '../ledger/parse.js';
import { readJson } from '../ledger/store.js';

const samePath = (a, b) => {
  const plain = (p) => p.replace(/\\/g, '/').replace(/\/$/, '');
  return /^[a-z]:/i.test(plain(a)) ? plain(a).toLowerCase() === plain(b).toLowerCase() : plain(a) === plain(b);
};

/** What is configured for a project: enabled plugins with their folders, and MCP servers with the place they come from. */
export function readSetup({ project, configDir, stateFile }) {
  const user = readJson(join(configDir, 'settings.json')) ?? {};
  const shared = readJson(join(project, '.claude', 'settings.json')) ?? {};
  const local = readJson(join(project, '.claude', 'settings.local.json')) ?? {};
  const enabled = { ...user.enabledPlugins, ...shared.enabledPlugins, ...local.enabledPlugins };
  const installed = readJson(join(configDir, 'plugins', 'installed_plugins.json'))?.plugins ?? {};
  const plugins = new Map();
  for (const [id, on] of Object.entries(enabled)) {
    if (on === true) plugins.set(id.split('@')[0], { id, works: silentParts(installed[id]?.[0]?.installPath) });
  }
  const state = readJson(stateFile) ?? {};
  const own = Object.entries(state.projects ?? {}).find(([path]) => samePath(path, project))?.[1] ?? {};
  const servers = new Map();
  const list = (names, source) => { for (const name of Object.keys(names ?? {})) servers.set(serverKey(name), { name, source }); };
  list(state.mcpServers, 'user');
  list(own.mcpServers, 'local');
  list(readJson(join(project, '.mcp.json'))?.mcpServers, 'project');
  return { plugins, servers };
}

/** Parts of a plugin that do their work without ever being called, so that "never used" would be wrong. */
function silentParts(folder) {
  if (!folder) return ['unknown contents'];
  const manifest = readJson(join(folder, '.claude-plugin', 'plugin.json')) ?? {};
  const has = (field, ...paths) => manifest[field] !== undefined || paths.some((p) => existsSync(join(folder, ...p.split('/'))));
  return [
    has('hooks', 'hooks/hooks.json', 'hooks') && 'hooks', has('lspServers', '.lsp.json') && 'language server', has('outputStyles', 'output-styles') && 'output style',
    has('monitors', 'monitors') && 'monitor', !existsSync(folder) && 'unknown contents',
  ].filter(Boolean);
}
