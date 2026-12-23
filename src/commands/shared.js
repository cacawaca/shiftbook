import { basename, dirname, resolve } from 'node:path';
import { projectSlug } from '../handover/sessions.js';
import { conversations, homeDir, listTranscripts, loadPrices, projectsDir, readAll } from '../ledger/index.js';

const DAY = 864e5;

/** Folder of a project under ~/.claude/projects; Windows does not care about upper and lower case. */
export function folderOf(project, files = listTranscripts()) {
  const slug = projectSlug(project);
  const same = (name) => (process.platform === 'win32' ? name.toLowerCase() === slug.toLowerCase() : name === slug);
  return files.find((f) => same(f.folder))?.folder ?? null;
}

/** Reads the ledger with a progress line for people. */
export async function load({ days, project }) {
  const files = listTranscripts();
  const folder = project ? folderOf(project, files) : undefined;
  if (project && !folder) throw new Error(`no Claude Code sessions found for ${resolve(project)}`);
  if (!files.length) throw new Error(`no Claude Code sessions found in ${projectsDir()}`);
  const show = process.stderr.isTTY;
  let last = 0;
  const records = await readAll({
    folder, since: Date.now() - days * DAY,
    onProgress: (done, total) => {
      if (!show || Date.now() - last < 200) return;
      last = Date.now();
      process.stderr.write(`\rReading transcripts ${done}/${total} (only new parts next time) `);
    },
  });
  if (show && last) process.stderr.write(`\r${' '.repeat(70)}\r`);
  const talks = conversations(records);
  if (!talks.length) throw new Error(`no requests found in the last ${days} days`);
  return { talks, folder, table: loadPrices(homeDir()), home: homeDir() };
}

/** The transcript that was written to last, in a project or given by path. */
export function newestSession({ session, project = process.cwd() }) {
  if (session) return { path: resolve(session), folder: basename(dirname(resolve(session))) };
  const files = listTranscripts();
  const folder = folderOf(project, files);
  const [newest] = files.filter((f) => f.folder === folder && !f.agent).sort((a, b) => b.mtime - a.mtime);
  if (!newest) throw new Error(`no Claude Code session found for ${resolve(project)}`);
  return newest;
}

/** Aligned columns; the first is text, the others are numbers. */
export function table(rows) {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  return rows.map((row) => `  ${row.map((cell, i) => (i ? String(cell).padStart(widths[i]) : String(cell).padEnd(widths[i]))).join('  ')}`).join('\n');
}
