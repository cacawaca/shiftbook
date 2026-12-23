import { readFileSync } from 'node:fs';
import { fromStatusLine, measure, statusLine } from '../meter.js';

/** Claude Code shows whatever is printed here, so an error prints nothing. */
export async function run() {
  try {
    const state = fromStatusLine(JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, '')));
    if (state) console.log(statusLine(measure(state)));
  } catch (error) {
    if (process.env.SHIFTBOOK_DEBUG) console.error(error.stack);
  }
  return 0;
}
