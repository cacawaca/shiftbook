import { distrust } from '../accept/distrust.js';
import { normalizePattern } from '../staylane/glob.js';
import * as words from './words.js';

const lower = (text) => text.trim().toLowerCase();
/** Text in parentheses is what the empty form says about itself. */
const isHint = (text) => /^\(.*\)$/s.test(text.trim());

/**
 * Reads an order. Nothing is guessed: what is not understood becomes a problem, and an order with problems cannot
 * be confirmed.
 * @param {string} text
 * @param {{ root?: string }} [options] root: lets the check of proof commands look into package.json
 */
export function parseOrder(text, { root } = {}) {
  const order = { title: '', goal: '', change: [], neverChange: [], neverRun: [], never: [], proof: [], byEye: [], ask: [], budget: {}, problems: [] };
  const parts = split(text.replace(/^\uFEFF/, ''), order);
  if (!order.title) order.problems.push(words.problem.noTitle());
  order.goal = (parts.goal ?? []).filter((l) => !isHint(l)).join('\n').trim();
  if (!order.goal) order.problems.push(words.problem.noGoal());
  for (const line of items(parts.limits)) readLimit(line, order);
  for (const line of items(parts.proof)) readProof(line, order, root);
  if (!order.proof.length && !order.byEye.length && !order.problems.some((p) => p.startsWith('proof'))) order.problems.push(words.problem.noProof());
  order.ask = items(parts.ask);
  for (const line of items(parts.budget)) readBudget(line, order);
  return order;
}

function split(text, order) {
  const parts = {};
  let part = null;
  for (const line of text.split(/\r?\n/)) {
    const title = /^#\s+(.*)$/.exec(line);
    const heading = /^##+\s+(.*?)\s*:?\s*$/.exec(line);
    if (title && !order.title) order.title = title[1].replace(/^[^:]{1,20}:\s*/, '').trim();
    else if (heading) {
      part = Object.keys(words.PARTS).find((key) => words.PARTS[key].some((name) => lower(name) === lower(heading[1]))) ?? null;
      if (part) parts[part] = [];
    } else if (part) parts[part].push(line);
  }
  return parts;
}

const items = (lines = []) => lines.map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim()).filter((l) => l && !isHint(l));

function readLimit(line, order) {
  const [, name, rest] = /^([^:]+):\s*(.+)$/.exec(line) ?? [];
  const key = name && Object.keys(words.LIMIT_KEYS).find((k) => words.LIMIT_KEYS[k].includes(lower(name)));
  if (!key) { order.problems.push(words.problem.limit(line)); return; }
  if (key === 'never' || (key === 'neverRun' && (words.KIND.test(rest) || (rest.includes('`') && !rest.startsWith('`'))))) { order.never.push(rest); return; }
  const values = rest.includes('`') ? [...rest.matchAll(/`([^`]+)`/g)].map((m) => m[1]) : key === 'neverRun' ? [rest] : splitOutsideBraces(rest);
  for (const value of values) {
    if (key === 'neverRun') { order.neverRun.push(value.trim()); continue; }
    try { order[key].push(normalizePattern(value)); } catch (error) { order.problems.push(words.problem.pattern(error.message)); }
  }
}

function splitOutsideBraces(text) {
  const out = [''];
  let depth = 0;
  for (const c of text) {
    if (c === '{') depth++;
    if (c === '}') depth--;
    if (c === ',' && depth <= 0) out.push(''); else out[out.length - 1] += c;
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

function readProof(line, order, root) {
  const eye = words.BY_EYE.find((name) => lower(line).startsWith(`${name}:`));
  if (eye) { order.byEye.push(line.slice(eye.length + 1).trim()); return; }
  const quoted = /^(`+)(.+?)\1\s*(?:(?:->|=>|→)\s*(.*))?$/.exec(line);
  const bare = quoted ? null : /^(.+)\s(?:->|=>|→)\s+(.*)$/.exec(line);
  const command = (quoted?.[2] ?? bare?.[1] ?? '').trim();
  const [, wanted, remark] = /^([\s\S]*?)\s*(?:\((.*)\))?$/.exec((quoted?.[3] ?? bare?.[2] ?? '').trim());
  if (!command) { order.problems.push(words.problem.proof(line)); return; }
  const proof = { command, exit: 0, prints: [], minutes: 10 };
  const others = remark ? [remark] : [];
  for (const term of splitOutsideQuotes(wanted)) {
    const [exit, prints, within] = [words.EXIT, words.PRINTS, words.WITHIN].map((re) => re.exec(term)?.[1]);
    if (exit !== undefined) proof.exit = Number(exit);
    else if (prints !== undefined) proof.prints.push(prints);
    else if (within !== undefined) proof.minutes = Math.min(25, Math.max(1, Number(within)));
    else others.push(term);
  }
  // A condition that no program can check is not dropped: the user judges it.
  if (others.length) order.byEye.push(`\`${command}\`: ${others.join(', ')}`);
  const doubt = distrust(command, { root });
  if (doubt) { order.problems.push(words.problem.hides(command, doubt.why, doubt.fixed)); return; }
  order.proof.push(proof);
}

const splitOutsideQuotes = (text) => (text.match(/(?:"[^"]*"|«[^»]*»|[^,"«])+/g) ?? []).map((t) => t.trim()).filter(Boolean);

function readBudget(line, order) {
  const cost = words.DOLLARS.exec(line);
  const requests = words.REQUESTS.exec(line);
  if (!cost && !requests) order.problems.push(words.problem.budget(line));
  if (cost) order.budget.cost = Number((cost[1] ?? cost[2]).replace(',', '.'));
  if (requests) order.budget.requests = Number(requests[1]);
}

/** The text of a new order. Parts that are not given stay as hints, which the reader ignores. */
export function writeOrder({ title, goal, change = [], neverChange = [], neverRun = [], never = [], proof = [], byEye = [], ask = [], cost, requests }) {
  const key = (name) => words.LIMIT_KEYS[name][0];
  const list = (lines, empty) => (lines.length ? lines : empty).map((l) => `- ${l}`).join('\n');
  const limits = [
    ...(change.length ? [`${key('change')}: ${change.join(', ')}`] : []),
    ...(neverChange.length ? [`${key('neverChange')}: ${neverChange.join(', ')}`] : []),
    ...neverRun.map((c) => `${key('neverRun')}: ${c}`), ...never.map((n) => `${key('never')}: ${n}`),
  ];
  const budget = [...(cost ? [`$${cost}`] : []), ...(requests ? [`${requests} requests`] : [])];
  const values = {
    title, goal: goal || words.EMPTY.goal, limits: list(limits, words.EMPTY.limits),
    proof: list([...proof.map((p) => (p.trimStart().startsWith('`') ? p : `\`${p}\` -> exit 0`)), ...byEye.map((e) => `${words.BY_EYE[0]}: ${e}`)], words.EMPTY.proof),
    ask: list(ask, words.EMPTY.ask), budget: list(budget, words.EMPTY.budget),
  };
  return words.DRAFT.replace(/\{(\w+)\}/g, (_, name) => values[name]);
}

/** The order as the agent gets it: without hints and empty parts. */
export function withoutHints(text) {
  const blocks = text.replace(/^\uFEFF/, '').split(/^(?=##+\s)/m);
  return blocks.map((block) => block.split(/\r?\n/).filter((l) => !isHint(l.replace(/^\s*[-*]\s+/, ''))).join('\n').trim())
    .filter((block) => !/^##+[^\n]*$/.test(block)).join('\n\n');
}
