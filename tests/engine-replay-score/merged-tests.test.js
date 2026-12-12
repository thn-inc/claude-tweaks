'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { scratchDir } = require('../helpers/tmp-dir');
const { layOver } = require('../../tools/engine-replay-score/merged-tests');

test('a merged test path that climbs out of the tree is not laid over, and nothing is run', async () => {
  const p = 'tests/../../x.test.js';
  const diff = `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1 +1 @@\n-a\n+b\n`;
  const dir = scratchDir('merged-tests-', { realpath: true });
  const git = () => { throw new Error('git must not run'); };
  const got = await layOver({ item: { diff }, workDir: dir, itemDir: dir, base: 'b', proc: {}, projectCard: {}, git, firstLine: (e) => e.message });
  assert.ok(got.startsWith('not laid over: a test path is not a plain relative path'), got);
  assert.ok(got.includes(p), got);
});
