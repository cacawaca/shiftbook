import { existsSync } from 'node:fs';
import { handover } from '../handover/index.js';
import { leave, wordsPath } from '../handover/pass.js';
import { homeDir } from '../ledger/index.js';
import { plural } from '../words.js';
import { newestSession } from './shared.js';

export async function run(options) {
  const file = newestSession(options);
  if (!existsSync(file.path)) throw new Error(`${file.path} does not exist`);
  const home = homeDir();
  const wordsFile = options.print || options.json ? undefined : wordsPath(home, file.folder);
  const { text, words, redacted, session, format } = await handover(file.path, { next: options.text, secrets: options['no-redact'], wordsFile });
  if (options.json) { console.log(JSON.stringify({ format, redacted, session: session.id, text }, null, 2)); return 0; }
  if (options.print) { process.stdout.write(text); return 0; }
  const path = leave(home, file.folder, { text, words, from: session.id });
  console.log([
    `Hand-over for the next session of this project written${redacted ? `, ${plural(redacted, 'secret')} removed` : ''}.`,
    'The next new session here starts with it (once, within 24 hours; needs the shiftbook plugin).', `Read or edit it: ${path}`,
  ].join('\n'));
  return 0;
}
