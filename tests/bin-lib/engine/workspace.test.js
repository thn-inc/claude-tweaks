'use strict';
// The engine's working copy (#6384): real git against a local bare repository standing in for the remote. The exec seam
// only prepends a `url.{bare}.insteadOf` pair, so the clone keeps the plain https URL and every call, local or remote,
// goes through the engine's own argument list and environment, which the tests read back from the recorded calls.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ws = require(path.join(LIB, 'engine', 'workspace'));
const { createGithub } = require(path.join(LIB, 'engine', 'claim'));
const { run } = require(path.join(LIB, 'engine-exec', 'exec'));
const { splitDiff } = require(path.join(LIB, 'engine', 'review-size'));

const TOKEN = 'tok_WORKSPACE_SECRET_0123456789';
const HOST = 'github.test';
const SLUG = 'acme/widgets';
const URL = `https://${HOST}/${SLUG}.git`;
const POSIX = process.platform !== 'win32';
const { chmodDenialSkip } = require('../../helpers/root');

// Setup git (the ground truth): hermetic, an identity, no host configuration (git-ground-truth-test-env).
function hermetic(home) {
  return { PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
}

function world(t, { workDirName = 'widgets-7' } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const sh = (cwd, ...args) => {
    const r = run('git', ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.invalid', '-c', 'init.defaultBranch=trunk', '-c', 'commit.gpgsign=false', ...args], { cwd, env: hermetic(home) });
    assert.strictEqual(r.code, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const bare = path.join(root, 'remote.git');
  fs.mkdirSync(bare);
  sh(bare, 'init', '--bare');
  const seed = path.join(root, 'seed');
  fs.mkdirSync(seed);
  sh(seed, 'init');
  fs.writeFileSync(path.join(seed, 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(seed, 'b.txt'), 'b\n');
  fs.writeFileSync(path.join(seed, '.gitignore'), 'ignored.log\nnode_modules/\n');
  sh(seed, 'add', '-A');
  sh(seed, 'commit', '-m', 'seed');
  sh(seed, 'remote', 'add', 'origin', bare);
  sh(seed, 'push', 'origin', 'trunk');
  const nope = path.join(root, 'nope.git');
  const calls = [];
  const exec = (file, args, o) => {
    calls.push({ file, args, env: o.env, cwd: o.cwd });
    if (file !== 'git') return run(file, args, o);
    const pairs = ['-c', `url.${bare}.insteadOf=${URL}`, '-c', `url.${nope}.insteadOf=https://${HOST}/acme/missing.git`];
    return run(file, [...pairs, ...args], o);
  };
  const github = createGithub({
    exec: (f, a, o) => (f === '/usr/bin/security' ? { code: 0, signal: null, stdout: `${TOKEN}\n`, stderr: '', error: null } : run(f, a, o)),
    env: { PATH: process.env.PATH, HOME: home, SSH_ASKPASS: '/bin/false', GIT_ASKPASS: '/bin/false', GH_TOKEN: 'ambient-token', GIT_DIR: path.join(root, 'nowhere') },
    platform: 'darwin',
    host: HOST,
  });
  const itemDir = path.join(root, 'engine', 'items', workDirName);
  const w = {
    root, bare, seed, sh, calls, exec, github, itemDir, home,
    base: () => sh(bare, 'rev-parse', 'refs/heads/trunk'),
    make: (run_ = 1) => ws.create({ exec, github, slug: SLUG, itemDir, number: 7, run: run_, baseRef: 'trunk' }),
    git: (workDir, ...args) => sh(workDir, ...args),
    ctx: (workDir) => ({ exec, github, workDir }),
    remoteBranch: (b) => { try { return sh(bare, 'rev-parse', `refs/heads/${b}`); } catch { return null; } },
  };
  return w;
}

const sub = (c) => { for (let i = 0; i < c.args.length; i++) { if (c.args[i] === '-c') { i++; continue; } return c.args[i]; } return null; };
const REMOTE = new Set(['clone', 'fetch', 'push', 'ls-remote']);
const BASE64_TOKEN = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');

function everyFile(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) everyFile(p, out); else if (e.isFile()) out.push(p);
  }
  return out;
}
const mentions = (dir, needles) => everyFile(dir).filter((f) => { const b = fs.readFileSync(f); return needles.some((n) => b.includes(n)); });

test('nextRun is 1 with no branch and highest+1 otherwise, ignoring item/7-x for another item', () => {
  assert.strictEqual(ws.nextRun([], 7), 1);
  assert.strictEqual(ws.nextRun(['trunk', 'item/8-4', 'item/70-9', 'item/7-x', 'item/7-', 'xitem/7-3'], 7), 1);
  assert.strictEqual(ws.nextRun(['item/7-1', 'item/7-3', 'item/7-2', 'item/8-9'], 7), 4);
  assert.strictEqual(ws.nextRun(['item/7-10', 'item/7-9'], 7), 11);
  assert.strictEqual(ws.branchName(7, 3), 'item/7-3');
  assert.strictEqual(ws.runOf('item/7-3'), 3);
  assert.strictEqual(ws.runOf('item/7-x'), null);
  assert.strictEqual(ws.runOf('main'), null);
  assert.throws(() => ws.branchName(0, 1), { code: 'bad-argument' });
  assert.throws(() => ws.branchName(7, 1.5), { code: 'bad-argument' });
});

test('keptRuns names the runs of this item kept on this machine, and none with no kept-streams folder', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kept-runs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.deepStrictEqual(ws.keptRuns(dir, 'acme/widgets', 7), []);
  for (const n of ['widgets-7-1', 'widgets-7-3', 'widgets-70-9', 'widgets-7-x', 'widgets-7-0', 'gadgets-7-5', 'widgets-7-2-1']) fs.mkdirSync(path.join(dir, 'kept-streams', n), { recursive: true });
  assert.deepStrictEqual(ws.keptRuns(dir, 'acme/widgets', 7).sort(), ['item/7-1', 'item/7-3']);
  assert.strictEqual(ws.nextRun(ws.keptRuns(dir, 'acme/widgets', 7), 7), 4, 'a run never pushed is not taken again');
});

test('create makes the branch at main\'s commit and leaves the engine token in no file under the clone', (t) => {
  const w = world(t);
  const r = w.make();
  assert.strictEqual(r.workDir, path.join(w.itemDir, 'work'));
  assert.strictEqual(r.branch, 'item/7-1');
  assert.strictEqual(r.base, w.base());
  assert.strictEqual(w.git(r.workDir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'item/7-1');
  assert.strictEqual(w.git(r.workDir, 'rev-parse', 'refs/engine/base'), r.base);
  assert.strictEqual(w.git(r.workDir, 'rev-parse', 'origin/trunk'), r.base);
  assert.strictEqual(w.git(r.workDir, 'config', 'remote.origin.url'), URL);
  const needles = [Buffer.from(TOKEN), Buffer.from(BASE64_TOKEN), Buffer.from(encodeURIComponent(TOKEN))];
  assert.deepStrictEqual(mentions(path.join(r.workDir, '.git'), needles), [], 'the token is in no file of the clone');
  // the control: the same search finds a deliberately planted token
  fs.writeFileSync(path.join(r.workDir, '.git', 'planted'), `x ${TOKEN} y`);
  assert.deepStrictEqual(mentions(path.join(r.workDir, '.git'), needles), [path.join(r.workDir, '.git', 'planted')]);
  assert.deepStrictEqual(mentions(r.workDir, [Buffer.from(TOKEN)]).filter((f) => !f.includes(`${path.sep}.git${path.sep}`)), []);
  // a second create for the same item replaces a leftover clone
  fs.writeFileSync(path.join(r.workDir, 'leftover.txt'), 'x');
  const again = w.make(2);
  assert.strictEqual(again.branch, 'item/7-2');
  assert.strictEqual(fs.existsSync(path.join(r.workDir, 'leftover.txt')), false);
});

test('only a remote call carries the credential; every call has the engine\'s git configuration and a scrubbed environment', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'edited\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  ws.changedFiles({ ...w.ctx(r.workDir), base: r.base, tree });
  ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Edit a', tree });
  ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Edit a', tree }); // an equal tree reads the remote with ls-remote
  ws.restoreTree({ ...w.ctx(r.workDir), tree });
  const git = w.calls.filter((c) => c.file === 'git');
  assert.ok(git.length >= 8);
  assert.ok(git.some((c) => sub(c) === 'ls-remote'), 'the equal-tree commit made an ls-remote call');
  for (const c of git) {
    const s = sub(c);
    const env = JSON.stringify(c.env);
    if (REMOTE.has(s)) assert.ok(env.includes(BASE64_TOKEN), `${s} carries the credential`);
    else { assert.ok(!env.includes(BASE64_TOKEN) && !env.includes(TOKEN), `${s} carries none`); assert.ok(!Object.keys(c.env).some((k) => /^GIT_CONFIG_(COUNT|KEY|VALUE)/.test(k)), `${s} has no inline configuration`); }
    assert.ok(!c.args.join('\0').includes(TOKEN) && !c.args.join('\0').includes(BASE64_TOKEN), 'the token is in no argument');
    assert.ok(c.args.includes('core.fsmonitor=false'), `${s} disables fsmonitor`);
    assert.ok(c.args.includes('core.askPass='), `${s} empties askPass`);
    for (const a of ['core.excludesFile=/dev/null', 'core.attributesFile=/dev/null', 'gc.auto=0', 'maintenance.auto=false']) assert.ok(c.args.includes(a), `${s} passes ${a}`);
    assert.strictEqual(c.env.GIT_ATTR_NOSYSTEM, '1');
    const hooks = c.args.find((a) => a.startsWith('core.hooksPath='));
    assert.ok(hooks, `${s} sets hooksPath`);
    const dir = hooks.slice('core.hooksPath='.length);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
    assert.ok(!dir.startsWith(r.workDir), 'the empty hooks directory is outside the working copy');
    assert.strictEqual(c.env.GIT_CONFIG_GLOBAL, '/dev/null');
    assert.strictEqual(c.env.GIT_CONFIG_SYSTEM, '/dev/null');
    for (const k of ['GIT_ASKPASS', 'SSH_ASKPASS', 'GIT_DIR', 'GH_TOKEN']) assert.ok(!(k in c.env), `${s} has no ${k}`);
    assert.ok(c.cwd, `${s} has an explicit cwd`);
    assert.ok(Object.keys(c.env).filter((k) => k.startsWith('GIT_')).every((k) => /^GIT_(CONFIG_(GLOBAL|SYSTEM|COUNT|KEY_\d+|VALUE_\d+)|TERMINAL_PROMPT|ATTR_NOSYSTEM|CEILING_DIRECTORIES)$/.test(k)), `${s} has no other GIT_ variable`);
  }
});

test('changedFiles lists what the tree changes against base (edited, added, deleted), never the working copy', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'edited\n');
  fs.rmSync(path.join(r.workDir, 'b.txt'));
  fs.writeFileSync(path.join(r.workDir, 'new.txt'), 'n\n');
  fs.mkdirSync(path.join(r.workDir, 'sub', 'dir'), { recursive: true });
  fs.writeFileSync(path.join(r.workDir, 'sub', 'dir', 'sp ace é.txt'), 'n\n');
  fs.writeFileSync(path.join(r.workDir, 'ignored.log'), 'x');
  const tree = ws.stageTree(w.ctx(r.workDir));
  // written after the tree was captured: not in the list, because the list is the tree's
  fs.writeFileSync(path.join(r.workDir, 'late.txt'), 'late\n');
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'edited again\n');
  fs.rmSync(path.join(r.workDir, 'new.txt'));
  const expected = ['a.txt', 'b.txt', 'new.txt', 'sub/dir/sp ace é.txt'];
  assert.deepStrictEqual(ws.changedFiles({ ...w.ctx(r.workDir), base: r.base, tree }), expected);
  // a committed change still differs from base
  ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Change', tree });
  assert.deepStrictEqual(ws.changedFiles({ ...w.ctx(r.workDir), base: r.base, tree }), expected);
  assert.throws(() => ws.changedFiles({ ...w.ctx(r.workDir), base: '--output=x', tree }), { code: 'bad-argument' });
  assert.throws(() => ws.changedFiles({ ...w.ctx(r.workDir), base: r.base, tree: '--output=x' }), { code: 'bad-argument' });
});

test('fileDiff is one file\'s piece of diffText, and changedFiles lists a commit\'s files (#7024)', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'edited a\n');
  fs.writeFileSync(path.join(r.workDir, 'b.txt'), 'edited b\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  const res = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Edit both', tree });
  const whole = ws.diffText({ ...w.ctx(r.workDir), base: r.base, commit: res.commit });
  const pieces = splitDiff(whole);
  assert.deepStrictEqual(pieces.map((p) => p.path), ['a.txt', 'b.txt']);
  assert.deepStrictEqual(ws.changedFiles({ ...w.ctx(r.workDir), base: r.base, tree: res.commit }), ['a.txt', 'b.txt']);
  for (const p of pieces) {
    assert.strictEqual(ws.fileDiff({ ...w.ctx(r.workDir), base: r.base, commit: res.commit, path: p.path }), p.text);
  }
  assert.strictEqual(ws.fileDiff({ ...w.ctx(r.workDir), base: r.base, commit: res.commit, path: 'untouched.txt' }), '');
});

test('fileDiff reads its path literally: [a].js beside a.js is its own piece only (#7024)', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.js'), 'plain\n');
  fs.writeFileSync(path.join(r.workDir, '[a].js'), 'bracket\n');
  // `*` is not allowed in a win32 file name, so the star case runs where the file system can hold it
  const star = process.platform === 'win32' ? [] : ['star*.js'];
  for (const name of star) fs.writeFileSync(path.join(r.workDir, name), 'star\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  const res = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Add', tree });
  const pieces = splitDiff(ws.diffText({ ...w.ctx(r.workDir), base: r.base, commit: res.commit }));
  for (const name of ['[a].js', 'a.js', ...star]) {
    const own = pieces.filter((p) => p.path === name);
    assert.strictEqual(own.length, 1, name);
    assert.strictEqual(ws.fileDiff({ ...w.ctx(r.workDir), base: r.base, commit: res.commit, path: name }), own[0].text, name);
  }
  assert.strictEqual(ws.fileDiff({ ...w.ctx(r.workDir), base: r.base, commit: res.commit, path: '*.js' }), '', 'a pattern names no file');
});

test('fileDiff: ENOBUFS is too-large, another failure git-failed, and an empty or dash-leading path is refused (#7024)', (t) => {
  const w = world(t);
  const r = w.make();
  const args = { ...w.ctx(r.workDir), base: r.base, commit: r.base, path: 'a.txt' };
  const failing = (res) => ({ ...args, exec: () => ({ code: null, signal: null, stdout: '', stderr: '', error: res }) });
  assert.throws(() => ws.fileDiff(failing('ENOBUFS')), { name: 'WorkspaceError', code: 'too-large' });
  assert.throws(() => ws.fileDiff(failing('ENOENT')), { name: 'WorkspaceError', code: 'git-failed' });
  const mark = w.calls.length;
  for (const bad of ['', '-x', '--output=x', undefined, 7]) assert.throws(() => ws.fileDiff({ ...args, path: bad }), { name: 'WorkspaceError', code: 'bad-argument' }, String(bad));
  assert.throws(() => ws.fileDiff({ ...args, base: '--output=x' }), { code: 'bad-argument' });
  assert.strictEqual(w.calls.length, mark, 'a refused argument makes no git call');
});

test('commitAndPush pushes exactly the tree, as the engine\'s identity, and records its intent first', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'staged\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  // a descendant of a worker writes after the tree was captured
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'written later\n');
  fs.writeFileSync(path.join(r.workDir, 'late.txt'), 'late\n');
  const intents = [];
  const res = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Do the thing', tree, onIntent: (i) => intents.push({ ...i, remote: w.remoteBranch(r.branch) }) });
  assert.deepStrictEqual([res.made, res.pushed], [true, true]);
  assert.deepStrictEqual(intents, [{ tree, parent: r.base, remote: null }]);
  assert.strictEqual(w.remoteBranch(r.branch), res.commit);
  assert.strictEqual(w.sh(w.bare, 'rev-parse', `${res.commit}^{tree}`), tree);
  assert.strictEqual(w.sh(w.bare, 'rev-parse', `${res.commit}^`), r.base);
  assert.strictEqual(w.sh(w.bare, 'show', '-s', '--format=%an <%ae>|%cn|%s', res.commit), `${ws.ENGINE_IDENTITY.name} <${ws.ENGINE_IDENTITY.email}>|${ws.ENGINE_IDENTITY.name}|Do the thing`);
  assert.strictEqual(w.sh(w.bare, 'show', `${res.commit}:a.txt`), 'staged');
  assert.strictEqual(w.sh(w.bare, 'ls-tree', '--name-only', res.commit).includes('late.txt'), false);
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), res.commit);
  // a tree equal to HEAD's makes no commit, and no intent
  const none = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Again', tree, onIntent: () => assert.fail('no intent for an empty commit') });
  assert.deepStrictEqual([none.made, none.pushed, none.commit], [false, true, res.commit]);
});

test('commitAndPush moves the branch only from the parent it read: a branch that moved meanwhile is refused, not overwritten', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  let moved = null;
  assert.throws(() => ws.commitAndPush({
    ...w.ctx(r.workDir), branch: r.branch, message: 'Do it', tree,
    onIntent: () => { moved = w.sh(r.workDir, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'someone else'); w.sh(r.workDir, 'update-ref', `refs/heads/${r.branch}`, moved); },
  }), { name: 'WorkspaceError', code: 'git-failed' });
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), moved);
  assert.strictEqual(w.remoteBranch(r.branch), null);
});

test('a push that fails is a value: the commit stays, the detail is one line without the token, and a later push lands it', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  const hook = path.join(w.bare, 'hooks', 'pre-receive');
  fs.writeFileSync(hook, `#!/bin/sh\necho "refused ${TOKEN}"\nexit 1\n`, { mode: 0o755 });
  const res = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Do it', tree });
  assert.deepStrictEqual([res.made, res.pushed, res.code], [true, false, 'push-failed']);
  assert.match(res.detail, /^[^\n]+$/);
  assert.ok(!res.detail.includes(TOKEN));
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), res.commit);
  assert.strictEqual(w.remoteBranch(r.branch), null);
  fs.rmSync(hook);
  const found = ws.finishCommit({ ...w.ctx(r.workDir), branch: r.branch, committing: { tree, parent: r.base } });
  assert.deepStrictEqual([found.state, found.commit, found.pushed], ['found', res.commit, false]);
  assert.deepStrictEqual(ws.push({ ...w.ctx(r.workDir), branch: r.branch }), { pushed: true });
  assert.strictEqual(w.remoteBranch(r.branch), res.commit);
});

test('finishCommit: a commit made again from the tree, one found on the remote branch, and a lost tree', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  const made = ws.finishCommit({ ...w.ctx(r.workDir), branch: r.branch, committing: { tree, parent: r.base } });
  assert.deepStrictEqual([made.state, made.pushed], ['made', false]);
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', `${made.commit}^{tree}`), tree);
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), made.commit);
  // pushed, then the local branch lost the commit: the remote branch is the commit
  assert.deepStrictEqual(ws.push({ ...w.ctx(r.workDir), branch: r.branch }), { pushed: true });
  w.sh(r.workDir, 'reset', '--hard', r.base); // a clone made again at base
  fs.writeFileSync(path.join(r.workDir, 'stray.txt'), 'stray\n');
  const found = ws.finishCommit({ ...w.ctx(r.workDir), branch: r.branch, committing: { tree, parent: r.base } });
  assert.deepStrictEqual([found.state, found.commit, found.pushed], ['found', made.commit, true]);
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), made.commit);
  // the files and the index are the commit's too, so the next step does not revert the pushed work
  assert.strictEqual(fs.readFileSync(path.join(r.workDir, 'a.txt'), 'utf8'), 'x\n');
  assert.strictEqual(fs.existsSync(path.join(r.workDir, 'stray.txt')), false);
  assert.strictEqual(ws.stageTree(w.ctx(r.workDir)), tree);
  assert.deepStrictEqual(ws.changedFiles({ ...w.ctx(r.workDir), base: r.base, tree }), ['a.txt']);
  // the tree is gone: lost, and nothing moves
  const lost = ws.finishCommit({ ...w.ctx(r.workDir), branch: r.branch, committing: { tree: '1'.repeat(40), parent: made.commit } });
  assert.deepStrictEqual([lost.state, lost.code, lost.pushed], ['lost', 'lost', false]);
  assert.match(lost.detail, /^[^\n]+$/);
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), made.commit);
});

test('a hook in the clone\'s .git/hooks does not run', (t) => {
  const w = world(t);
  const r = w.make();
  const marker = path.join(w.root, 'hook-ran');
  fs.mkdirSync(path.join(r.workDir, '.git', 'hooks'), { recursive: true }); // the clone takes no template, so none exists yet
  for (const h of ['pre-commit', 'pre-push', 'post-checkout', 'post-commit', 'reference-transaction']) {
    fs.writeFileSync(path.join(r.workDir, '.git', 'hooks', h), `#!/bin/sh\ntouch "${marker}.${h}"\n`, { mode: 0o755 });
  }
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  const res = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Hooks', tree });
  assert.strictEqual(res.pushed, true);
  ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: r.base, pushed: false, base: r.base, baseRef: 'trunk' });
  assert.deepStrictEqual(fs.readdirSync(w.root).filter((n) => n.startsWith('hook-ran')), []);
  // the control: the same hook does run under plain git
  w.sh(r.workDir, '-c', 'core.hooksPath=.git/hooks', 'checkout', '-q', '-B', 'control');
  assert.ok(fs.existsSync(`${marker}.post-checkout`));
});

function nestedCases(w, workDir) {
  const marker = path.join(w.root, 'fsmonitor-ran');
  const cases = [];
  const nested = path.join(workDir, 'vendor', 'dep');
  fs.mkdirSync(nested, { recursive: true });
  w.sh(nested, 'init');
  const script = path.join(w.root, 'fsm.sh');
  fs.writeFileSync(script, `#!/bin/sh\ntouch "${marker}"\nexit 1\n`, { mode: 0o755 });
  w.sh(nested, 'config', 'core.fsmonitor', script);
  fs.writeFileSync(path.join(nested, 'f.txt'), 'x');
  cases.push(['a nested repository', () => {}]);
  const upper = path.join(workDir, 'x', '.GIT');
  cases.push(['a nested .GIT directory', () => { fs.rmSync(path.join(workDir, 'vendor'), { recursive: true }); fs.mkdirSync(upper, { recursive: true }); }]);
  cases.push(['a nested .git file', () => { fs.rmSync(path.join(workDir, 'x'), { recursive: true }); fs.mkdirSync(path.join(workDir, 'y')); fs.writeFileSync(path.join(workDir, 'y', '.git'), 'gitdir: ../.git\n'); }]);
  if (POSIX) cases.push(['a .git link', () => { fs.rmSync(path.join(workDir, 'y'), { recursive: true }); fs.mkdirSync(path.join(workDir, 'z')); fs.symlinkSync(path.join(workDir, '.git'), path.join(workDir, 'z', '.git')); }]);
  cases.push(['a gitlink in the index', () => {
    fs.rmSync(path.join(workDir, 'z'), { recursive: true, force: true });
    w.sh(workDir, 'update-index', '--add', '--cacheinfo', `160000,${w.base()},sub`);
  }]);
  return { cases, marker };
}

test('a nested repository, a nested .git of any kind or a gitlink is refused before any git call touches the tree; no fsmonitor, no marker', (t) => {
  const w = world(t);
  const r = w.make();
  const { cases, marker } = nestedCases(w, r.workDir);
  const attempts = (label) => [
    () => ws.assertNoNestedRepo(w.ctx(r.workDir)),
    () => ws.stageTree(w.ctx(r.workDir)),
    () => ws.restoreTree({ ...w.ctx(r.workDir), tree: w.sh(r.workDir, 'rev-parse', 'HEAD^{tree}') }),
    () => ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: r.base, pushed: false }),
  ].map((f) => [label, f]);
  for (const [label, setup] of cases) {
    setup();
    for (const [, f] of attempts(label)) {
      assert.throws(f, (err) => err.name === 'WorkspaceError' && err.code === 'nested-repository' && /^[^\n]+$/.test(err.message) && !err.message.includes(TOKEN), label);
    }
    assert.strictEqual(fs.existsSync(marker), false, `${label}: no fsmonitor program ran`);
  }
});

test('a working copy whose own .git is a gitfile, not a directory, is refused', (t) => {
  const w = world(t);
  const r = w.make();
  const moved = path.join(w.itemDir, 'gitdir');
  fs.renameSync(path.join(r.workDir, '.git'), moved);
  fs.writeFileSync(path.join(r.workDir, '.git'), `gitdir: ${moved}\n`);
  assert.throws(() => ws.assertNoNestedRepo(w.ctx(r.workDir)), { name: 'WorkspaceError', code: 'nested-repository' });
  assert.throws(() => ws.stageTree(w.ctx(r.workDir)), { code: 'nested-repository' });
});

test('an unreadable directory is refused, not skipped; a clean tree, an ignored install and a link to a directory are no refusal', chmodDenialSkip('root reads through mode 0'), (t) => {
  const w = world(t);
  const r = w.make();
  fs.mkdirSync(path.join(r.workDir, 'node_modules', 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(r.workDir, 'node_modules', 'pkg', 'i.js'), 'x');
  fs.symlinkSync(w.root, path.join(r.workDir, 'out')); // not followed: the root holds a .git of the remote
  ws.assertNoNestedRepo(w.ctx(r.workDir));
  const locked = path.join(r.workDir, 'locked');
  fs.mkdirSync(locked);
  fs.chmodSync(locked, 0o000);
  try { assert.throws(() => ws.assertNoNestedRepo(w.ctx(r.workDir)), { code: 'nested-repository' }); } finally { fs.chmodSync(locked, 0o700); }
});

test('restoreTree puts the tracked files back, removes untracked ones, and keeps what the repository ignores', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'good\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'bad\n');
  fs.rmSync(path.join(r.workDir, 'b.txt'));
  fs.mkdirSync(path.join(r.workDir, 'junk', 'deep'), { recursive: true });
  fs.writeFileSync(path.join(r.workDir, 'junk', 'deep', 'x.txt'), 'x');
  fs.writeFileSync(path.join(r.workDir, 'ignored.log'), 'kept');
  fs.mkdirSync(path.join(r.workDir, 'node_modules', 'p'), { recursive: true });
  fs.writeFileSync(path.join(r.workDir, 'node_modules', 'p', 'i.js'), 'kept');
  ws.restoreTree({ ...w.ctx(r.workDir), tree });
  assert.strictEqual(fs.readFileSync(path.join(r.workDir, 'a.txt'), 'utf8'), 'good\n');
  assert.strictEqual(fs.readFileSync(path.join(r.workDir, 'b.txt'), 'utf8'), 'b\n');
  assert.strictEqual(fs.existsSync(path.join(r.workDir, 'junk')), false);
  assert.strictEqual(fs.readFileSync(path.join(r.workDir, 'ignored.log'), 'utf8'), 'kept');
  assert.strictEqual(fs.readFileSync(path.join(r.workDir, 'node_modules', 'p', 'i.js'), 'utf8'), 'kept');
  assert.strictEqual(w.sh(r.workDir, 'write-tree'), tree);
  assert.throws(() => ws.restoreTree({ ...w.ctx(r.workDir), tree: 'not-a-tree' }), { code: 'bad-argument' });
});

test('restoreTo repairs a working copy at the wrong commit from the pushed branch, fetching what it lacks', (t) => {
  const w = world(t);
  const r = w.make();
  // a commit the clone has never seen, pushed to the item's branch by someone else
  fs.writeFileSync(path.join(w.seed, 'a.txt'), 'from elsewhere\n');
  w.sh(w.seed, 'commit', '-am', 'elsewhere');
  w.sh(w.seed, 'push', 'origin', `HEAD:refs/heads/${r.branch}`);
  const x = w.remoteBranch(r.branch);
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'dirty\n');
  const out = ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: x, pushed: true, base: r.base, baseRef: 'trunk' });
  assert.deepStrictEqual(out, { cloned: false, repaired: true, commit: x, clearedLock: false });
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), x);
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', '--abbrev-ref', 'HEAD'), r.branch);
  assert.strictEqual(fs.readFileSync(path.join(r.workDir, 'a.txt'), 'utf8'), 'from elsewhere\n');
  // at the commit already: nothing to do
  assert.deepStrictEqual(ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: x, pushed: true, base: r.base, baseRef: 'trunk' }), { cloned: false, repaired: false, commit: x, clearedLock: false });
});

test('restoreTo clones again when the folder is gone: at base for a commit never pushed, at the pushed commit otherwise', (t) => {
  const w = world(t);
  const r = w.make();
  fs.rmSync(r.workDir, { recursive: true, force: true });
  const a = ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: r.base, pushed: false, base: r.base, baseRef: 'trunk' });
  assert.deepStrictEqual(a, { cloned: true, repaired: true, commit: r.base, clearedLock: false });
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), r.base);
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', '--abbrev-ref', 'HEAD'), r.branch);
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', 'refs/engine/base'), r.base);
  // pushed
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  const res = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Pushed', tree });
  fs.rmSync(r.workDir, { recursive: true, force: true });
  const b = ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: res.commit, pushed: true, base: r.base, baseRef: 'trunk' });
  assert.deepStrictEqual(b, { cloned: true, repaired: true, commit: res.commit, clearedLock: false });
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), res.commit);
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', 'refs/engine/base'), r.base);
  assert.strictEqual(w.sh(r.workDir, 'config', 'remote.origin.url'), URL);
  // a commit never pushed and not in the working copy is lost, not invented
  assert.throws(() => ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: '2'.repeat(40), pushed: false }), { code: 'lost', message: /never pushed/ });  // with the copy intact (as here), a pushed one whose branch is missing is a fetch failure; after a fresh clone it is `lost`
  assert.throws(() => ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: 'item/7-9', commit: '3'.repeat(40), pushed: true }), (err) => err.code === 'fetch-failed' && /^[^\n]+$/.test(err.message) && !err.message.includes(TOKEN));
});

test('a clone that fails is clone-failed, one line, without the token', (t) => {
  const w = world(t);
  assert.throws(() => ws.create({ exec: w.exec, github: w.github, slug: 'acme/missing', itemDir: w.itemDir, number: 7, run: 1, baseRef: 'trunk' }), (err) => err.name === 'WorkspaceError' && err.code === 'clone-failed' && /^[^\n]+$/.test(err.message) && !err.message.includes(TOKEN));
  assert.throws(() => ws.create({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, number: 7, run: 1, baseRef: '--upload-pack=x' }), { code: 'bad-argument' });
  assert.throws(() => ws.create({ exec: w.exec, github: w.github, slug: '../x/y', itemDir: w.itemDir, number: 7, run: 1, baseRef: 'trunk' }), { code: 'bad-argument' });
  assert.throws(() => ws.create({ exec: w.exec, github: w.github, slug: SLUG, itemDir: path.join(w.root, 'elsewhere'), number: 7, run: 1, baseRef: 'trunk' }), { code: 'CHECKPOINT_BAD_ITEM' });
});

test('remove deletes the item\'s folder, and only an items/{name} folder', (t) => {
  const w = world(t);
  const r = w.make();
  ws.remove(w.itemDir);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(fs.existsSync(r.workDir), false);
  const other = path.join(w.root, 'not-items', 'x');
  fs.mkdirSync(other, { recursive: true });
  assert.throws(() => ws.remove(other), { code: 'CHECKPOINT_BAD_ITEM' });
  assert.ok(fs.existsSync(other));
});

// ---- fix round 1 ----

// Replace fs functions for one test; restored afterwards. -> the real ones
function spyFs(names, t) {
  const real = {};
  for (const n of names) real[n] = fs[n];
  t.after(() => { for (const n of names) fs[n] = real[n]; });
  return real;
}

test('remove and a fresh clone take the working copy away by rename before deleting it, and delete nothing when it cannot be taken away', (t) => {
  const w = world(t);
  const r = w.make();
  const real = spyFs(['rmSync', 'renameSync'], t);
  const removed = [];
  fs.rmSync = (p, o) => { removed.push(String(p)); return real.rmSync(p, o); };
  w.make(2); // a second create over the existing copy
  assert.ok(removed.length > 0 && !removed.includes(r.workDir), 'create never deletes the copy by the name a survivor can swap');
  assert.ok(removed.some((p) => path.basename(p).startsWith('.gone-')));
  removed.length = 0;
  ws.remove(w.itemDir);
  assert.ok(removed.length > 0 && !removed.includes(r.workDir), 'remove never deletes it by that name either');
  assert.ok(removed.some((p) => path.basename(p).startsWith('.gone-')));
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  // a rename that fails: nothing is removed, and the error says so in one line
  w.make(3);
  removed.length = 0;
  fs.renameSync = () => { throw Object.assign(new Error('nope'), { code: 'EXDEV' }); };
  for (const f of [() => ws.remove(w.itemDir), () => w.make(4)]) {
    assert.throws(f, (err) => err.name === 'WorkspaceError' && err.code === 'remove-failed' && /^[^\n]+$/.test(err.message));
  }
  assert.deepStrictEqual(removed.filter((p) => !path.basename(p).startsWith('.cloning-')), [], 'only the half-made new clone is cleaned up'); // the old copy is taken away after the new clone is whole
  assert.ok(fs.existsSync(path.join(w.itemDir, 'work', 'a.txt')));
});

test('remove deletes a working copy that holds a read-only directory (a module cache), without a raw error', { skip: !POSIX || (process.getuid && process.getuid() === 0) }, (t) => {
  const w = world(t);
  const r = w.make();
  const ro = path.join(r.workDir, 'cache', 'mod');
  fs.mkdirSync(ro, { recursive: true });
  fs.writeFileSync(path.join(ro, 'f.go'), 'x');
  fs.chmodSync(ro, 0o555);
  fs.chmodSync(path.join(r.workDir, 'cache'), 0o555);
  ws.remove(w.itemDir);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('the refusal of a nested .git says what to do first, so a long path cuts the path and not the remedy', (t) => {
  const w = world(t);
  const r = w.make();
  const deep = path.join(r.workDir, 'a'.repeat(90), 'b'.repeat(90), '.git');
  fs.mkdirSync(deep, { recursive: true });
  assert.throws(() => ws.assertNoNestedRepo(w.ctx(r.workDir)), (e) => e.message.includes('remove it from the item\'s work/ folder: aaaa') && e.message.length <= 200);
});

test('stageTree refuses a nested repository that arrived between the check and `add -A`: the tree holds no gitlink', (t) => {
  const w = world(t);
  const r = w.make();
  const exec = (file, args, o) => {
    if (file === 'git' && sub({ args }) === 'add') {
      const late = path.join(r.workDir, 'late');
      fs.mkdirSync(late);
      w.sh(late, 'init');
      fs.writeFileSync(path.join(late, 'f.txt'), 'x');
      w.sh(late, 'add', '-A');
      w.sh(late, 'commit', '-m', 'late');
    }
    return w.exec(file, args, o);
  };
  assert.throws(() => ws.stageTree({ exec, github: w.github, workDir: r.workDir }), { name: 'WorkspaceError', code: 'nested-repository' });
});

test('finishCommit: a failed fetch is fetch-failed and makes no second commit; a branch the remote lacks still goes on', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  const down = (file, args, o) => w.exec(file, file === 'git' && sub({ args }) === 'fetch' ? args.map((a) => (a === 'origin' ? path.join(w.root, 'nowhere.git') : a)) : args, o);
  assert.throws(() => ws.finishCommit({ exec: down, github: w.github, workDir: r.workDir, branch: r.branch, committing: { tree, parent: r.base } }), (err) => err.code === 'fetch-failed' && /^[^\n]+$/.test(err.message) && !err.message.includes(TOKEN));
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), r.base);
  assert.strictEqual(ws.finishCommit({ ...w.ctx(r.workDir), branch: r.branch, committing: { tree, parent: r.base } }).state, 'made');
});

test('a clone killed half way, or one that lost refs/engine/base, is not intact: restoreTo clones again; create leaves no half-made copy', (t) => {
  const w = world(t);
  const r = w.make();
  const args = { exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: r.base, pushed: false, base: r.base, baseRef: 'trunk' };
  // an unusable .git directory inside an enclosing repository that does hold the ref: discovery must not climb into it
  w.sh(w.root, 'init');
  w.sh(w.root, 'commit', '--allow-empty', '-m', 'outer');
  w.sh(w.root, 'update-ref', 'refs/engine/base', 'HEAD');
  fs.rmSync(r.workDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(r.workDir, '.git'), { recursive: true });
  assert.strictEqual(ws.restoreTo(args).cloned, true);
  // a .git directory with no objects: what a killed clone leaves
  fs.rmSync(r.workDir, { recursive: true, force: true });
  fs.mkdirSync(r.workDir);
  w.sh(r.workDir, 'init');
  assert.deepStrictEqual(ws.restoreTo(args), { cloned: true, repaired: true, commit: r.base, clearedLock: false });
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), r.base);
  // a copy without the base ref
  w.sh(r.workDir, 'update-ref', '-d', 'refs/engine/base');
  assert.strictEqual(ws.restoreTo(args).cloned, true);
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', 'refs/engine/base'), r.base);
  // a copy that is whole is left alone
  assert.strictEqual(ws.restoreTo(args).cloned, false);
  // create stopped after the clone: no work folder, no half-made sibling
  fs.rmSync(r.workDir, { recursive: true, force: true });
  const stopped = (file, a, o) => (file === 'git' && sub({ args: a }) === 'checkout' ? { code: 1, signal: null, stdout: '', stderr: 'killed', error: 'exited with 1' } : w.exec(file, a, o));
  assert.throws(() => ws.create({ exec: stopped, github: w.github, slug: SLUG, itemDir: w.itemDir, number: 7, run: 1, baseRef: 'trunk' }), { code: 'git-failed' });
  assert.strictEqual(fs.existsSync(r.workDir), false);
  assert.deepStrictEqual(fs.readdirSync(w.itemDir).filter((n) => n.startsWith('.cloning-')), []);
  assert.strictEqual(ws.restoreTo(args).cloned, true);
});

test('the maintainer\'s own git files do not steer the engine: a global ignore file hides nothing, a global attributes file converts nothing', (t) => {
  const w = world(t);
  const cfg = path.join(w.home, '.config', 'git');
  fs.mkdirSync(cfg, { recursive: true });
  fs.writeFileSync(path.join(cfg, 'ignore'), 'secret.js\n');
  fs.writeFileSync(path.join(cfg, 'attributes'), '*.txt text\n');
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'secret.js'), 'x');
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\r\ny\r\n');
  assert.strictEqual(w.sh(r.workDir, 'status', '--porcelain', '--', 'secret.js'), '', 'the control: plain git does hide it');
  const tree = ws.stageTree(w.ctx(r.workDir));
  assert.ok(w.sh(r.workDir, 'ls-tree', '--name-only', tree).split('\n').includes('secret.js'));
  assert.ok(w.sh(r.workDir, 'cat-file', '-p', `${tree}:a.txt`).includes('\r'));
});

test('a tree equal to HEAD\'s reports whether the remote branch is at it; a stale index.lock is removed and said so', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  const hook = path.join(w.bare, 'hooks', 'pre-receive');
  fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const first = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Do it', tree });
  assert.strictEqual(first.pushed, false);
  const again = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Do it', tree });
  assert.deepStrictEqual([again.made, again.pushed, again.commit], [false, false, first.commit]);
  fs.rmSync(hook);
  assert.deepStrictEqual(ws.push({ ...w.ctx(r.workDir), branch: r.branch }), { pushed: true });
  const done = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Do it', tree });
  assert.deepStrictEqual([done.made, done.pushed, done.commit], [false, true, first.commit]);
  // a remote that cannot be read is not "pushed"
  const broken = (file, args, o) => w.exec(file, file === 'git' && sub({ args }) === 'ls-remote' ? args.map((a) => (a === 'origin' ? path.join(w.root, 'nowhere.git') : a)) : args, o);
  const unread = ws.commitAndPush({ exec: broken, github: w.github, workDir: r.workDir, branch: r.branch, message: 'Do it', tree });
  assert.deepStrictEqual([unread.made, unread.pushed], [false, false]);
  assert.match(unread.detail, /^[^\n]+$/);
  assert.ok(!unread.detail.includes(TOKEN));
  // a crash during add left the lock
  const lock = path.join(r.workDir, '.git', 'index.lock');
  fs.writeFileSync(lock, '');
  assert.deepStrictEqual(ws.restoreTree({ ...w.ctx(r.workDir), tree }), { clearedLock: true });
  assert.strictEqual(fs.existsSync(lock), false);
  assert.deepStrictEqual(ws.restoreTree({ ...w.ctx(r.workDir), tree }), { clearedLock: false });
  fs.writeFileSync(lock, '');
  const out = ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: r.base, pushed: false, base: r.base, baseRef: 'trunk' });
  assert.deepStrictEqual([out.cloned, out.repaired, out.clearedLock, out.commit], [false, true, true, r.base]);
});

test('restoreTo names the commit it landed on: a never-pushed commit lands at base', (t) => {
  const w = world(t);
  const r = w.make();
  fs.rmSync(r.workDir, { recursive: true, force: true });
  const out = ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: '2'.repeat(40), pushed: false, base: r.base, baseRef: 'trunk' });
  assert.deepStrictEqual([out.cloned, out.repaired, out.commit], [true, true, r.base]);
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), r.base);
});

// ---- fix round 2 ----

test('remove takes the whole item folder away by rename: nothing is deleted under its old name, a survivor\'s test-<tag> directory included', (t) => {
  const w = world(t);
  w.make();
  const survivor = path.join(w.itemDir, 'test-abc123');
  fs.mkdirSync(path.join(survivor, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(survivor, 'sub', 'f'), 'x');
  const real = spyFs(['rmSync'], t);
  const removed = [];
  fs.rmSync = (p, o) => { removed.push(String(p)); return real.rmSync(p, o); };
  ws.remove(w.itemDir);
  assert.ok(removed.length > 0);
  for (const p of removed) {
    assert.ok(p !== w.itemDir && !p.startsWith(w.itemDir + path.sep), `${p} is not the item folder or under it`);
    assert.strictEqual(path.dirname(p), path.dirname(w.itemDir), `${p} is a sibling of the item folder`);
    assert.ok(path.basename(p).startsWith('.gone-'), `${p} is a fresh .gone- name`);
  }
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(w.itemDir)).filter((n) => n.startsWith('.gone-')), []);
});

test('remove whose rename fails deletes nothing and says so in one line: the survivor\'s directory is still there', (t) => {
  const w = world(t);
  const r = w.make();
  const survivor = path.join(w.itemDir, 'test-abc123');
  fs.mkdirSync(survivor);
  const real = spyFs(['rmSync', 'renameSync'], t);
  const removed = [];
  fs.rmSync = (p, o) => { removed.push(String(p)); return real.rmSync(p, o); };
  fs.renameSync = () => { throw Object.assign(new Error('nope'), { code: 'EXDEV' }); };
  assert.throws(() => ws.remove(w.itemDir), (err) => err.name === 'WorkspaceError' && err.code === 'remove-failed' && /^[^\n]+$/.test(err.message));
  assert.deepStrictEqual(removed, []);
  assert.ok(fs.existsSync(survivor) && fs.existsSync(path.join(r.workDir, 'a.txt')));
});

// HEAD at a commit that is neither the parent of the commit to finish nor that commit
const thirdCommit = (w, r) => {
  fs.writeFileSync(path.join(r.workDir, 'c.txt'), 'third\n');
  w.sh(r.workDir, 'add', '-A');
  w.sh(r.workDir, 'commit', '-m', 'third');
  return ws.headAt(w.ctx(r.workDir));
};
const untouched = (w, r) => ({
  head: ws.headAt(w.ctx(r.workDir)), status: w.sh(r.workDir, 'status', '--porcelain'), files: fs.readdirSync(r.workDir).sort(),
  a: fs.readFileSync(path.join(r.workDir, 'a.txt'), 'utf8'),
});

test('finishCommit with the working copy at a third commit and the commit on the remote branch is lost: HEAD, files and index are left alone', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  const done = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Do it', tree });
  assert.strictEqual(done.pushed, true);
  w.sh(r.workDir, 'reset', '--hard', r.base);
  const third = thirdCommit(w, r);
  fs.writeFileSync(path.join(r.workDir, 'dirty.txt'), 'untracked\n');
  const before = untouched(w, r);
  const out = ws.finishCommit({ ...w.ctx(r.workDir), branch: r.branch, committing: { tree, parent: r.base } });
  assert.deepStrictEqual([out.state, out.code, out.pushed], ['lost', 'lost', false]);
  assert.match(out.detail, /^[^\n]+$/);
  assert.strictEqual(before.head, third);
  assert.deepStrictEqual(untouched(w, r), before);
  assert.strictEqual(fs.readFileSync(path.join(r.workDir, 'dirty.txt'), 'utf8'), 'untracked\n');
  assert.strictEqual(w.remoteBranch(r.branch), done.commit);
});

test('finishCommit with the working copy at a third commit and no remote branch is lost: no commit is made on the wrong parent', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  const third = thirdCommit(w, r);
  const before = untouched(w, r);
  const out = ws.finishCommit({ ...w.ctx(r.workDir), branch: r.branch, committing: { tree, parent: r.base } });
  assert.deepStrictEqual([out.state, out.code, out.pushed], ['lost', 'lost', false]);
  assert.match(out.detail, /^[^\n]+$/);
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', `refs/heads/${r.branch}`), third);
  assert.deepStrictEqual(untouched(w, r), before);
  assert.strictEqual(w.remoteBranch(r.branch), null);
});

test('a git call that did not run (spawn failure, timeout) while checking the working copy is git-failed: the copy is not mistaken for a broken one and replaced', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'leftover.txt'), 'never pushed work');
  const args = { exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: r.base, pushed: false, base: r.base, baseRef: 'trunk' };
  for (const failure of [{ code: null, signal: null, stdout: '', stderr: '', error: 'ENOENT' }, { code: null, signal: 'SIGTERM', stdout: '', stderr: '', error: 'ETIMEDOUT' }]) {
    // only the intactness probe fails; the clone a wrong verdict would start must be able to finish
    const flaky = (file, a, o) => (file === 'git' && sub({ args: a }) === 'rev-parse' && a.some((x) => x.includes('refs/engine/base')) ? failure : w.exec(file, a, o));
    assert.throws(() => ws.restoreTo({ ...args, exec: flaky }), (err) => err.name === 'WorkspaceError' && err.code === 'git-failed' && /^[^\n]+$/.test(err.message), failure.error);
    assert.strictEqual(fs.readFileSync(path.join(r.workDir, 'leftover.txt'), 'utf8'), 'never pushed work');
  }
  // the control: a real exit 1 (no such ref) is a copy that is not intact
  w.sh(r.workDir, 'update-ref', '-d', 'refs/engine/base');
  assert.strictEqual(ws.restoreTo(args).cloned, true);
});

test('the old working copy is taken away only once the new clone is whole: a clone that fails or stops leaves it as it was', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'leftover.txt'), 'never pushed work');
  const keep = () => {
    assert.strictEqual(fs.readFileSync(path.join(r.workDir, 'leftover.txt'), 'utf8'), 'never pushed work');
    assert.strictEqual(ws.headAt(w.ctx(r.workDir)), r.base);
    assert.deepStrictEqual(fs.readdirSync(w.itemDir).filter((n) => /^\.(cloning|gone)-/.test(n)), []);
  };
  assert.throws(() => ws.create({ exec: w.exec, github: w.github, slug: 'acme/missing', itemDir: w.itemDir, number: 7, run: 2, baseRef: 'trunk' }), { code: 'clone-failed' });
  keep();
  const stopped = (file, a, o) => (file === 'git' && sub({ args: a }) === 'checkout' ? { code: 1, signal: null, stdout: '', stderr: 'killed', error: 'exited with 1' } : w.exec(file, a, o));
  assert.throws(() => ws.create({ exec: stopped, github: w.github, slug: SLUG, itemDir: w.itemDir, number: 7, run: 2, baseRef: 'trunk' }), { code: 'git-failed' });
  keep();
  // a restoreTo whose commit cannot be had leaves the copy that is not intact where it was, too
  w.sh(r.workDir, 'update-ref', '-d', 'refs/engine/base');
  assert.throws(() => ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: '2'.repeat(40), pushed: false, baseRef: 'trunk' }), { code: 'lost' });
  assert.strictEqual(fs.readFileSync(path.join(r.workDir, 'leftover.txt'), 'utf8'), 'never pushed work');
  // and a clone that is whole replaces it
  w.make(2);
  assert.strictEqual(fs.existsSync(path.join(r.workDir, 'leftover.txt')), false);
});

test('restoreTo never invents refs/engine/base: a given base the clone lacks is lost, an absent base is the commit it lands on', (t) => {
  const w = world(t);
  const r = w.make();
  const args = { exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: r.base, pushed: false, base: r.base, baseRef: 'trunk' };
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const pushed = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Pushed', tree: ws.stageTree(w.ctx(r.workDir)) });
  fs.rmSync(r.workDir, { recursive: true, force: true });
  assert.throws(() => ws.restoreTo({ ...args, base: '4'.repeat(40) }), (err) => err.code === 'lost' && /^[^\n]+$/.test(err.message) && /base commit/.test(err.message));
  assert.strictEqual(fs.existsSync(r.workDir), false);
  assert.deepStrictEqual(fs.readdirSync(w.itemDir).filter((n) => n.startsWith('.cloning-')), []);
  // a pushed commit that is there, with a base that is not
  assert.throws(() => ws.restoreTo({ ...args, commit: pushed.commit, pushed: true, base: '4'.repeat(40) }), (err) => err.code === 'lost' && /base commit/.test(err.message));
  assert.strictEqual(fs.existsSync(r.workDir), false);
  // main moved on since: the base ref must still be the commit the item was branched at, not main's new tip
  fs.writeFileSync(path.join(w.seed, 'a.txt'), 'main moved\n');
  w.sh(w.seed, 'commit', '-am', 'main moved');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  assert.notStrictEqual(w.base(), r.base);
  const out = ws.restoreTo({ ...args, base: undefined });
  assert.deepStrictEqual([out.cloned, out.commit], [true, r.base]);
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', 'refs/engine/base'), r.base);
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), r.base);
});

test('a fresh clone of a pushed commit does not fetch again: the clone already holds every branch', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  const res = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Pushed', tree });
  fs.rmSync(r.workDir, { recursive: true, force: true });
  const mark = w.calls.length;
  const out = ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: res.commit, pushed: true, base: r.base, baseRef: 'trunk' });
  assert.deepStrictEqual([out.cloned, out.commit], [true, res.commit]);
  const subs = w.calls.slice(mark).filter((c) => c.file === 'git').map(sub);
  assert.ok(subs.includes('clone'));
  assert.ok(!subs.includes('fetch'), 'no fetch after a clone');
  // a pushed branch the remote does not hold is still lost
  fs.rmSync(r.workDir, { recursive: true, force: true });
  assert.throws(() => ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: 'item/7-9', commit: res.commit, pushed: true, base: r.base, baseRef: 'trunk' }), { code: 'lost' });
});

// ---- Task 6's carried minors ----

test('restoreTo: a pushed branch the clone holds but whose commit is missing is lost, not a failed checkout', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Pushed', tree });
  fs.rmSync(r.workDir, { recursive: true, force: true });
  assert.throws(() => ws.restoreTo({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, commit: '3'.repeat(40), pushed: true, base: r.base, baseRef: 'trunk' }), (err) => err.code === 'lost' && /does not hold/.test(err.message));
});

test('a new clone moves in before the old copy is deleted: a delete that fails leaves the new copy, names the leftover, and never blocks the next attempt', (t) => {
  const w = world(t);
  w.make();
  const real = spyFs(['rmSync'], t);
  fs.rmSync = (p, o) => { if (path.basename(String(p)).startsWith('.gone-')) throw Object.assign(new Error('locked'), { code: 'EPERM' }); return real.rmSync(p, o); };
  const second = w.make(2);
  assert.strictEqual(w.sh(second.workDir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'item/7-2');
  assert.strictEqual(second.leftover.length, 1);
  assert.ok(path.basename(second.leftover[0]).startsWith('.gone-') && fs.existsSync(second.leftover[0]));
  const third = w.make(3); // the stranded .gone-* of the second attempt does not make this one throw
  assert.strictEqual(w.sh(third.workDir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'item/7-3');
  assert.ok(third.leftover.length >= 1);
});

test('a git call that did not run is git-failed, never read as an absent object', (t) => {
  const w = world(t);
  const r = w.make();
  const down = (match) => (file, args, o) => (file === 'git' && match(args) ? { code: null, signal: null, stdout: '', stderr: '', error: 'spawn failed' } : w.exec(file, args, o));
  const base = { github: w.github, slug: SLUG, itemDir: w.itemDir, branch: r.branch, baseRef: 'trunk' };
  // an intact copy, a commit it lacks: cat-file did not run
  assert.throws(() => ws.restoreTo({ ...base, exec: down((a) => a.includes('cat-file')), commit: '2'.repeat(40), pushed: false }), (err) => err.code === 'git-failed' && /did not run/.test(err.message));
  // a fresh clone, the pushed branch's rev-parse did not run
  fs.rmSync(r.workDir, { recursive: true, force: true });
  assert.throws(() => ws.restoreTo({ ...base, exec: down((a) => a.includes('rev-parse') && a.some((x) => x.startsWith('refs/remotes/origin/'))), commit: r.base, pushed: true, base: r.base }), (err) => err.code === 'git-failed' && /did not run/.test(err.message));
});

test('isTracked says whether a path of the working copy root is in the index, by exact name', (t) => {
  const w = world(t);
  const r = w.make();
  assert.strictEqual(ws.isTracked({ ...w.ctx(r.workDir), file: 'a.txt' }), true);
  fs.writeFileSync(path.join(r.workDir, 'HANDOFF-CARD.txt'), 'x');
  assert.strictEqual(ws.isTracked({ ...w.ctx(r.workDir), file: 'HANDOFF-CARD.txt' }), false); // untracked
  w.sh(r.workDir, 'add', 'HANDOFF-CARD.txt');
  assert.strictEqual(ws.isTracked({ ...w.ctx(r.workDir), file: 'HANDOFF-CARD.txt' }), true);
  assert.strictEqual(ws.isTracked({ ...w.ctx(r.workDir), file: '*.txt' }), false); // a pathspec is not a glob here
  assert.strictEqual(ws.isTracked({ ...w.ctx(r.workDir), file: 'handoff-card.TXT' }), true, 'the name is matched without regard to letter case (the engine\'s delete is, on macOS)');
  assert.strictEqual(ws.isTracked({ ...w.ctx(r.workDir), file: 'A.TXT' }), true);
});

test('a new clone that cannot be moved into place puts the old copy back where it was', (t) => {
  const w = world(t);
  const r = w.make();
  const real = spyFs(['renameSync'], t);
  fs.renameSync = (from, to) => { if (path.basename(String(from)).startsWith('.cloning-')) throw Object.assign(new Error('nope'), { code: 'EXDEV' }); return real.renameSync(from, to); };
  assert.throws(() => w.make(2), (err) => err.code === 'git-failed' && /moved into place/.test(err.message));
  assert.ok(fs.existsSync(path.join(r.workDir, 'a.txt')), 'the old working copy is back');
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', '--abbrev-ref', 'HEAD'), r.branch);
  assert.deepStrictEqual(fs.readdirSync(w.itemDir).filter((n) => /^\.(?:cloning|gone)-/.test(n)), [], 'no half-made clone or aside folder stays');
});

test('finishCommit: a rev-list, or the remote branch\'s rev-parse, that did not run is git-failed, not "no such commit"', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  const res = ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Pushed', tree });
  const down = (match) => (file, args, o) => (file === 'git' && match(args) ? { code: null, signal: null, stdout: '', stderr: '', error: 'spawn failed' } : w.exec(file, args, o));
  const args = { github: w.github, workDir: r.workDir, branch: r.branch, committing: { tree, parent: r.base } };
  assert.throws(() => ws.finishCommit({ ...args, exec: down((a) => a.includes('rev-list')) }), (err) => err.code === 'git-failed' && /did not run/.test(err.message));
  assert.throws(() => ws.finishCommit({ ...args, exec: down((a) => a.includes('rev-parse') && a.some((x) => x.startsWith('refs/remotes/origin/'))) }), (err) => err.code === 'git-failed' && /did not run/.test(err.message));
  assert.strictEqual(ws.finishCommit({ ...args, exec: w.exec }).state, 'found', 'with every call running, the commit is found');
  assert.strictEqual(res.pushed, true);
});

test('finishCommit: a tree rev-parse that did not run, after a rev-list that did, is git-failed, not "no such commit"', (t) => {
  const w = world(t);
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(w.ctx(r.workDir));
  ws.commitAndPush({ ...w.ctx(r.workDir), branch: r.branch, message: 'Pushed', tree });
  const down = (match) => (file, args, o) => (file === 'git' && match(args) ? { code: null, signal: null, stdout: '', stderr: '', error: 'spawn failed' } : w.exec(file, args, o));
  const args = { github: w.github, workDir: r.workDir, branch: r.branch, committing: { tree, parent: r.base } };
  assert.throws(() => ws.finishCommit({ ...args, exec: down((a) => a.includes('rev-parse') && a.some((x) => /\^\{tree\}$/.test(x))) }), (err) => err.code === 'git-failed' && /did not run/.test(err.message));
});

test('the clone call keeps its empty hooks directory inside the item folder: items/ holds only the item', (t) => {
  const w = world(t);
  w.make();
  assert.deepStrictEqual(fs.readdirSync(path.dirname(w.itemDir)), [path.basename(w.itemDir)]);
  assert.ok(fs.existsSync(path.join(w.itemDir, 'empty-hooks')));
});

// ---- revertOnto / pushRevert ----
// The merge of item 7: a squash commit on trunk touching src/a.js. Returns { before, merge }.
function squashed(w, text = 'merged\n') {
  fs.mkdirSync(path.join(w.seed, 'src'), { recursive: true });
  fs.writeFileSync(path.join(w.seed, 'src', 'a.js'), 'one\n');
  w.sh(w.seed, 'add', '-A');
  w.sh(w.seed, 'commit', '-m', 'Add a');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  const before = w.base();
  fs.writeFileSync(path.join(w.seed, 'src', 'a.js'), text);
  w.sh(w.seed, 'commit', '-am', 'Change a (#7)');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  return { before, merge: w.base() };
}
const revertArgs = (w, merge, single = true) => ({ exec: w.exec, github: w.github, slug: SLUG, itemDir: w.itemDir, number: 7, run: 1, baseRef: 'trunk', mergeCommit: merge, single });

test('revertOnto reverts a squash commit on a revert/{N}-{run} branch and pushRevert pushes it', (t) => {
  const w = world(t);
  const { before, merge } = squashed(w);
  assert.strictEqual(ws.revertBranchName(7, 1), 'revert/7-1');
  const res = ws.revertOnto(revertArgs(w, merge));
  assert.strictEqual(res.state, 'reverted');
  assert.strictEqual(res.branch, 'revert/7-1');
  assert.strictEqual(res.commit, ws.headAt(w.ctx(res.workDir)));
  assert.strictEqual(w.sh(res.workDir, 'rev-parse', `${res.commit}^{tree}`), w.sh(w.bare, 'rev-parse', `${before}^{tree}`));
  assert.strictEqual(w.sh(res.workDir, 'show', '-s', '--format=%an <%ae>', res.commit), `${ws.ENGINE_IDENTITY.name} <${ws.ENGINE_IDENTITY.email}>`);
  assert.strictEqual(w.sh(res.workDir, 'show', '-s', '--format=%cn <%ce>', res.commit), `${ws.ENGINE_IDENTITY.name} <${ws.ENGINE_IDENTITY.email}>`);
  assert.deepStrictEqual(ws.pushRevert({ ...w.ctx(res.workDir), branch: res.branch }), { pushed: true });
  assert.strictEqual(w.remoteBranch('revert/7-1'), res.commit);
  assert.ok(w.calls.filter((c) => sub(c) === 'push').every((c) => !c.args.some((a) => /^(?:--force|-f|--force-with-lease)/.test(a))));
});

test('revertOnto names the commits since that touched the conflicting files and leaves no revert in progress', (t) => {
  const w = world(t);
  const { merge } = squashed(w);
  fs.writeFileSync(path.join(w.seed, 'src', 'a.js'), 'later\n');
  w.sh(w.seed, 'commit', '-am', 'Other change (#19)');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  const res = ws.revertOnto(revertArgs(w, merge));
  assert.strictEqual(res.state, 'conflict');
  assert.deepStrictEqual(res.files, ['src/a.js']);
  assert.strictEqual(res.since[0].subject, 'Other change (#19)');
  assert.match(res.since[0].sha, /^[0-9a-f]{40}$/);
  const workDir = path.join(w.itemDir, 'work');
  assert.strictEqual(fs.existsSync(path.join(workDir, '.git', 'REVERT_HEAD')), false);
  assert.strictEqual(w.sh(workDir, 'status', '--porcelain'), '');
});

test('revertOnto reverts a merge commit (two parents) against its first parent: the tree is the mainline\'s', (t) => {
  const w = world(t);
  squashed(w);
  const mainline = w.base();
  w.sh(w.seed, 'checkout', '-b', 'topic');
  fs.writeFileSync(path.join(w.seed, 'b.txt'), 'topic b\n');
  w.sh(w.seed, 'commit', '-am', 'topic one');
  fs.writeFileSync(path.join(w.seed, 'a.txt'), 'topic a\n');
  w.sh(w.seed, 'commit', '-am', 'topic two');
  w.sh(w.seed, 'checkout', 'trunk');
  w.sh(w.seed, 'merge', '--no-ff', '-m', 'Merge pull request #50 from topic', 'topic');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  const merge = w.base();
  // a merge commit is reverted whether or not the caller vouches for a single commit
  for (const single of [true, false]) {
    const res = ws.revertOnto(revertArgs(w, merge, single));
    assert.strictEqual(res.state, 'reverted', String(single));
    assert.strictEqual(w.sh(res.workDir, 'rev-parse', `${res.commit}^{tree}`), w.sh(w.bare, 'rev-parse', `${mainline}^{tree}`));
    assert.ok(w.calls.some((c) => sub(c) === 'revert' && c.args.join(' ').includes('-m 1')));
  }
});

test('revertOnto reverts a one-parent commit only when the caller vouches it is the whole pull request', (t) => {
  const w = world(t);
  const { merge } = squashed(w);
  const before = w.calls.length;
  assert.deepStrictEqual(ws.revertOnto(revertArgs(w, merge, false)), { state: 'not-single', parents: 1 });
  assert.deepStrictEqual(w.calls.slice(before).filter((c) => sub(c) === 'revert'), [], 'no revert run');
  assert.strictEqual(w.remoteBranch('revert/7-1'), null, 'nothing pushed');
});

test('revertOnto: a revert that fails with no conflicted path is git-failed', (t) => {
  const w = world(t);
  const { merge } = squashed(w);
  const exec = stubbed(w, 'revert', exited(128, 'fatal: bad revision'));
  assert.throws(() => ws.revertOnto({ ...revertArgs(w, merge), exec }), (e) => e.name === 'WorkspaceError' && e.code === 'git-failed' && /^git revert failed: /.test(e.message));
});

test('revertOnto refuses a merge commit that is not a full object id', (t) => {
  const w = world(t);
  assert.throws(() => ws.revertOnto(revertArgs(w, '--abbrev')), (e) => e.code === 'bad-argument');
});

test('pushRevert refuses an item branch', (t) => {
  const w = world(t);
  const r = w.make();
  assert.throws(() => ws.pushRevert({ ...w.ctx(r.workDir), branch: r.branch }), (e) => e.code === 'bad-argument');
});

// ---- updateFromBase ----
// A branch with one pushed commit of its own, and a default branch that moved on afterwards.
function branched(w, file, content) {
  const r = w.make();
  fs.writeFileSync(path.join(r.workDir, file), content);
  w.sh(r.workDir, 'commit', '-am', 'branch work');
  assert.deepStrictEqual(ws.push({ ...w.ctx(r.workDir), branch: r.branch }), { pushed: true });
  return r;
}
function moveBase(w, file, content) {
  fs.writeFileSync(path.join(w.seed, file), content);
  w.sh(w.seed, 'commit', '-am', 'base moved');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  return w.base();
}
const up = (w, r) => ws.updateFromBase({ ...w.ctx(r.workDir), branch: r.branch, baseRef: 'trunk' });

test('updateFromBase merges a moved base and pushes', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  const moved = moveBase(w, 'b.txt', 'moved\n');
  const res = up(w, r);
  assert.deepStrictEqual([res.state, res.pushed], ['merged', true]);
  assert.strictEqual(res.commit, ws.headAt(w.ctx(r.workDir)));
  assert.strictEqual(w.remoteBranch(r.branch), res.commit);
  assert.strictEqual(w.sh(w.bare, 'rev-list', '--parents', '-n', '1', res.commit).split(' ').length, 3);
  assert.strictEqual(w.sh(w.bare, 'merge-base', '--is-ancestor', moved, res.commit), '');
  assert.strictEqual(w.sh(w.bare, 'show', '-s', '--format=%an <%ae>', res.commit), `${ws.ENGINE_IDENTITY.name} <${ws.ENGINE_IDENTITY.email}>`);
  assert.strictEqual(fs.readFileSync(path.join(r.workDir, 'b.txt'), 'utf8'), 'moved\n');
  const pushes = w.calls.filter((c) => sub(c) === 'push');
  assert.ok(pushes.every((c) => !c.args.some((a) => /^(?:--force|-f|--force-with-lease)/.test(a))));
});

test('updateFromBase makes a merge commit even when the branch could fast-forward', (t) => {
  const w = world(t);
  const r = w.make();
  moveBase(w, 'b.txt', 'moved\n');
  const res = up(w, r);
  assert.deepStrictEqual([res.state, res.pushed], ['merged', true]);
  assert.strictEqual(w.sh(w.bare, 'rev-list', '--parents', '-n', '1', res.commit).split(' ').length, 3);
});

test('updateFromBase on a branch that already contains the base is current and pushes nothing', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  const head = ws.headAt(w.ctx(r.workDir));
  const before = w.calls.filter((c) => sub(c) === 'push').length;
  assert.deepStrictEqual(up(w, r), { state: 'current', commit: head });
  assert.strictEqual(w.calls.filter((c) => sub(c) === 'push').length, before);
  assert.strictEqual(w.remoteBranch(r.branch), head);
});

test('updateFromBase on a conflict aborts and names the files', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  fs.writeFileSync(path.join(r.workDir, 'b.txt'), 'branch b\n');
  w.sh(r.workDir, 'commit', '-am', 'second');
  ws.push({ ...w.ctx(r.workDir), branch: r.branch });
  fs.writeFileSync(path.join(w.seed, 'b.txt'), 'base b\n');
  moveBase(w, 'a.txt', 'base\n');
  const head = ws.headAt(w.ctx(r.workDir));
  const pushed = w.remoteBranch(r.branch);
  assert.deepStrictEqual(up(w, r), { state: 'conflict', files: ['a.txt', 'b.txt'] });
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), head);
  assert.strictEqual(w.sh(r.workDir, 'status', '--porcelain'), '');
  assert.strictEqual(fs.readFileSync(path.join(r.workDir, 'a.txt'), 'utf8'), 'branch\n');
  assert.strictEqual(fs.existsSync(path.join(r.workDir, '.git', 'MERGE_HEAD')), false);
  assert.strictEqual(w.remoteBranch(r.branch), pushed);
});

test('updateFromBase whose push is refused is a value: merged here, pushed false, one line without the token', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  moveBase(w, 'b.txt', 'moved\n');
  const pushed = w.remoteBranch(r.branch);
  fs.writeFileSync(path.join(w.bare, 'hooks', 'pre-receive'), `#!/bin/sh\necho "refused ${TOKEN}"\nexit 1\n`, { mode: 0o755 });
  const res = up(w, r);
  assert.deepStrictEqual([res.state, res.pushed, res.code], ['merged', false, 'push-failed']);
  assert.match(res.detail, /^[^\n]+$/);
  assert.ok(!res.detail.includes(TOKEN));
  assert.strictEqual(res.commit, ws.headAt(w.ctx(r.workDir)));
  assert.strictEqual(w.remoteBranch(r.branch), pushed);
});

test('updateFromBase hands the merge commit to beforePush before the push, and calls it for no current branch', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  moveBase(w, 'b.txt', 'moved\n');
  const seen = [];
  const res = ws.updateFromBase({ ...w.ctx(r.workDir), branch: r.branch, baseRef: 'trunk', beforePush: (commit) => seen.push([commit, w.remoteBranch(r.branch)]) });
  const pushedBefore = seen.length ? seen[0][1] : null;
  assert.deepStrictEqual([seen.length, seen[0][0], res.commit, w.remoteBranch(r.branch)], [1, res.commit, res.commit, res.commit]);
  assert.notStrictEqual(pushedBefore, res.commit, 'called before the push');
  const again = [];
  assert.strictEqual(ws.updateFromBase({ ...w.ctx(r.workDir), branch: r.branch, baseRef: 'trunk', beforePush: (c) => again.push(c) }).state, 'current');
  assert.deepStrictEqual(again, []);
});

// One git subcommand (and, when given, an argument it carries) answered with `result` instead of running.
const stubbed = (w, name, result, arg = null) => (file, a, o) => (file === 'git' && sub({ args: a }) === name && (arg === null || a.includes(arg)) ? result : w.exec(file, a, o));
const exited = (code, stderr = 'boom') => ({ code, signal: null, stdout: '', stderr, error: `exited with ${code}` });

test('updateFromBase: a failed fetch is fetch-failed; a merge-base exit other than 0 or 1 is git-failed; nothing is merged', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  moveBase(w, 'b.txt', 'moved\n');
  const head = ws.headAt(w.ctx(r.workDir));
  const call = (exec) => ws.updateFromBase({ exec, github: w.github, workDir: r.workDir, branch: r.branch, baseRef: 'trunk' });
  assert.throws(() => call(stubbed(w, 'fetch', exited(128, 'fatal: unable to access'))), (e) => e.name === 'WorkspaceError' && e.code === 'fetch-failed' && /^fetch of trunk failed: /.test(e.message));
  assert.throws(() => call(stubbed(w, 'merge-base', exited(128, 'fatal: Not a valid object name'))), (e) => e.name === 'WorkspaceError' && e.code === 'git-failed' && /^git merge-base failed: /.test(e.message));
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), head);
  assert.strictEqual(fs.existsSync(path.join(r.workDir, '.git', 'MERGE_HEAD')), false);
});

test('updateFromBase: a merge that fails with no conflicted path is git-failed; a conflict whose abort fails is git-failed', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  moveBase(w, 'b.txt', 'moved\n');
  const call = (exec) => ws.updateFromBase({ exec, github: w.github, workDir: r.workDir, branch: r.branch, baseRef: 'trunk' });
  // the merge did not run at all: no MERGE_HEAD, no unmerged entry
  assert.throws(() => call(stubbed(w, 'merge', exited(1, 'error: could not merge'), '--no-ff')), (e) => e.name === 'WorkspaceError' && e.code === 'git-failed' && /^git merge failed: /.test(e.message));
  assert.strictEqual(fs.existsSync(path.join(r.workDir, '.git', 'MERGE_HEAD')), false);
  // a real conflict, and an abort that fails
  const c = world(t);
  const rc = branched(c, 'a.txt', 'branch\n');
  moveBase(c, 'a.txt', 'base\n');
  assert.throws(() => ws.updateFromBase({ exec: stubbed(c, 'merge', exited(128, 'fatal: abort refused'), '--abort'), github: c.github, workDir: rc.workDir, branch: rc.branch, baseRef: 'trunk' }),
    (e) => e.name === 'WorkspaceError' && e.code === 'git-failed' && /^git merge --abort failed: /.test(e.message));
});

test('updateFromBase refuses a working copy that is not on the branch, before any fetch or merge', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  moveBase(w, 'b.txt', 'moved\n');
  w.sh(r.workDir, 'checkout', '-b', 'item/7-9');
  const before = w.calls.length;
  assert.throws(() => up(w, r), { name: 'WorkspaceError', code: 'git-failed' });
  assert.deepStrictEqual(w.calls.slice(before).filter((c) => ['fetch', 'merge'].includes(sub(c))), []);
});

test('AC4.1: holdsBase is false for a branch lacking main\'s commits and changes nothing', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  moveBase(w, 'b.txt', 'moved\n');
  const state = () => [ws.headAt(w.ctx(r.workDir)), w.sh(r.workDir, 'status', '--porcelain'), w.remoteBranch(r.branch)];
  const before = state();
  const tracking = ws.fetchBase({ ...w.ctx(r.workDir), baseRef: 'trunk' });
  assert.strictEqual(tracking, 'refs/remotes/origin/trunk');
  assert.strictEqual(ws.holdsBase({ ...w.ctx(r.workDir), baseRef: 'trunk', commit: before[0] }), false);
  assert.deepStrictEqual(state(), before);
});

test('AC4.3: holdsBase is true when the branch holds all of main', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  ws.fetchBase({ ...w.ctx(r.workDir), baseRef: 'trunk' });
  assert.strictEqual(ws.holdsBase({ ...w.ctx(r.workDir), baseRef: 'trunk', commit: ws.headAt(w.ctx(r.workDir)) }), true);
});

test('holdsBase makes no fetch; a commit git cannot resolve is git-failed, not false', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  ws.fetchBase({ ...w.ctx(r.workDir), baseRef: 'trunk' });
  const before = w.calls.filter((c) => sub(c) === 'fetch').length;
  ws.holdsBase({ ...w.ctx(r.workDir), baseRef: 'trunk', commit: ws.headAt(w.ctx(r.workDir)) });
  assert.strictEqual(w.calls.filter((c) => sub(c) === 'fetch').length, before);
  assert.throws(() => ws.holdsBase({ ...w.ctx(r.workDir), baseRef: 'trunk', commit: 'f'.repeat(40) }), { name: 'WorkspaceError', code: 'git-failed' });
});

test('AC8.1: a fetch that fails throws fetch-failed', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  w.sh(r.workDir, 'remote', 'set-url', 'origin', `https://${HOST}/acme/missing.git`);
  assert.throws(() => ws.fetchBase({ ...w.ctx(r.workDir), baseRef: 'trunk' }), (e) => e.name === 'WorkspaceError' && e.code === 'fetch-failed' && /^fetch of trunk failed: /.test(e.message));
});

test('AC8.4: updateFromBase with fetched: true makes no second fetch, and the merge still lands', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  moveBase(w, 'b.txt', 'moved\n');
  const before = w.calls.filter((c) => sub(c) === 'fetch').length;
  ws.fetchBase({ ...w.ctx(r.workDir), baseRef: 'trunk' });
  const res = ws.updateFromBase({ ...w.ctx(r.workDir), branch: r.branch, baseRef: 'trunk', fetched: true });
  assert.deepStrictEqual([res.state, res.pushed], ['merged', true]);
  assert.strictEqual(w.calls.filter((c) => sub(c) === 'fetch').length - before, 1);
  assert.strictEqual(w.remoteBranch(r.branch), res.commit);
});

test('AC6.2: a conflicting update leaves HEAD and the working tree as they were', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  moveBase(w, 'a.txt', 'base\n');
  const head = ws.headAt(w.ctx(r.workDir));
  const pushed = w.remoteBranch(r.branch);
  ws.fetchBase({ ...w.ctx(r.workDir), baseRef: 'trunk' });
  assert.deepStrictEqual(ws.updateFromBase({ ...w.ctx(r.workDir), branch: r.branch, baseRef: 'trunk', fetched: true }), { state: 'conflict', files: ['a.txt'] });
  assert.strictEqual(ws.headAt(w.ctx(r.workDir)), head);
  assert.strictEqual(w.sh(r.workDir, 'status', '--porcelain'), '');
  assert.strictEqual(w.remoteBranch(r.branch), pushed);
});

// GitHub's 401 on a git call (#6457): git's authentication failure on the hub path is the credential fault.
const enginePaths = require(path.join(LIB, 'engine', 'paths'));
const { readText } = require('../../helpers/read-skill');
const HUB_TOKEN = 'example-hub-token-not-real-0001';
const EXAMPLES = path.join(LIB, '..', '..', 'engine', 'examples');
const GIT_401 = 'fatal: could not read Username for \'https://github.com\': terminal prompts disabled\n';

// A hub client over an engine folder in the world's root, holding a token file for SLUG at HOST.
function hubGithub(w) {
  const dir = path.join(w.root, 'engine');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(enginePaths.identityFile(dir), readText(path.join(EXAMPLES, 'github-identity.json')), { mode: 0o600 });
  const file = enginePaths.tokenFile(dir, HOST, SLUG);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const token = { ...JSON.parse(readText(path.join(EXAMPLES, 'github-token.json'))), host: HOST, repo: SLUG, login: 'example-app[bot]', token: HUB_TOKEN, expiresAt: '2026-12-09T13:00:00Z' };
  fs.writeFileSync(file, JSON.stringify(token), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  const github = createGithub({ exec: run, env: { PATH: process.env.PATH, HOME: w.home }, platform: 'darwin', host: HOST, slug: SLUG, dir, now: () => new Date('2026-12-09T12:00:00Z') });
  return { github, file };
}
const present = (file) => { try { fs.lstatSync(file); return true; } catch { return false; } };

test('AC18.1, AC18.2: a push refused by git\'s authentication failure on the hub path throws NoCredentialError and removes the token file; a push refused for another reason is the push-failed value it is today', (t) => {
  const w = world(t);
  const r = w.make();
  const hub = hubGithub(w);
  const pushes = [];
  const pushing = (stderr) => (f, a, o) => {
    if (f !== 'git' || sub({ args: a }) !== 'push') return w.exec(f, a, o);
    pushes.push(o.env);
    return { code: stderr === GIT_401 ? 128 : 1, signal: null, stdout: '', stderr, error: 'exited' };
  };
  // another refusal: the value it is today, the token file left alone
  const refused = ws.push({ exec: pushing('remote: error: GH006: Protected branch update failed\n'), github: hub.github, workDir: r.workDir, branch: r.branch });
  assert.deepStrictEqual([refused.pushed, refused.code], [false, 'push-failed']);
  assert.match(refused.detail, /GH006/);
  assert.ok(present(hub.file));
  // git's authentication failure: the credential fault, and the refused token's file is gone
  assert.throws(() => ws.push({ exec: pushing(GIT_401), github: hub.github, workDir: r.workDir, branch: r.branch }), (e) => e.name === 'NoCredentialError' && e.cause === 'credential' && e.failedExpiresAt === '2026-12-09T13:00:00Z' && /^GitHub refused the token for acme\/widgets at 12:00 \(401\)\. The engine removed that token file;/.test(e.message));
  assert.ok(!present(hub.file));
  // the control: both pushes carried the hub's token
  assert.deepStrictEqual(pushes.map((e) => e.GIT_CONFIG_VALUE_0), Array(2).fill(`Authorization: Basic ${Buffer.from(`x-access-token:${HUB_TOKEN}`).toString('base64')}`));
});

test('each remote git call names itself', (t) => {
  const w = world(t);
  const names = [];
  const github = { ...w.github, gitEnv: ({ remote, call } = {}) => { if (remote) names.push(call); return w.github.gitEnv({ remote, call }); } };
  const ctx = (workDir) => ({ exec: w.exec, github, workDir });
  const r = ws.create({ exec: w.exec, github, slug: SLUG, itemDir: w.itemDir, number: 7, run: 1, baseRef: 'trunk' });
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'x\n');
  const tree = ws.stageTree(ctx(r.workDir));
  const done = ws.commitAndPush({ ...ctx(r.workDir), branch: r.branch, message: 'm', tree });
  assert.deepStrictEqual([done.made, done.pushed], [true, true]);
  ws.commitAndPush({ ...ctx(r.workDir), branch: r.branch, message: 'm', tree }); // the tree is HEAD's: the remote is asked
  ws.finishCommit({ ...ctx(r.workDir), branch: r.branch, committing: { tree, parent: r.base } });
  assert.deepStrictEqual(names, ['git clone', 'git push', 'git ls-remote', 'git fetch']);
  names.length = 0;
  ws.push({ ...ctx(r.workDir), branch: r.branch });
  assert.deepStrictEqual(names, ['git push']);
});

test('a successful remote git call through a real client reports its call and ok to onCall', (t) => {
  const w = world(t);
  const seen = [];
  const github = createGithub({
    exec: (f, a, o) => (f === '/usr/bin/security' ? { code: 0, signal: null, stdout: `${TOKEN}\n`, stderr: '', error: null } : run(f, a, o)),
    env: { PATH: process.env.PATH, HOME: w.home }, platform: 'darwin', host: HOST, onCall: (call, outcome) => seen.push([call, outcome]),
  });
  const r = ws.create({ exec: w.exec, github, slug: SLUG, itemDir: w.itemDir, number: 7, run: 1, baseRef: 'trunk' });
  assert.deepStrictEqual(seen, [['git clone', 'ok']]);
  ws.push({ exec: w.exec, github, workDir: r.workDir, branch: r.branch });
  assert.deepStrictEqual(seen, [['git clone', 'ok'], ['git push', 'ok']]);
});

// ---- keepBuildStreams (#6544): an item's Build streams are copied out before its folder is removed ----
const checkpointLib = require(path.join(LIB, 'engine', 'checkpoint'));
const { cut } = require('./cut-text');
const CP_EXAMPLE = JSON.parse(fs.readFileSync(path.join(EXAMPLES, 'checkpoint.json'), 'utf8'));

function streamWorld(t, { branch = 'item/7-1', checkpoint = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-keep-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const itemDir = path.join(dir, 'items', 'widgets-7');
  const workers = path.join(itemDir, 'workers');
  fs.mkdirSync(workers, { recursive: true });
  if (checkpoint) checkpointLib.writeCheckpoint(itemDir, { ...CP_EXAMPLE, item: `${SLUG}#7`, branch }, () => new Date(CP_EXAMPLE.at));
  return { dir, itemDir, workers, args: { dir, itemDir, slug: SLUG, number: 7 } };
}
const noKept = (dir) => assert.strictEqual(fs.existsSync(path.join(dir, 'kept-streams')), false);

test('AC1.1: keepBuildStreams copies every build out and tally stream byte for byte into kept-streams/{name}-{n}-{run}', (t) => {
  const w = streamWorld(t);
  const bodies = {
    'build-1-1.out.jsonl': Buffer.from('{"a":1}\n{"b":2}\n'),
    'build-1-1.tally.jsonl': Buffer.from('{"t":1}\n'),
    'build-2-2.out.jsonl': Buffer.from('{"text":"café ✓"}\n{"last":true}', 'utf8'), // non-ASCII, no trailing newline
  };
  for (const [n, b] of Object.entries(bodies)) fs.writeFileSync(path.join(w.workers, n), b);
  fs.writeFileSync(path.join(w.workers, 'review-7-3.out.jsonl'), 'r\n');
  fs.mkdirSync(path.join(w.workers, 'test-abc'));
  const r = ws.keepBuildStreams(w.args);
  assert.deepStrictEqual(r, { copied: 3, keptDir: path.join(w.dir, 'kept-streams', 'widgets-7-1') });
  assert.deepStrictEqual(fs.readdirSync(r.keptDir).sort(), Object.keys(bodies).sort());
  for (const [n, b] of Object.entries(bodies)) assert.ok(fs.readFileSync(path.join(r.keptDir, n)).equals(b), n);
});

test('a medium item\'s task streams are kept with its build streams (#7023)', (t) => {
  const w = streamWorld(t);
  const bodies = {
    'task-7-1-1.out.jsonl': Buffer.from('{"t":1}\n'),
    'task-7-1-1.tally.jsonl': Buffer.from('{"n":1}\n'),
    'task-7-2-3.out.jsonl': Buffer.from('{"t":2}\n'),
  };
  for (const [n, b] of Object.entries(bodies)) fs.writeFileSync(path.join(w.workers, n), b);
  fs.writeFileSync(path.join(w.workers, 'plan-7-2.out.jsonl'), 'p\n');
  const r = ws.keepBuildStreams(w.args);
  assert.deepStrictEqual(r, { copied: 3, keptDir: path.join(w.dir, 'kept-streams', 'widgets-7-1') });
  assert.deepStrictEqual(fs.readdirSync(r.keptDir).sort(), Object.keys(bodies).sort());
  for (const [n, b] of Object.entries(bodies)) assert.ok(fs.readFileSync(path.join(r.keptDir, n)).equals(b), n);
});

test('AC6.1: a stream-named entry that is not a regular file is not followed or copied', (t) => {
  const w = streamWorld(t);
  fs.writeFileSync(path.join(w.workers, 'build-1-1.out.jsonl'), 'real\n');
  fs.mkdirSync(path.join(w.workers, 'build-3-3.out.jsonl'));
  if (POSIX) {
    const outside = path.join(w.dir, 'outside.txt');
    fs.writeFileSync(outside, 'secret\n');
    fs.symlinkSync(outside, path.join(w.workers, 'build-4-4.out.jsonl'));
  }
  const r = ws.keepBuildStreams(w.args);
  assert.strictEqual(r.copied, 1);
  assert.strictEqual(r.keptDir, path.join(w.dir, 'kept-streams', 'widgets-7-1'));
  assert.deepStrictEqual(fs.readdirSync(r.keptDir), ['build-1-1.out.jsonl']);
});

test('AC6.2: a stream swapped for a link after the lstat check is not followed', { skip: !POSIX }, (t) => {
  const w = streamWorld(t);
  fs.writeFileSync(path.join(w.workers, 'build-1-1.out.jsonl'), 'real\n');
  const secret = Buffer.from('outside the item folder\n');
  const outside = path.join(w.dir, 'outside.txt');
  fs.writeFileSync(outside, secret);
  const swapped = path.join(w.workers, 'build-5-5.out.jsonl');
  fs.symlinkSync(outside, swapped);
  const real = fs.lstatSync;
  // stands in for an entry that was a regular file when lstat ran and became a link before the open
  t.mock.method(fs, 'lstatSync', (p, ...rest) => (String(p) === swapped ? { isFile: () => true, isSymbolicLink: () => false } : real(p, ...rest)));
  const r = ws.keepBuildStreams(w.args);
  assert.strictEqual('failed' in r, false, JSON.stringify(r));
  assert.strictEqual(r.copied, 1);
  assert.strictEqual(r.keptDir, path.join(w.dir, 'kept-streams', 'widgets-7-1'));
  assert.deepStrictEqual(fs.readdirSync(r.keptDir), ['build-1-1.out.jsonl']);
  assert.ok(fs.readdirSync(r.keptDir).every((n) => !fs.readFileSync(path.join(r.keptDir, n)).equals(secret)));
});

test('AC6.3: an entry swapped for a directory after the lstat check is skipped, not a failure', (t) => {
  const w = streamWorld(t);
  const swapped = path.join(w.workers, 'build-6-6.out.jsonl');
  fs.mkdirSync(swapped);
  const real = fs.lstatSync;
  t.mock.method(fs, 'lstatSync', (p, ...rest) => (String(p) === swapped ? { isFile: () => true, isSymbolicLink: () => false } : real(p, ...rest)));
  // the only entry: nothing is copied, and no kept folder is made
  assert.deepStrictEqual(ws.keepBuildStreams(w.args), { copied: 0, keptDir: null });
  noKept(w.dir);
  // beside a regular stream: that one is kept, the directory is not
  fs.writeFileSync(path.join(w.workers, 'build-1-1.out.jsonl'), 'real\n');
  const r = ws.keepBuildStreams(w.args);
  assert.strictEqual('failed' in r, false, JSON.stringify(r));
  assert.strictEqual(r.copied, 1);
  assert.deepStrictEqual(fs.readdirSync(r.keptDir), ['build-1-1.out.jsonl']);
});

test('keepBuildStreams with no workers folder, no checkpoint, or no branch copies nothing and makes no folder', (t) => {
  const none = { copied: 0, keptDir: null };
  const a = streamWorld(t);
  fs.rmSync(a.workers, { recursive: true });
  assert.deepStrictEqual(ws.keepBuildStreams(a.args), none);
  noKept(a.dir);
  const b = streamWorld(t, { checkpoint: false });
  fs.writeFileSync(path.join(b.workers, 'build-1-1.out.jsonl'), 'x\n');
  assert.deepStrictEqual(ws.keepBuildStreams(b.args), none);
  noKept(b.dir);
  const c = streamWorld(t, { branch: '' }); // the checkpoint shape takes a string only: an empty branch is the no-Build-visit value
  fs.writeFileSync(path.join(c.workers, 'build-1-1.out.jsonl'), 'x\n');
  assert.deepStrictEqual(ws.keepBuildStreams(c.args), none);
  noKept(c.dir);
});

test('AC3.2: an unreadable checkpoint is a failed value, not a throw', (t) => {
  const w = streamWorld(t, { checkpoint: false });
  fs.writeFileSync(path.join(w.workers, 'build-1-1.out.jsonl'), 'x\n');
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), '{');
  let r;
  assert.doesNotThrow(() => { r = ws.keepBuildStreams(w.args); });
  assert.strictEqual(typeof r.failed, 'string');
  assert.ok(r.failed.length > 0);
  let message;
  try { checkpointLib.readCheckpoint(w.itemDir); } catch (err) { message = err.message; }
  const whole = `${w.itemDir}: ${message}`;
  if (whole.length <= 200) assert.ok(r.failed.includes(w.itemDir) && r.failed.includes('checkpoint.json'), r.failed);
  else assert.strictEqual(r.failed, cut(whole, 200));
  noKept(w.dir);
});

test('AC3.3: a read error names the stream', (t) => {
  const w = streamWorld(t);
  const src = path.join(w.itemDir, 'workers', 'build-1-1.out.jsonl');
  fs.writeFileSync(src, 'x\n');
  const real = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (p, ...rest) => {
    if (typeof p === 'number') throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' });
    return real(p, ...rest);
  });
  let r;
  assert.doesNotThrow(() => { r = ws.keepBuildStreams(w.args); });
  assert.strictEqual(typeof r.failed, 'string');
  const whole = `${src}: EIO: i/o error, read`;
  if (whole.length <= 200) assert.ok(r.failed.includes(src) && r.failed.includes('EIO'), r.failed);
  else assert.strictEqual(r.failed, cut(whole, 200));
});

test('AC5.1: a second keepBuildStreams call overwrites with the same bytes', (t) => {
  const w = streamWorld(t);
  const body = Buffer.from('{"x":"å"}');
  fs.writeFileSync(path.join(w.workers, 'build-1-1.out.jsonl'), body);
  const first = ws.keepBuildStreams(w.args);
  const second = ws.keepBuildStreams(w.args);
  assert.deepStrictEqual(second, first);
  assert.ok(fs.readFileSync(path.join(second.keptDir, 'build-1-1.out.jsonl')).equals(body));
});

test('kept streams are private: files 0600, folder 0700', { skip: !POSIX }, (t) => {
  const w = streamWorld(t);
  fs.writeFileSync(path.join(w.workers, 'build-1-1.out.jsonl'), 'x\n', { mode: 0o644 });
  fs.writeFileSync(path.join(w.workers, 'build-1-1.tally.jsonl'), 't\n', { mode: 0o644 });
  const r = ws.keepBuildStreams(w.args);
  assert.strictEqual(r.copied, 2);
  assert.strictEqual(fs.statSync(r.keptDir).mode & 0o777, 0o700);
  for (const n of fs.readdirSync(r.keptDir)) assert.strictEqual(fs.statSync(path.join(r.keptDir, n)).mode & 0o777, 0o600, n);
});

test('a stream that vanishes before it is copied is skipped, and the rest are kept', (t) => {
  for (const call of ['lstatSync', 'openSync']) {
    const w = streamWorld(t);
    const bodies = { 'build-1-1.out.jsonl': Buffer.from('one\n'), 'build-2-2.out.jsonl': Buffer.from('two\n'), 'build-3-3.out.jsonl': Buffer.from('three\n') };
    for (const [n, b] of Object.entries(bodies)) fs.writeFileSync(path.join(w.workers, n), b);
    const gone = path.join(w.workers, 'build-2-2.out.jsonl');
    const real = fs[call];
    const mock = t.mock.method(fs, call, (p, ...rest) => {
      if (String(p) === gone) throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
      return real(p, ...rest);
    });
    const r = ws.keepBuildStreams(w.args);
    mock.mock.restore();
    assert.strictEqual('failed' in r, false, `${call}: ${JSON.stringify(r)}`);
    assert.strictEqual(r.copied, 2, call);
    assert.deepStrictEqual(fs.readdirSync(r.keptDir).sort(), ['build-1-1.out.jsonl', 'build-3-3.out.jsonl'], call);
    for (const n of ['build-1-1.out.jsonl', 'build-3-3.out.jsonl']) assert.ok(fs.readFileSync(path.join(r.keptDir, n)).equals(bodies[n]), `${call} ${n}`);
  }
});

test('AC3.1: a failed copy is a value, not a throw', (t) => {
  const w = streamWorld(t);
  fs.writeFileSync(path.join(w.workers, 'build-1-1.out.jsonl'), 'x\n');
  fs.writeFileSync(path.join(w.dir, 'kept-streams'), 'in the way');
  let r;
  assert.doesNotThrow(() => { r = ws.keepBuildStreams(w.args); });
  assert.strictEqual(typeof r.failed, 'string');
  assert.ok(r.failed.length > 0);
  assert.strictEqual('copied' in r, false);
});

// ---- detachAt, setBaseRef, secondParent ----
test('detachAt puts HEAD at the commit, detached, and the tree is the commit\'s', (t) => {
  const w = world(t);
  const r = w.make();
  const baseCommit = w.sh(r.workDir, 'rev-parse', 'HEAD');
  const baseTree = ws.headTree(w.ctx(r.workDir));
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'changed\n');
  w.sh(r.workDir, 'commit', '-am', 'branch work');
  assert.notStrictEqual(ws.headTree(w.ctx(r.workDir)), baseTree);
  ws.detachAt({ ...w.ctx(r.workDir), commit: baseCommit });
  assert.strictEqual(ws.headTree(w.ctx(r.workDir)), baseTree);
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', 'HEAD'), baseCommit);
  assert.strictEqual(fs.readFileSync(path.join(r.workDir, 'a.txt'), 'utf8'), 'a\n');
  assert.strictEqual(w.sh(r.workDir, 'status', '--porcelain'), '');
  const sym = run('git', ['symbolic-ref', '-q', 'HEAD'], { cwd: r.workDir, env: hermetic(w.home) });
  assert.strictEqual(sym.code, 1);
  assert.throws(() => ws.detachAt({ ...w.ctx(r.workDir), commit: 'not-a-commit' }), { code: 'bad-argument' });
});

test('setBaseRef moves refs/engine/base', (t) => {
  const w = world(t);
  const r = w.make();
  const first = w.sh(r.workDir, 'rev-parse', 'HEAD');
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', ws.BASE_REF), first);
  fs.writeFileSync(path.join(r.workDir, 'a.txt'), 'changed\n');
  w.sh(r.workDir, 'commit', '-am', 'branch work');
  const second = w.sh(r.workDir, 'rev-parse', 'HEAD');
  ws.setBaseRef({ ...w.ctx(r.workDir), base: second });
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', ws.BASE_REF), second);
  assert.throws(() => ws.setBaseRef({ ...w.ctx(r.workDir), base: 'nope' }), { code: 'bad-argument' });
});

test('secondParent names a merge commit\'s second parent', (t) => {
  const w = world(t);
  const r = branched(w, 'a.txt', 'branch\n');
  const moved = moveBase(w, 'b.txt', 'moved\n');
  const res = up(w, r);
  assert.strictEqual(res.state, 'merged');
  assert.strictEqual(ws.secondParent({ ...w.ctx(r.workDir), commit: res.commit }), moved);
});

// ---- keepEndedWork (#6898): an end without a merge keeps the unpushed work and the handoff card ----
function endedWorld(t, { pushed = false, commit, reason = 'stop', base } = {}) {
  const w = world(t);
  const r = w.make();
  const dir = path.join(w.root, 'engine');
  const baseSha = base === undefined ? w.base() : base;
  const cp = { ...CP_EXAMPLE, item: `${SLUG}#7`, branch: 'item/7-1', commit: commit || baseSha || 'f'.repeat(40), pushed };
  if (baseSha === null) delete cp.base; else cp.base = baseSha;
  checkpointLib.writeCheckpoint(w.itemDir, cp, () => new Date(CP_EXAMPLE.at));
  const args = { exec: w.exec, github: w.github, dir, itemDir: w.itemDir, slug: SLUG, number: 7, reason };
  return { w, r, dir, args, workDir: r.workDir, keptDir: path.join(dir, 'kept-streams', 'widgets-7-1') };
}
function rewriteCheckpoint(e, fields) {
  checkpointLib.writeCheckpoint(e.w.itemDir, { ...CP_EXAMPLE, item: `${SLUG}#7`, branch: 'item/7-1', base: e.w.base(), ...fields }, () => new Date(CP_EXAMPLE.at));
}

function cloneAt(e, source, rev) {
  const fresh = path.join(e.w.root, 'fresh');
  e.w.sh(e.w.root, 'clone', source, fresh);
  e.w.sh(fresh, 'checkout', rev);
  return fresh;
}

const DBIN = Buffer.from(Array.from({ length: 256 }, (_, i) => i));

function editWorkingCopy(e) {
  const { w, workDir } = e;
  fs.writeFileSync(path.join(workDir, 'a.txt'), 'a staged\n');
  w.git(workDir, 'add', 'a.txt');
  fs.writeFileSync(path.join(workDir, 'b.txt'), 'b unstaged\n');
  fs.writeFileSync(path.join(workDir, 'c.txt'), 'c untracked\n');
  fs.writeFileSync(path.join(workDir, 'd.bin'), DBIN);
  fs.rmSync(path.join(workDir, '.gitignore'));
}

test('AC1.1: an unpushed working copy (staged, unstaged, untracked, binary, deleted) is kept as work.patch', (t) => {
  const e = endedWorld(t);
  editWorkingCopy(e);
  const r = ws.keepEndedWork(e.args);
  assert.deepStrictEqual(r, { kept: ['work.patch'], keptDir: e.keptDir });
  assert.deepStrictEqual(fs.readdirSync(e.keptDir), ['work.patch']);
});

test('AC1.2: git apply of work.patch on a fresh clone at the base reproduces every file byte for byte', (t) => {
  const e = endedWorld(t);
  editWorkingCopy(e);
  const r = ws.keepEndedWork(e.args);
  const fresh = cloneAt(e, e.w.bare, e.w.base());
  const patch = path.join(r.keptDir, 'work.patch');
  e.w.sh(fresh, 'apply', '--check', patch);
  e.w.sh(fresh, 'apply', patch);
  for (const n of ['a.txt', 'b.txt', 'c.txt', 'd.bin']) assert.ok(fs.readFileSync(path.join(fresh, n)).equals(fs.readFileSync(path.join(e.workDir, n))), n);
  assert.strictEqual(fs.existsSync(path.join(fresh, '.gitignore')), false);
});

test('AC2.1: a commit made but never pushed is in the patch (diffed from cp.base)', (t) => {
  const e = endedWorld(t);
  fs.writeFileSync(path.join(e.workDir, 'a.txt'), 'committed locally\n');
  e.w.git(e.workDir, 'commit', '-am', 'local work');
  const local = e.w.git(e.workDir, 'rev-parse', 'HEAD');
  rewriteCheckpoint(e, { commit: local, pushed: false });
  const r = ws.keepEndedWork(e.args);
  assert.deepStrictEqual(r.kept, ['work.patch']);
  const fresh = cloneAt(e, e.w.bare, e.w.base());
  e.w.sh(fresh, 'apply', path.join(r.keptDir, 'work.patch'));
  assert.strictEqual(fs.readFileSync(path.join(fresh, 'a.txt'), 'utf8'), 'committed locally\n');
});

test('AC3.1: a working copy equal to its pushed commit writes no work.patch', (t) => {
  const e = endedWorld(t, { pushed: true });
  assert.deepStrictEqual(ws.keepEndedWork(e.args), { kept: [], keptDir: null });
  assert.strictEqual(fs.existsSync(path.join(e.dir, 'kept-streams')), false);
});

test('AC3.2: a pushed commit past the base stays out of work.patch; only the changes since it are kept', (t) => {
  const e = endedWorld(t);
  fs.writeFileSync(path.join(e.workDir, 'a.txt'), 'pushed work\n');
  e.w.git(e.workDir, 'commit', '-am', 'pushed work');
  const pushed = e.w.git(e.workDir, 'rev-parse', 'HEAD');
  rewriteCheckpoint(e, { commit: pushed, pushed: true });
  fs.writeFileSync(path.join(e.workDir, 'b.txt'), 'after the push\n');
  const r = ws.keepEndedWork(e.args);
  assert.deepStrictEqual(r.kept, ['work.patch']);
  const patch = readText(path.join(r.keptDir, 'work.patch'));
  assert.ok(!patch.includes('pushed work'), patch);
  const fresh = cloneAt(e, e.workDir, pushed);
  e.w.sh(fresh, 'apply', path.join(r.keptDir, 'work.patch'));
  assert.strictEqual(fs.readFileSync(path.join(fresh, 'b.txt'), 'utf8'), 'after the push\n');
  assert.strictEqual(fs.readFileSync(path.join(fresh, 'a.txt'), 'utf8'), 'pushed work\n');
});

test('AC4.1: handoff-card.txt is copied byte for byte', (t) => {
  const e = endedWorld(t, { pushed: true });
  const card = Buffer.from('card ✓ no trailing newline', 'utf8');
  fs.writeFileSync(path.join(e.w.itemDir, 'handoff-card.txt'), card);
  const r = ws.keepEndedWork(e.args);
  assert.deepStrictEqual(r, { kept: ['handoff-card.txt'], keptDir: e.keptDir });
  assert.ok(fs.readFileSync(path.join(e.keptDir, 'handoff-card.txt')).equals(card));
});

test('AC4.2: a handoff card that is a link is not followed or copied', { skip: !POSIX }, (t) => {
  const e = endedWorld(t, { pushed: true });
  const outside = path.join(e.w.root, 'outside.txt');
  fs.writeFileSync(outside, 'secret\n');
  fs.symlinkSync(outside, path.join(e.w.itemDir, 'handoff-card.txt'));
  assert.deepStrictEqual(ws.keepEndedWork(e.args), { kept: [], keptDir: null });
  assert.strictEqual(fs.existsSync(path.join(e.dir, 'kept-streams')), false);
});

test('AC7.1: a second keepEndedWork call overwrites with the same bytes', (t) => {
  const e = endedWorld(t);
  editWorkingCopy(e);
  fs.writeFileSync(path.join(e.w.itemDir, 'handoff-card.txt'), 'card\n');
  const first = ws.keepEndedWork(e.args);
  const patch = fs.readFileSync(path.join(first.keptDir, 'work.patch'));
  const second = ws.keepEndedWork(e.args);
  assert.deepStrictEqual(second, { kept: ['work.patch', 'handoff-card.txt'], keptDir: e.keptDir });
  assert.ok(fs.readFileSync(path.join(e.keptDir, 'work.patch')).equals(patch));
  assert.deepStrictEqual(fs.readdirSync(e.keptDir).sort(), ['handoff-card.txt', 'work.patch']);
});

test('AC7.2: kept work is private: files 0600, folder 0700', { skip: !POSIX }, (t) => {
  const e = endedWorld(t);
  editWorkingCopy(e);
  fs.writeFileSync(path.join(e.w.itemDir, 'handoff-card.txt'), 'card\n');
  ws.keepEndedWork(e.args);
  assert.strictEqual(fs.statSync(e.keptDir).mode & 0o777, 0o700);
  for (const n of ['work.patch', 'handoff-card.txt']) assert.strictEqual(fs.statSync(path.join(e.keptDir, n)).mode & 0o777, 0o600, n);
});

test('a take-out keeps the handoff card and never a work.patch', (t) => {
  const e = endedWorld(t, { reason: 'take-out' });
  editWorkingCopy(e);
  fs.writeFileSync(path.join(e.w.itemDir, 'handoff-card.txt'), 'card\n');
  const mark = e.w.calls.length;
  const r = ws.keepEndedWork(e.args);
  assert.deepStrictEqual(r, { kept: ['handoff-card.txt'], keptDir: e.keptDir });
  assert.deepStrictEqual(fs.readdirSync(e.keptDir), ['handoff-card.txt']);
  assert.strictEqual(e.w.calls.length, mark, 'no git call');
});

test('AC8.1: no checkpoint run, no working copy .git, or no usable base keeps no patch and makes no folder', (t) => {
  const none = { kept: [], keptDir: null };
  // a branch that names no run
  const a = endedWorld(t);
  editWorkingCopy(a);
  rewriteCheckpoint(a, { branch: 'main', commit: a.w.base(), pushed: false });
  assert.deepStrictEqual(ws.keepEndedWork(a.args), none);
  assert.strictEqual(fs.existsSync(path.join(a.dir, 'kept-streams')), false);
  // a work/ with no .git
  const b = endedWorld(t);
  fs.rmSync(path.join(b.workDir, '.git'), { recursive: true, force: true });
  const mark = b.w.calls.length;
  assert.deepStrictEqual(ws.keepEndedWork(b.args), none);
  assert.deepStrictEqual(b.w.calls.slice(mark), [], 'no git call');
  assert.strictEqual(fs.existsSync(path.join(b.dir, 'kept-streams')), false);
  // no base and nothing pushed
  const c = endedWorld(t, { base: null });
  editWorkingCopy(c);
  assert.deepStrictEqual(ws.keepEndedWork(c.args), none);
  assert.strictEqual(fs.existsSync(path.join(c.dir, 'kept-streams')), false);
});

test('a working copy git refuses to stage (a nested repository) is a failure, not a throw', (t) => {
  const e = endedWorld(t);
  fs.mkdirSync(path.join(e.workDir, 'sub', '.git'), { recursive: true });
  let r;
  assert.doesNotThrow(() => { r = ws.keepEndedWork(e.args); });
  assert.ok('failed' in r && !('kept' in r), JSON.stringify(r));
  assert.ok(r.failed.length > 0 && !r.failed.includes('\n'));
});

test('AC1.3: a text file with invalid UTF-8 bytes is kept byte for byte', (t) => {
  const e = endedWorld(t);
  const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]); // "café\n" in latin-1: no NUL, not valid UTF-8
  fs.writeFileSync(path.join(e.workDir, 'a.txt'), latin1);
  const r = ws.keepEndedWork(e.args);
  assert.deepStrictEqual(r, { kept: ['work.patch'], keptDir: e.keptDir });
  const fresh = cloneAt(e, e.w.bare, e.w.base());
  e.w.sh(fresh, 'apply', path.join(r.keptDir, 'work.patch'));
  assert.ok(fs.readFileSync(path.join(fresh, 'a.txt')).equals(latin1));
  assert.strictEqual(fs.existsSync(path.join(e.w.itemDir, '.work.patch.tmp')), false);
});

test('a stale work/.git/index.lock (a kill during an earlier add) does not stop the keep', (t) => {
  const e = endedWorld(t);
  editWorkingCopy(e);
  fs.writeFileSync(path.join(e.workDir, '.git', 'index.lock'), '');
  assert.deepStrictEqual(ws.keepEndedWork(e.args), { kept: ['work.patch'], keptDir: e.keptDir });
});

test('a git diff that fails is { failed } with its own message first, and leaves no .work.patch.tmp', (t) => {
  const e = endedWorld(t);
  editWorkingCopy(e);
  const exec = (f, a, o) => {
    if (a.includes('diff')) {
      const out = a.find((x) => x.startsWith('--output='));
      fs.writeFileSync(out.slice('--output='.length), 'partial');
      return { code: 128, signal: null, stdout: '', stderr: 'fatal: diff blew up', error: null };
    }
    return e.w.exec(f, a, o);
  };
  const r = ws.keepEndedWork({ ...e.args, exec });
  assert.ok('failed' in r && !('kept' in r), JSON.stringify(r));
  assert.ok(r.failed.startsWith('git diff failed:') && r.failed.includes('diff blew up'), r.failed);
  assert.strictEqual(fs.existsSync(path.join(e.w.itemDir, '.work.patch.tmp')), false);
  assert.strictEqual(fs.existsSync(path.join(e.keptDir, 'work.patch')), false);
});

// ---- baseCopyAt (#7000) ----
const baseDirOf = (w) => path.join(w.root, 'engine', 'bases', 'acme-widgets');
const baseAt = (w, commit, extra = {}) => ws.baseCopyAt({ exec: w.exec, github: w.github, slug: SLUG, baseDir: baseDirOf(w), baseRef: 'trunk', commit, ...extra });

test('baseCopyAt clones once and reuses the copy, detached at the asked commit with a clean tree', (t) => {
  const w = world(t);
  const first = w.base();
  const r1 = baseAt(w, first);
  assert.strictEqual(r1.workDir, path.join(baseDirOf(w), 'work'));
  assert.strictEqual(w.sh(r1.workDir, 'rev-parse', 'HEAD'), first);
  assert.strictEqual(r1.tree, w.sh(r1.workDir, 'rev-parse', 'HEAD^{tree}'));
  assert.strictEqual(w.sh(r1.workDir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
  const moved = moveBase(w, 'b.txt', 'moved\n');
  const clones = () => w.calls.filter((c) => sub(c) === 'clone').length;
  const before = clones();
  const r2 = baseAt(w, moved);
  assert.strictEqual(clones(), before);
  assert.strictEqual(w.sh(r2.workDir, 'rev-parse', 'HEAD'), moved);
  assert.strictEqual(readText(path.join(r2.workDir, 'b.txt')), 'moved\n');
  assert.strictEqual(w.sh(r2.workDir, 'status', '--porcelain'), '');
  const r3 = baseAt(w, first);
  assert.strictEqual(w.sh(r3.workDir, 'rev-parse', 'HEAD'), first);
});

test('baseCopyAt: a copy left mid-run (an untracked file, a changed file, an index.lock) is put back by the next call', (t) => {
  const w = world(t);
  const c = w.base();
  const { workDir } = baseAt(w, c);
  fs.writeFileSync(path.join(workDir, 'junk.txt'), 'x');
  fs.writeFileSync(path.join(workDir, 'a.txt'), 'changed\n');
  fs.writeFileSync(path.join(workDir, '.git', 'index.lock'), '');
  const r = baseAt(w, c);
  assert.strictEqual(fs.existsSync(path.join(workDir, 'junk.txt')), false);
  assert.strictEqual(fs.readFileSync(path.join(workDir, 'a.txt'), 'utf8'), 'a\n');
  assert.strictEqual(fs.existsSync(path.join(workDir, '.git', 'index.lock')), false);
  assert.strictEqual(w.sh(r.workDir, 'status', '--porcelain'), '');
});

test('baseCopyAt: a copy whose .git is broken is removed and cloned again', (t) => {
  const w = world(t);
  const c = w.base();
  const { workDir } = baseAt(w, c);
  fs.rmSync(path.join(workDir, '.git', 'HEAD'));
  const before = w.calls.filter((x) => sub(x) === 'clone').length;
  const r = baseAt(w, c);
  assert.strictEqual(w.calls.filter((x) => sub(x) === 'clone').length, before + 1);
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', 'HEAD'), c);
});

test('baseCopyAt: an intact copy that cannot be put at the commit is removed and cloned again once', (t) => {
  const w = world(t);
  const c = w.base();
  const { workDir } = baseAt(w, c);
  fs.mkdirSync(path.join(workDir, 'sub', 'inner'), { recursive: true });
  fs.mkdirSync(path.join(workDir, 'sub', 'inner', '.git'));
  const before = w.calls.filter((x) => sub(x) === 'clone').length;
  const r = baseAt(w, c);
  assert.strictEqual(w.calls.filter((x) => sub(x) === 'clone').length, before + 1);
  assert.strictEqual(fs.existsSync(path.join(r.workDir, 'sub')), false);
  assert.strictEqual(w.sh(r.workDir, 'rev-parse', 'HEAD'), c);
});

test('baseCopyAt: a commit not in the repository throws lost', (t) => {
  const w = world(t);
  baseAt(w, w.base());
  const clones = w.calls.filter((c) => sub(c) === 'clone').length;
  assert.throws(() => baseAt(w, 'a'.repeat(40)), (e) => e instanceof ws.WorkspaceError && e.code === 'lost');
  assert.strictEqual(w.calls.filter((c) => sub(c) === 'clone').length, clones);
  assert.strictEqual(fs.existsSync(path.join(baseDirOf(w), 'work', '.git')), true);
  const fresh = world(t);
  assert.throws(() => baseAt(fresh, 'b'.repeat(40)), (e) => e instanceof ws.WorkspaceError && e.code === 'lost');
});

test('baseCopyAt: a baseDir not under bases/ is refused, and an items/ folder is no base folder', (t) => {
  const w = world(t);
  const c = w.base();
  for (const dir of [path.join(w.root, 'engine', 'items', 'acme-widgets'), path.join(w.root, 'engine', 'acme-widgets')]) {
    assert.throws(() => baseAt(w, c, { baseDir: dir }), (e) => e instanceof ws.WorkspaceError && e.code === 'bad-argument');
    assert.strictEqual(fs.existsSync(dir), false);
  }
});

test('baseCopyAt: two slugs that share one folder never share a copy: the other repository copy is cloned again', (t) => {
  const w = world(t);
  const first = w.base();
  const urlOf = (s) => `https://${HOST}/${s}.git`;
  const exec = (f, a, o) => (f === 'git' ? w.exec(f, ['-c', `url.${w.bare}.insteadOf=${urlOf('a-b/c')}`, '-c', `url.${w.bare}.insteadOf=${urlOf('a/b-c')}`, ...a], o) : w.exec(f, a, o));
  const dir = path.join(w.root, 'engine', 'bases', 'a-b-c');
  const at = (slug) => ws.baseCopyAt({ exec, github: w.github, slug, baseDir: dir, baseRef: 'trunk', commit: first });
  const clones = () => w.calls.filter((c) => sub(c) === 'clone').length;
  const r1 = at('a-b/c');
  assert.strictEqual(w.sh(r1.workDir, 'config', 'remote.origin.url'), urlOf('a-b/c'));
  const n = clones();
  at('a-b/c');
  assert.strictEqual(clones(), n, 'the same repository reuses its copy');
  const r2 = at('a/b-c');
  assert.strictEqual(clones(), n + 1, 'the other repository clones again');
  assert.strictEqual(w.sh(r2.workDir, 'config', 'remote.origin.url'), urlOf('a/b-c'));
});

test('baseCopyAt: a slug with a . or .. segment is refused before anything is cloned', (t) => {
  const w = world(t);
  const c = w.base();
  for (const [slug, folder] of [['./x', '.-x'], ['a/..', 'a-..'], ['../x', '..-x']]) {
    const dir = path.join(w.root, 'engine', 'bases', folder);
    assert.throws(() => baseAt(w, c, { slug, baseDir: dir }), (e) => e instanceof ws.WorkspaceError && e.code === 'bad-argument', slug);
  }
  assert.strictEqual(w.calls.filter((x) => sub(x) === 'clone').length, 0);
});

test('baseCopyAt: a baseDir named for another repository is refused', (t) => {
  const w = world(t);
  const other = path.join(w.root, 'engine', 'bases', 'acme-gadgets');
  assert.throws(() => baseAt(w, w.base(), { baseDir: other }), (e) => e instanceof ws.WorkspaceError && e.code === 'bad-argument');
  assert.strictEqual(fs.existsSync(other), false);
});
