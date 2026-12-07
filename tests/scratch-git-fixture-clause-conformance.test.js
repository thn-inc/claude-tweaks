'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');

const CLAUSE = 'A probe that needs a git repository creates it in the directory `git-fixture-` plus the last component of your SCRATCH: path, directly under the session scratchpad directory (`_shared/session-tmp-root.md`), instead of under `{ctx-dir}/agent-scratch/`, because `git init` at the run-dir path is refused from a worktree session; that one directory is the sole exception to the never-delete sentence above, and you delete exactly it, and nothing above it, before your status word.';
const dir = path.join(__dirname, '..', 'plugin', 'skills', 'review');
const read = (f) => readText(path.join(dir, f));

// file -> expected number of SCRATCH: instructions carrying the clause
const FILES = {
  'step3-tiebreak.md': 2,
  'step3-debate-and-refutation.md': 2,
  'step3-lens-dispatch.md': 1,
};

for (const [file, n] of Object.entries(FILES)) {
  test(`${file} carries the git-fixture clause in each SCRATCH: instruction (#4672)`, () => {
    const text = read(file);
    assert.strictEqual(text.split(CLAUSE).length - 1, n);
    assert.ok(text.includes('git init'));
  });
}

test('the clause follows the never-delete sentence in every copy (#4672)', () => {
  for (const file of Object.keys(FILES)) {
    assert.ok(read(file).includes('exact SCRATCH: path. ' + CLAUSE), file);
  }
});
