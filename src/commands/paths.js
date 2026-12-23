import { homedir } from 'node:os';
import { join } from 'node:path';
import { configDir } from '../ledger/index.js';

/** Claude Code keeps projects and MCP servers in .claude.json: next to ~/.claude, or inside CLAUDE_CONFIG_DIR. */
export const stateFile = () => (process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : join(homedir(), '.claude.json'));
export const userSettings = () => join(configDir(), 'settings.json');
