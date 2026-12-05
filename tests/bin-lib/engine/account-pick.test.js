'use strict';
// The engine's account pick: runs `cc-router engine account` and parses its one line. No test here reaches the cc-router
// on this machine's PATH; every PATH is built from temp directories.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PICK_TIMEOUT_MS, ccRouterPath, parsePick, pickAccount, makePicker, askPicker, accountsOf, launchEnvFor } = require('../../../plugin/bin/lib/engine/account-pick');
const { run } = require('../../../plugin/bin/lib/engine-exec/exec');

const made = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'account-pick-')); made.push(d); return d; };
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const ABS = path.resolve(path.sep, 'x', '.claude-a2');

test('parsePick reads an account line, with or without a trailing newline', () => {
  const stdout = JSON.stringify({ account: 'a2', configDir: ABS });
  assert.deepEqual(parsePick({ code: 0, stdout }), { account: 'a2', configDir: ABS });
  assert.deepEqual(parsePick({ code: 0, stdout: `${stdout}\n` }), { account: 'a2', configDir: ABS });
});

test('parsePick reads a none line on exit 3', () => {
  const stdout = '{"none":"every account is past its weekly threshold"}\n';
  assert.deepEqual(parsePick({ code: 3, stdout }), { none: 'every account is past its weekly threshold' });
});

test('parsePick fault texts', () => {
  assert.deepEqual(parsePick({ code: null, error: 'ETIMEDOUT', stdout: '' }), { fault: 'cc-router engine account did not answer within 30 seconds' });
  assert.deepEqual(parsePick({ code: null, error: 'ENOENT', stdout: '' }), { fault: 'cc-router engine account could not start: ENOENT' });
  assert.deepEqual(parsePick({ code: 0, stdout: 'a\nb\n' }), { fault: 'cc-router engine account printed more than one line' });
  assert.deepEqual(parsePick({ code: 0, stdout: 'not json\n' }), { fault: 'cc-router engine account printed a line that is not JSON' });
  assert.deepEqual(parsePick({ code: 0, stdout: '[1]\n' }), { fault: 'cc-router engine account printed a line that is not JSON' });
  assert.deepEqual(parsePick({ code: 0, stdout: '' }), { fault: 'cc-router engine account printed nothing' });
  assert.deepEqual(parsePick({ code: 0, stdout: '{"account":"a","configDir":"rel/dir"}' }), { fault: 'cc-router engine account printed no absolute configDir' });
  assert.deepEqual(parsePick({ code: 0, stdout: '{"account":"","configDir":"/x"}' }), { fault: 'cc-router engine account printed no account' });
  assert.deepEqual(parsePick({ code: 3, stdout: '{"none":""}' }), { fault: 'cc-router engine account exited 3 without a reason' });
  assert.deepEqual(parsePick({ code: 3, stdout: '' }), { fault: 'cc-router engine account exited 3 without a reason' });
  assert.deepEqual(parsePick({ code: 1, stdout: '', stderr: 'boom\nmore\n' }), { fault: 'cc-router engine account exited 1: boom' });
  assert.deepEqual(parsePick({ code: 1, stdout: 'a\nb\n', stderr: 'settings unreadable\n' }), { fault: 'cc-router engine account exited 1: settings unreadable' });
  assert.deepEqual(parsePick({ code: 3, stdout: 'a\nb\n' }), { fault: 'cc-router engine account printed more than one line' });
  assert.deepEqual(parsePick({ code: 2, stdout: '', stderr: '' }), { fault: 'cc-router engine account exited 2: no message' });
});

test('AC1: parsePick reads a null or absent configDir as the primary account', () => {
  assert.deepEqual(parsePick({ code: 0, stdout: '{"account":"primary-account","configDir":null}' }), { account: 'primary-account', configDir: null });
  assert.deepEqual(parsePick({ code: 0, stdout: '{"account":"x"}' }), { account: 'x', configDir: null });
});

test('AC1: a configDir that is present but not null or absolute is still a fault', () => {
  for (const v of ['rel/dir', '', false, 7, {}]) {
    assert.deepEqual(parsePick({ code: 0, stdout: JSON.stringify({ account: 'x', configDir: v }) }), { fault: 'cc-router engine account printed no absolute configDir' });
  }
  assert.deepEqual(parsePick({ code: 0, stdout: '{"account":"","configDir":null}' }), { fault: 'cc-router engine account printed no account' });
});

test('launchEnvFor sets CLAUDE_CONFIG_DIR for a folder pick and removes it for the primary, never touching its input', () => {
  const env = { PATH: '/bin', CLAUDE_CONFIG_DIR: '/some/secondary' };
  const original = { ...env };
  assert.deepEqual(launchEnvFor(env, { account: 'a1', configDir: ABS }), { PATH: '/bin', CLAUDE_CONFIG_DIR: ABS });
  const primary = launchEnvFor(env, { account: 'p', configDir: null });
  assert.deepEqual(primary, { PATH: '/bin' });
  assert.equal(Object.hasOwn(primary, 'CLAUDE_CONFIG_DIR'), false);
  assert.deepEqual(env, original);
  assert.deepEqual(launchEnvFor({ PATH: '/bin' }, { account: 'p', configDir: null }), { PATH: '/bin' });
  assert.deepEqual(launchEnvFor(undefined, { account: 'p', configDir: null }), {});
  assert.throws(() => launchEnvFor({}, { account: 'p', configDir: 42 }), TypeError);
  assert.throws(() => launchEnvFor({}, { account: 'p', configDir: undefined }), TypeError);
});

test('parsePick never echoes a configDir from a bad line into its fault', () => {
  const outside = path.resolve(path.sep, 'srv', 'accts', 'a');
  const noAccount = parsePick({ code: 0, stdout: JSON.stringify({ account: '', configDir: outside }) });
  assert.equal(noAccount.fault, 'cc-router engine account printed no account');
  assert.ok(!noAccount.fault.includes(outside));
  assert.ok(!noAccount.fault.includes('accts'));
  const relative = parsePick({ code: 0, stdout: JSON.stringify({ account: 'a', configDir: 'accts-rel/cfg-a' }) });
  assert.equal(relative.fault, 'cc-router engine account printed no absolute configDir');
  assert.ok(!relative.fault.includes('accts-rel'));
});

test('parsePick cuts a long fault to 200', () => {
  const r = parsePick({ code: 0, stdout: 'x'.repeat(500) });
  assert.ok(r.fault.length <= 200);
});

test('pickAccount calls exec once with the engine argv, timeout, and the env minus token variables', () => {
  const calls = [];
  const exec = (file, args, opts) => { calls.push({ file, args, opts }); return { code: 0, stdout: JSON.stringify({ account: 'a1', configDir: ABS }), stderr: '' }; };
  const env = { HOME: '/h', CLAUDE_CONFIG_DIR: '/c', GH_TOKEN: 't1', GITHUB_TOKEN: 't2', PATH: '/p' };
  const r = pickAccount({ file: '/bin/cc-router', env, model: 'sonnet', exec });
  assert.deepEqual(r, { account: 'a1', configDir: ABS });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, '/bin/cc-router');
  assert.deepEqual(calls[0].args, ['engine', 'account', '--model', 'sonnet']);
  assert.equal(calls[0].opts.timeoutMs, 30000);
  assert.equal(PICK_TIMEOUT_MS, 30000);
  assert.deepEqual(calls[0].opts.env, { HOME: '/h', CLAUDE_CONFIG_DIR: '/c', PATH: '/p' });
  assert.equal(env.GH_TOKEN, 't1');
});

const fakeBin = (dir, body) => {
  const f = path.join(dir, 'cc-router');
  fs.writeFileSync(f, body);
  fs.chmodSync(f, 0o755); // root-safe: an exec bit for the fake binary, not a permission-denial simulation
  return f;
};

test('makePicker is null when cc-router is not on the PATH', () => {
  const dir = tmp();
  assert.equal(ccRouterPath({ PATH: dir }, 'linux'), null);
  assert.equal(makePicker({ env: { PATH: dir }, exec: () => { throw new Error('no'); }, platform: 'linux' }), null);
});

test('makePicker exposes the cc-router it resolved; accountsOf records the choice', { skip: process.platform === 'win32' }, () => {
  const dir = tmp();
  const f = fakeBin(dir, '#!/bin/sh\n');
  const picker = makePicker({ env: { PATH: dir }, exec: () => ({}) });
  assert.equal(picker.ccRouter, ccRouterPath({ PATH: dir }));
  assert.equal(path.resolve(picker.ccRouter), path.resolve(f));
  assert.deepEqual(accountsOf(null), { picked: false });
  assert.deepEqual(accountsOf(undefined), { picked: false });
  assert.deepEqual(accountsOf({ pick() {}, ccRouter: '/p' }), { picked: true, ccRouter: '/p' });
  assert.equal(accountsOf({ pick() {} }), null);
  assert.equal(accountsOf({ pick() {}, ccRouter: '' }), null);
});

test('makePicker exposes an absolute cc-router even when a relative PATH entry found it', { skip: process.platform === 'win32' }, () => {
  const dir = tmp();
  const f = fakeBin(dir, '#!/bin/sh\n');
  const rel = path.relative(process.cwd(), dir);
  assert.ok(!path.isAbsolute(ccRouterPath({ PATH: rel })));
  const picker = makePicker({ env: { PATH: rel }, exec: () => ({}) });
  assert.ok(path.isAbsolute(picker.ccRouter));
  assert.equal(picker.ccRouter, path.resolve(f));
});

test('makePicker re-resolves the path each call', { skip: process.platform === 'win32' }, () => {
  const dir = tmp();
  const f = fakeBin(dir, '#!/bin/sh\n');
  const exec = () => ({ code: 0, stdout: JSON.stringify({ account: 'a1', configDir: ABS }), stderr: '' });
  const picker = makePicker({ env: { PATH: dir }, exec });
  assert.ok(picker);
  assert.deepEqual(picker.pick('opus'), { account: 'a1', configDir: ABS });
  fs.rmSync(f);
  assert.deepEqual(picker.pick('opus'), { fault: "cc-router is no longer on the engine's PATH" });
});

test('makePicker runs a real script through engine-exec', { skip: process.platform === 'win32' }, () => {
  const dir = tmp();
  const cfg = path.join(dir, 'cfg-a1');
  fakeBin(dir, `#!${process.execPath}\nconsole.log(JSON.stringify({ account: 'a1', configDir: ${JSON.stringify(cfg)} }));\n`);
  assert.deepEqual(makePicker({ env: { PATH: dir }, exec: run }).pick('haiku'), { account: 'a1', configDir: cfg });
  const dir2 = tmp();
  fakeBin(dir2, `#!${process.execPath}\nconsole.log('{"none":"no room"}');\nprocess.exitCode = 3;\n`);
  assert.deepEqual(makePicker({ env: { PATH: dir2 }, exec: run }).pick('haiku'), { none: 'no room' });
  const dir3 = tmp();
  fakeBin(dir3, `#!${process.execPath}\nconsole.log('{"account":"primary-account","configDir":null}');\n`);
  assert.deepEqual(makePicker({ env: { PATH: dir3 }, exec: run }).pick('haiku'), { account: 'primary-account', configDir: null });
});

test('askPicker: a sync or async answer passes through, and the model is handed on', async () => {
  const seen = [];
  const ok = { account: 'a1', configDir: '/x' };
  assert.deepEqual(await askPicker({ pick: (m) => { seen.push(m); return ok; } }, 'haiku'), ok);
  assert.deepEqual(await askPicker({ pick: async () => ({ none: 'no room' }) }, 'm'), { none: 'no room' });
  assert.deepEqual(await askPicker({ pick: async () => ({ fault: 'boom' }) }, 'm'), { fault: 'boom' });
  assert.deepEqual(seen, ['haiku']);
});

test('askPicker: an answer with an account normalizes its configDir; a configDir that is neither a string nor null is a fault', async () => {
  assert.deepEqual(await askPicker({ pick: () => ({ account: 'a1' }) }, 'm'), { account: 'a1', configDir: null });
  assert.deepEqual(await askPicker({ pick: () => ({ account: 'a1', configDir: null }) }, 'm'), { account: 'a1', configDir: null });
  assert.deepEqual(await askPicker({ pick: () => ({ account: 'a1', configDir: ABS }) }, 'm'), { account: 'a1', configDir: ABS });
  for (const configDir of [42, {}, true, '', 'rel/dir']) assert.deepEqual(await askPicker({ pick: () => ({ account: 'a1', configDir }) }, 'm'), { fault: 'the picker gave no usable configDir' });
});

test('askPicker: a throw is a fault with its message; a non-answer is "the picker gave no answer"', async () => {
  assert.deepEqual(await askPicker({ pick: () => { throw new Error('exploded'); } }, 'm'), { fault: 'exploded' });
  assert.deepEqual(await askPicker({ pick: async () => { throw new Error('async exploded'); } }, 'm'), { fault: 'async exploded' });
  for (const answer of [{}, null, undefined, 'a1', 3]) assert.deepEqual(await askPicker({ pick: () => answer }, 'm'), { fault: 'the picker gave no answer' });
});
