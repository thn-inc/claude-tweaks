'use strict';
// The engine's working copy (#6384): a fresh clone of the item's repository under items/{repo}-{n}/work/, one branch
// `item/{N}-{run}` per run, a change list, a tree, one commit of exactly that tree, a push, and the repairs a resume
// needs. Every git call goes through exec (engine-exec/exec.js's run, never child_process from here) with an explicit
// cwd; nothing here starts a process otherwise.
//
// The credential. `github.gitEnv()` carries the engine's token as an extra header scoped to the host. It is passed on
// the three calls that reach the remote (clone, fetch, push) and on no other: a local call gets the same environment
// with every GIT_CONFIG_COUNT / _KEY_n / _VALUE_n entry removed. The clone's configuration keeps no credential: its
// `origin` is the plain https URL, the fetch and the push are made by engine code with the token in that call's
// environment, so nothing a worker can read holds it. A failure's text is scrubbed of the token (github.scrub) before it
// becomes a message, and each message is one printable line.
//
// The engine's git. No program a git configuration names may run over a worker's files. Every call passes
// `-c core.fsmonitor=false`, `-c core.askPass=` and `-c core.hooksPath=` an empty directory beside the working copy
// (items/{repo}-{n}/empty-hooks, outside the tree a worker writes), and an environment with GIT_CONFIG_GLOBAL and
// GIT_CONFIG_SYSTEM at /dev/null, no GIT_ASKPASS or SSH_ASKPASS, and no other GIT_* variable (gitEnv drops them).
// `.git/config` and `.git/hooks` are the worker's sandbox's to protect (sandbox.js); this is the second line.
//
// Nested repositories (sandbox.js's residual, an obligation of this part). A worker's test command can rename a
// directory holding a `.git` into the working copy; a later `git add`, `status`, `diff`, `read-tree`, `reset` or `clean`
// would then run that repository's `core.fsmonitor` program. assertNoNestedRepo refuses a working copy that holds a
// `.git` (any letter case, file, directory or link) below its root, a root `.git` that is not a directory, or an index
// entry of mode 160000, and it runs before each of those calls. It walks without following a link and refuses what it
// cannot read: an unreadable directory is refused, not skipped. `diff` and `status` also pass --ignore-submodules=all.
//
// The tree and the commit. The part that tests captures a tree with stageTree; commitAndPush commits exactly that tree
// (`commit-tree`, then `update-ref` giving the old value), never the working copy read again: a descendant of a worker
// may still write after the verdict. The caller records `committing` ({tree, parent}) in onIntent before anything is
// made; finishCommit settles a resume from that record.
//
// What a restore keeps. restoreTree is `read-tree --reset -u` and `clean -fd`: tracked files return to the tree and
// untracked ones go, but `clean -fd` never removes a file the repository ignores, so installs a worker made
// (node_modules and the like) survive, and so does anything a worker-written .gitignore hides.
//
// Failures a caller tells apart are WorkspaceError with a `code`: nested-repository, clone-failed, fetch-failed, lost
// (an object the resume needs is gone), git-failed (any other local git failure) and bad-argument. A push that fails is a
// value, not a throw: { pushed: false, code: 'push-failed', detail }.
//
// Numbers: nextRun is one more than the highest `item/{N}-{run}` among the remote's branch names for item N, or 1.
const fs = require('node:fs');
const path = require('node:path');
const { run: defaultRun } = require('../engine-exec/exec');
const { assertItemFolder, removeItem } = require('./checkpoint');

const HEX = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const BRANCH = /^item\/([1-9]\d*)-([1-9]\d*)$/;
const SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const REF = /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/;
const CREDENTIAL_KEY = /^GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+)$/;
const REMOTE_TIMEOUT_MS = 600000;
const BASE_REF = 'refs/engine/base';
const ENGINE_IDENTITY = Object.freeze({ name: 'claude-tweaks engine', email: 'engine@claude-tweaks.invalid' });

class WorkspaceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'WorkspaceError';
    this.code = code;
  }
}

// Text from a tool or the file system as one printable line, the token scrubbed first.
function lineOf(github, t) {
  const s = github && github.scrub ? github.scrub(t) : String(t === undefined || t === null ? '' : t);
  const one = s.replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').replace(/ +/g, ' ').trim();
  return one.length > 200 ? `${one.slice(0, 197)}...` : one;
}

const failText = (github, r) => lineOf(github, (r.stderr && r.stderr.trim()) || r.error || `exit ${r.code}`);

function isCount(n) { return Number.isSafeInteger(n) && n >= 1; }

function branchName(number, run) {
  if (!isCount(number) || !isCount(run)) throw new WorkspaceError('bad-argument', `branchName needs two positive integers, got ${lineOf(null, JSON.stringify([number, run]))}`);
  return `item/${number}-${run}`;
}

// The run of an `item/{N}-{run}` branch name, or null.
function runOf(branch) {
  const m = typeof branch === 'string' ? BRANCH.exec(branch) : null;
  return m ? Number(m[2]) : null;
}

function nextRun(branches, number) {
  let high = 0;
  for (const b of branches) {
    const m = typeof b === 'string' ? BRANCH.exec(b) : null;
    if (m && Number(m[1]) === number && Number(m[2]) > high) high = Number(m[2]);
  }
  return high + 1;
}

function checkBranch(branch) {
  if (typeof branch !== 'string' || !BRANCH.test(branch)) throw new WorkspaceError('bad-argument', `${lineOf(null, JSON.stringify(branch))} is not an item/{N}-{run} branch`);
  return branch;
}

function checkHex(what, v) {
  if (typeof v !== 'string' || !HEX.test(v)) throw new WorkspaceError('bad-argument', `${what} is not a full object id: ${lineOf(null, JSON.stringify(v))}`);
  return v;
}

function checkBaseRef(baseRef) {
  if (typeof baseRef !== 'string' || !REF.test(baseRef) || baseRef.includes('..') || baseRef.endsWith('/') || baseRef.endsWith('.lock')) {
    throw new WorkspaceError('bad-argument', `${lineOf(null, JSON.stringify(baseRef))} is not a usable branch name`);
  }
  return baseRef;
}

// One git call. `remote` calls carry the credential; the others never do. -> the exec result.
function git({ exec = defaultRun, github, cwd, hooksDir, args, remote = false, timeoutMs }) {
  const base = github.gitEnv();
  const env = {};
  for (const [k, v] of Object.entries(base)) {
    if (CREDENTIAL_KEY.test(k) || k === 'GIT_ASKPASS' || k === 'SSH_ASKPASS') continue;
    env[k] = v;
  }
  if (remote) for (const [k, v] of Object.entries(base)) if (CREDENTIAL_KEY.test(k)) env[k] = v;
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  env.GIT_CONFIG_SYSTEM = '/dev/null';
  env.GIT_TERMINAL_PROMPT = '0';
  fs.mkdirSync(hooksDir, { recursive: true, mode: 0o700 });
  const head = ['-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${hooksDir}`, '-c', 'core.askPass='];
  return (exec || defaultRun)('git', [...head, ...args], { cwd, env, timeoutMs: remote ? (timeoutMs || REMOTE_TIMEOUT_MS) : timeoutMs });
}

const hooksDirOf = (workDir) => path.join(path.dirname(workDir), 'empty-hooks');

function subcommandOf(args) {
  for (let i = 0; i < args.length; i++) { if (args[i] === '-c') { i++; continue; } return args[i]; }
  return '';
}

// A bound set of git calls for one working copy (or, for a clone, the folder it goes into).
function caller({ exec, github, cwd, hooksDir }) {
  const call = (args, opts = {}) => git({ exec, github, cwd, hooksDir, args, ...opts });
  const must = (args, opts) => {
    const r = call(args, opts);
    if (r.code !== 0 || r.error) throw new WorkspaceError('git-failed', `git ${subcommandOf(args)} failed: ${failText(github, r)}`);
    return r.stdout;
  };
  return { call, must, out: (args, opts) => must(args, opts).trim() };
}

// Throws WorkspaceError nested-repository unless the working copy holds only its own `.git` directory.
function assertNoNestedRepo({ exec, github, workDir }) {
  const refuse = (m) => { throw new WorkspaceError('nested-repository', lineOf(github, m)); };
  let rootGit;
  try { rootGit = fs.lstatSync(path.join(workDir, '.git')); } catch (err) { return refuse(`cannot read the working copy's .git (${err.code || 'error'})`); }
  if (!rootGit.isDirectory()) refuse('the working copy\'s .git is not a directory');
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    let entries;
    try { entries = fs.readdirSync(path.join(workDir, rel), { withFileTypes: true }); } catch (err) { return refuse(`cannot read directory ${rel || '.'} (${err.code || 'error'}); refused, not skipped`); }
    for (const e of entries) {
      const here = rel ? `${rel}/${e.name}` : e.name;
      if (e.name.toLowerCase() === '.git') {
        if (rel === '' && e.name === '.git') continue; // the clone's own
        refuse(`${here} is a nested git repository, link or file`);
      }
      let dir = e.isDirectory();
      if (!dir && !e.isFile() && !e.isSymbolicLink()) {
        try { dir = fs.lstatSync(path.join(workDir, here)).isDirectory(); } catch (err) { return refuse(`cannot read ${here} (${err.code || 'error'})`); }
      }
      if (dir) stack.push(here);
    }
  }
  const { call } = caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });
  const r = call(['ls-files', '-s', '-z']);
  if (r.code !== 0 || r.error) throw new WorkspaceError('git-failed', `git ls-files failed: ${failText(github, r)}`);
  for (const rec of r.stdout.split('\0')) if (rec.startsWith('160000 ')) refuse(`the index holds a gitlink at ${rec.slice(rec.indexOf('\t') + 1)}`);
}

// A fresh clone of the repository's `baseRef` into items/{name}/work, replacing a leftover one. -> { workDir, g }
function cloneInto({ exec, github, slug, itemDir, baseRef }) {
  if (typeof slug !== 'string' || !SLUG.test(slug) || slug.split('/').some((p) => p === '.' || p === '..')) throw new WorkspaceError('bad-argument', `${lineOf(null, JSON.stringify(slug))} is not owner/name`);
  checkBaseRef(baseRef);
  const item = assertItemFolder(itemDir, 'create');
  const workDir = path.join(item, 'work');
  fs.mkdirSync(item, { recursive: true });
  fs.rmSync(workDir, { recursive: true, force: true }); // a half-made clone of an earlier attempt
  const url = `https://${github.host}/${slug}.git`;
  const outer = caller({ exec, github, cwd: item, hooksDir: hooksDirOf(workDir) });
  const r = outer.call(['clone', '--template=', '--branch', baseRef, '--end-of-options', url, 'work'], { remote: true });
  if (r.code !== 0 || r.error) throw new WorkspaceError('clone-failed', `clone of ${slug} failed: ${failText(github, r)}`);
  return { workDir, g: caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) }) };
}

function create({ exec = defaultRun, github, slug, itemDir, number, run, baseRef }) {
  const branch = branchName(number, run);
  const { workDir, g } = cloneInto({ exec, github, slug, itemDir, baseRef });
  const base = g.out(['rev-parse', '--verify', 'HEAD']);
  g.must(['update-ref', BASE_REF, base]);
  g.must(['checkout', '-b', branch]);
  return { workDir, branch, base };
}

function headAt({ exec = defaultRun, github, workDir }) {
  return caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) }).out(['rev-parse', '--verify', 'HEAD']);
}

// Paths that differ from `base` (edited, deleted, added and untracked), sorted, each once.
function changedFiles({ exec = defaultRun, github, workDir, base }) {
  checkHex('base', base);
  assertNoNestedRepo({ exec, github, workDir });
  const g = caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });
  const tracked = g.must(['diff', '--name-only', '-z', '--no-renames', '--ignore-submodules=all', '--end-of-options', base, '--']);
  const untracked = g.must(['ls-files', '--others', '--exclude-standard', '-z']);
  return [...new Set([...tracked.split('\0'), ...untracked.split('\0')].filter(Boolean))].sort();
}

// Stage everything and return the tree id.
function stageTree({ exec = defaultRun, github, workDir }) {
  assertNoNestedRepo({ exec, github, workDir });
  const g = caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });
  g.must(['add', '-A']);
  return g.out(['write-tree']);
}

// Put the working copy's tracked files and index back to `tree`; untracked files go, ignored files stay.
function restoreTree({ exec = defaultRun, github, workDir, tree }) {
  checkHex('tree', tree);
  assertNoNestedRepo({ exec, github, workDir });
  const g = caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });
  g.must(['read-tree', '--reset', '-u', '--end-of-options', tree]);
  g.must(['clean', '-fd']);
}

// -> { pushed: true } | { pushed: false, code: 'push-failed', detail }
function push({ exec = defaultRun, github, workDir, branch }) {
  checkBranch(branch);
  const g = caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });
  const r = g.call(['push', '--end-of-options', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], { remote: true });
  if (r.code !== 0 || r.error) return { pushed: false, code: 'push-failed', detail: `push of ${branch} failed: ${failText(github, r)}` };
  return { pushed: true };
}

const identityArgs = (id) => ['-c', `user.name=${id.name}`, '-c', `user.email=${id.email}`, '-c', 'commit.gpgsign=false'];

// Make the commit of `tree` on `parent` and move the branch to it (the old value given). -> the commit id
function makeCommit(g, { branch, tree, parent, message, identity }) {
  const commit = g.out([...identityArgs(identity), 'commit-tree', tree, '-p', parent, '-m', message]);
  g.must(['update-ref', `refs/heads/${branch}`, commit, parent]);
  return commit;
}

// Commit exactly `tree` on HEAD, then push. A tree equal to HEAD's makes no commit.
// -> { commit, made, pushed, code?, detail? }; a failed push keeps the commit and says why.
function commitAndPush({ exec = defaultRun, github, workDir, branch, message, tree, onIntent, identity = ENGINE_IDENTITY }) {
  checkBranch(branch);
  checkHex('tree', tree);
  const g = caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });
  const parent = g.out(['rev-parse', '--verify', 'HEAD']);
  if (g.out(['symbolic-ref', '-q', 'HEAD']) !== `refs/heads/${branch}`) throw new WorkspaceError('git-failed', `the working copy is not on ${branch}`);
  if (g.out(['rev-parse', '--verify', `${parent}^{tree}`]) === tree) return { commit: parent, made: false, pushed: false };
  if (onIntent) onIntent({ tree, parent });
  const commit = makeCommit(g, { branch, tree, parent, message: String(message), identity });
  return { commit, made: true, ...push({ exec, github, workDir, branch }) };
}

const treeAndParent = (g, commit) => {
  const r = g.call(['rev-list', '--parents', '-n', '1', commit]);
  const t = g.call(['rev-parse', '--verify', `${commit}^{tree}`]);
  if (r.code !== 0 || t.code !== 0) return null;
  return { tree: t.stdout.trim(), parent: r.stdout.trim().split(' ')[1] || null };
};

const hasObject = (g, id, type) => g.call(['cat-file', '-e', `${id}^{${type}}`]).code === 0;

// A resume of a commit step whose checkpoint holds `committing` ({tree, parent}). -> { state, commit?, pushed, detail? }
//   found: HEAD, or the remote branch (fetched), is the commit of that tree on that parent; `pushed` is true when the
//          remote branch is at it.
//   made: HEAD was still at the parent and the commit was made again from the tree.
//   lost (code 'lost'): the tree object is gone (the clone was lost) or the working copy is somewhere else; Build starts again.
function finishCommit({ exec = defaultRun, github, workDir, branch, committing, message = 'Resume of an interrupted commit', identity = ENGINE_IDENTITY }) {
  checkBranch(branch);
  checkHex('committing.tree', committing && committing.tree);
  checkHex('committing.parent', committing && committing.parent);
  const g = caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });
  const lost = (detail) => ({ state: 'lost', code: 'lost', pushed: false, detail });
  const matches = (c) => { const tp = treeAndParent(g, c); return tp !== null && tp.tree === committing.tree && tp.parent === committing.parent; };
  const f = g.call(['fetch', '--end-of-options', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { remote: true });
  const remote = f.code === 0 && !f.error ? g.call(['rev-parse', '--verify', `refs/remotes/origin/${branch}`]) : null;
  const remoteTip = remote && remote.code === 0 ? remote.stdout.trim() : null;
  const head = g.out(['rev-parse', '--verify', 'HEAD']);
  if (matches(head)) return { state: 'found', commit: head, pushed: remoteTip === head };
  if (remoteTip && matches(remoteTip)) {
    if (head !== committing.parent) return lost('the working copy is at another commit');
    g.must(['update-ref', `refs/heads/${branch}`, remoteTip, head]);
    return { state: 'found', commit: remoteTip, pushed: true };
  }
  if (head !== committing.parent) return lost('the working copy is at another commit');
  if (!hasObject(g, committing.tree, 'tree')) return lost('the tree to commit is gone');
  const commit = makeCommit(g, { branch, tree: committing.tree, parent: head, message, identity });
  return { state: 'made', commit, pushed: false };
}

// Bring the working copy of an item to `commit` on `branch`. -> { cloned, repaired }
//   - the folder is gone (or has no .git): a fresh clone; at `base` when the commit was never pushed, else the pushed branch is fetched;
//   - otherwise, when HEAD is not at `commit`, the pushed branch is fetched when the commit is not here, and the branch is reset to it.
// An object that cannot be had is WorkspaceError `lost`.
function restoreTo({ exec = defaultRun, github, slug, itemDir, branch, commit, pushed = false, base, baseRef }) {
  checkBranch(branch);
  checkHex('commit', commit);
  if (base !== undefined) checkHex('base', base);
  const item = assertItemFolder(itemDir, 'restoreTo');
  const workDir = path.join(item, 'work');
  let cloned = false;
  let intact = false;
  try { intact = fs.lstatSync(path.join(workDir, '.git')).isDirectory(); } catch { /* no clone */ }
  if (!intact) {
    const made = cloneInto({ exec, github, slug, itemDir: item, baseRef });
    cloned = true;
    const at = base === undefined ? commit : base;
    if (base !== undefined && hasObject(made.g, base, 'commit')) made.g.must(['update-ref', BASE_REF, base]);
    if (!pushed) {
      if (!hasObject(made.g, at, 'commit')) throw new WorkspaceError('lost', `the commit ${at.slice(0, 7)} is no longer in ${lineOf(github, slug)}`);
      if (base === undefined) made.g.must(['update-ref', BASE_REF, at]);
      made.g.must(['checkout', '-b', branch, at]);
      return { cloned, repaired: true };
    }
  }
  const g = caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });
  assertNoNestedRepo({ exec, github, workDir });
  const onBranch = g.call(['symbolic-ref', '-q', 'HEAD']).stdout.trim() === `refs/heads/${branch}`;
  if (!cloned && onBranch && g.out(['rev-parse', '--verify', 'HEAD']) === commit) return { cloned, repaired: false };
  if (!hasObject(g, commit, 'commit')) {
    if (!pushed) throw new WorkspaceError('lost', `the commit ${commit.slice(0, 7)} was never pushed and is not in the working copy`);
    const f = g.call(['fetch', '--end-of-options', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { remote: true });
    if (f.code !== 0 || f.error) throw new WorkspaceError('fetch-failed', `fetch of ${branch} failed: ${failText(github, f)}`);
    if (!hasObject(g, commit, 'commit')) throw new WorkspaceError('lost', `the pushed branch ${branch} does not hold ${commit.slice(0, 7)}`);
  }
  g.must(['checkout', '-f', '-B', branch, commit]); // moves the branch and resets the index and tracked files to the commit
  return { cloned, repaired: true };
}

// Deletes the item's folder (the working copy with it); only an items/{name} folder.
function remove(itemDir) {
  removeItem(itemDir);
}

module.exports = {
  WorkspaceError, ENGINE_IDENTITY, BASE_REF, nextRun, branchName, runOf, create, assertNoNestedRepo, changedFiles, stageTree,
  commitAndPush, push, finishCommit, headAt, restoreTree, restoreTo, remove,
};
