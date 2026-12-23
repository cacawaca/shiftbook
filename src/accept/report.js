import { fileChanged } from '../orders/store.js';
import { forUser, note, verdict } from '../orders/words.js';

/** The verdict in a few lines for the user. */
export function report(record, result) {
  const notes = [...(result.notes ?? []), ...(fileChanged(record) ? [note.orderChanged(record.file)] : [])];
  return forUser({ title: record.order.title, name: verdict[result.verdict], lines: [...result.reasons, ...notes] });
}
