import { createReadStream } from 'node:fs';

/**
 * Yields { line: Buffer, end: number } for every complete line from byte `start`.
 * `end` is the offset after the line break, where a later run can continue.
 * A last line without a line break is still being written, so it is left for next time.
 */
export async function* completeLines(path, start = 0) {
  let parts = [];
  let held = 0;
  let offset = start;
  for await (const chunk of createReadStream(path, { start, highWaterMark: 1 << 21 })) {
    let from = 0;
    for (let at = chunk.indexOf(10); at !== -1; at = chunk.indexOf(10, from)) {
      const piece = chunk.subarray(from, at);
      const line = parts.length ? Buffer.concat([...parts, piece]) : piece;
      offset += held + piece.length + 1;
      parts = [];
      held = 0;
      from = at + 1;
      yield { line, end: offset };
    }
    if (from < chunk.length) {
      parts.push(Buffer.from(chunk.subarray(from)));
      held += chunk.length - from;
    }
  }
}
