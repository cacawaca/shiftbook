import { LIFETIME, lifetimeOf } from './ledger/cost.js';
import { agentTranscript, lastRequests, newestAgent } from './ledger/tail.js';
import { isWait } from './ledger/waits.js';

const MARGIN = 45_000;   // time for the next request to be written and to reach the API
const SHORTEST = 60_000; // below this a check would come too early to be useful
const DEFAULT_TIMEOUT = 120_000;

/** How long a wait may take from now, in milliseconds, so that the next request still finds the cache. */
export function safeWait({ lifetime, requestAt, now }) {
  const age = Number.isFinite(requestAt) ? Math.max(0, now - requestAt) : 0;
  // An old timestamp means the transcript lags behind; then the present request is the newest one.
  const used = age < LIFETIME[lifetime] ? age : 0;
  return Math.max(SHORTEST, Math.floor((LIFETIME[lifetime] - MARGIN - used) / 10_000) * 10_000);
}

/** What the conversation of a hook call has been billed lately, or null if that is not known yet. */
export function cacheState({ transcript_path: main, agent_id: agentId }) {
  const path = agentId ? agentTranscript(main, agentId) : main;
  if (!path) return null;
  const requests = lastRequests(path, { agent: Boolean(agentId), enough: (found) => found.some(lifetimeOf) });
  const lifetime = requests.map(lifetimeOf).find(Boolean);
  return lifetime ? { lifetime, requestAt: requests[0].t, context: requests[0].u.slice(0, 4).reduce((a, b) => a + b, 0) } : null;
}

const SMALL = 20_000; // tokens; rebuilding a small context costs less than an extra request is worth

/**
 * The net under `tellAgent`: shortens a wait that would still outlive the prompt cache. Claude Code moves a command that
 * reaches its timeout to the background, so nothing is stopped. Never returns a permission decision.
 */
export function guardWait(input, { now = Date.now(), state = cacheState, env = process.env } = {}) {
  const { tool_name: tool, tool_input: args } = input ?? {};
  if (!args || typeof args !== 'object' || args.run_in_background) return null;
  const waiting = tool === 'TaskOutput' ? args.block !== false : ['Bash', 'PowerShell'].includes(tool) && isWait(args.command);
  if (!waiting) return null;
  // Without background tasks a timeout would stop the command instead of moving it.
  if (tool !== 'TaskOutput' && isOn(env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS)) return null;
  const asked = Number(args.timeout) || (tool === 'TaskOutput' ? 30_000 : Number(env.BASH_DEFAULT_TIMEOUT_MS) || DEFAULT_TIMEOUT);
  if (asked <= SHORTEST) return null;
  const known = state(input);
  if (!known || known.context < SMALL) return null;
  const limit = safeWait({ lifetime: known.lifetime, requestAt: known.requestAt, now });
  if (asked <= limit) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      updatedInput: { ...args, timeout: limit },
      additionalContext: again(limit / 1000, known.lifetime),
    },
  };
}

// Without the last two sentences, agents took "moved to the background" for an end and reported without a result.
const again = (seconds, lifetime) => `The time limit of this wait was shortened to ${seconds} seconds, because the prompt cache of this conversation lasts ${lifetime === '1h' ? 'one hour' : '5 minutes'}. If the result says that it moved to the background, what you wait for is not ready yet: run the same wait again with a timeout of ${seconds * 1000}, as often as needed. Do not finish before it is done; nothing can wake you up afterwards.`;

/**
 * SubagentStart: says once how long a wait may take. In live runs this worked better than changing or refusing the call,
 * because the agent then plans its waits itself. Silent if subagents of this session have been billed for the 1-hour cache.
 */
export function tellAgent(input, { state = siblingLifetime } = {}) {
  if (state(input) === '1h') return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'SubagentStart',
      additionalContext: 'The prompt cache of a subagent lasts 5 minutes. When something takes longer, wait in pieces of at most 4 minutes: a loop that gives up by itself and prints whether it is ready, run again until it is.',
    },
  };
}

/** The cache lifetime that the newest other subagent of this session was billed for. */
function siblingLifetime({ transcript_path: main }) {
  const newest = newestAgent(main);
  return newest ? lastRequests(newest, { agent: true, enough: (found) => found.some(lifetimeOf) }).map(lifetimeOf).find(Boolean) ?? null : null;
}

const isOn = (value) => /^(?:1|true|yes|on)$/i.test(value ?? '');
