import { prove, standing, tidy } from '../accept/prove.js';
import { report } from '../accept/report.js';
import { withoutHints } from './format.js';
import { closeOrder, confirmOrder, drafts, findOrder, projectOf, saveOrder } from './store.js';
import { say, verdict } from './words.js';

/**
 * Carries out what the user asks for, in Claude Code or in a terminal.
 * @param {{ verb: string, name?: string, from: string, by: 'typed'|'terminal', attended: boolean }} what
 *   attended: a person gave this command. Without that, nothing is confirmed or closed.
 * @returns {Promise<{ ok: boolean, text: string, start?: string, result?: object }>} start: the order that was just confirmed
 */
export async function answer({ verb, name, from, by, attended }) {
  if (verb === 'accept' || verb === 'confirm') return attended ? accept(name, from, by) : { ok: false, text: say.notHere() };
  const found = findOrder(from);
  if (!found) return { ok: false, text: say.noOrder() };
  const { record, root } = found;
  if (verb === 'prove') {
    const result = await proveNow(found, attended ? by : 'agent');
    return { ok: result.verdict === 'accepted', text: `${report(record, result)}${result.details ? `\n\n${result.details}` : ''}`, result };
  }
  const now = standing(record, root);
  if (verb === 'close') {
    if (!attended) return { ok: false, text: say.notHere() };
    closeOrder(found);
    return { ok: true, text: say.closed(record.order.title, verdict[now.verdict]) };
  }
  const { at, how } = record.confirmed;
  return { ok: true, text: `${report(record, now)}\n  ${say.confirmedAt(new Date(at).toLocaleString(), say[how])}\n\n${withoutHints(record.text)}`, result: now };
}

function accept(name, from, by) {
  const root = projectOf(from);
  const all = drafts(root);
  const open = findOrder(root)?.record;
  // A file that is already confirmed and unchanged is not a draft, unless it is named.
  const waiting = all.filter((d) => name ? d.name === name.replace(/\.md$/, '') : !(open?.file === d.path && d.time <= open.confirmed.at));
  if (!waiting.length) return { ok: false, text: name ? say.unknown(name, all.map((d) => d.name)) : say.noDraft() };
  if (waiting.length > 1 && waiting[0].time - waiting[1].time < 60_000) return { ok: false, text: say.several(waiting.map((d) => d.name)) };
  const { problems, found, replaced } = confirmOrder(waiting[0].path, { root, how: by });
  if (problems) return { ok: false, text: say.problems(waiting[0].path, problems) };
  const { order, text, file } = found.record;
  return { ok: true, start: withoutHints(text), text: say.confirmed({ title: order.title, commands: order.proof.map((p) => p.command), byEye: order.byEye, never: order.never, file, replaced }) };
}

/** Only a proof that the hook or the user started counts: in the agent's shell the commands could be replaced ones. */
export async function proveNow(found, by) {
  const result = await prove(found.record, { ...found, by });
  // A proof can take minutes; if the user has confirmed or closed something meanwhile, that counts.
  const now = findOrder(found.root)?.record;
  if (now?.id !== found.record.id) return result;
  const record = { ...now, logs: tidy([...now.logs, ...result.logs]), ...(by !== 'agent' && { proof: result, history: [...(now.history ?? []), { at: result.at, by, verdict: result.verdict }] }) };
  saveOrder({ ...found, record });
  return result;
}
