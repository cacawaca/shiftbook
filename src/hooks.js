import { readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { ORDER_PARTS as orders } from './orders/parts.js';

const folderOf = (input) => basename(dirname(input.transcript_path));
const store = () => import('./ledger/store.js');
const config = async () => (await import('./config.js')).loadConfig();

/**
 * Starting Node.js takes most of the time of a hook, so there is one process per event and all parts share it.
 * To add a part, add a line here: `run(input)` returns the usual hook output or null, `tools` limits it to some tools and `needs`
 * names a switch in config.json that must be on.
 * Parts load their own code only when they run. One that fails is skipped; the others still count.
 */
export const PARTS = {
  PreToolUse: [...orders.PreToolUse, { name: 'wait', tools: /^(?:Bash|PowerShell|TaskOutput)$/, run: wait }],
  PostToolBatch: orders.PostToolBatch,
  SubagentStart: [{ name: 'agent', run: agent }],
  SessionStart: [{ name: 'start', run: start }, ...orders.SessionStart],
  UserPromptExpansion: [{ name: 'handover', run: handover }, ...orders.UserPromptExpansion],
  Stop: [{ name: 'words', run: words }, { name: 'suggest', run: suggest }, ...orders.Stop],
};

async function wait(input) {
  const output = (await import('./guard.js')).guardWait(input);
  return output && (await config()).guard ? output : null;
}

async function agent(input) {
  return (await config()).guard ? (await import('./guard.js')).tellAgent(input) : null;
}

const SMALL = 90_000; // tokens; a new session starts at about 50,000, so below this there is nothing to gain

async function suggest(input) {
  if (input.stop_hook_active || !input.transcript_path) return null;
  const { lastRequests } = await import('./ledger/tail.js');
  const [last] = lastRequests(input.transcript_path);
  const context = last ? last.u[0] + last.u[1] + last.u[2] + last.u[3] : 0;
  if (context < SMALL) return null; // most sessions end here
  const [{ homeDir }, { loadLearned }] = await Promise.all([store(), import('./watch/learned.js')]);
  const home = homeDir();
  const learned = (await config()).messages && loadLearned(folderOf(input), home);
  if (!learned) return null;
  const [{ lastTurn }, { taskBoundary }, { decideChange }, { loadPrices }, { lastLifetime }, { changeText, firstTime }] = await Promise.all([
    import('./watch/lastturn.js'), import('./watch/turns.js'), import('./watch/decide.js'), import('./ledger/prices.js'), import('./ledger/cost.js'), import('./suggest.js'),
  ]);
  const turn = lastTurn(input.transcript_path);
  if (!turn) return null;
  // The transcript may lag behind the hook, but the hook itself says that the turn is over.
  turn.at(-1).stop = 'end_turn';
  if (/[?？]\s*[)"'*_]*\s*$/.test(input.last_assistant_message ?? '')) turn.at(-1).asks = true;
  const boundary = taskBoundary(turn, { background: input.background_tasks?.length ?? 0 });
  const decision = decideChange({ model: last.model, context, lifetime: lastLifetime(turn) ?? '1h' }, boundary, learned, loadPrices(home));
  if (!decision.suggest || !firstTime(home, input.session_id, context)) return null;
  return { systemMessage: changeText({ context, decision }) };
}

async function handover(input) {
  if (!/(?:^|:)handover$/.test(input.command_name ?? '')) return null;
  const [{ handover: build }, { leave, wordsPath }, { homeDir }, { plural, tokens }, { estimateTokens }, { cacheState }] = await Promise.all([
    import('./handover/index.js'), import('./handover/pass.js'), store(), import('./words.js'), import('./ledger/tokens.js'), import('./guard.js'),
  ]);
  const { LIFETIME } = await import('./ledger/cost.js');
  const [, quick, next] = /^\s*(quick\b)?\s*([\s\S]*)$/i.exec(input.command_args ?? '');
  const home = homeDir();
  const folder = folderOf(input);
  const { text, words: said, redacted, session } = await build(input.transcript_path, { next, wordsFile: wordsPath(home, folder) });
  const cache = cacheState(input);
  // With a warm cache the agent's own view costs little; a cold one would first have to be written again.
  const cold = !cache || Date.now() - cache.requestAt > LIFETIME[cache.lifetime];
  const ask = !quick && !cold;
  const path = leave(home, folder, { text, words: said, from: input.session_id, ...(ask && { asked: Date.now() }) });
  if (ask) return { hookSpecificOutput: { hookEventName: 'UserPromptExpansion', additionalContext: 'shiftbook has saved the facts of this session. The paragraph asked for here is added to them when this answer ends.' } };
  return {
    decision: 'block',
    reason: [
      `Hand-over written without asking Claude${!quick && cache ? ', because its cache has expired and asking would be expensive' : ''}: ${plural(session.messages.length, 'message')} from you, ${plural(session.running.length + session.timers.length, 'unfinished job')}, ${plural(session.files.length, 'changed file')}, ~${tokens(estimateTokens(text) * 1.5)} tokens${redacted ? `, ${plural(redacted, 'secret')} removed` : ''}.`,
      'Type /clear now: the new session starts with it. It is used once, within 24 hours.',
      `To read or edit it first: ${path}`,
    ].join('\n'),
  };
}

const ANSWER_TIME = 15 * 60_000;

/** Adds what the agent answered to /shiftbook:handover to the facts that are already waiting. */
async function words(input) {
  const [{ amend, waiting }, { homeDir }] = await Promise.all([import('./handover/pass.js'), store()]);
  const [home, folder] = [homeDir(), folderOf(input)];
  const note = waiting(home, folder);
  if (!note?.asked || note.from !== input.session_id || !input.last_assistant_message?.trim()) return null;
  const [{ withState }, { cleaner }] = await Promise.all([import('./handover/format.js'), import('./handover/index.js')]);
  const inTime = Date.now() - note.asked < ANSWER_TIME;
  const added = amend(home, folder, input.session_id, ({ asked, ...rest }) => ({ ...rest, text: inTime ? withState(rest.text, cleaner().clean(input.last_assistant_message)) : rest.text }));
  return added && inTime ? { systemMessage: 'shiftbook: the hand-over is ready. Type /clear now: the new session starts with it. It is used once, within 24 hours.' } : null;
}

async function start(input) {
  if (input.source === 'resume') return coldReturn(input);
  if (!['clear', 'startup'].includes(input.source)) return null;
  // A script that calls `claude -p` in this project must not take what was left for a person.
  if (input.source === 'startup' && /^sdk/.test(process.env.CLAUDE_CODE_ENTRYPOINT ?? '') && !process.env.SHIFTBOOK_IN_SCRIPTS) return null;
  const [{ take }, { homeDir }] = await Promise.all([import('./handover/pass.js'), store()]);
  const note = take(homeDir(), folderOf(input));
  if (!note?.text) return null;
  return {
    systemMessage: 'shiftbook: this session starts with the hand-over from the last one.',
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: note.text },
  };
}

/** Claude Code itself tells the hook what coming back to an old session costs. */
async function coldReturn(input) {
  const { context_tokens: context = 0, estimated_cache_write_usd: cost, prompt_cache_likely_expired: cold } = input;
  if (!cold || context < SMALL || !(cost > 0) || !(await config()).messages) return null;
  const { dollars, tokens } = await import('./words.js');
  return { systemMessage: `shiftbook: the prompt cache of this session has expired. Your next message writes ${tokens(context)} tokens again, about ${dollars(cost)} at list price. If you only need the result of that session, /shiftbook:handover and then /clear is cheaper.` };
}

/** Slow upkeep, started by an asynchronous hook that nobody waits for. */
async function upkeep() {
  const [{ existsSync }, { join }, { homeDir, readJson, writeAtomic }] = await Promise.all([import('node:fs'), import('node:path'), store()]);
  const where = join(homeDir(), 'where.json');
  const cli = new URL('./cli.js', import.meta.url).href;
  // The status line must find the program again after an update of the plugin.
  if (existsSync(where) && readJson(where)?.cli !== cli) writeAtomic(where, JSON.stringify({ cli }));
  await (await import('./watch/learned.js')).refresh();
}

const STRICT = ['deny', 'ask'];
const join2 = (a, b) => [a, b].filter(Boolean).join('\n\n') || undefined;

/** One answer from several parts: the stricter decision counts, texts are joined, nothing is ever approved. */
export function combine(event, outputs) {
  const out = {};
  const specific = {};
  for (const { hookSpecificOutput: own = {}, ...rest } of outputs) {
    if (rest.decision === 'block') { out.decision = 'block'; out.reason = join2(out.reason, rest.reason); }
    if (rest.systemMessage) out.systemMessage = join2(out.systemMessage, rest.systemMessage);
    if (own.additionalContext) specific.additionalContext = join2(specific.additionalContext, own.additionalContext);
    if (own.updatedInput) specific.updatedInput = own.updatedInput;
    if (STRICT.includes(own.permissionDecision)) {
      const [now, next] = [specific.permissionDecision, own.permissionDecision];
      if (now === next || !now) specific.permissionDecisionReason = join2(specific.permissionDecisionReason, own.permissionDecisionReason);
      else if (next === 'deny') specific.permissionDecisionReason = own.permissionDecisionReason;
      if (now !== 'deny') specific.permissionDecision = next;
    }
  }
  // A call that does not run needs no changed input.
  if (specific.permissionDecision === 'deny') delete specific.updatedInput;
  if (Object.keys(specific).length) out.hookSpecificOutput = { hookEventName: event, ...specific };
  return Object.keys(out).length ? out : null;
}

const debug = (name, error) => { if (process.env.SHIFTBOOK_DEBUG) process.stderr.write(`shiftbook ${name}: ${error.stack}\n`); };

export async function runParts(input, parts = PARTS) {
  const event = input?.hook_event_name;
  const outputs = [];
  let current = input;
  let switches = null;
  for (const { name, tools, needs, run } of Object.hasOwn(parts, event ?? '') ? parts[event] : []) {
    if (tools && !tools.test(input.tool_name ?? '')) continue;
    try {
      if (needs && !(switches ??= await config())[needs]) continue;
      const output = await run(current);
      if (!output) continue;
      outputs.push(output);
      // The next part sees the call as the last one left it.
      const changed = output.hookSpecificOutput?.updatedInput;
      if (changed) current = { ...current, tool_input: changed };
    } catch (error) { debug(name, error); }
  }
  return combine(event, outputs);
}

/** Runs the hook. Whatever goes wrong, the session continues as if shiftbook were not there. */
export async function runHook(mode) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
    if (mode === 'upkeep') await upkeep();
    else {
      const output = await runParts(input);
      if (output) process.stdout.write(JSON.stringify(output));
    }
  } catch (error) { debug('hook', error); }
  process.exitCode = 0;
}
