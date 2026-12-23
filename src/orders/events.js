import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homeDir } from './files.js';

const context = (event, text, more = {}) => ({ ...more, hookSpecificOutput: { hookEventName: event, additionalContext: text } });
const switches = async () => (await import('../config.js')).loadConfig();
const placeOf = (input) => process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();

/** The order of the project, or of the folder that the agent works in now, for example a worktree. */
async function orderFor(input) {
  if (!existsSync(join(homeDir(), 'orders'))) return null;
  const { findOrder } = await import('./store.js');
  return (input.cwd && findOrder(input.cwd)) || findOrder(placeOf(input));
}

/** SessionStart: a new or compacted conversation does not know the open order. A resumed one still does. */
export async function begin(input) {
  const { forgetOld } = await import('../bell/state.js');
  forgetOld();
  if (input.source === 'resume') return null;
  const found = await orderFor(input);
  if (!found) return null;
  const [{ unfinishedOrder }, { withoutHints }] = await Promise.all([import('./words.js'), import('./format.js')]);
  return context('SessionStart', unfinishedOrder(withoutHints(found.record.text)));
}

/** UserPromptExpansion fires only for a command that was typed, never for one that Claude starts itself. */
export async function typed(input) {
  if (!/(?:^|:)order$/.test(input.command_name ?? '')) return null;
  const [, verb = '', rest = ''] = /^\s*(accept|confirm|show|prove|close)\b\s*([\s\S]*)$/i.exec(input.command_args ?? '') ?? [];
  if (!verb) return null; // the skill drafts an order
  const { answer } = await import('./answer.js');
  const done = await answer({ verb: verb.toLowerCase(), name: rest.trim(), from: placeOf(input), by: 'typed', attended: !scripted() });
  if (!done.start) return { decision: 'block', reason: done.text };
  const { given } = await import('./words.js');
  return context('UserPromptExpansion', given(done.start), { systemMessage: done.text });
}

/** `claude -p` can be started by an agent, so what is "typed" there does not count as the user's word. */
const scripted = (env = process.env) => env.CLAUDE_CODE_SESSION_ATTENDED === '0' || /^sdk/.test(env.CLAUDE_CODE_ENTRYPOINT ?? '');

/** PreToolUse: the limits of the order, and once the three lines before the first edit. */
export async function before(input) {
  const found = await orderFor(input);
  if (!found) return null;
  const on = await switches();
  const deny = (reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
  const broken = on.order && (await import('./limits.js')).touchesLimit(found.record.order, found.root, input);
  if (broken) return deny(broken);
  if (!on.repeat || input.agent_id || !/^(?:Edit|Write|NotebookEdit|MultiEdit)$/.test(input.tool_name)) return null;
  const { loadState, saveState } = await import('../bell/state.js');
  const state = loadState(input);
  if (state.repeated === found.record.id) return null;
  const { repeatedBefore } = await import('./repeat.js');
  const said = await repeatedBefore(input.transcript_path, found.record.confirmed.at, input.tool_use_id);
  if (said === null) return null; // not known now; the next edit will tell
  saveState(input, { ...state, repeated: found.record.id }); // asked once, whatever the answer is
  return said === false ? deny((await import('./words.js')).notRepeated()) : null;
}

/** PostToolBatch: once per request, after all its tool calls, so there is one process and no race between calls. */
export async function after(input) {
  const [{ hear, newTurn }, { loadState, saveState }] = await Promise.all([import('../bell/listen.js'), import('../bell/state.js')]);
  const state = newTurn(loadState(input), input.prompt_id);
  let rang = null;
  for (const call of input.tool_calls ?? []) {
    const heard = hear(state, { tool: call.tool_name, input: call.tool_input, output: textOf(call.tool_response) });
    rang ??= heard;
    if (/^(?:Edit|Write|NotebookEdit|MultiEdit|Bash|PowerShell|Agent|Task|mcp__.*)$/.test(call.tool_name)) state.worked = true;
  }
  saveState(input, state);
  const told = [];
  const shown = [];
  if (rang && (await switches()).bell) {
    const { bell, bellForUser } = await import('./words.js');
    told.push(bell(rang));
    shown.push(bellForUser(rang));
  }
  const found = await orderFor(input);
  if (found) {
    const { noteRequest } = await import('./used.js');
    const spent = noteRequest(found, input); // also for the report, so without a budget too
    const { requests, cost } = found.record.order.budget;
    const over = (requests || cost) && (await switches()).order && (await import('./budget.js')).overBudget(found, spent);
    if (over) { told.push(over); shown.push(`shiftbook bell: ${over.split('. ')[0]}.`); }
  }
  return told.length ? context('PostToolBatch', told.join('\n\n'), { systemMessage: shown.join('\n') }) : null;
}

export function textOf(response) {
  if (typeof response === 'string') return response;
  if (Array.isArray(response)) return response.map((b) => (typeof b === 'string' ? b : b?.text ?? '')).join('\n');
  return response == null ? '' : JSON.stringify(response);
}

const SHORT = 60_000; // ms

/** Stop: a claim that the work is done is checked here, by running the proof. */
export async function finished(input) {
  const found = await orderFor(input);
  if (!found || input.background_tasks?.some((t) => ['shell', 'subagent', 'workflow'].includes(t.type))) return null;
  const { loadState, saveState } = await import('../bell/state.js');
  const state = loadState(input);
  if (!state.worked) return null; // an answer to a question is not a claim about the order
  const { claimOf } = await import('../accept/claim.js');
  const claim = claimOf(input.last_assistant_message);
  if (claim === 'asks') return null;
  const [{ standing }, { report }] = await Promise.all([import('../accept/prove.js'), import('../accept/report.js')]);
  const now = standing(found.record, found.root);
  // Agents often end with "I created the file" and claim nothing. Then a short proof is run as well, but only the user is told.
  const returned = state.sent !== undefined && state.sent === input.prompt_id;
  const short = (found.record.proof?.logs ?? []).reduce((sum, log) => sum + log.ms, 0) < SHORT;
  const run = claim === 'done' || claim === 'mixed' || (short && (claim === 'open' || returned));
  if (now.verdict === 'accepted' || !run) {
    saveState(input, { ...state, worked: false });
    // The user sees this line, the agent does not: not claiming anything is no way around the proof.
    return now.verdict === 'accepted' ? null : { systemMessage: report(found.record, now) };
  }

  const { proveNow } = await import('./answer.js');
  const result = await proveNow(found, 'hook');
  const again = result.verdict === 'failed' && claim === 'done' && !input.stop_hook_active && !returned;
  saveState(input, { ...state, worked: again, sent: again ? input.prompt_id : state.sent });
  const systemMessage = report(found.record, result);
  // An agent that asks something needs an answer and not a successor.
  const stuck = returned && result.verdict === 'failed' && !/[?？]/.test(input.last_assistant_message ?? '');
  if (!again) return { systemMessage: [systemMessage, stuck && await freshTry(input)].filter(Boolean).join('\n\n') };
  const { sentBack } = await import('./words.js');
  // Not `decision: block`: Claude Code would show that to the user as a problem of the hook.
  return context('Stop', sentBack(result), { systemMessage });
}

/** Only words for the user: nothing is started, and the model or effort of this session is not touched. */
async function freshTry(input) {
  if (!(await switches()).retry || !input.transcript_path) return null;
  try {
    const numbers = (await import('./retry.js')).secondTry(input);
    return numbers && (await import('./words.js')).freshTry(numbers);
  } catch { return null; } // the verdict must not be lost because a price is missing
}
