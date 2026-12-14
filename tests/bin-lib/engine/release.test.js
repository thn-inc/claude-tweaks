'use strict';
// The caller's release (#7015): the stamp, the bar and the protected names, read once.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const { loadRelease } = require(path.join(LIB, 'release'));
const shapes = require(path.join(LIB, 'shapes'));
const sandbox = require(path.join(LIB, 'sandbox'));

test("loadRelease reads the stamp and the bar beside the module, and the sandbox's protected names", () => {
  const r = loadRelease();
  assert.strictEqual(r.stamps.ok, true);
  assert.strictEqual(r.protectedNames, sandbox.PROTECTED_NAMES);
  assert.ok(r.bar && r.bar.medium);
  assert.strictEqual(r.process.process, shapes.loadProcess().process);
});

test('a missing, unparseable or unknown-version stamp file is no stamp, never a throw; a missing bar is null', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dirs = [undefined, '{', '{"v":3}'].map((text, i) => {
    const dir = path.join(root, String(i));
    fs.mkdirSync(dir);
    if (text !== undefined) fs.writeFileSync(path.join(dir, 'scored.json'), text);
    return dir;
  });
  const proc = { process: 'given' };
  for (const dir of dirs) {
    const r = loadRelease({ process: proc, engineDir: dir });
    assert.strictEqual(r.stamps.ok, false);
    assert.strictEqual(r.bar, null);
    assert.strictEqual(r.process, proc);
  }
});

test('an invalid bar file is null', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'bar.json'), '{"v":2}');
  assert.strictEqual(loadRelease({ process: {}, engineDir: dir }).bar, null);
});
