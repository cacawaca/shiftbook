import { analyze } from '../shell/analyze.js';

const ANSI = /\x1b\[[\d;?]*[A-Za-z]/g;
const CD = /^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;|\n)\s*/;
const TRIM = [/\s*(?:;|&&|\|\|)\s*echo\b[^;&|]*$/, /\s*\|\s*(?:tail|head)\b[^|;&]*$/, /\s*(?:2>&1|2>\/dev\/null)$/];

/** The command without what agents add around it, so that a second try is recognised as one. */
export function coreCommand(command) {
  let core = command.trim();
  for (let last = ''; last !== core;) {
    last = core;
    core = TRIM.reduce((text, re) => text.replace(re, ''), core.replace(CD, '')).trim();
  }
  return core.replace(/\s+/g, ' ');
}

/** The tests, builds and linters in a command, such as "npm test": what its failures are counted under. */
export const checksIn = (command) => (command.length < 4000 ? [...new Set(analyze(command, { fix: false }).checks)] : []);

// These answer a question with their exit code; 1 is an answer and not a failure.
const QUESTION = /^(?:!\s*)?(?:git diff|git grep|git merge-base|grep|egrep|rg|diff|cmp|test|\[|which|command -v|pgrep|findstr|where|Select-String|Test-Path)\b/i;
const WAITS = /\b(?:sleep|Start-Sleep|timeout \/t|wait|inotifywait)\b|--watch\b|\btail -[fF]\b/;
// Commands that are repeated because the world outside changes, not because the agent is stuck.
const LOOKS = /^(?:tail|cat|head|ls|dir|ps|tasklist|wc|du|df|stat|curl|wget|Get-Process|Get-Content|Get-ChildItem|docker (?:ps|logs)|kubectl (?:get|logs)|gh (?:run|pr|api)|git (?:status|log|fetch|diff|show|branch)|date|jobs|nvidia-smi)\b/i;

// Agents often edit through the shell. A redirect into a file, a heredoc or an in-place tool counts as an edit.
const WRITES = /(?:^|[^0-9&>=-])>{1,2}\s*(?!&|\/dev\/|\$null|nul\b)[\w"'$./~]|<<-?\s*['"\w]|\bsed\s+(?:-\w+\s+)*-i|\bperl\s+-\w*i|\b(?:mv|cp|rm|patch|tee)\s|\bgit (?:apply|checkout|restore|stash|revert|reset|merge)\b|\b(?:Set-Content|Add-Content|Out-File|Copy-Item|Move-Item)\b|--(?:fix|write)\b|\bnpm (?:i|install|ci)\b|\bpip install\b/;

export const writes = (command) => WRITES.test(command.replace(/(?<!<)'[^']*'|"[^"]*"/g, '""'));
export const isQuestion = (command) => QUESTION.test(lastPart(command));
export const waits = (command) => WAITS.test(command);
export const looks = (command) => LOOKS.test(coreCommand(command));
const lastPart = (command) => coreCommand(command).split(/\s*(?:&&|\|\||;|\|)\s*/).at(-1);

const FAILURE_LINE = /\b(?:error|errors|fail|failed|failing|failure|failures|fatal|panic|exception|traceback|assert\w*|expected|received|cannot|could not|not found|undefined|denied|refused|unable)\b|error[:\[]|Error\b|^not ok|[✖✗×✕]/i;
const SUMMARY = /\b(\d+) (?:tests? |specs? |examples? )?(?:failed|failing|failures?|errors?|problems?)\b|\b(?:fail|failed|failures|errors)[:= ]+(\d+)\b/gi;

// Every failing run has lines like "3 failed, 10 passed" or "Traceback"; they say nothing about what failed.
const EMPTY_WORDS = /^\W*(?:\d+ |(?:Tests?|Test (?:Files|Suites)|fail|pass|FAILED \(|Found|Ran)\b.*\d|Traceback \(|npm (?:ERR!|error)|error Command failed|\S*Error: Command failed|failed:?$)/i;

/** What stays the same when nothing but time and place has changed. */
const plain = (line) => line
  .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27}\b|\b0x[0-9a-f]+\b|\b[0-9a-f]{12,}\b/gi, '#')
  .replace(/(?:[A-Za-z]:)?[\\/][^\s:'"()]*[\\/](?:te?mp|scratch\w*)[\\/][^\s:'"()]*/gi, '<tmp>')
  .replace(/\d+/g, '0').replace(/\s+/g, ' ').trim();

/**
 * How a run failed: its telling lines without numbers and times, and how many failures it counted itself.
 * A line that is still there in the next run means the same failure; a smaller number means progress.
 * @returns {{ lines: string[], count: number|null, telling: boolean }}
 */
export function failure(output) {
  const text = output.replace(ANSI, '').replace(/^(?:Error: )?Exit code \d+\r?\n/, '');
  const all = text.split(/\r?\n/).filter((line) => /[\p{L}\p{N}]/u.test(line));
  const telling = all.filter((line) => FAILURE_LINE.test(line) && !EMPTY_WORDS.test(line));
  const counts = [...text.matchAll(SUMMARY)].map((m) => Number(m[1] ?? m[2])).filter(Boolean);
  const lines = [...new Set((telling.length ? telling : all.slice(-5)).map(plain))].filter(Boolean).slice(0, 80);
  return { lines, count: counts.length ? Math.max(...counts) : null, telling: telling.length > 0 };
}
