const SLEEP = /(?:^|[;&|({\n]|\bdo\b|\bthen\b)\s*(?:start-)?sleep\s+(?:-(?:s|seconds)\s+)?(\d+(?:\.\d+)?|\S)([smhd]?)/gi;
const LOOP = /\b(?:while|until|for|foreach)\b/i;
const UNIT = { s: 1, m: 60, h: 3600, d: 86400 };
const LONG = 60; // seconds; shorter pauses, such as waiting for a server to start, are not waits

/** The command without quoted text and comments, but with the commands inside `bash -c "..."`. */
const bare = (command) => String(command ?? '')
  .replace(/(\s-c(?:ommand)?\s+)?(["'])((?:\\[\s\S]|(?!\2)[^\\])*)\2/gi, (all, run, quote, inside) => (run ? `; ${inside};` : '""'))
  .replace(/(^|\s)#[^\n]*/g, '$1');

/**
 * Commands that only pass the time: a long sleep, or a loop that sleeps until something is ready.
 * Work such as a build is left alone, even if it takes long.
 */
export function isWait(command) {
  const text = bare(command);
  const sleeps = [...text.matchAll(SLEEP)];
  if (!sleeps.length) return false;
  if (LOOP.test(text)) return true;
  return sleeps.reduce((sum, [, amount, unit]) => sum + (Number(amount) || 0) * UNIT[unit.toLowerCase() || 's'], 0) >= LONG;
}
