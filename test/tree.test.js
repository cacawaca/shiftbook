import assert from 'node:assert/strict';
import { rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { differences, digest, pack, snapshot, unpack } from '../src/accept/tree.js';
import { project } from './support/project.js';

test('the state of the files is the one git would store', (t) => {
  const p = project(t, { 'a.txt': 'a\n', 'b/c.txt': 'c\n', 'gone.txt': 'x', 'ü name.txt': '1', '.gitignore': 'out/\n' });
  p.write('a.txt', 'changed\r\n').write('new/ы.txt', 'n').write('out/ignored.txt', 'i');
  rmSync(join(p.root, 'gone.txt'));
  const { files } = snapshot(p.root);
  p.git('add', '-A');
  const wanted = new Map(p.git('-c', 'core.quotepath=off', 'ls-files', '-s').split('\n').map((l) => [l.split('\t')[1], l.split(' ')[1]]));
  assert.deepEqual([...files].sort(), [...wanted].sort());
});

test('staging and committing change nothing, an edit does', (t) => {
  const p = project(t, { 'a.txt': 'a' });
  p.write('a.txt', 'b').write('new.txt', 'n');
  const before = digest(snapshot(p.root).files);
  p.git('add', 'a.txt');
  assert.equal(digest(snapshot(p.root).files), before);
  p.commit();
  assert.equal(digest(snapshot(p.root).files), before);
  p.write('new.txt', 'm');
  assert.notEqual(digest(snapshot(p.root).files), before);
});

test('edits that git was told not to see are seen', (t) => {
  const p = project(t, { 'a.txt': 'a', 'b.txt': 'b' });
  const before = digest(snapshot(p.root).files);
  p.git('update-index', '--assume-unchanged', 'a.txt');
  p.git('update-index', '--skip-worktree', 'b.txt');
  assert.equal(digest(snapshot(p.root).files), before);
  p.write('a.txt', 'aa');
  const hidden = digest(snapshot(p.root).files);
  assert.notEqual(hidden, before);
  p.write('b.txt', 'bb');
  assert.notEqual(digest(snapshot(p.root).files), hidden);
});

test('a packed state gives the same files again, also without a commit or without git', (t) => {
  for (const [files, repo, commit] of [[{ 'check.mjs': '1', 'a/b.txt': 'b' }, true, true], [{}, true, false], [{ 'a/b.txt': 'b' }, false, false]]) {
    const p = project(t, files, { repo });
    if (commit) rmSync(join(p.root, 'check.mjs'));
    p.write('x.txt', 'x');
    const state = snapshot(p.root);
    const again = unpack(p.root, JSON.parse(JSON.stringify(pack(p.root, state))));
    assert.deepEqual(differences(state.files, again), []);
    assert.equal(state.files.has('x.txt'), true);
  }
});

test('a link is read as a link', { skip: process.platform === 'win32' }, (t) => {
  const p = project(t, { 'a.txt': 'a' });
  symlinkSync('nowhere', join(p.root, 'link'));
  assert.ok(snapshot(p.root).files.has('link'));
});
