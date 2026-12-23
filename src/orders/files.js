import { createHash } from 'node:crypto';
export { configDir, homeDir, readJson, writeAtomic } from '../ledger/store.js';

export const hash = (text, length = 16) => createHash('sha1').update(text).digest('hex').slice(0, length);
