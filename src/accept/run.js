import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const WINDOWS = process.platform === 'win32';

/** The shell that Claude Code's Bash tool uses. On Windows `bash` alone could be the one of WSL. */
export function findShell(env = process.env) {
  if (!WINDOWS) return existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
  const git = [env.CLAUDE_CODE_GIT_BASH_PATH, ...[env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')].filter(Boolean).map((p) => join(p, 'Git', 'bin', 'bash.exe'))];
  const found = git.find((path) => path && existsSync(path));
  if (found) return found;
  const where = spawnSync('where.exe', ['git'], { encoding: 'utf8', windowsHide: true }).stdout?.split(/\r?\n/)[0];
  const near = where && join(dirname(dirname(where)), 'bin', 'bash.exe');
  return near && existsSync(near) ? near : null;
}

/** Runs one command with nothing in between, so the exit code is its own. The output goes straight to the file `log`. */
export function runCommand(command, { cwd, log, minutes, env = process.env, shell = findShell(env) }) {
  mkdirSync(dirname(log), { recursive: true });
  const out = openSync(log, 'w');
  const started = Date.now();
  return new Promise((done) => {
    const options = { cwd, env, stdio: ['ignore', out, out], windowsHide: true, detached: !WINDOWS };
    const child = shell ? spawn(shell, ['-c', command], options) : spawn(command, { ...options, shell: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; stop(child); }, minutes * 60_000);
    const finish = (code, signal) => { clearTimeout(timer); closeSync(out); done({ code, signal, timedOut, ms: Date.now() - started }); };
    child.once('error', () => finish(127, null));
    child.once('exit', finish);
  });
}

function stop(child) {
  if (WINDOWS) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
  else try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
}

const ANSI = /\x1b\[[\d;?]*[A-Za-z]/g;
export function readLog(path) {
  try { return statSync(path).size > 64e6 ? '' : readFileSync(path, 'utf8').replace(ANSI, ''); } catch { return ''; }
}
