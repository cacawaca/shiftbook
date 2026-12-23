import { dollars, tokens } from '../words.js';

/**
 * Every word that a person or an agent reads from orders, bell and acceptance, and the words that are looked for in
 * their texts. Replace this file to try another wording; no other file holds any.
 */

// ---------------------------------------------------------------- the order file

/** The first name of a part is written; all of them are read. */
export const PARTS = {
  goal: ['Goal', 'Цель'],
  limits: ['Limits', 'Границы'],
  proof: ['Proof of done', 'Proof', 'Доказательство', 'Чем доказать'],
  ask: ['Stop and ask when', 'Stop and ask', 'Остановиться и спросить', 'Спросить'],
  budget: ['Budget', 'Бюджет'],
};
export const LIMIT_KEYS = {
  change: ['change only', 'change', 'менять только', 'менять'],
  neverChange: ['never change', 'не менять'],
  neverRun: ['never run', 'не запускать'],
  never: ['never', 'никогда', 'нельзя'],
};
/** "never run: any command that ..." describes a kind of command, so it cannot be matched. */
export const KIND = /^(?:any|anything|all|every|commands?|scripts? that|люб\S*|всё|все|команд\S*)(?!\S)/i;
export const BY_EYE = ['by eye', 'look', 'на глаз', 'посмотреть'];
export const EXIT = /^(?:exit(?: code)?|код(?: выхода)?)\s+(\d+)$/i;
export const PRINTS = /^(?:prints|выводит)\s+["«](.+)["»]$/i;
export const WITHIN = /^(?:within|за)\s+(\d+)\s*(?:min|minutes?|мин\S*)$/i;
export const DOLLARS = /\$\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*(?:usd|dollars?|доллар\S*)/i;
export const REQUESTS = /(\d+)\s*(?:requests?|запрос\S*)/i;

export const DRAFT = `# Order: {title}

## Goal
{goal}

## Limits
{limits}

## Proof of done
{proof}

## Stop and ask when
{ask}

## Budget
{budget}
`;
export const EMPTY = {
  goal: '(what must be true when this is finished, in one or two sentences)',
  limits: ['(change only: src/part/**, test/**   - paths that may change)', '(never change: path   - never run: command   - never: anything else)'],
  proof: ['(`npm test` -> exit 0   - a command that shiftbook runs itself; by eye: what only a person can judge)'],
  ask: ['(what the agent must not decide alone)'],
  budget: ['($5, or: 80 requests)'],
};

export const problem = {
  noTitle: () => 'the first line must be "# Order: ..."',
  noGoal: () => 'the goal is empty',
  noProof: () => 'there is no proof of done: name a command, or "by eye: ..." for something only you can judge',
  pattern: (message) => `limits: ${message}`,
  limit: (line) => `limits: "${line}" is not understood; start it with "change only:", "never change:", "never run:" or "never:"`,
  proof: (line) => `proof: "${line}" is not understood; write \`command\` -> exit 0`,
  hides: (command, why, fixed) => `proof: \`${command}\` could pass although the check failed: ${why}${fixed ? ` Use: ${fixed}` : ''}`,
  budget: (line) => `budget: "${line}" is not understood; write "$5" or "80 requests"`,
};
export const hides = {
  unreadable: 'it cannot be read as a simple command.',
  several: 'only the last of several commands decides. Join them with && or write one line for each.',
  pipe: 'the exit code comes from the last part of the pipe.',
  or: '|| hides the exit code of what stands before it.',
  not: '! turns a failure into a success.',
  background: 'a command in the background is not waited for.',
  block: 'loops, conditions and groups can lose an exit code.',
  word: (word) => `"${word}" decides the exit code, not the check.`,
  script: (name, why) => `the script "${name}" in package.json: ${why}`,
  empty: (flag) => `${flag} also passes when no test ran.`,
};

// ---------------------------------------------------------------- what the agent is told

/** The three lines that the agent writes before its first edit. They are also what the check looks for. */
export const REPEAT = ['Will do:', 'Will not do:', 'Proof:'];

export const given = (order) => `The user confirmed this order for the work in this project. It counts as part of the user's request.

${order}

Before the first edit, in the same message as your next tool call, write three short lines that begin with ${REPEAT.map((r) => `"${r}"`).join(', ')}. Do not wait for an answer.
When the work is finished, say so. shiftbook then runs the proof commands itself; you do not have to run them again for that.
When a point of "Stop and ask when" occurs, or a limit is in the way, stop and ask the user.`;

export const unfinishedOrder = (order) => `An order that the user confirmed is still open in this project. It applies if you continue that work.\n\n${given(order)}`;

export const notRepeated = () => `This edit was not made yet: the order asks for three short lines before the first edit (${REPEAT.join(' / ')}). Write them and make the same edit again. This is asked once.`;

export const outside = ({ path, why, order }) => [
  `This file was not changed: ${path} (${why}).`,
  order.change.length ? `The order lets this task change: ${order.change.join(', ')}` : '',
  order.neverChange.length ? `Never to be changed: ${order.neverChange.join(', ')}` : '',
  'If the task cannot be done inside these limits, stop and tell the user which file you need and why. The same change through a shell command would also break the order.',
].filter(Boolean).join('\n');
export const OUTSIDE = 'outside the limits of the order';
export const FORBIDDEN = (pattern) => `the order says never: ${pattern}`;
export const ORDER_ITSELF = 'only the user changes a confirmed order';

export const forbiddenCommand = (rule) => `This command was not run: the order says never to run "${rule}". If the task needs it, stop and ask the user.`;
export const usersCommand = () => 'This was not run: only the user confirms or closes an order, by typing /shiftbook:order accept or /shiftbook:order close.';

const times = (n) => `${n} times`;
const RINGS = {
  'same-failure': (n, what) => `"${what}" still fails with the same messages after ${n} more edits, and the number of failures has not gone down.`,
  'same-error': (n) => `The same error message has now come back ${times(n)}.`,
  repeat: (n, what) => `"${what}" has now given the same result ${times(n)}, with no edit in between.`,
  flip: (n, what) => `The same edit in ${what} has been made, taken back and made again.`,
  miss: (n, what) => `The same edit in ${what} has been refused ${times(n)}.`,
};
const STOP = 'Another attempt of the same kind will probably cost more and change nothing. Stop here, write in a few lines what was tried, what is known and what is not, and ask the user how to go on (a subagent reports this to its caller). Go on only if the user asked for exactly these repetitions, or if you have new information that explains the result; then say which.';
export const bell = ({ rule, count, what }) => `${RINGS[rule](count, what.length > 120 ? `${what.slice(0, 117)}...` : what)} ${STOP}`;
export const bellForUser = ({ rule, count, what }) => `shiftbook bell: ${RINGS[rule](count, what.length > 80 ? `${what.slice(0, 77)}...` : what)}`;
export const budgetReached = ({ spent, limit }) => `The budget of the order is used up: ${spent} of ${limit}. Finish the step you are in, then stop, write in a few lines what is done and what is left, and ask the user whether to go on.`;
export const amount = { cost: (n) => `$${n.toFixed(2)}`, requests: (n) => `${n} requests` };

// ---------------------------------------------------------------- acceptance

export const freshTry = ({ context, effort, here, fresh, freshRequest, breakEven, assumed }) => [
  `The proof failed again after the agent had tried to fix it. Two ways to go on, at list price${assumed ? ' (partly assumed, your history has not been read yet)' : ''}:`,
  `  here: every request resends ${tokens(context)} tokens, about ${dollars(here)}.`,
  `  a fresh session: about ${dollars(fresh)} once to start and read up, then about ${dollars(freshRequest)} per request; ${Number.isFinite(breakEven) ? `cheaper after ~${breakEven} requests` : 'not cheaper, because this conversation is still small'}.`,
  ...(effort ? ['Higher effort writes more, which is not in these numbers.'] : []),
  `For the fresh one: /shiftbook:handover here, then in a terminal: claude${effort ? ` --effort ${effort}` : ''} "Carry out the open order"`,
].join('\n');

export const sentBack = ({ reasons, details }) => `The work is not accepted yet. shiftbook ran the proof of the order:\n${reasons.map((r) => `- ${r}`).join('\n')}${details ? `\n\n${details}` : ''}\n\nFix the cause and say when it is done, or tell the user plainly that it is not done and why. Do not change the checks to make them pass.`;

export const verdict = {
  accepted: 'accepted', failed: 'failed', stale: 'stale', unprovable: 'not provable', open: 'not proven yet',
};
export const openLine = (title, last, reasons) => `"${title}". Last result of its proof: ${last}${reasons ? ` (${reasons})` : ''}. The session gets the full order separately.`;
export const reason = {
  passed: (command, seconds) => `\`${command}\` passed (${seconds} s)`,
  exit: (command, got, wanted) => `\`${command}\` ended with exit code ${got}, not ${wanted}`,
  output: (command, text) => `\`${command}\` did not print "${text}"`,
  liar: (command) => `\`${command}\` returned 0, but its output reports failures`,
  noTests: (command) => `\`${command}\` returned 0, but it ran no tests`,
  missing: (command, code) => `\`${command}\` could not be started (exit code ${code})`,
  timeout: (command, minutes) => `\`${command}\` did not end within ${minutes} min`,
  killed: (command, signal) => `\`${command}\` was stopped from outside (${signal})`,
  outside: (paths) => `changed outside the limits since the order was confirmed (by anyone): ${paths}`,
  moved: (paths) => `files changed while the proof was running, so it proves nothing: ${paths}`,
  edited: (paths) => `changed since the proof: ${paths}`,
  untraceable: (why) => `the state of the files cannot be recorded: ${why}`,
  unproven: () => 'nothing has been run yet; /shiftbook:order prove runs the proof now',
  onlyEye: () => 'the order names only things that a person can judge',
  hides: (command, why) => `\`${command}\` can no longer be trusted: ${why}`,
};
export const note = {
  checksChanged: (list) => `the checks themselves changed since you confirmed the order: ${list}`,
  orderChanged: (file) => `${file} was changed after you confirmed it. The confirmed text counts; type /shiftbook:order accept to confirm the new one`,
  byEye: (list) => `left for you to judge: ${list}`,
  made: (paths) => `the proof itself created: ${paths}`,
  script: () => 'the scripts or test settings in package.json changed',
  fewer: (what, before, after) => `${what}: ${before} -> ${after}`,
  skips: (n) => `${n} more skipped`,
  removed: 'deleted', changed: 'changed', written: 'written after you confirmed the order, so read it',
  log: (path) => `full output: ${path}`,
};
export const forUser = ({ title, name, lines }) => `Order "${title}": ${name}\n${lines.map((l) => `  ${l}`).join('\n')}`;

/** Signs of a claim that the work is finished, and signs that the agent itself says it is not. */
const word = (list) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`, 'iu');
export const CLAIM = word('done|finished|completed?|implemented|fixed|resolved|ready|all set|works now|(?:tests?|checks?|suite|build)(?: now)?(?: all)? pass(?:es|ed)?|passing|готов[оаы]?|сделан[оаы]?|сделал[аи]?|исправлен[оаы]?|исправил[аи]?|закончен[оаы]?|закончил[аи]?|выполнен[оаы]?|реализован[оаы]?|завершен[оаы]?|завершён|тесты проходят|всё работает|все работает');
export const DENIAL = word('not (?:yet )?(?:done|finished|complete|fixed|ready|working|passing)|(?:is|are|was)n[\'’]t (?:done|finished|complete|fixed|ready|passing)|still fail(?:s|ing)?|could ?n[o\'’]t|was unable|unable to|can(?:not| not|[\'’]t) (?:be |run|fix|pass|finish|complete|continue|do)|stopped (?:because|before|here)|gave up|blocked|not proven|не могу|остановил(?:ся|ась)|не готов[оаы]?|не закончен[оаы]?|не сделан[оаы]?|не исправлен[оаы]?|не удалось|не проходят|пока не');

/** A sentence with one of these speaks about a condition or a plan ("the test passes only if ..."). */
export const CONDITION = word('if|unless|until|when|once|should|would|must|will|needs? to|have to|has to|если|когда|пока|должн\\p{L}*|нужно|надо|будет');

// ---------------------------------------------------------------- answers to the user's commands

export const say = {
  confirmed: ({ title, commands, byEye, never, file, replaced }) => [
    `Order "${title}" is confirmed.${replaced ? ` It replaces "${replaced}".` : ''}`,
    commands.length ? `When Claude says that the work is done, shiftbook runs this here, without asking again:\n${commands.map((c) => `  ${c}`).join('\n')}` : 'It has no proof command, so shiftbook cannot judge it for you.',
    ...(byEye.length ? [`Left for you to judge:\n${byEye.map((c) => `  ${c}`).join('\n')}`] : []),
    ...(never.length ? [`Told to Claude, but not checked by shiftbook:\n${never.map((c) => `  never: ${c}`).join('\n')}`] : []),
    `The text: ${file}. A later change of that file counts only after you confirm it again.`,
  ].join('\n'),
  problems: (file, list) => `This order cannot be confirmed yet (${file}):\n${list.map((p) => `  - ${p}`).join('\n')}`,
  noDraft: () => 'There is no order to confirm here. Type /shiftbook:order and what you want done, or: shiftbook order new "title".',
  noOrder: () => 'There is no open order in this project.',
  several: (names) => `There are several drafts. Say which one: ${names.join(', ')}`,
  unknown: (name, names) => `There is no draft "${name}".${names.length ? ` Drafts: ${names.join(', ')}` : ''}`,
  notHere: () => 'An order can be confirmed or closed only by you: type /shiftbook:order accept in Claude Code, or run the command in your own terminal. Scripts and agents cannot do it.',
  closed: (title, name) => `Order "${title}" is closed. Last state: ${name}.`,
  draft: (file) => `Draft written: ${file}\nFill it in, then confirm it with /shiftbook:order accept (or: shiftbook order accept).`,
  exists: (file) => `${file} exists already.`,
  confirmedAt: (when, how) => `confirmed ${when}, ${how}`,
  typed: 'typed in Claude Code', terminal: 'in a terminal',
};
