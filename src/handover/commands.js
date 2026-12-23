const RUNNERS = [
  /(?:npm|pnpm|yarn|bun)(?: run)? (?:-\S+ )*test\S*/, /(?:npx |pnpm exec |yarn |bunx )?(?:vitest|jest|mocha|ava|playwright test|cypress run)\b/,
  /node (?:--?\S+ )*--test\b/, /(?:deno|cargo|go|dotnet|swift|flutter|mix|zig build) (?:next)?test\b/, /(?:\S*python\S* -m )?(?:pytest|unittest|tox|nox)\b/,
  /(?:\.\/)?(?:mvnw?|gradlew?)\b.* (?:test|verify|check)\b/, /(?:bundle exec )?(?:rspec|rake test)\b/, /(?:vendor\/bin\/)?phpunit\b/, /(?:make|just|task) (?:\S*[-_:])?tests?\b/, /ctest\b/, /(?:\S*python\S* |bash |sh |\.\/)?\S*\brun[-_]?tests?\.\w+/,
];
const START = String.raw`(?:^|[;&|(\n]\s*|\b(?:do|then|time)\s+)(?:\w+=\S*\s+)*`;
const TEST = new RegExp(`${START}(?:${RUNNERS.map((re) => re.source).join('|')})`, 'm');

// Summary lines that only a failing, or only a passing, run prints.
const FAILED = [
  /^.*\bTests?:? +.*[1-9]\d* failed\b.*$/m, /^.*\bTest Files +.*[1-9]\d* failed\b.*$/m, /^=+ .*\b[1-9]\d* (?:failed|errors?)\b.*=+$/m, /^[1-9]\d* failed\b.* in [\d.]+s.*$/m,
  /^\s*[1-9]\d* failing\b.*$/m, /^(?:#|ℹ) fail [1-9]\d*$/m, /^test result: FAILED.*$/m, /^(?:--- )?FAIL[:\s].*$/m, /^Failed!\s.*$/m, /^FAILED \(.*\)$/m, /^BUILD FAIL(?:ED|URE).*$/m,
];
const PASSED = [
  /^.*\bTests:? +.*[1-9]\d* passed\b.*$/m, /^=+ .*\b[1-9]\d* passed\b.*=+$/m, /^[1-9]\d* passed\b.* in [\d.]+s.*$/m, /^\s*[1-9]\d* passing\b.*$/m,
  /^(?:#|ℹ) pass [1-9]\d*$/m, /^test result: ok.*$/m, /^ok\s+\S+.*$/m, /^Passed!\s.*$/m, /^OK(?: \(.*\))?$/m, /^BUILD SUCCESS(?:FUL)?.*$/m,
];
const firstMatch = (patterns, text) => patterns.map((re) => re.exec(text)?.[0].trim()).find(Boolean) ?? null;

const withoutHeredocs = (command) => command.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g, ' ');

export const isTest = (command) => TEST.test(withoutHeredocs(command));

/** The command without what agents add around it, so that a retry is recognised. */
export function coreCommand(command) {
  let core = command.trim();
  for (let last = ''; last !== core;) {
    last = core;
    core = core.replace(/^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/, '')
      .replace(/\s*(?:;|&&|\|\|)\s*echo\b[^;&|]*$/, '')
      .replace(/\s*\|\s*(?:tail|head)\b[^|;&]*$/, '')
      .replace(/\s*(?:2>&1|2>\/dev\/null)$/, '').trim();
  }
  return core.replace(/\s+/g, ' ');
}

/** Throwaway code typed into the shell; nobody will run the same text again. */
export const isOneOff = (command) => /<<-?\s*['"]?\w|\s-(?:e|c|p|-eval|-command)\s+["'$@]/i.test(command) || command.length > 500;

// These answer a question with their exit code; 1 is not a failure.
const QUESTIONS = /^(?:!\s*)?(?:git diff|git grep|grep|egrep|rg|diff|cmp|test|\[|which|command -v|pgrep|findstr)\b/;

/**
 * What the tool result says about a command.
 * @returns {{ status: 'failed'|'passed'|'unknown', exitCode?: number, summary?: string }}
 */
export function outcome(command, text, isError, hiddenFailure = false) {
  const exit = /^(?:Error: )?Exit code (\d+)\r?\n?/.exec(text);
  const output = exit ? text.slice(exit[0].length) : text;
  const exitCode = exit ? Number(exit[1]) : undefined;
  if (isError && !exit && !/timed out/i.test(text.slice(0, 300))) return { status: 'unknown' }; // blocked, rejected or interrupted
  if (isTest(command)) {
    const failure = firstMatch(FAILED, output);
    if (isError || hiddenFailure || failure) return { status: 'failed', exitCode, summary: failure };
    const summary = firstMatch(PASSED, output);
    const background = /running in (?:the )?background/i.test(text.slice(0, 200));
    return summary || (honestExit(command) && !background) ? { status: 'passed', summary } : { status: 'unknown' };
  }
  if (!isError) return { status: hiddenFailure ? 'failed' : 'passed' };
  if (exitCode === 1 && QUESTIONS.test(coreCommand(command).split(/\s*(?:&&|;|\|)\s*/).at(-1))) return { status: 'passed' };
  return { status: 'failed', exitCode, summary: lastLine(output) };
}

/** False if exit code 0 may belong to another command, as in `npm test | tail` or `npm test; echo done`. */
function honestExit(command) {
  if (/\bpipefail\b/.test(command)) return true;
  const rest = command.replace(/^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*;/, '').replace(/&&|\d?>&\d/g, ' ');
  return !/[|;&\n]/.test(rest.trim());
}

function lastLine(text) {
  const lines = text.split('\n').map((line) => line.replace(/\x1b\[[\d;]*m/g, '').trim()).filter((line) => /[\p{L}\p{N}]/u.test(line));
  return lines.findLast((line) => /error|failed|cannot|not found|denied|fatal/i.test(line)) ?? lines.at(-1) ?? null;
}
