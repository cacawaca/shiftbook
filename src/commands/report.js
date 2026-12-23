import { conversations, homeDir, loadPrices, readAll } from '../ledger/index.js';
import { allOrders, ENOUGH, tally, totals } from '../orders/tally.js';
import { dollars, minutes, percent, plural } from '../words.js';
import { table } from './shared.js';

const cut = (text, most) => (text.length > most ? `${text.slice(0, most - 3)}...` : text);
const result = (row) => (row.accepted ? (row.tries === 1 ? 'accepted at once' : `accepted at try ${row.tries}`) : row.open ? 'open' : 'closed, not accepted');

/** What each order took, and what an accepted piece of work costs. It does not say what was saved: nobody can measure that here. */
export async function run({ days, json }) {
  const home = homeDir();
  const orders = allOrders(home).filter((o) => o.confirmed.at >= Date.now() - days * 864e5);
  if (!orders.length) {
    if (json) console.log(JSON.stringify({ orders: [], ...totals([]) }, null, 2));
    else console.log(`No orders in the last ${days} days. In Claude Code, /shiftbook:order <what you want done> writes the first one.`);
    return 0;
  }
  const folders = new Set(orders.flatMap((o) => o.used.map((u) => u.folder)).filter(Boolean));
  const since = Math.min(...orders.map((o) => o.confirmed.at));
  const records = [];
  for (const folder of folders) records.push(...await readAll({ folder, since }));
  const talks = conversations(records);
  const prices = loadPrices(home);
  const rows = orders.map((order) => tally(order, talks, prices));
  const all = totals(rows);
  if (json) { console.log(JSON.stringify({ days, orders: rows, ...all }, null, 2)); return 0; }
  console.log(`Orders of the last ${days} days, from confirming them to their last accepted proof. Dollars at list price.\n`);
  console.log(table([['order', 'result', 'cost', 'requests', 'sessions', 'time'], ...rows.map((r) => [
    cut(r.title, 40), result(r), r.cost === null ? '?' : dollars(r.cost), r.requests || '?', r.sessions, minutes(r.to - r.from),
  ])]));
  const out = ['', `${plural(all.accepted, 'order')} accepted, ${all.finished - all.accepted} closed without, ${all.open} open.`];
  if (!all.enough) out.push(`Not enough orders yet for a cost per accepted order or a redo rate: that needs ${ENOUGH} accepted ones.`);
  else {
    out.push(all.costPerAccepted === null ? `Cost per accepted order: unknown, because the transcripts of ${plural(all.unknownCost, 'order')} are gone.` : `Cost per accepted order: ${dollars(all.costPerAccepted)}, with what was spent on orders that were given up.`);
    out.push(`Redo rate: ${percent(all.redoRate, 1)} of the accepted orders failed their proof at least once first.`);
  }
  out.push('Other work done in the same sessions meanwhile is counted too; writing the order is not.');
  console.log(out.join('\n'));
  return 0;
}
