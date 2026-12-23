import { compare } from './breakeven.js';
import { expectedRequests } from './history.js';

const LEAST_SAVING = 0.25; // dollars at list price
const SURE = 1.5; // the usual remaining work must exceed the break-even point by this factor

/**
 * Whether to suggest a new session now.
 * @returns {{ suggest: boolean, reason: string, breakEven?: number, expected?: number, saving?: number }}
 */
export function decideChange(state, boundary, learned, table) {
  if (!boundary.done) return { suggest: false, reason: boundary.reason };
  const result = compare(state, learned, table);
  const expected = expectedRequests(learned.remaining ?? [], state.context);
  if (!expected) return { suggest: false, reason: 'not enough history at this context size', ...result };
  const saving = result.saving(expected.requests);
  const facts = { ...result, expected: expected.requests, samples: expected.samples, expectedSaving: saving };
  if (expected.requests < result.breakEven * SURE || saving < LEAST_SAVING) return { suggest: false, reason: 'would not pay back', ...facts };
  return { suggest: true, reason: boundary.reason, ...facts };
}
