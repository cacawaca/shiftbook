/**
 * Orders, bell and acceptance as parts of the hook (see PARTS in src/hooks.js). Nothing is loaded here, because this file
 * is read on every tool call. `needs` names the switch in config.json.
 */
const on = (name) => async (input) => (await import('./events.js'))[name](input);

export const ORDER_PARTS = {
  SessionStart: [{ name: 'order', needs: 'order', run: on('begin') }],
  UserPromptExpansion: [{ name: 'typed', run: on('typed') }],
  PreToolUse: [{ name: 'limits', tools: /^(?:Edit|Write|NotebookEdit|MultiEdit|Bash|PowerShell)$/, run: on('before') }],
  PostToolBatch: [{ name: 'bell', run: on('after') }],
  Stop: [{ name: 'accept', needs: 'accept', run: on('finished') }],
};
