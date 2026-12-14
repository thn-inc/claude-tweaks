'use strict';
// The engine's working copy (#6384): a fresh clone of the item's repository under items/{repo}-{n}/work/, one branch
// `item/{N}-{run}` per run, a change list, a tree, one commit of exactly that tree, a push, and the repairs a resume
// needs. Every git call goes through exec (engine-exec/exec.js's run, never child_process from here) with an explicit
// cwd; nothing here starts a process otherwise.
//
// The credential. `github.gitEnv()` carries the engine's token as an extra header scoped to the host. It is passed on
// the four calls that reach the remote (clone, fetch, push, ls-remote) and on no other: a local call asks
// `github.gitEnv({ remote: false })`, which picks no token, and every GIT_CONFIG_COUNT / _KEY_n / _VALUE_n entry is removed
// from it all the same. The clone's configuration keeps no credential: its
// `origin` is the plain https URL, the fetch and the push are made by engine code with the token in that call's
// environment, so nothing a worker can read holds it. A failure's text is scrubbed of the token (github.scrub) before it
// becomes a message, and each message is one printable line. A remote call GitHub refused with git's authentication
// failure (its 401) is not a failure of the working copy: `github.checkGit` throws NoCredentialError for it.
//
// The engine's git. No program a git configuration names may run over a worker's files. Every call passes
// `-c core.fsmonitor=false`, `-c core.askPass=` and `-c core.hooksPath=` an empty directory beside the working copy
// (items/{repo}-{n}/empty-hooks, outside the tree a worker writes), and an environment with GIT_CONFIG_GLOBAL and
// GIT_CONFIG_SYSTEM at /dev/null, no GIT_ASKPASS or SSH_ASKPASS, and no other GIT_* variable (gitEnv drops them).
// `.git/config` and `.git/hooks` are the worker's sandbox's to protect (sandbox.js); this is the second line.
// A merge driver, or a clean/smudge/process filter, that an attribute names runs only if a configuration defines it.
// Global and system config are /dev/null, so the only definition can come from the clone's .git/config, which the sandbox
// protects. That covers updateFromBase's merge as well as `read-tree -u` and `checkout`.
//
// Nested repositories (sandbox.js's residual, an obligation of this part). A worker's test command can rename a
// directory holding a `.git` into the working copy; a later `git add`, `status`, `diff`, `read-tree`, `reset` or `clean`
// would then run that repository's `core.fsmonitor` program. assertNoNestedRepo refuses a working copy that holds a
// `.git` (any letter case, file, directory or link) below its root, a root `.git` that is not a directory, or an index
// entry of mode 160000, and it runs before each of those calls. It walks without following a link and refuses what it
// cannot read: an unreadable directory is refused, not skipped. stageTree reads the index again after `add -A` for a gitlink that
// arrived in between. The engine runs no `diff` or `status` over the working copy: changedFiles diffs two tree objects.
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
// (an object the resume needs is gone), too-large (a diff over the exec's output buffer), git-failed (any other local git
// failure, and a git call that did not run), remove-failed
// (a working copy or item folder could not be moved aside or deleted) and bad-argument. A push that fails is a
// value, not a throw: { pushed: false, code: 'push-failed', detail }. The one exception, on every remote call (a push
// among them): GitHub refusing it with git's authentication failure throws NoCredentialError.
//
// Bringing a branch up to date. updateFromBase fetches the default branch, merges it (`--no-ff`, the engine's identity)
// when the branch lacks it, and pushes; a conflict is read from the index (`ls-files --unmerged`, no `diff`), the merge
// is aborted, and the paths come back as a value, HEAD and the working copy as they were. It never force-pushes.
//
// Kept Build streams (#6544): see keepBuildStreams' comment below.
//
// Numbers: nextRun is one more than the highest `item/{N}-{run}` among the branch names it is given for item N, or 1:
// the remote's branch names, and keptRuns' names for the runs whose kept folder is on this machine (#6898).
const fs = require('node:fs');
const path = require('node:path');
const { run: defaultRun } = require('../engine-exec/exec');
const checkpoint = require('./checkpoint');
const { assertItemFolder } = checkpoint;
const files = require('./files');
const { lstatType } = require('../path-guard');

const { hex } = files;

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

// The hardened environment and argument head of one git call (what git() runs; the identity proof's own git calls reuse it).
// -> { base, env, argv }: base is the client's own env (what checkGit reads), env the one the call gets, argv the head plus args.
function hardenedGit({ github, cwd, hooksDir, args, remote = false, call }) {
  const base = github.gitEnv({ remote, call });
  const env = {};
  for (const [k, v] of Object.entries(base)) {
    if (CREDENTIAL_KEY.test(k) || k === 'GIT_ASKPASS' || k === 'SSH_ASKPASS') continue;
    env[k] = v;
  }
  if (remote) for (const [k, v] of Object.entries(base)) if (CREDENTIAL_KEY.test(k)) env[k] = v;
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  env.GIT_CONFIG_SYSTEM = '/dev/null';
  env.GIT_ATTR_NOSYSTEM = '1';
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_CEILING_DIRECTORIES = path.dirname(cwd); // a damaged .git never lets discovery reach an enclosing repository
  env.LC_ALL = 'C'; // the few messages read as text (a missing remote ref) are git's English ones
  fs.mkdirSync(hooksDir, { recursive: true, mode: 0o700 });
  // The user's own ignore and attributes files (under $HOME/.config/git) are read whatever GIT_CONFIG_GLOBAL says; no auto-maintenance may start with the credential in its environment.
  const head = [
    '-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${hooksDir}`, '-c', 'core.askPass=',
    '-c', 'core.excludesFile=/dev/null', '-c', 'core.attributesFile=/dev/null', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false',
  ];
  return { base, env, argv: [...head, ...args] };
}

// One git call. `remote` calls carry the credential; the others never do. -> the exec result.
function git({ exec = defaultRun, github, cwd, hooksDir, args, remote = false, call, timeoutMs }) {
  const { base, env, argv } = hardenedGit({ github, cwd, hooksDir, args, remote, call });
  const r = (exec || defaultRun)('git', argv, { cwd, env, timeoutMs: remote ? (timeoutMs || REMOTE_TIMEOUT_MS) : timeoutMs });
  // checkGit tells the call's observer how it went, and throws the credential fault for git's authentication failure
  if (remote && typeof github.checkGit === 'function') github.checkGit(r, base);
  return r;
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
        refuse(`a nested git repository, link or file; remove it from the item's work/ folder: ${here}`); // the path last: it may be cut
      }
      let dir = e.isDirectory();
      if (!dir && !e.isFile() && !e.isSymbolicLink()) {
        try { dir = fs.lstatSync(path.join(workDir, here)).isDirectory(); } catch (err) { return refuse(`cannot read ${here} (${err.code || 'error'})`); }
      }
      if (dir) stack.push(here);
    }
  }
  refuseGitlink(gitIn(workDir, exec, github), github);
}

// Binds the git calls to a working copy.
const gitIn = (workDir, exec, github) => caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });

// Throws nested-repository when the index holds an entry of mode 160000. `ls-files -s` reads the index only.
function refuseGitlink(gc, github) {
  const r = gc.call(['ls-files', '-s', '-z']);
  if (r.code !== 0 || r.error) throw new WorkspaceError('git-failed', `git ls-files failed: ${failText(github, r)}`);
  for (const rec of r.stdout.split('\0')) {
    if (rec.startsWith('160000 ')) throw new WorkspaceError('nested-repository', lineOf(github, `the index holds a gitlink at ${rec.slice(rec.indexOf('\t') + 1)}`));
  }
}

// ---- removing a tree a survivor of a worker may still write ----
// A descendant of a worker that outlives its command keeps write access to what the worker's sandbox lets it write:
// `work/` and, in the item folder, the test command's `test-{tag}` directory (left behind when worker.js's own take-away
// fails or the engine was killed). It can swap a directory for a link while a recursive delete runs in place; the delete
// then follows the link out (measured: most of 18,000 files outside lost). So nothing a survivor can write is deleted
// by the name it knows: `work/` (a replaced copy) or the whole item folder (`remove`) is renamed to a fresh `.gone-{hex}`
// sibling, and that is what gets deleted (worker.js's takeAway does the same for its temporary directory). A rename
// that fails removes nothing. files.sweepEngine deletes an `items/.gone-*` a crash stranded.

// A delete of a path nothing can reach by a name a survivor knows (the renamed-aside one); a failure is `remove-failed`.
function rmTree(p) {
  try { files.removeTree(p); } catch (err) {
    throw new WorkspaceError('remove-failed', lineOf(null, `could not remove ${path.basename(p)} (${err.code || 'error'})`));
  }
}

// Renames `dir` to a fresh sibling and deletes that. Nothing when `dir` is absent; WorkspaceError remove-failed, with
// nothing removed, when the rename fails.
function takeAway(dir) {
  try { fs.lstatSync(dir); } catch { return; }
  const aside = path.join(path.dirname(dir), `.gone-${hex(6)}`);
  try { fs.renameSync(dir, aside); } catch (err) {
    throw new WorkspaceError('remove-failed', lineOf(null, `${path.basename(dir)} could not be moved aside (${err.code || 'error'}); nothing was removed`));
  }
  rmTree(aside);
}

// A fresh clone of the repository's `baseRef`, made beside `work/` as `.cloning-{hex}`, finished by `finish(gc)` (refs
// and branch), and only then renamed to items/{name}/work: a kill leaves no `work/` that looks whole. The item folder's
// leftovers of an earlier attempt (`.cloning-*`, `.gone-*`) are taken away first, best effort (one that cannot be deleted
// is left for the next attempt and for files.sweepEngine); an old `work/` is renamed aside, the new clone moved in, and
// only then is the aside deleted, best effort, so a transient failure never destroys a copy that holds a commit nobody
// pushed and a delete that fails (a locked file) never throws away the finished clone. `folder` is the already-asserted
// folder the clone goes into (its caller asserts the kind: assertItemFolder for items/{name}, assertBaseFolder for bases/{name}). -> { workDir, leftover? } where
// `leftover` lists the aside folders that could not be deleted.
function cloneInto({ exec, github, slug, folder, baseRef, finish }) {
  if (typeof slug !== 'string' || !SLUG.test(slug) || slug.split('/').some((p) => p === '.' || p === '..')) throw new WorkspaceError('bad-argument', `${lineOf(null, JSON.stringify(slug))} is not owner/name`);
  checkBaseRef(baseRef);
  const item = folder;
  const workDir = path.join(item, 'work');
  fs.mkdirSync(item, { recursive: true });
  for (const n of fs.readdirSync(item)) if (/^\.(?:cloning|gone)-/.test(n)) { try { rmTree(path.join(item, n)); } catch { /* the next attempt, or sweepEngine, tries again */ } }
  const tmp = path.join(item, `.cloning-${hex(6)}`);
  const url = `https://${github.host}/${slug}.git`;
  const r = caller({ exec, github, cwd: item, hooksDir: path.join(item, 'empty-hooks') }).call(['clone', '--template=', '--branch', baseRef, '--end-of-options', url, path.basename(tmp)], { remote: true, call: 'git clone' });
  const cleanUp = () => { try { rmTree(tmp); } catch { /* the next attempt sweeps it */ } };
  if (r.code !== 0 || r.error) { cleanUp(); throw new WorkspaceError('clone-failed', `clone of ${slug} failed: ${failText(github, r)}`); }
  try { finish(gitIn(tmp, exec, github)); } catch (err) { cleanUp(); throw err; }
  let aside = null;
  try { fs.lstatSync(workDir); aside = path.join(item, `.gone-${hex(6)}`); } catch { /* no old copy */ }
  if (aside) {
    try { fs.renameSync(workDir, aside); } catch (err) {
      cleanUp();
      throw new WorkspaceError('remove-failed', lineOf(null, `${path.basename(workDir)} could not be moved aside (${err.code || 'error'}); nothing was removed`));
    }
  }
  try { fs.renameSync(tmp, workDir); } catch (err) {
    if (aside) { try { fs.renameSync(aside, workDir); } catch { /* the old copy stays at the aside name */ } }
    cleanUp();
    throw new WorkspaceError('git-failed', lineOf(null, `the new clone could not be moved into place (${err.code || 'error'})`));
  }
  if (!aside) return { workDir };
  try { rmTree(aside); return { workDir }; } catch { return { workDir, leftover: [aside] }; }
}

function create({ exec = defaultRun, github, slug, itemDir, number, run, baseRef }) {
  const branch = branchName(number, run);
  let base;
  const { workDir, leftover } = cloneInto({
    exec, github, slug, folder: assertItemFolder(itemDir, 'create'), baseRef,
    finish: (gc) => { base = gc.out(['rev-parse', '--verify', 'HEAD']); gc.must(['update-ref', BASE_REF, base]); gc.must(['checkout', '-b', branch]); },
  });
  return { workDir, branch, base, ...(leftover ? { leftover } : {}) };
}

function headAt({ exec = defaultRun, github, workDir }) {
  return caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) }).out(['rev-parse', '--verify', 'HEAD']);
}

// The paths `tree` changes against `base` (edited, deleted and added), sorted. The list is the tree's, never the
// working copy's: the change list and the tree the commit holds are one snapshot. It reads two tree objects and touches
// no working file, so it needs no nested-repository check.
function changedFiles({ exec = defaultRun, github, workDir, base, tree }) {
  checkHex('base', base);
  checkHex('tree', tree);
  const out = gitIn(workDir, exec, github).must(['diff-tree', '-r', '--name-only', '-z', '--no-renames', '--end-of-options', base, tree]);
  return [...new Set(out.split('\0').filter(Boolean))].sort();
}

// The one `git diff base commit` both readers below make: no colour, no external diff or text filter, no rename pairing, so
// the reviewer and the routing of hunks read one text. `pathspec` (the `-- ` tail) is empty for the whole diff. A diff over
// the exec's output buffer throws too-large.
function diffOf({ exec, github, workDir, base, commit, pathspec = [] }) {
  checkHex('base', base);
  checkHex('commit', commit);
  const r = gitIn(workDir, exec, github).call(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', base, commit, '--', ...pathspec]);
  if (r.error === 'ENOBUFS') throw new WorkspaceError('too-large', 'the diff is larger than the output git may hand back');
  if (r.code !== 0 || r.error) throw new WorkspaceError('git-failed', `git diff failed: ${failText(github, r)}`);
  return r.stdout;
}

// The whole diff of `commit` against `base` as text.
function diffText({ exec = defaultRun, github, workDir, base, commit }) {
  return diffOf({ exec, github, workDir, base, commit });
}

// One file's part of that same diff (#7024), so a piece equals the file's piece of the whole text. The path is taken
// literally (`:(literal)`): `[a].js`, `*` or a leading `:` name that file, never a pattern. A path that is empty or starts
// with '-' is refused before any git call.
function fileDiff({ exec = defaultRun, github, workDir, base, commit, path: file }) {
  if (typeof file !== 'string' || file === '' || file.startsWith('-')) throw new WorkspaceError('bad-argument', `${lineOf(null, JSON.stringify(file))} is not a usable path`);
  return diffOf({ exec, github, workDir, base, commit, pathspec: [`:(literal)${file}`] });
}

// Stage everything and return the tree id. A nested repository that arrived after the check is staged as a gitlink by
// `add -A`, so the index is read again before the tree is returned.
function stageTree({ exec = defaultRun, github, workDir }) {
  assertNoNestedRepo({ exec, github, workDir });
  const gc = gitIn(workDir, exec, github);
  gc.must(['add', '-A']);
  refuseGitlink(gc, github);
  return gc.out(['write-tree']);
}

// The tree of the commit HEAD names.
function headTree({ exec = defaultRun, github, workDir }) {
  return gitIn(workDir, exec, github).out(['rev-parse', '--verify', 'HEAD^{tree}']);
}

// The tree the index holds now, as it is: nothing is staged first, so a file the working copy gained or changed is not in it.
function indexTree({ exec = defaultRun, github, workDir }) {
  assertNoNestedRepo({ exec, github, workDir });
  return gitIn(workDir, exec, github).out(['write-tree']);
}

// Is `file` (a name at the working copy's root, taken literally, letter case ignored: a case-insensitive file system
// deletes by either spelling) in the index? Reads the index only.
function isTracked({ exec = defaultRun, github, workDir, file }) {
  if (typeof file !== 'string' || file === '' || file.startsWith('-')) throw new WorkspaceError('bad-argument', `${lineOf(null, JSON.stringify(file))} is not a file name`);
  return gitIn(workDir, exec, github).must(['ls-files', '-z', '--', `:(icase,literal)${file}`]) !== '';
}

// A crash during add, read-tree or checkout leaves .git/index.lock and every later call fails. The engine holds the
// machine lock, so no other git of this working copy is running: a lock found at a restore is stale. -> true when removed
function clearIndexLock(workDir) {
  const lock = path.join(workDir, '.git', 'index.lock');
  let st;
  try { st = fs.lstatSync(lock); } catch { return false; }
  if (!st.isFile()) throw new WorkspaceError('git-failed', 'the working copy\'s .git/index.lock is not a file');
  fs.unlinkSync(lock);
  return true;
}

// Put the working copy's tracked files and index back to `tree`; untracked files go, ignored files stay. -> { clearedLock }
// Residual: `clean -fd` deletes in place, and a survivor of a worker could swap a directory for a link while it runs;
// that was not reproduced (git clean does not follow a link, and removes the link itself).
function restoreTree({ exec = defaultRun, github, workDir, tree }) {
  checkHex('tree', tree);
  assertNoNestedRepo({ exec, github, workDir });
  const clearedLock = clearIndexLock(workDir);
  const gc = gitIn(workDir, exec, github);
  gc.must(['read-tree', '--reset', '-u', '--end-of-options', tree]);
  gc.must(['clean', '-fd']);
  return { clearedLock };
}

// Put the working copy at `commit`, detached, tracked files and index with it (a base run's checkout; the branch is untouched).
function detachAt({ exec = defaultRun, github, workDir, commit }) {
  checkHex('commit', commit);
  assertNoNestedRepo({ exec, github, workDir });
  clearIndexLock(workDir);
  gitIn(workDir, exec, github).must(['checkout', '-f', '--detach', commit]);
}

// Point refs/engine/base at `base`.
function setBaseRef({ exec = defaultRun, github, workDir, base }) {
  checkHex('base', base);
  gitIn(workDir, exec, github).must(['update-ref', BASE_REF, base]);
}

// -> the id of a merge commit's second parent
function secondParent({ exec = defaultRun, github, workDir, commit }) {
  checkHex('commit', commit);
  return gitIn(workDir, exec, github).out(['rev-parse', '--verify', `${commit}^2`]);
}

// -> { pushed: true } | { pushed: false, code: 'push-failed', detail }
function push({ exec = defaultRun, github, workDir, branch }) {
  checkBranch(branch);
  const g = caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });
  const r = g.call(['push', '--end-of-options', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], { remote: true, call: 'git push' });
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
  if (g.out(['rev-parse', '--verify', `${parent}^{tree}`]) === tree) {
    // no commit to make; whether HEAD is on the remote is what an earlier failed push left open
    const r = g.call(['ls-remote', '--end-of-options', 'origin', `refs/heads/${branch}`], { remote: true, call: 'git ls-remote' });
    if (r.code !== 0 || r.error) return { commit: parent, made: false, pushed: false, detail: `could not read ${branch} on the remote: ${failText(github, r)}` };
    return { commit: parent, made: false, pushed: r.stdout.trim().split(/\s+/)[0] === parent };
  }
  if (onIntent) onIntent({ tree, parent });
  const commit = makeCommit(g, { branch, tree, parent, message: String(message), identity });
  return { commit, made: true, ...push({ exec, github, workDir, branch }) };
}

const treeAndParent = (g, commit) => {
  const r = g.call(['rev-list', '--parents', '-n', '1', commit]);
  const t = g.call(['rev-parse', '--verify', `${commit}^{tree}`]);
  if (!ranCode0(r, 'rev-list') || !ranCode0(t, 'rev-parse')) return null;
  return { tree: t.stdout.trim(), parent: r.stdout.trim().split(' ')[1] || null };
};

// A call that did not run (no exit code: it could not be spawned, or timed out) says nothing about the object: it is
// git-failed, never "absent" (which would read as `lost`). -> whether the call exited 0
function ranCode0(r, what) {
  if (r.code === null || r.code === undefined) throw new WorkspaceError('git-failed', `git ${what} did not run`);
  return r.code === 0;
}

const hasObject = (g, id, type) => ranCode0(g.call(['cat-file', '-e', `${id}^{${type}}`]), 'cat-file');

// Is the tree object in the working copy's store? A call that did not run throws git-failed, never "absent".
function hasTree({ exec = defaultRun, github, workDir, tree }) {
  checkHex('tree', tree);
  return hasObject(gitIn(workDir, exec, github), tree, 'tree');
}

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
  const f = g.call(['fetch', '--end-of-options', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { remote: true, call: 'git fetch' });
  // A branch the remote does not have yet is no failure; any other failed fetch is, and must not read as "no commit
  // there": a second, different commit would then be made and every push of it rejected.
  let remoteTip = null;
  if (f.code === 0 && !f.error) {
    const remote = g.call(['rev-parse', '--verify', `refs/remotes/origin/${branch}`]);
    remoteTip = ranCode0(remote, 'rev-parse') ? remote.stdout.trim() : null;
  } else if (!/couldn't find remote ref/i.test(f.stderr || '')) {
    throw new WorkspaceError('fetch-failed', `fetch of ${branch} failed: ${failText(github, f)}`);
  }
  const head = g.out(['rev-parse', '--verify', 'HEAD']);
  if (matches(head)) return { state: 'found', commit: head, pushed: remoteTip === head };
  if (remoteTip && matches(remoteTip)) {
    if (head !== committing.parent) return lost('the working copy is at another commit');
    // the files and the index go to the commit's tree first (with the nested check), or the next step would revert the pushed work
    restoreTree({ exec, github, workDir, tree: committing.tree });
    g.must(['update-ref', `refs/heads/${branch}`, remoteTip, head]);
    return { state: 'found', commit: remoteTip, pushed: true };
  }
  if (head !== committing.parent) return lost('the working copy is at another commit');
  if (!hasObject(g, committing.tree, 'tree')) return lost('the tree to commit is gone');
  const commit = makeCommit(g, { branch, tree: committing.tree, parent: head, message, identity });
  return { state: 'made', commit, pushed: false };
}

// A working copy is intact when it is a clone that holds its base ref: a clone killed half way leaves a `.git` with no
// objects, and a kill between the clone and the ref leaves none. A git call that did not run (it could not be spawned,
// or timed out: no exit code) says nothing about the copy and is `git-failed`: a copy holding a commit nobody pushed is
// never replaced on that evidence.
function isIntact(workDir, exec, github) {
  try { if (!fs.lstatSync(path.join(workDir, '.git')).isDirectory()) return false; } catch { return false; }
  const r = gitIn(workDir, exec, github).call(['rev-parse', '--verify', '-q', `${BASE_REF}^{commit}`]);
  if (r.code === null || r.code === undefined) throw new WorkspaceError('git-failed', `git rev-parse did not run: ${failText(github, r)}`);
  return r.code === 0;
}

// Fetch the item's pushed branch into the remote-tracking ref; a failed fetch is WorkspaceError fetch-failed.
function fetchBranch(gc, github, branch) {
  const f = gc.call(['fetch', '--end-of-options', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { remote: true, call: 'git fetch' });
  if (f.code !== 0 || f.error) throw new WorkspaceError('fetch-failed', `fetch of ${branch} failed: ${failText(github, f)}`);
}

// Bring the working copy of an item to `commit` on `branch`. -> { cloned, repaired, commit, clearedLock }
// `commit` is the commit the copy is at afterwards (a never-pushed commit is gone with a lost clone: the copy lands at `base`).
//   - the copy is not intact (the folder is gone, or a killed clone left no objects or no base ref): a fresh clone, made
//     beside work/ and renamed into place when whole (the old copy goes only then); at `base` when the commit was never
//     pushed, else at `commit`, which the clone must hold (it fetched every branch). A given `base` the clone lacks is `lost`;
//     with none, the base ref is the commit the copy lands on;
//   - otherwise, when HEAD is not at `commit`, the pushed branch is fetched when the commit is not here, and the branch
//     is reset to it; a stale .git/index.lock is removed first (`clearedLock`).
// An object that cannot be had is WorkspaceError `lost`.
function restoreTo({ exec = defaultRun, github, slug, itemDir, branch, commit, pushed = false, base, baseRef }) {
  checkBranch(branch);
  checkHex('commit', commit);
  if (base !== undefined) checkHex('base', base);
  const item = assertItemFolder(itemDir, 'restoreTo');
  const workDir = path.join(item, 'work');
  if (!isIntact(workDir, exec, github)) {
    let landed;
    const { leftover } = cloneInto({
      exec, github, slug, folder: item, baseRef,
      finish: (gc) => {
        // The base ref is the commit the item was branched at: the given `base`, or, when the caller has none, the one
        // commit this copy lands on. It is never the tip of baseRef, which has moved on since.
        if (base !== undefined && !hasObject(gc, base, 'commit')) throw new WorkspaceError('lost', `the base commit ${base.slice(0, 7)} is no longer in ${lineOf(github, slug)}`);
        if (!pushed) {
          landed = base === undefined ? commit : base;
          if (!hasObject(gc, landed, 'commit')) throw new WorkspaceError('lost', `the commit ${landed.slice(0, 7)} is no longer in ${lineOf(github, slug)}`);
        } else {
          // the clone fetched every branch of the remote, the item's pushed one included
          if (!ranCode0(gc.call(['rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}^{commit}`]), 'rev-parse') || !hasObject(gc, commit, 'commit')) throw new WorkspaceError('lost', `the pushed branch ${branch} does not hold ${commit.slice(0, 7)}`);
          landed = commit;
        }
        gc.must(['update-ref', BASE_REF, base === undefined ? landed : base]);
        gc.must(['checkout', '-b', branch, landed]);
      },
    });
    return { cloned: true, repaired: true, commit: landed, clearedLock: false, ...(leftover ? { leftover } : {}) };
  }
  const gc = gitIn(workDir, exec, github);
  assertNoNestedRepo({ exec, github, workDir });
  const clearedLock = clearIndexLock(workDir);
  const onBranch = gc.call(['symbolic-ref', '-q', 'HEAD']).stdout.trim() === `refs/heads/${branch}`;
  if (onBranch && gc.out(['rev-parse', '--verify', 'HEAD']) === commit) return { cloned: false, repaired: false, commit, clearedLock };
  if (!hasObject(gc, commit, 'commit')) {
    if (!pushed) throw new WorkspaceError('lost', `the commit ${commit.slice(0, 7)} was never pushed and is not in the working copy`);
    fetchBranch(gc, github, branch);
    if (!hasObject(gc, commit, 'commit')) throw new WorkspaceError('lost', `the pushed branch ${branch} does not hold ${commit.slice(0, 7)}`);
  }
  gc.must(['checkout', '-f', '-B', branch, commit]); // moves the branch and resets the index and tracked files to the commit
  return { cloned: false, repaired: true, commit, clearedLock };
}

// ---- the repository's working copy for base runs (#7000) ----
// {engine dir}/bases/{owner}-{name}/work: one copy per repository, not per item, that a base run checks out at a commit.
// It is cloned with cloneInto's hardened clone, kept between runs, and put at the asked commit (detached, tracked files
// and index with it, untracked files gone) on every call.
function assertBaseFolder(baseDir, slug, what = 'the call') {
  const resolved = path.resolve(baseDir);
  if (path.basename(path.dirname(resolved)) !== 'bases') throw new WorkspaceError('bad-argument', `${what} takes a bases/{name} folder`);
  if (typeof slug !== 'string' || !SLUG.test(slug) || path.basename(resolved) !== slug.replace('/', '-')) throw new WorkspaceError('bad-argument', `${what} takes the bases/{owner}-{name} folder of ${lineOf(null, JSON.stringify(slug))}`);
  return resolved;
}

// -> { workDir, tree }: the copy detached at `commit`, `tree` being that commit's. A copy that is absent or not intact is cloned;
// an intact one fetches `baseRef`. A copy that cannot be put at the commit (git-failed, nested-repository) is removed and
// cloned again, once. A commit the repository does not hold is WorkspaceError lost, never a reason to clone again.
function baseCopyAt({ exec = defaultRun, github, slug, baseDir, baseRef, commit }) {
  checkHex('commit', commit);
  checkBaseRef(baseRef);
  const folder = assertBaseFolder(baseDir, slug, 'baseCopyAt');
  const workDir = path.join(folder, 'work');
  const clone = () => cloneInto({ exec, github, slug, folder, baseRef, finish: (gc) => { gc.must(['update-ref', BASE_REF, gc.out(['rev-parse', '--verify', 'HEAD'])]); } });
  const settle = () => {
    if (!hasObject(gitIn(workDir, exec, github), commit, 'commit')) throw new WorkspaceError('lost', `the commit ${commit.slice(0, 7)} is no longer in ${lineOf(github, slug)}`);
    detachAt({ exec, github, workDir, commit });
    const tree = headTree({ exec, github, workDir });
    restoreTree({ exec, github, workDir, tree });
    return { workDir, tree };
  };
  if (!isIntact(workDir, exec, github)) { clone(); return settle(); }
  // two slugs can share one folder (a-b/c and a/b-c): a copy of the other repository is taken away and cloned again, once
  const origin = gitIn(workDir, exec, github).call(['config', '--get', 'remote.origin.url']);
  if (origin.code !== 0 || origin.stdout.trim() !== `https://${github.host}/${slug}.git`) { takeAway(workDir); clone(); return settle(); }
  try {
    fetchBase({ exec, github, workDir, baseRef });
    return settle();
  } catch (err) {
    if (!(err instanceof WorkspaceError) || (err.code !== 'git-failed' && err.code !== 'nested-repository')) throw err;
  }
  takeAway(workDir);
  clone();
  return settle();
}

// Deletes the item's folder (the working copy and a test command's `test-{tag}` directory with it); only an items/{name}
// folder (checkpoint.js's guard). The whole folder is renamed to a fresh `items/.gone-{hex}` and that is deleted, so
// nothing a survivor of a worker can write is deleted by a name it knows (see takeAway above). A rename that fails
// removes nothing and throws remove-failed; a delete a crash interrupts is finished by files.sweepEngine.
function remove(itemDir) {
  takeAway(assertItemFolder(itemDir, 'remove'));
}

// The Build workers' streams (#6544). `remove` deletes the item's folder, `workers/` with it, so before it the Build
// streams (`build-{number}-{starts}.out.jsonl` and `.tally.jsonl`, and a medium item's task streams `task-{number}-{n}-{starts}`
// with the same endings, #7023; regular files only, never a link followed) are copied to
// {engine dir}/kept-streams/{repo name}-{number}-{run}/, run being the checkpoint branch's. A checkpoint whose branch is
// not `item/{N}-{run}` (none, empty, or one the engine never wrote) names no run: nothing is copied and nothing is said,
// the same as an item with no Build visit. No sweep deletes that folder
// (files.sweepEngine walks items/ and the engine folder's temp files only); there is no retention rule. Never throws:
// -> { copied, keptDir } (keptDir null when nothing was copied) | { failed } (one printable line, its path kept: a
// terminal line, never an event). Repeatable: a second call overwrites with the same bytes. A failure part-way
// through leaves a partial kept folder (some files may already be there); a repeated end overwrites them.
// A link is never followed: the entry is lstat-checked, then opened with O_NOFOLLOW and fstat-checked, and the bytes are
// copied from that descriptor, so a survivor swapping a stream for a link in between copies nothing. On win32
// O_NOFOLLOW is undefined, so there the lstat check alone stands. O_NONBLOCK keeps the open of a FIFO swapped in after the
// lstat from hanging; its fstat then shows a non-file and it is skipped (no test: mkfifo is not portable). The kept
// folder is made only before the first actual copy, so a race that skips every entry leaves none.
const BUILD_STREAM = /^(?:build-\d+|task-\d+-\d+)-\d+\.(?:out|tally)\.jsonl$/;

// Copies the regular file `src` to `dest` without following a link at `src`; `beforeWrite()` runs once the entry is known
// to be a regular file. -> whether it was copied
function copyRegularFile(src, dest, beforeWrite) {
  let fd;
  try { fd = fs.openSync(src, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0)); } catch (err) {
    if (err && (err.code === 'ELOOP' || err.code === 'EMLINK' || err.code === 'EISDIR' || err.code === 'ENOENT')) return false; // swapped for a link or a directory, or gone
    throw err;
  }
  try {
    let bytes;
    // a read or fstat by descriptor throws a message with no path; the open and the write carry theirs
    try {
      if (!fs.fstatSync(fd).isFile()) return false;
      bytes = fs.readFileSync(fd);
    } catch (err) { throw new Error(`${src}: ${err && err.message}`); }
    beforeWrite();
    // through the engine's atomic writer: a private (0600) temp file renamed into place, a link at `dest` refused, so a kill
    // mid-copy never leaves a truncated stream under its real name (a stranded `.{name}.tmp-*` beside it is not one)
    files.writeAtomic(dest, bytes);
    return true;
  } finally { fs.closeSync(fd); }
}

// The kept folder of one run, {engine dir}/kept-streams/{repo name}-{number}-{run}/ (#6544, #6898), named in this one
// place, and a beforeWrite that makes it (0700) at the first file kept, so a keep that keeps nothing makes no folder.
function keptPrefix(slug, number) { return `${slug.split('/')[1]}-${number}-`; }
function keptFolder(dir, slug, number, run) {
  const keptDir = path.join(dir, 'kept-streams', `${keptPrefix(slug, number)}${run}`);
  let made = false;
  return { keptDir, beforeWrite: () => { if (!made) { fs.mkdirSync(keptDir, { recursive: true, mode: 0o700 }); made = true; } } };
}

// The `item/{N}-{run}` names of the runs whose kept folder is on this machine (#6898). nextRun reads the remote's branches,
// and a run whose branch never reached GitHub has none there: counting these too keeps a new run of the item from taking
// that number again and overwriting, or mixing into, what an earlier end kept. No kept-streams folder: none.
function keptRuns(dir, slug, number) {
  let names;
  try { names = fs.readdirSync(path.join(dir, 'kept-streams')); } catch (err) { if (err && err.code === 'ENOENT') return []; throw err; }
  const prefix = keptPrefix(slug, number);
  const runs = [];
  for (const n of names) {
    const rest = n.startsWith(prefix) ? n.slice(prefix.length) : '';
    if (/^[1-9][0-9]*$/.test(rest) && isCount(Number(rest))) runs.push(branchName(number, Number(rest)));
  }
  return runs;
}

function keepBuildStreams({ dir, itemDir, slug, number }) {
  try {
    let cp;
    try { cp = checkpoint.readCheckpoint(itemDir); } catch (err) { throw new Error(`${itemDir}: ${err && err.message}`); }
    const run = cp ? runOf(cp.branch) : null;
    if (run === null) return { copied: 0, keptDir: null };
    const workers = path.join(itemDir, 'workers');
    let names;
    try { names = fs.readdirSync(workers); } catch (err) { if (err && err.code === 'ENOENT') return { copied: 0, keptDir: null }; throw err; }
    const isFile = (p) => { // gone since the listing: skip it; unreadable: a failure, as any other lstat error
      const { type, code } = lstatType(p);
      if (type === 'unreadable') throw new Error(`${p}: lstat ${code}`);
      return type === 'file';
    };
    const keep = names.filter((n) => BUILD_STREAM.test(n) && isFile(path.join(workers, n)));
    if (keep.length === 0) return { copied: 0, keptDir: null };
    const { keptDir, beforeWrite } = keptFolder(dir, slug, number, run);
    let copied = 0;
    for (const n of keep) if (copyRegularFile(path.join(workers, n), path.join(keptDir, n), beforeWrite)) copied++;
    return { copied, keptDir: copied > 0 ? keptDir : null };
  } catch (err) {
    return { failed: files.collapse(err && err.message, 200) };
  }
}

// The work an end without a merge would delete (#6898). `remove` deletes the item's folder, so before it the working copy's
// changes since the last commit GitHub holds, and the handoff card, are kept in the same {engine dir}/kept-streams/
// {repo name}-{number}-{run}/ folder the Build streams use (run from the checkpoint branch's, as keepBuildStreams; a branch
// that names no run keeps nothing and makes no folder). work.patch is a binary diff from `cp.commit` when it was pushed,
// else from `cp.base`, to the tree stageTree captures from the working copy as it stands (staged, unstaged and untracked
// files; the index is deleted with the folder, so staging into it is harmless; a nested repository is refused as stageTree
// does). It covers a local commit never pushed. It is not written when the diff is empty, when the end is a take-out (its
// working copy is a fresh clone of main with the revert applied, not the item's work: only the card is kept), or when there
// is no working copy to read (no usable sha, or no work/.git directory: no git call is made, nothing fails). The card is
// copied as a regular file, no link followed. Never throws: -> { kept, keptDir } (keptDir null when nothing was kept) |
// { failed } (one printable line, its path kept: a terminal line, never an event). Repeatable: a second call overwrites with
// the same bytes; a failure part-way leaves a partial kept folder that a repeated end overwrites.

function keepEndedWork({ exec = defaultRun, github, dir, itemDir, slug, number, reason }) {
  try {
    let cp;
    try { cp = checkpoint.readCheckpoint(itemDir); } catch (err) { throw new Error(`${err && err.message} (${itemDir})`); }
    const run = cp ? runOf(cp.branch) : null;
    if (run === null) return { kept: [], keptDir: null };
    let from = null;
    if (cp.pushed === true && HEX.test(cp.commit)) from = cp.commit;
    else if (HEX.test(cp.base)) from = cp.base;
    const workDir = path.join(itemDir, 'work');
    const { keptDir, beforeWrite } = keptFolder(dir, slug, number, run);
    const kept = [];
    if (reason !== 'take-out' && from !== null && lstatType(path.join(workDir, '.git')).type === 'directory') {
      // a kill during an earlier add left a stale lock; the engine holds the machine lock, so none is live (as restoreTree)
      clearIndexLock(workDir);
      const tree = stageTree({ exec, github, workDir });
      // git writes the patch itself: exec's stdout is decoded as UTF-8, which would alter a text file holding other bytes
      const tmp = path.join(itemDir, '.work.patch.tmp');
      fs.rmSync(tmp, { force: true });
      try {
        const r = gitIn(workDir, exec, github).call(['diff', '--binary', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', `--output=${tmp}`, '--end-of-options', from, tree, '--']);
        if (r.code !== 0 || r.error) throw new Error(`git diff failed: ${failText(github, r)} (${itemDir})`);
        // the temp is the engine's own file in its own folder: renamed into the kept folder (same file system), never read into memory
        if (lstatType(tmp).type === 'file' && fs.statSync(tmp).size > 0) {
          fs.chmodSync(tmp, 0o600);
          beforeWrite();
          fs.renameSync(tmp, path.join(keptDir, 'work.patch'));
          kept.push('work.patch');
        }
      } finally { fs.rmSync(tmp, { force: true }); }
    }
    if (copyRegularFile(path.join(itemDir, 'handoff-card.txt'), path.join(keptDir, 'handoff-card.txt'), beforeWrite)) kept.push('handoff-card.txt');
    return { kept, keptDir: kept.length > 0 ? keptDir : null };
  } catch (err) {
    return { failed: files.collapse(err && err.message, 200) };
  }
}

// The working copy only (items/{name}/work), through the same rename-aside path; absent is fine. The checkpoint stays.
function removeCopy(itemDir) {
  takeAway(path.join(assertItemFolder(itemDir, 'removeCopy'), 'work'));
}

// The tracking ref the base's fetch fills.
function trackingRef(baseRef) { return `refs/remotes/origin/${baseRef}`; }

// fetchBase: the fetch updateFromBase makes, on its own. It returns the tracking ref, refs/remotes/origin/{baseRef}.
// WorkspaceError fetch-failed when the fetch fails. holdsBase reads whether `commit` holds that ref, with no fetch.
function fetchBase({ exec = defaultRun, github, workDir, baseRef }) {
  checkBaseRef(baseRef);
  const g = caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });
  const tracking = trackingRef(baseRef);
  const f = g.call(['fetch', '--end-of-options', 'origin', `+refs/heads/${baseRef}:${tracking}`], { remote: true, call: 'git fetch' });
  if (f.code !== 0 || f.error) throw new WorkspaceError('fetch-failed', `fetch of ${baseRef} failed: ${failText(github, f)}`);
  return tracking;
}

// true when `commit` holds the tracking ref as it stands (fetchBase brings it up); false when it lacks it. Changes nothing.
function holdsBase({ exec = defaultRun, github, workDir, baseRef, commit }) {
  checkBaseRef(baseRef);
  checkHex('commit', commit);
  const g = caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });
  const r = g.call(['merge-base', '--is-ancestor', trackingRef(baseRef), commit]);
  if (r.code === 0) return true;
  if (r.code === 1) return false;
  throw new WorkspaceError('git-failed', `git merge-base failed: ${failText(github, r)}`);
}

// Bring the branch up to date with the default branch: fetch `baseRef` into refs/remotes/origin/{baseRef}, and when the
// branch does not hold it yet, merge it (`--no-ff`, the engine's identity) and push the branch. Never a force push.
// -> { state: 'current', commit }                      the branch already holds the base; nothing pushed
//  | { state: 'merged', commit, pushed: true }         a clean merge, pushed
//  | { state: 'merged', commit, pushed: false, code: 'push-failed', detail }   merged here, the push failed (a value)
//  | { state: 'conflict', files }                      the merge was aborted; HEAD and the working copy are as they were
// A merge that fails for another reason is WorkspaceError git-failed (the merge aborted when one was begun).
// `fetched: true` skips the fetch and uses the tracking ref as it stands (the caller ran fetchBase).
// `beforePush(commit)`, when given, is called with the merge commit before it is pushed: the caller records it, so a kill
// after the push still knows the branch's new head is its own.
function updateFromBase({ exec = defaultRun, github, workDir, branch, baseRef, identity = ENGINE_IDENTITY, beforePush, fetched = false }) {
  checkBranch(branch);
  checkBaseRef(baseRef);
  const g = caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });
  if (g.out(['symbolic-ref', '-q', 'HEAD']) !== `refs/heads/${branch}`) throw new WorkspaceError('git-failed', `the working copy is not on ${branch}`);
  const tracking = fetched ? trackingRef(baseRef) : fetchBase({ exec, github, workDir, baseRef });
  const contained = g.call(['merge-base', '--is-ancestor', tracking, 'HEAD']);
  if (contained.code === null || contained.code === undefined) throw new WorkspaceError('git-failed', 'git merge-base did not run');
  if (contained.code === 0) return { state: 'current', commit: g.out(['rev-parse', '--verify', 'HEAD']) };
  if (contained.code !== 1) throw new WorkspaceError('git-failed', `git merge-base failed: ${failText(github, contained)}`);
  assertNoNestedRepo({ exec, github, workDir });
  const m = g.call([...identityArgs(identity), 'merge', '--no-ff', '--no-edit', '--end-of-options', tracking]);
  if (m.code === 0 && !m.error) {
    const commit = g.out(['rev-parse', '--verify', 'HEAD']);
    if (typeof beforePush === 'function') beforePush(commit);
    return { state: 'merged', commit, ...push({ exec, github, workDir, branch }) };
  }
  const un = g.call(['ls-files', '--unmerged', '-z']);
  const paths = new Set();
  if (un.code === 0) for (const rec of un.stdout.split('\0')) if (rec) paths.add(rec.slice(rec.indexOf('\t') + 1));
  const begun = g.call(['rev-parse', '-q', '--verify', 'MERGE_HEAD']).code === 0;
  const abort = begun ? g.call(['merge', '--abort']) : null;
  if (paths.size === 0) throw new WorkspaceError('git-failed', `git merge failed: ${failText(github, m)}`);
  if (abort && abort.code !== 0) throw new WorkspaceError('git-failed', `git merge --abort failed: ${failText(github, abort)}`);
  return { state: 'conflict', files: [...paths].sort() };
}

// ---- a take-out's revert (#6387) ----
// `revert/{N}-{run}`: the branch a take-out's revert goes on. The item-branch checks above stay as they are.
const REVERT_BRANCH = /^revert\/([1-9]\d*)-([1-9]\d*)$/;

function revertBranchName(number, run) {
  if (!isCount(number) || !isCount(run)) throw new WorkspaceError('bad-argument', `revertBranchName needs two positive integers, got ${lineOf(null, JSON.stringify([number, run]))}`);
  return `revert/${number}-${run}`;
}

// A fresh clone of `baseRef` on a new `revert/{N}-{run}` branch, then `git revert` of `mergeCommit` (the engine's identity).
// The merge commit's parents decide what is reverted: two (a merge made with "Create a merge commit") -> the revert is taken
// against the first parent, the mainline (`-m 1`); one -> only when the caller vouches (`single`) that the one commit is the
// whole pull request (the engine's own squash merge, or a pull request of one commit): a rebase merge by hand puts each of
// its commits on main, and reverting the last alone would leave the rest in. Anything else is not reverted.
// -> { state: 'reverted', branch, commit, workDir }
//  | { state: 'conflict', files, since }   the revert was aborted; `since` lists the commits after the merge that touched
//                                          those files, as { sha, subject }, newest first
//  | { state: 'not-single', parents }      no revert made (the copy stays for the caller to remove)
//  | { state: 'empty' }                    main no longer carries the change: git had nothing to commit, no revert made
//                                          (the copy stays for the caller to remove)
// A revert that fails otherwise with no conflicted path is WorkspaceError git-failed.
function revertOnto({ exec = defaultRun, github, slug, itemDir, number, run, baseRef, mergeCommit, single = false, identity = ENGINE_IDENTITY }) {
  checkHex('mergeCommit', mergeCommit);
  const branch = revertBranchName(number, run);
  const { workDir } = cloneInto({ exec, github, slug, folder: assertItemFolder(itemDir, 'revertOnto'), baseRef, finish: (gc) => { gc.must(['checkout', '-b', branch]); } });
  const g = gitIn(workDir, exec, github);
  const parents = g.out(['rev-list', '--parents', '-n', '1', '--end-of-options', mergeCommit]).split(/\s+/).length - 1;
  if (!(parents === 2 || (parents === 1 && single === true))) return { state: 'not-single', parents };
  const r = g.call([...identityArgs(identity), 'revert', '--no-edit', ...(parents === 2 ? ['-m', '1'] : []), '--end-of-options', mergeCommit]);
  if (r.code === 0 && !r.error) return { state: 'reverted', branch, commit: g.out(['rev-parse', '--verify', 'HEAD']), workDir };
  const un = g.call(['ls-files', '--unmerged', '-z']);
  const paths = new Set();
  if (un.code === 0) for (const rec of un.stdout.split('\0')) if (rec) paths.add(rec.slice(rec.indexOf('\t') + 1));
  const begun = g.call(['rev-parse', '-q', '--verify', 'REVERT_HEAD']).code === 0;
  // main no longer carries the change (a revert by GitHub's button, a later merge that undid it): git finds nothing to
  // commit, begins no revert and leaves the copy clean (git's exit 1 is carried as `error` too: a spawn failure has no code)
  if (paths.size === 0 && !begun && r.code === 1) {
    const st = g.call(['--no-optional-locks', 'status', '--porcelain', '-z']);
    if (st.code === 0 && !st.error && st.stdout === '') return { state: 'empty' };
  }
  const abort = begun ? g.call(['revert', '--abort']) : null;
  if (paths.size === 0) throw new WorkspaceError('git-failed', `git revert failed: ${failText(github, r)}`);
  if (abort && abort.code !== 0) throw new WorkspaceError('git-failed', `git revert --abort failed: ${failText(github, abort)}`);
  const files = [...paths].sort();
  const since = g.out(['log', '--format=%H%x09%s', '--end-of-options', `${mergeCommit}..HEAD`, '--', ...files]).split('\n').filter(Boolean).map((l) => {
    const i = l.indexOf('\t');
    return { sha: l.slice(0, i), subject: l.slice(i + 1) };
  });
  return { state: 'conflict', files, since };
}

// -> { pushed: true } | { pushed: false, code: 'push-failed', detail }. Never a force push.
function pushRevert({ exec = defaultRun, github, workDir, branch }) {
  if (typeof branch !== 'string' || !REVERT_BRANCH.test(branch)) throw new WorkspaceError('bad-argument', `${lineOf(null, JSON.stringify(branch))} is not a revert/{N}-{run} branch`);
  const g = caller({ exec, github, cwd: workDir, hooksDir: hooksDirOf(workDir) });
  const r = g.call(['push', '--end-of-options', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], { remote: true, call: 'git push' });
  if (r.code !== 0 || r.error) return { pushed: false, code: 'push-failed', detail: `push of ${branch} failed: ${failText(github, r)}` };
  return { pushed: true };
}

module.exports = {
  WorkspaceError, ENGINE_IDENTITY, hardenedGit, BASE_REF, nextRun, keptRuns, branchName, runOf, create, revertBranchName, revertOnto, pushRevert, assertNoNestedRepo, changedFiles, diffText, fileDiff, stageTree, indexTree, headTree,
  commitAndPush, push, updateFromBase, fetchBase, holdsBase, finishCommit, headAt, hasTree, isTracked, restoreTree, restoreTo, remove, removeCopy, keepBuildStreams, keepEndedWork,
  detachAt, setBaseRef, secondParent, baseCopyAt, REMOTE_TIMEOUT_MS,
};
