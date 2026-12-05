'use strict';
// deps against the macOS-only /usr/bin stub rule (#5297, #6643): a *.macos.test.js file, run by `node tools/run-tests.js --macos`.
const { test } = require('node:test');
const assert = require('node:assert');

// The user-chosen rule (#5297, Reading B): a PATH hit at /usr/bin/git on macOS is the xcode-select
// shim, so it counts only when a real developer dir holds git.
test('deps: has() applies the /usr/bin stub rule on darwin', { skip: process.platform !== 'darwin' }, () => {
  const fs = require('node:fs');
  const childProcess = require('node:child_process');
  const modulePath = require.resolve('../plugin/bin/lib/deps');
  const clt = '/Library/Developer/CommandLineTools/usr/bin/git';
  const origPath = process.env.PATH;
  const origDevDir = process.env.DEVELOPER_DIR; // an exported DEVELOPER_DIR would decide alone
  delete process.env.DEVELOPER_DIR;
  const origReadlink = fs.readlinkSync;
  const origExists = fs.existsSync;
  const originals = {};
  let spawned = false;
  for (const k of ['execSync', 'execFileSync', 'spawnSync']) {
    originals[k] = childProcess[k];
    childProcess[k] = () => { spawned = true; throw new Error(`${k} must not be called`); };
  }
  let cltPresent = false;
  fs.readlinkSync = () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); };
  fs.existsSync = (p) => (p === clt ? cltPresent : false);
  process.env.PATH = '/usr/bin';
  delete require.cache[modulePath];
  try {
    const d = require('../plugin/bin/lib/deps');
    assert.strictEqual(d.has('git'), false, 'a stub-only /usr/bin/git must not count');
    cltPresent = true;
    assert.strictEqual(d.has('git'), true, '/usr/bin/git counts once the Command Line Tools hold git');
    assert.strictEqual(spawned, false);
  } finally {
    fs.readlinkSync = origReadlink;
    fs.existsSync = origExists;
    for (const k of Object.keys(originals)) childProcess[k] = originals[k];
    process.env.PATH = origPath;
    if (origDevDir === undefined) delete process.env.DEVELOPER_DIR; else process.env.DEVELOPER_DIR = origDevDir;
    delete require.cache[modulePath];
  }
});
