import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { confirmOrder, newDraft } from '../../src/orders/store.js';

const CLI = fileURLToPath(new URL('../../cli/shiftbook.js', import.meta.url));

export function git(cwd, ...args) {
  const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.safecrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  if (run.status) throw new Error(run.stderr);
  return run.stdout.trim();
}

/** A project in a temporary folder with its own shiftbook home; both are deleted after the test. */
export function project(t, files = {}, { repo = true } = {}) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'shiftbook-orders-')));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5 }));
  const root = join(base, 'work');
  const home = join(base, 'home');
  mkdirSync(root);
  const p = {
    base, root, home,
    write(path, text) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); return p; },
    read: (path) => readFileSync(join(root, path), 'utf8'),
    git: (...args) => git(root, ...args),
    commit() { git(root, 'add', '-A'); git(root, 'commit', '-qm', 'x', '--allow-empty'); return p; },
    /** Confirms an order the way the user's command does. */
    order(fields = {}) {
      const path = newDraft(root, { title: 'Work', goal: 'it works', proof: ['node check.mjs'], ...fields });
      const { found, problems } = confirmOrder(path, { root, how: 'typed', home });
      if (problems) throw new Error(problems.join('\n'));
      return { ...found, path };
    },
    env: (more) => ({ ...process.env, NODE_TEST_CONTEXT: undefined, SHIFTBOOK_HOME: home, SHIFTBOOK_DEBUG: '', CLAUDE_PROJECT_DIR: root, CLAUDE_CODE_SESSION_ATTENDED: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', ...more }),
    cli: (args, more) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8', env: p.env(more) }),
    /** Runs the real hook process and returns its answer. */
    hook(event, input, more) {
      const run = spawnSync(process.execPath, [CLI, 'hook'], { cwd: root, encoding: 'utf8', env: p.env(more), input: typeof input === 'string' ? input : JSON.stringify({ hook_event_name: event, session_id: 's', prompt_id: 'p1', cwd: root, ...input }) });
      if (run.status !== 0 || run.stderr) throw new Error(`hook: ${run.status} ${run.stderr}`);
      return run.stdout ? JSON.parse(run.stdout) : null;
    },
  };
  if (repo) git(root, 'init', '-q');
  for (const [path, text] of Object.entries(files)) p.write(path, text);
  if (repo && Object.keys(files).length) p.commit();
  return p;
}

/** A check that passes when src.txt says "right". */
export const CHECK = "import { readFileSync } from 'node:fs';\nconst ok = readFileSync('src.txt', 'utf8').trim() === 'right';\nconsole.log(ok ? 'all good' : 'src.txt is wrong');\nprocess.exit(ok ? 0 : 1);\n";
