import { CLAIM, CONDITION, DENIAL } from '../orders/words.js';

/**
 * What the last message of a turn says about the work.
 * @returns {'done'|'mixed'|'asks'|'denies'|'open'} mixed: it claims something and also says that something is not done;
 *   open: neither, as in "I created the file"
 */
export function claimOf(message) {
  const text = String(message ?? '').replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, ' ').replace(/^\s*>.*$/gm, ' ').trim();
  if (/[?？]\s*[)"'*_]*\s*$/.test(text)) return 'asks';
  const denies = DENIAL.test(text);
  const facts = text.replace(new RegExp(DENIAL.source, 'giu'), ' ').split(/(?<=[.!?:;])\s+|\n+/).filter((sentence) => !CONDITION.test(sentence));
  if (!facts.some((sentence) => CLAIM.test(sentence))) return denies ? 'denies' : 'open';
  return denies ? 'mixed' : 'done';
}
