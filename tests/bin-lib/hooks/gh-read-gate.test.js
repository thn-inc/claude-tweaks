'use strict';
// gh-read-gate.js (#6727): the PreToolUse hook's closed list of typed `gh` reads. typedReads walks a
// Bash command's segments and returns one { url, api, detail } per read on the list, keyed on the
// repository gh would address from that segment's cwd. The URL is for counting only; every other gh
// command, a write-shaped `gh api` call and an unreadable or mutating graphql query return nothing.
// checkGhReadGate asks the agent once per read and turns the answers into a deny, a notice or nothing;
// its cases here run in-process on a recording agent, sleep and clock (the real entry is
// tests/hooks-gh-read-gate.test.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { typedReads, checkGhReadGate, MAX_HOOK_HOLD_MS, TYPED_READS } = require('../../../plugin/bin/lib/hooks/gh-read-gate');
const { NO_ANSWER, NO_GATE, ASK_BOUND_MS, agentClient } = require('../../../plugin/bin/lib/gh-cache/agent-ask');
const { wireFixture } = require('../../helpers/gh-cache');
const { readText } = require('../../helpers/read-skill');
const { GH_READ_GROUPS } = require('../../../plugin/bin/lib/hooks/git-command');
const { shouldRunFull } = require('../../../plugin/bin/lib/hooks/bash-prefilter');
const { scratchDir } = require('../../helpers/tmp-dir');
const { chmodDenialSkip } = require('../../helpers/root');
const { countCheck, checksCountPath } = require('../../../plugin/bin/lib/hooks/checks-count');
const preToolUse = require('../../../plugin/bin/lib/hooks/pre-tool-use');
const { initRepo, fixtureGit, cleanGitEnv } = require('../../helpers/git-fixtures');
const { startAgentProcess, tempDir: agentTempDir, socketDirReason, WIN32_SOCKET_REACH } = require('../../helpers/agent-socket');

// The env every read is judged under: the runner's minus the git-location variables (an inherited
// GIT_DIR would aim the origin read at another repo) and minus the shell's GH_REPO/GH_HOST, which
// would decide the repository instead of the cwd's origin.
function baseEnv(extra = {}) {
  const env = cleanGitEnv();
  delete env.GH_REPO;
  delete env.GH_HOST;
  return { ...env, ...extra };
}
const ENV = baseEnv();

function repoWithOrigin(prefix, origin) {
  const dir = scratchDir(prefix, { realpath: true });
  initRepo(dir, { env: cleanGitEnv() });
  if (origin) fixtureGit(['-C', dir, 'remote', 'add', 'origin', origin], { env: cleanGitEnv() });
  return dir;
}
const WIDGETS = repoWithOrigin('ct-ghread-widgets-', 'https://github.com/acme/widgets.git');
const GADGETS = repoWithOrigin('ct-ghread-gadgets-', 'https://github.com/acme/gadgets.git');
const BARE = repoWithOrigin('ct-ghread-bare-', null);
// Single-quote a native path in shell text: a win32 path's backslashes would otherwise be eaten by the shell tokenizer.
const cdTo = (p) => `cd '${p}'`;

const B = 'https://api.github.com/repos/acme/widgets';
const reads = (command, opts = {}) => typedReads(command, { cwd: WIDGETS, env: ENV, ...opts });

// One row per command of the list, from a cwd whose origin is acme/widgets, then the cases the
// brief adds: a no-number form, value flags before the number, an explicit repo, --hostname, a cd
// into another repository, and Review Focus 5's placeholder path.
const AC13_ROWS = [
  ['gh issue view 5', `${B}/issues/5`, 'graphql', 'issue view'],
  ['gh issue list', `${B}/issues`, 'graphql', 'issue list'],
  ['gh pr view 5', `${B}/pulls/5`, 'graphql', 'pr view'],
  ['gh pr checks 5', `${B}/pulls/5`, 'graphql', 'pr checks'],
  ['gh pr diff 5', `${B}/pulls/5`, 'graphql', 'pr diff'],
  ['gh pr list', `${B}/pulls`, 'graphql', 'pr list'],
  ['gh run list', `${B}/actions/runs`, 'rest', 'run list'],
  ['gh run view 123', `${B}/actions/runs/123`, 'rest', 'run view'],
  ['gh run watch 123', `${B}/actions/runs/123`, 'rest', 'run watch', true],
  ['gh repo view', B, 'graphql', 'repo view'],
  ['gh repo view other/thing', 'https://api.github.com/repos/other/thing', 'graphql', 'repo view'],
  ['gh label list', `${B}/labels`, 'graphql', 'label list'],
  ['gh release view', `${B}/releases/latest`, 'rest', 'release view'],
  ['gh release view v1.2.0', `${B}/releases/tags/v1.2.0`, 'rest', 'release view'],
  ['gh release list', `${B}/releases`, 'rest', 'release list'],
  ['gh api repos/acme/widgets/issues', `${B}/issues`, 'rest', 'api'],
  ["gh api graphql -f query='query { viewer { login } }'", 'https://api.github.com/graphql', 'graphql', 'api graphql'],
  // A listed command with no number is asked under the URL without it.
  ['gh pr view', `${B}/pulls`, 'graphql', 'pr view'],
  ['gh run view', `${B}/actions/runs`, 'rest', 'run view'],
  ['gh pr view my-branch', `${B}/pulls`, 'graphql', 'pr view'],
  // Value flags before the number, and gh's own `#n` spelling.
  ['gh pr view --json title,body 5', `${B}/pulls/5`, 'graphql', 'pr view'],
  ["gh issue view -q '.title' '#7'", `${B}/issues/7`, 'graphql', 'issue view'],
  ['gh run view -j 99 123 --log', `${B}/actions/runs/123`, 'rest', 'run view'],
  ['gh pr checks -i 10 5 --watch', `${B}/pulls/5`, 'graphql', 'pr checks', true],
  // A watch is `--watch` or `--watch=<a true value>` before `--`, never a flag's value.
  ['gh pr checks 5 --watch=true', `${B}/pulls/5`, 'graphql', 'pr checks', true],
  ['gh pr checks 5 --watch=false', `${B}/pulls/5`, 'graphql', 'pr checks'],
  // gh's flag parser (strconv.ParseBool) reads 1, t, T, TRUE and True as true too; 0 and f are false.
  ['gh pr checks 5 --watch=1', `${B}/pulls/5`, 'graphql', 'pr checks', true],
  ['gh pr checks 5 --watch=t', `${B}/pulls/5`, 'graphql', 'pr checks', true],
  ['gh pr checks 5 --watch=T', `${B}/pulls/5`, 'graphql', 'pr checks', true],
  ['gh pr checks 5 --watch=TRUE', `${B}/pulls/5`, 'graphql', 'pr checks', true],
  ['gh pr checks 5 --watch=True', `${B}/pulls/5`, 'graphql', 'pr checks', true],
  ['gh pr checks 5 --watch=0', `${B}/pulls/5`, 'graphql', 'pr checks'],
  ['gh pr checks 5 --watch=f', `${B}/pulls/5`, 'graphql', 'pr checks'],
  ['gh pr checks 5 -- --watch', `${B}/pulls/5`, 'graphql', 'pr checks'],
  ['gh pr checks 5 -i --watch', `${B}/pulls/5`, 'graphql', 'pr checks'],
  // -R/--repo names the repository, in every spelling pflag reads.
  ['gh pr view 7 -R other/thing', 'https://api.github.com/repos/other/thing/pulls/7', 'graphql', 'pr view'],
  ['gh pr view --repo=other/thing 7', 'https://api.github.com/repos/other/thing/pulls/7', 'graphql', 'pr view'],
  ['gh issue list -Rother/thing', 'https://api.github.com/repos/other/thing/issues', 'graphql', 'issue list'],
  ['gh issue view 3 -R ghe.example.com/o/r', 'https://ghe.example.com/api/v3/repos/o/r/issues/3', 'graphql', 'issue view'],
  // --hostname picks the base; {owner}/{repo} still come from the cwd's origin.
  ['gh api --hostname ghe.example.com repos/{owner}/{repo}/pulls', 'https://ghe.example.com/api/v3/repos/acme/widgets/pulls', 'rest', 'api'],
  // Review Focus 5: placeholders expanded from the repo key, one leading `/` dropped.
  ['gh api /repos/{owner}/{repo}/pulls/5', `${B}/pulls/5`, 'rest', 'api'],
  ['gh api -X GET repos/{owner}/{repo}/issues -q .[0].title', `${B}/issues`, 'rest', 'api'],
  ['gh api --method=get -H "Accept: application/vnd.github+json" repos/{owner}/{repo}', B, 'rest', 'api'],
  // A word-boundary read of `mutation`: a field merely starting with it is a read.
  ["gh api graphql -f query='query { repository(owner:\"o\", name:\"r\") { mutationsCount } }'", 'https://api.github.com/graphql', 'graphql', 'api graphql'],
  // A graphql variable spelled `$x` inside single quotes is literal text, and other fields are variables.
  ["gh api graphql -F n=5 -f query='query($n:Int!){ viewer { login } }'", 'https://api.github.com/graphql', 'graphql', 'api graphql'],
  // Path basename and case of the program, as a case-insensitive filesystem runs `GH`.
  ['/usr/local/bin/gh pr view 5', `${B}/pulls/5`, 'graphql', 'pr view'],
  ['GH.EXE pr view 5', `${B}/pulls/5`, 'graphql', 'pr view'],
  // A stripped prefix and a redirection do not hide the read.
  ['env gh pr view 5 > out.json 2>&1', `${B}/pulls/5`, 'graphql', 'pr view'],
];

for (const [command, url, api, detail, watch] of AC13_ROWS) {
  test(`AC13.1: typedReads returns the expected { url, api, detail } for: ${command}`, () => {
    assert.deepEqual(reads(command), [{ url, api, detail, ...(watch ? { watch: true } : {}) }]);
  });
}

test('AC13.1: after `cd {other-repo} &&` the read is keyed on that repository, not the start cwd', () => {
  // bash 3.2 and 5 run the gh after a successful cd in the cd's directory, so gh reads its origin.
  assert.deepEqual(reads(`${cdTo(GADGETS)} && gh pr view 5`), [{ url: 'https://api.github.com/repos/acme/gadgets/pulls/5', api: 'graphql', detail: 'pr view' }]);
  assert.deepEqual(reads(`${cdTo(GADGETS)}; gh pr view 5`, { cwd: BARE }), [{ url: 'https://api.github.com/repos/acme/gadgets/pulls/5', api: 'graphql', detail: 'pr view' }]);
});

test('AC13.1: a segment the walk visits under two cwds is read in the later one, past the cd', () => {
  // bash 3.2 and 5 (a logging gh stub, stub-only PATH) run each of these gh in gadgets: a brace group's
  // cd persists, and `cd x || true` runs gh where the cd succeeded.
  const gadgets5 = [{ url: 'https://api.github.com/repos/acme/gadgets/pulls/5', api: 'graphql', detail: 'pr view' }];
  assert.deepEqual(reads(`{ ${cdTo(GADGETS)}; }; gh pr view 5`), gadgets5);
  assert.deepEqual(reads(`${cdTo(GADGETS)} || true; gh pr view 5`), gadgets5);
  // A later visit with no read keeps the earlier one: bash 3.2 and 5 run this gh in widgets.
  assert.deepEqual(reads(`${cdTo(path.join(BARE, 'missing'))} || true; gh pr view 5`), [{ url: `${B}/pulls/5`, api: 'graphql', detail: 'pr view' }]);
  // A later visit with no read in a directory that exists drops the earlier read: bash 3.2 and 5 run this gh
  // in bare, which has no origin, so gh reads no repository and nothing is counted.
  assert.deepEqual(reads(`{ ${cdTo(GADGETS)}; }; { ${cdTo(BARE)}; }; gh pr view 5`), []);
  // A subshell's cd is undone: bash 3.2 and 5 run this gh in widgets.
  assert.deepEqual(reads(`(${cdTo(GADGETS)}); gh pr view 5`), [{ url: `${B}/pulls/5`, api: 'graphql', detail: 'pr view' }]);
});

test('AC13.1: a cd into a dangling symlink fails, so the earlier read is kept; a symlink to a directory is followed', { skip: process.platform === 'win32' }, () => {
  const links = scratchDir('ct-ghread-links-', { realpath: true });
  const dangling = path.join(links, 'dangling');
  fs.symlinkSync(path.join(links, 'nowhere'), dangling);
  const toBare = path.join(links, 'to-bare');
  fs.symlinkSync(BARE, toBare);
  // bash 3.2 and 5: `cd dangling || true` fails (No such file or directory), so this gh runs in widgets.
  assert.deepEqual(reads(`${cdTo(dangling)} || true; gh pr view 5`), [{ url: `${B}/pulls/5`, api: 'graphql', detail: 'pr view' }]);
  // bash 3.2 and 5: `{ cd to-bare; }` succeeds into bare, which has no origin, so gh reads no repository.
  assert.deepEqual(reads(`{ ${cdTo(GADGETS)}; }; { ${cdTo(toBare)}; }; gh pr view 5`), []);
});

test('AC13.1: --hostname wins over GH_HOST, and GH_HOST over the repository key\'s host', () => {
  const env = baseEnv({ GH_HOST: 'other.example.com' });
  assert.deepEqual(reads('gh api --hostname ghe.example.com repos/o/r', { env }), [{ url: 'https://ghe.example.com/api/v3/repos/o/r', api: 'rest', detail: 'api' }]);
  assert.deepEqual(reads('gh api repos/o/r', { env }), [{ url: 'https://other.example.com/api/v3/repos/o/r', api: 'rest', detail: 'api' }]);
});

test('AC13.1: a host-qualified -R keeps its own host over GH_HOST; a bare -R takes GH_HOST', () => {
  // repo-resolve.js's resolveRepoTarget (#4794) ranks a typed host-qualified --repo above GH_HOST, as gh does.
  const env = baseEnv({ GH_HOST: 'other.example.com' });
  assert.deepEqual(reads('gh pr view 5 -R ghe.example.com/o/r', { env }), [{ url: 'https://ghe.example.com/api/v3/repos/o/r/pulls/5', api: 'graphql', detail: 'pr view' }]);
  assert.deepEqual(reads('gh pr view 5 -R o/r', { env }), [{ url: 'https://other.example.com/api/v3/repos/o/r/pulls/5', api: 'graphql', detail: 'pr view' }]);
});

test('AC13.1: gh api with an absolute https endpoint uses it as is, and a non-literal endpoint is no read', () => {
  assert.deepEqual(reads('gh api https://api.github.com/user'), [{ url: 'https://api.github.com/user', api: 'rest', detail: 'api' }]);
  // gh's absolute-URL check is case-sensitive: an upper-case scheme is a path under the API root to it.
  assert.deepEqual(reads('gh api HTTPS://api.github.com/user'), [{ url: 'https://api.github.com/HTTPS://api.github.com/user', api: 'rest', detail: 'api' }]);
  assert.deepEqual(reads('gh api "$EP"'), []);
  assert.deepEqual(reads('gh api repos/$O/r'), []);
});

test('AC13.1: GH_REPO, in the env or as the call\'s own literal prefix, names the repository', () => {
  assert.deepEqual(reads('gh issue list', { cwd: BARE, env: baseEnv({ GH_REPO: 'other/thing' }) }), [{ url: 'https://api.github.com/repos/other/thing/issues', api: 'graphql', detail: 'issue list' }]);
  assert.deepEqual(reads('GH_REPO=other/thing gh issue list', { cwd: BARE }), [{ url: 'https://api.github.com/repos/other/thing/issues', api: 'graphql', detail: 'issue list' }]);
  // A prefix value the text cannot show leaves the call alone, since the repository is unknown.
  assert.deepEqual(reads('GH_REPO=$R gh issue list'), []);
});

test('AC13.1: two reads in one command are two entries, in order', () => {
  assert.deepEqual(reads('gh pr view 5 && gh pr checks 5'), [
    { url: `${B}/pulls/5`, api: 'graphql', detail: 'pr view' },
    { url: `${B}/pulls/5`, api: 'graphql', detail: 'pr checks' },
  ]);
});

for (const command of [
  'gh pr merge 5', 'gh issue edit 5 --add-label x', 'gh pr create', 'gh api -X POST repos/o/r/issues',
  'gh api repos/o/r/issues -f title=x', "gh api graphql -f query='mutation { addStar(input: {}) { clientMutationId } }'",
  'gh search issues foo',
  // The other write spellings of a REST call: every body flag, and a method other than GET.
  'gh api repos/o/r/issues -F n=1', 'gh api repos/o/r/issues --field n=1', 'gh api repos/o/r/issues --raw-field=t=x',
  'gh api repos/o/r/issues --input body.json', 'gh api --method=PATCH repos/o/r/issues/1', 'gh api -XDELETE repos/o/r/labels/x',
  // A graphql call whose query is unreadable from the text, or holds `mutation` in any case.
  'gh api graphql -f query="$Q"', 'gh api graphql -F query=@q.graphql', 'gh api graphql --input q.json', 'gh api graphql',
  "gh api graphql -f query='MUTATION { x }'",
  // Not a gh read at all.
  'gh --version', 'gh config list', 'ls', 'echo gh pr view 5', 'gh api',
]) {
  test(`AC13.1: typedReads returns no read for: ${command}`, () => {
    assert.deepEqual(reads(command), []);
  });
}

test('AC13.1: a read in a cwd with no origin and no -R is left alone', () => {
  for (const command of ['gh pr view 5', 'gh issue list', 'gh api repos/{owner}/{repo}/pulls', 'gh run view 1']) {
    assert.deepEqual(reads(command, { cwd: BARE }), [], command);
  }
  // The same read with -R is counted: the repository no longer depends on the cwd.
  assert.deepEqual(reads('gh pr view 5 -R o/r', { cwd: BARE }), [{ url: 'https://api.github.com/repos/o/r/pulls/5', api: 'graphql', detail: 'pr view' }]);
});

test('AC13.1: platform picks the path rules a program word is read with', () => {
  // A quoted native path keeps its backslashes, so only the win32 basename reads it as gh.
  const command = '"C:\\tools\\gh.exe" pr view 5 -R o/r';
  assert.deepEqual(reads(command, { platform: 'win32' }), [{ url: 'https://api.github.com/repos/o/r/pulls/5', api: 'graphql', detail: 'pr view' }]);
  assert.deepEqual(reads(command, { platform: 'linux' }), []);
});

test('typedReads requires an env object', () => {
  assert.throws(() => typedReads('gh pr view 5', { cwd: WIDGETS }), TypeError);
});

test('TYPED_READS details are the closed list, and its groups are exactly GH_READ_GROUPS.groups', () => {
  assert.deepEqual([...new Set(TYPED_READS.map((r) => r.detail))].sort(), [
    'issue list', 'issue view', 'label list', 'pr checks', 'pr diff', 'pr list', 'pr view', 'release list', 'release view',
    'repo view', 'run list', 'run view', 'run watch',
  ]);
  assert.deepEqual([...new Set([...TYPED_READS.map((r) => r.group), 'api'])].sort(), [...GH_READ_GROUPS.groups].sort());
  assert.ok(Object.isFrozen(GH_READ_GROUPS) && Object.isFrozen(GH_READ_GROUPS.groups) && Object.isFrozen(TYPED_READS));
  assert.equal(GH_READ_GROUPS.program, 'gh');
});

test('AC16.3: MAX_HOOK_HOLD_MS equals the value docs/hooks.md records, and the doc holds three hold durations per initiator and the connect results', () => {
  const doc = readText(path.join(__dirname, '..', '..', '..', 'docs', 'hooks.md'));
  const start = doc.indexOf('### Measured: hook holds and socket reach');
  assert.ok(start >= 0, 'docs/hooks.md lost its measurement sub-section');
  const rest = doc.slice(doc.indexOf('\n', start) + 1);
  const next = rest.search(/^#{2,3} /m);
  const section = next === -1 ? rest : rest.slice(0, next);
  const m = /^MAX_HOOK_HOLD_MS = (\d+)$/m.exec(section);
  assert.ok(m, 'the sub-section lost its MAX_HOOK_HOLD_MS line');
  assert.equal(MAX_HOOK_HOLD_MS, Number(m[1]));
  assert.ok([0, 5000, 20000, 60000].includes(MAX_HOOK_HOLD_MS));
  assert.match(section, /^\| Initiator \| 5 s \| 20 s \| 60 s \|$/m);
  for (const initiator of ['Top-level session', 'Task-dispatched subagent', 'Headless `claude -p`']) {
    const row = new RegExp(`^\\| ${initiator.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\|(.*)\\|$`, 'm').exec(section);
    assert.ok(row, `no table row for ${initiator}`);
    const cells = row[1].split('|').map((c) => c.trim());
    assert.equal(cells.length, 3, `${initiator}: ${row[0]}`);
    for (const cell of cells) assert.match(cell, /^(safe|unsafe|killed|timed out)\b/, `${initiator}: ${row[0]}`);
  }
  assert.match(section, /^Connect from the hook process: (reached|refused)\b.*$/m);
  assert.match(section, /^Connect from a sandboxed Bash-tool script: (reached|refused)\b.*$/m);
  // The win32 line holds a result (reached, refused or not measured, the last two with their cause), never the pending marker.
  assert.match(section, WIN32_REACH_LINE);
});

// The AC16.3 win32 line's grammar, checked on its own so a widened pattern cannot start admitting the pending marker.
const WIN32_REACH_LINE = /^Connect from Node on win32: (reached|refused \(.+\)|not measured \(.+\))$/m;
test('AC16.3: the win32 reach line accepts reached, refused (…) and not measured (…), and rejects the pending marker', () => {
  for (const ok of ['reached', 'refused (EPERM connect)', 'not measured (listen failed with EACCES; no connect was tried)']) {
    assert.match(`Connect from Node on win32: ${ok}`, WIN32_REACH_LINE, ok);
  }
  for (const bad of ['measured in Task 9', 'not measured', 'refused', 'pending (measured in Task 9)']) {
    assert.doesNotMatch(`Connect from Node on win32: ${bad}`, WIN32_REACH_LINE, bad);
  }
});

test('a gh pr checks, or a gh run watch off github.com, whose repository -R, --repo or a GH_REPO= prefix names is marked otherRepo; a github.com gh run watch carries waitRepo; the session env\'s GH_REPO marks neither', () => {
  const O = 'https://api.github.com/repos/other/thing';
  for (const [command, url, detail, watch] of [
    ['gh pr checks 5 -R other/thing --watch', `${O}/pulls/5`, 'pr checks', true],
    ['gh pr checks 5 --repo other/thing', `${O}/pulls/5`, 'pr checks'],
    ['gh pr checks 5 --repo=other/thing --watch', `${O}/pulls/5`, 'pr checks', true],
    ['GH_REPO=other/thing gh pr checks 5 --watch', `${O}/pulls/5`, 'pr checks', true],
    ['gh run watch 77 -R ghe.example.com/other/thing', 'https://ghe.example.com/api/v3/repos/other/thing/actions/runs/77', 'run watch', true],
  ]) {
    const api = detail === 'run watch' ? 'rest' : 'graphql';
    assert.deepEqual(reads(command), [{ url, api, detail, ...(watch ? { watch: true } : {}), otherRepo: true }], command);
  }
  // wait-for.js's ci --run takes --repo <owner>/<name>, so a github.com run watch names its repository instead.
  for (const command of ['gh run watch 77 -R other/thing', 'gh run watch 77 --repo=other/thing', 'GH_REPO=other/thing gh run watch 77']) {
    assert.deepEqual(reads(command), [{ url: `${O}/actions/runs/77`, api: 'rest', detail: 'run watch', watch: true, waitRepo: 'other/thing' }], command);
  }
  // Only the reads the wait stands in for are marked.
  assert.deepEqual(reads('gh pr view 5 -R other/thing'), [{ url: 'https://api.github.com/repos/other/thing/pulls/5', api: 'graphql', detail: 'pr view' }]);
  // GH_REPO in the hook env is the session's, which bin/wait-for.js reads too; a prefix repeating it changes nothing.
  const env = baseEnv({ GH_REPO: 'other/thing' });
  for (const command of ['gh pr checks 5 --watch', 'GH_REPO=other/thing gh pr checks 5 --watch']) {
    assert.deepEqual(reads(command, { env }), [{ url: 'https://api.github.com/repos/other/thing/pulls/5', api: 'graphql', detail: 'pr checks', watch: true }], command);
  }
});

// ---- checkGhReadGate ----

const wire = wireFixture();
const SESSION = wire.readAsk.session;
const ISSUE_5 = `${B}/issues/5`;
const PR_6 = `${B}/pulls/6`;
const SLOWED = wire.readAnswerGoAheadSlowed;

// A recording agent that answers each ask from `answers` in turn (a function answer is called).
function fakeAgent(answers) {
  const queue = [...answers];
  const rec = { asks: [], reports: [] };
  rec.client = {
    askSync(ask) {
      rec.asks.push(ask);
      const next = queue.shift();
      return typeof next === 'function' ? next(ask) : next;
    },
    reportDetached(report) { rec.reports.push(report); },
  };
  return rec;
}

// The count file lives in the temp dir the env names: each default ctx gets a fresh one, so no case counts
// toward another's hint and none touches the machine's real temp dir.
const freshTmpEnv = () => { const d = scratchDir('ct-ghread-tmp-', { realpath: true }); return baseEnv({ TMPDIR: d, TEMP: d, TMP: d }); };
const gateCtx = (command, { session = SESSION, env = freshTmpEnv() } = {}) => ({
  input: { tool_name: 'Bash', tool_input: { command }, ...(session === null ? {} : { session_id: session }) },
  cwd: WIDGETS,
  env,
  homeDir: () => WIDGETS,
});

// The deps every case shares: the gate present, a recording sleep and a clock that never moves.
function gateDeps(agent, extra = {}) {
  const sleeps = [];
  return { sleeps, deps: { agent: agent.client, gateAbsent: () => false, sleepSync: (ms) => sleeps.push(ms), now: () => 1000, ...extra } };
}

test('checkGhReadGate asks once per read with origin typed, fresh false, the session and the detail', () => {
  const agent = fakeAgent([wire.readAnswerHub, wire.readAnswerGoAhead]);
  const { sleeps, deps } = gateDeps(agent);
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5 && gh pr view 6'), deps), {});
  assert.deepEqual(agent.asks, [
    { ...wire.readAsk, url: ISSUE_5, api: 'graphql', origin: 'typed', fresh: false, session: SESSION, detail: 'issue view' },
    { ...wire.readAsk, url: PR_6, api: 'graphql', origin: 'typed', fresh: false, session: SESSION, detail: 'pr view' },
  ]);
  assert.deepEqual(sleeps, []);
  assert.deepEqual(agent.reports, []);
});

test('checkGhReadGate: NO_GATE, a hub answer and go_ahead with delayMs 0 run with no output; NO_ANSWER also reports', () => {
  for (const answer of [NO_GATE, wire.readAnswerHub, { ...wire.readAnswerGoAhead, delayMs: 0 }]) {
    const agent = fakeAgent([answer]);
    const { sleeps, deps } = gateDeps(agent);
    assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5'), deps), {}, JSON.stringify(answer));
    assert.deepEqual(sleeps, []);
    assert.deepEqual(agent.reports, []);
  }
  const agent = fakeAgent([NO_ANSWER]);
  const { deps } = gateDeps(agent);
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5'), deps), {});
  assert.deepEqual(agent.reports, [{ ...wire.directReadReport, url: ISSUE_5, api: 'graphql', session: SESSION }]);
});

const LINE = (target, root = '${CLAUDE_PLUGIN_ROOT}') => 'use the wait: node "' + root + '/bin/wait-for.js" ' + target + ' waits for CI without polling GitHub';
test('AC12.1 AC12.2 AC12.3 (in-process): a watch refusal denies watch commands with the composed line; a plain gh pr checks runs', () => {
  for (const [command, target, ask] of [
    ['gh pr checks 5 --watch', 'ci --pr 5', { url: `${B}/pulls/5`, api: 'graphql', detail: 'pr checks' }],
    ['gh pr checks --watch', 'ci --pr <number>', { url: `${B}/pulls`, api: 'graphql', detail: 'pr checks' }],
    ['gh run watch 77', 'ci --run 77', { url: `${B}/actions/runs/77`, api: 'rest', detail: 'run watch' }],
    ['gh run watch', 'ci --run <number>', { url: `${B}/actions/runs`, api: 'rest', detail: 'run watch' }],
  ]) {
    const agent = fakeAgent([wire.readAnswerWatchRefused]);
    const { deps } = gateDeps(agent);
    // The agent's text is not the reason: the hook writes its own line naming the wait.
    assert.deepEqual(checkGhReadGate(gateCtx(command), deps), { deny: LINE(target) }, command);
    assert.deepEqual(agent.asks, [{ ...wire.readAskWatch, ...ask }], command);
  }
  const plain = fakeAgent([wire.readAnswerWatchRefused]);
  assert.deepEqual(checkGhReadGate(gateCtx('gh pr checks 5'), gateDeps(plain).deps), {});
  assert.equal(plain.asks.length, 1);
  assert.equal('watch' in plain.asks[0], false, 'a read that is not a watch sends no watch key');
  const budget = fakeAgent([wire.readAnswerRefused]);
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5'), gateDeps(budget).deps), { deny: wire.readAnswerRefused.text });
});

test('AC12.4 (in-process): another reason, no reason, a shape isAnswer rejects ({ answer: "refused", reason: "watch" } without text) and a throwing askSync let the watch run', () => {
  const noReason = { ...wire.readAnswerWatchRefused };
  delete noReason.reason;
  const answers = [
    { ...wire.readAnswerWatchRefused, reason: 'other' },
    noReason,
    { answer: 'refused', reason: 'watch' },
    () => { throw new Error('transport broke'); },
    NO_GATE,
    NO_ANSWER,
    wire.readAnswerGoAhead,
  ];
  for (const answer of answers) {
    for (const command of ['gh pr checks 5 --watch', 'gh run watch 77']) {
      const agent = fakeAgent([answer]);
      assert.deepEqual(checkGhReadGate(gateCtx(command), gateDeps(agent).deps), {}, `${command}: ${String(answer.answer || answer)}`);
      assert.equal(agent.asks.length, 1);
      assert.equal(agent.asks[0].watch, true);
    }
  }
  // A budget refusal of a watch read still denies with its own text.
  const budget = fakeAgent([wire.readAnswerRefused]);
  assert.deepEqual(checkGhReadGate(gateCtx('gh pr checks 5 --watch'), gateDeps(budget).deps), { deny: wire.readAnswerRefused.text });
});

test('the deny and hint lines fall back to the env\'s CLAUDE_PLUGIN_ROOT when deps.pluginRoot is unset', () => {
  const { deps } = gateDeps(fakeAgent([wire.readAnswerWatchRefused]));
  const env = { ...baseEnv(), CLAUDE_PLUGIN_ROOT: '/p/env' };
  assert.deepEqual(checkGhReadGate(gateCtx('gh pr checks 5 --watch', { env }), deps), { deny: LINE('ci --pr 5', '/p/env') });
  const { env: hint } = hintEnv();
  assert.deepEqual(hintRun({ ...hint, CLAUDE_PLUGIN_ROOT: '/p/env' }, ['gh pr checks 5', 'gh pr checks 5', 'gh pr checks 5']), [{}, {}, { context: LINE('ci --pr 5', '/p/env') }]);
});

test('the deny line uses deps.pluginRoot', () => {
  const { deps } = gateDeps(fakeAgent([wire.readAnswerWatchRefused]), { pluginRoot: '/p/root' });
  assert.deepEqual(checkGhReadGate(gateCtx('gh pr checks 5 --watch'), deps), { deny: LINE('ci --pr 5', '/p/root') });
});

test('a gh pr checks watch of another repository (-R, --repo, a GH_REPO= prefix), or a run watch off github.com, is asked as a plain read and never denied with the wait line', () => {
  for (const command of ['gh pr checks 5 -R other/thing --watch', 'gh pr checks 5 --repo other/thing --watch', 'gh pr checks 7 --watch -R acme/widgets', 'GH_REPO=other/thing gh pr checks 5 --watch', 'gh run watch 5 -R ghe.example.com/acme/widgets']) {
    const agent = fakeAgent([wire.readAnswerWatchRefused]);
    assert.deepEqual(checkGhReadGate(gateCtx(command), gateDeps(agent).deps), {}, command);
    assert.equal(agent.asks.length, 1, command);
    assert.equal('watch' in agent.asks[0], false, command);
  }
});

test('a gh run watch whose repository -R or a GH_REPO= prefix names on github.com is denied with a wait line carrying --repo', () => {
  for (const [command, target] of [
    ['gh run watch 5 -R acme/widgets', 'ci --run 5 --repo acme/widgets'],
    ['GH_REPO=acme/widgets gh run watch 5', 'ci --run 5 --repo acme/widgets'],
    ['gh run watch -R acme/widgets', 'ci --run <number> --repo acme/widgets'],
  ]) {
    const agent = fakeAgent([wire.readAnswerWatchRefused]);
    const res = checkGhReadGate(gateCtx(command, { env: baseEnv() }), gateDeps(agent).deps);
    assert.deepEqual(res, { deny: LINE(target) }, command);
    assert.ok(res.deny.endsWith(`${target} waits for CI without polling GitHub`), command);
    assert.equal(agent.asks.length, 1, command);
    assert.equal(agent.asks[0].watch, true, command);
  }
});

test('AC15.3: an agent whose askSync throws allows the command', () => {
  const { deps } = gateDeps(fakeAgent([() => { throw new Error('transport broke'); }]));
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5'), deps), {});
});

test('AC16.1: delayMs above maxHoldMs holds maxHoldMs and allows with the notice', () => {
  const { sleeps, deps } = gateDeps(fakeAgent([SLOWED]), { maxHoldMs: 50 });
  assert.ok(SLOWED.delayMs > 50);
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5'), deps), { notice: SLOWED.notice });
  assert.deepEqual(sleeps, [50]);
});

test('AC16.2: maxHoldMs 0 allows at once with the notice', () => {
  const { sleeps, deps } = gateDeps(fakeAgent([SLOWED]), { maxHoldMs: 0 });
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5'), deps), { notice: SLOWED.notice });
  assert.deepEqual(sleeps, []);
});

test('the time the asks took counts toward maxHoldMs, and a hold is never negative', () => {
  const clock = (times) => { const q = [...times]; return () => q.shift(); };
  const shortened = gateDeps(fakeAgent([SLOWED]), { maxHoldMs: 50, now: clock([1000, 1030]) });
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5'), shortened.deps), { notice: SLOWED.notice });
  assert.deepEqual(shortened.sleeps, [20]);
  const spent = gateDeps(fakeAgent([SLOWED]), { maxHoldMs: 50, now: clock([1000, 1080]) });
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5'), spent.deps), { notice: SLOWED.notice });
  assert.deepEqual(spent.sleeps, []);
});

// The first ask moves the injected clock to `elapsed`; the second read would be a budget refusal, so a
// deny shows it was asked. A long delay makes the hold fill whatever is left of the ceiling.
function ceilingCase(elapsed) {
  let t = 1000;
  const long = { ...SLOWED, delayMs: 10 * MAX_HOOK_HOLD_MS };
  const agent = fakeAgent([() => { t = 1000 + elapsed; return long; }, wire.readAnswerRefused]);
  const { sleeps, deps } = gateDeps(agent, { maxHoldMs: MAX_HOOK_HOLD_MS, now: () => t });
  return { agent, sleeps, result: checkGhReadGate(gateCtx('gh issue view 5 && gh pr view 6'), deps) };
}

test('a read whose ask could end past the ceiling is not asked; the command runs and the hold fills the rest', () => {
  const elapsed = MAX_HOOK_HOLD_MS - ASK_BOUND_MS + 1;
  const { agent, sleeps, result } = ceilingCase(elapsed);
  assert.equal(agent.asks.length, 1, 'the second read was not asked');
  assert.deepEqual(result, { notice: SLOWED.notice });
  assert.deepEqual(sleeps, [MAX_HOOK_HOLD_MS - elapsed]);
});

test('at exactly maxHoldMs minus one ask\'s bound the next read is still asked', () => {
  const { agent, sleeps, result } = ceilingCase(MAX_HOOK_HOLD_MS - ASK_BOUND_MS);
  assert.equal(agent.asks.length, 2);
  assert.deepEqual(result, { deny: wire.readAnswerRefused.text });
  assert.deepEqual(sleeps, []);
});

test('the clock starts at entry, so the socket check and the list count toward maxHoldMs', () => {
  let t = 1000;
  const viaGateAbsent = gateDeps(fakeAgent([SLOWED]), { maxHoldMs: 50, now: () => t, gateAbsent: () => { t += 30; return false; } });
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5'), viaGateAbsent.deps), { notice: SLOWED.notice });
  assert.deepEqual(viaGateAbsent.sleeps, [20], 'the 30 ms the socket check took came off the hold');
  t = 1000;
  const viaList = gateDeps(fakeAgent([SLOWED]), { maxHoldMs: 50, now: () => t, typedReads: () => { t += 45; return [{ url: ISSUE_5, api: 'graphql', detail: 'issue view' }]; } });
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5'), viaList.deps), { notice: SLOWED.notice });
  assert.deepEqual(viaList.sleeps, [5], 'the 45 ms the list took came off the hold');
});

// The socket path's home comes from the hook context (ctx.homeDir) when the env has no HOME, never from
// os.homedir(). The agent runs in a child process (askSync's spawnSync blocks this one) at {home}/.config/cc;
// this process's own HOME points at an empty dir, so a fallback to os.homedir() finds no socket and allows.
test('with HOME unset, the gate finds the agent under ctx.homeDir', { skip: (process.platform === 'win32' && !WIN32_SOCKET_REACH) || socketDirReason(), timeout: 20000 }, async (t) => {
  const home = agentTempDir();
  const agent = await startAgentProcess({ dir: path.join(home, '.config'), verdict: { ack: true, answer: wire.readAnswerRefused } });
  t.after(async () => { await agent.close(); fs.rmSync(home, { recursive: true, force: true }); });
  const savedHome = process.env.HOME;
  process.env.HOME = scratchDir('ct-ghread-nohome-');
  t.after(() => { if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome; });
  const env = { ...ENV };
  for (const k of ['HOME', 'XDG_CONFIG_HOME', 'CT_GITHUB_GATE']) delete env[k];
  const ctx = { ...gateCtx('gh issue view 5', { env }), homeDir: () => home };
  // The default gateAbsent and agent client, which are what read the home; the list is stubbed.
  const deps = { sleepSync: () => {}, typedReads: () => [{ url: ISSUE_5, api: 'graphql', detail: 'issue view' }] };
  assert.deepEqual(checkGhReadGate(ctx, deps), { deny: wire.readAnswerRefused.text });
});

test('ASK_BOUND_MS and a default client\'s askBoundMs are the askSync child\'s kill bound', () => {
  assert.equal(ASK_BOUND_MS, 2000 + 200 + 5000);
  assert.equal(agentClient({ env: ENV, platform: 'linux' }).askBoundMs, ASK_BOUND_MS);
  assert.equal(agentClient({ env: ENV, platform: 'linux', ackMs: 50, answerMs: 700 }).askBoundMs, 2750);
});

test('Review Focus 1: a refusal on the second read denies; two slowed answers hold once at the larger delay with one notice', () => {
  const refusedSecond = fakeAgent([{ ...SLOWED, delayMs: 30 }, wire.readAnswerRefused]);
  const a = gateDeps(refusedSecond);
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5 && gh pr view 6'), a.deps), { deny: wire.readAnswerRefused.text });
  assert.deepEqual(a.sleeps, []);
  assert.equal(refusedSecond.asks.length, 2);
  const b = gateDeps(fakeAgent([{ ...SLOWED, delayMs: 10 }, { ...SLOWED, delayMs: 40 }]));
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5 && gh pr view 6'), b.deps), { notice: SLOWED.notice });
  assert.deepEqual(b.sleeps, [40]);
});

test('Review Focus 2: with no session_id the hook asks once with session \'\'', () => {
  const agent = fakeAgent([wire.readAnswerHub]);
  const { deps } = gateDeps(agent);
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5', { session: null }), deps), {});
  assert.equal(agent.asks.length, 1);
  assert.equal(agent.asks[0].session, '');
});

// The agent getter records any build of the client.
function watchedDeps(extra) {
  const seen = { agent: 0, typedReads: 0 };
  const deps = {
    sleepSync: () => {},
    typedReads: (...args) => { seen.typedReads += 1; return typedReads(...args); },
    ...extra,
  };
  Object.defineProperty(deps, 'agent', { enumerable: true, get() { seen.agent += 1; return fakeAgent([wire.readAnswerHub]).client; } });
  return { seen, deps };
}

test('A Bash command with no typed read never builds the agent', () => {
  const { seen, deps } = watchedDeps({ gateAbsent: () => false });
  assert.deepEqual(checkGhReadGate(gateCtx('ls -la && gh --version'), deps), {});
  assert.equal(seen.typedReads, 1);
  assert.equal(seen.agent, 0);
});

test('with the gate off or no socket file, typedReads is not called and the agent is not built', () => {
  const off = watchedDeps({});
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5', { env: { ...ENV, CT_GITHUB_GATE: 'off' } }), off.deps), {});
  assert.deepEqual(off.seen, { agent: 0, typedReads: 0 });
  const noSocket = watchedDeps({});
  // tools/run-tests.js sets CT_GITHUB_GATE=off for every file: drop it, so only the missing socket decides.
  const env = { ...ENV, XDG_CONFIG_HOME: scratchDir('ct-ghread-nosock-') };
  delete env.CT_GITHUB_GATE;
  assert.deepEqual(checkGhReadGate(gateCtx('gh issue view 5', { env }), noSocket.deps), {});
  assert.deepEqual(noSocket.seen, { agent: 0, typedReads: 0 });
});

test('a command with no gh word returns {} before the socket check, the list and the agent', () => {
  let absentChecks = 0;
  const gone = watchedDeps({ gateAbsent: () => { absentChecks += 1; return false; } });
  for (const command of ['git status', 'rm -rf build && mkdir out', 'echo hi > notes.txt']) {
    assert.deepEqual(checkGhReadGate(gateCtx(command), gone.deps), {}, command);
  }
  assert.deepEqual(gone.seen, { agent: 0, typedReads: 0 });
  assert.equal(absentChecks, 0);
  // Every spelling the prefilter reads as a gh word still reaches the list.
  const through = watchedDeps({ gateAbsent: () => false });
  for (const command of ['GH issue view 5', '"g"h issue view 5', '/usr/bin/gh.exe issue view 5', 'G=g; ${G}h issue view 5']) {
    checkGhReadGate(gateCtx(command), through.deps);
  }
  assert.equal(through.seen.typedReads, 4);
});

const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });

test('AC14.1: every command AC13.1 returns a read for is reported run by shouldRunFull(\'pre-tool-use\', …)', () => {
  const read = [...AC13_ROWS.map(([c]) => c), `${cdTo(GADGETS)} && gh pr view 5`, 'GH_REPO=other/thing gh issue list', 'gh pr view 5 && gh pr checks 5'];
  for (const command of read) {
    assert.ok(reads(command, { cwd: command.startsWith('GH_REPO=') ? BARE : WIDGETS }).length > 0, `no read for ${command}: fix the list`);
    assert.equal(shouldRunFull('pre-tool-use', bash(command)), true, `prefilter skips ${JSON.stringify(command)} although typedReads reads it`);
  }
});

test('AC14.2: gh --version, gh config list and ls are skip, and the prefilter loads neither gh-read-gate.js nor agent-ask.js for them', () => {
  const prefilter = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'hooks', 'bash-prefilter.js');
  // #6630: a call that starts no test skips only on a declared-words cache hit, so the calls run in
  // WIDGETS under a session whose cache holds that checkout with no declared words.
  const { sessionFilePath, checkoutRoot } = require('../../../plugin/bin/lib/hooks/test-route');
  const { env: cacheEnv } = hintEnv();
  const root = checkoutRoot(WIDGETS);
  const decl = path.join(root, '.claude-tweaks', 'verify-scope.json');
  fs.writeFileSync(sessionFilePath('ac14-skip', cacheEnv), JSON.stringify({ v: 1, routing: 'on', declaredWords: { [root]: { root, decl, mtimeMs: null, size: null, words: [] } } }));
  const script = [
    "const { earlyGate } = require(process.argv[1]);",
    "const out = [];",
    "for (const command of ['gh --version', 'gh config list', 'ls']) {",
    "  const r = earlyGate('pre-tool-use', () => JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: process.argv[2], session_id: 'ac14-skip' }), { env: process.env });",
    "  out.push({ command, skip: r.skip });",
    "}",
    "const loaded = Object.keys(require.cache).map((p) => p.replace(/\\\\/g, '/'));",
    "out.push({ gate: loaded.some((p) => p.endsWith('/lib/hooks/gh-read-gate.js')), ask: loaded.some((p) => p.endsWith('/lib/gh-cache/agent-ask.js')), prefilter: loaded.some((p) => p.endsWith('/lib/hooks/bash-prefilter.js')) });",
    "process.stdout.write(JSON.stringify(out));",
  ].join('\n');
  const r = spawnSync(process.execPath, ['-e', script, prefilter, WIDGETS], { encoding: 'utf8', env: cacheEnv, windowsHide: true, timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.slice(0, 3), [
    { command: 'gh --version', skip: true }, { command: 'gh config list', skip: true }, { command: 'ls', skip: true },
  ]);
  // The probe sees the prefilter itself, so a false "not loaded" cannot come from a blind cache read.
  assert.deepEqual(out[3], { gate: false, ask: false, prefilter: true });
});

// ---- the hint (#6729): the third gh pr checks in a session inside 300 s ----

// A fresh temp dir and env for the count file, and a clock the case advances by hand.
function hintEnv() {
  const dir = scratchDir('ct-ghchecks-', { realpath: true });
  return { dir, env: baseEnv({ TMPDIR: dir, TEMP: dir, TMP: dir }), file: path.join(dir, 'ct-gh-checks-' + SESSION + '.json') };
}
function hintRun(env, commands, extra = {}) {
  let clock = 1000000;
  const agent = fakeAgent(commands.map(() => wire.readAnswerGoAhead));
  return commands.map((command) => {
    const { deps } = gateDeps(agent, { now: () => clock, ...extra });
    clock += 10000;
    return checkGhReadGate(gateCtx(command, { env, ...(extra.session === undefined ? {} : { session: extra.session }) }), deps);
  });
}

test('AC13.1 AC13.2: the third gh pr checks 5 within 300 s runs with the hint line; the first two carry none', () => {
  const { env, file } = hintEnv();
  assert.deepEqual(hintRun(env, ['gh pr checks 5', 'gh pr checks 5', 'gh pr checks 5']), [{}, {}, { context: LINE('ci --pr 5') }]);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))), ['5']);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8'))['5'].length, 3);
  // POSIX only: win32 has no owner-only mode bits to read back.
  if (process.platform !== 'win32') assert.equal((fs.statSync(file).mode & 0o777).toString(8), '600');
});

test('AC13.1: a slowed read keeps its notice as systemMessage text beside the hint context, and a plain read of another command never counts', () => {
  const { env } = hintEnv();
  let clock = 1000000;
  const out = [];
  for (const command of ['gh pr checks 5', 'gh pr checks 5', 'gh issue view 5', 'gh pr checks 5']) {
    const agent = fakeAgent([command === 'gh pr checks 5' ? SLOWED : wire.readAnswerGoAhead]);
    const { deps } = gateDeps(agent, { now: () => clock });
    clock += 10000;
    out.push(checkGhReadGate(gateCtx(command, { env }), deps));
  }
  assert.deepEqual(out[0], { notice: SLOWED.notice });
  assert.deepEqual(out[1], { notice: SLOWED.notice });
  assert.deepEqual(out[2], {});
  assert.deepEqual(out[3], { notice: SLOWED.notice, context: LINE('ci --pr 5') });
});

test('AC13.1 through the hook: the third call returns hookSpecificOutput.additionalContext with the line, and a call the guard normalizer rewrites keeps its updatedInput beside it', { skip: process.platform === 'win32' && 'guard-rewrite spellings are posix' }, () => {
  const { env } = hintEnv();
  const wait = /^use the wait: node ".+\/bin\/wait-for\.js" ci --pr 5 waits for CI without polling GitHub$/;
  // The normalizer rewrites only in a linked worktree: make one off an origin-bearing repo.
  const main = repoWithOrigin('ct-ghread-linkmain-', 'https://github.com/acme/widgets.git');
  const linked = path.join(scratchDir('ct-ghread-linked-', { realpath: true }), 'wt');
  fixtureGit(['-C', main, 'worktree', 'add', '--quiet', '-b', 'hint-wt', linked], { env: cleanGitEnv() });
  const through = (command, runEnv = env) => {
    let clock = 1000000;
    const agent = fakeAgent([1, 2, 3].map(() => wire.readAnswerGoAhead));
    return [1, 2, 3].map(() => {
      const base = gateCtx(command, { env: runEnv });
      const ctx = { ...base, input: { ...base.input, cwd: linked }, cwd: linked };
      const { deps } = gateDeps(agent, { now: () => clock });
      clock += 10000;
      return preToolUse.run(ctx, deps);
    });
  };
  const plain = through('gh pr checks 5');
  assert.equal(plain[0].json, undefined);
  assert.equal(plain[1].json, undefined);
  const hso = plain[2].json.hookSpecificOutput;
  assert.deepEqual(Object.keys(hso).sort(), ['additionalContext', 'hookEventName']);
  assert.equal(hso.hookEventName, 'PreToolUse');
  assert.match(hso.additionalContext, wait);
  assert.equal(hso.permissionDecision, undefined);

  // A second session's calls (a new count file), the command respelled by drop-redundant-cd.
  const rewritten = through(`cd "${linked}" && gh pr checks 5`, hintEnv().env);
  assert.equal(rewritten[0].json.hookSpecificOutput.additionalContext, undefined);
  assert.deepEqual(rewritten[0].json.hookSpecificOutput, { hookEventName: 'PreToolUse', updatedInput: { command: 'gh pr checks 5' } });
  const both = rewritten[2].json.hookSpecificOutput;
  assert.deepEqual(both.updatedInput, { command: 'gh pr checks 5' });
  assert.match(both.additionalContext, wait);
  assert.equal(both.permissionDecision, undefined);
});

test('AC13.1 through the hook: a call test routing rewrites on the third read keeps the hint beside its updatedInput', () => {
  const { env } = hintEnv();
  const wait = /^use the wait: node ".+\/bin\/wait-for\.js" ci --pr 5 waits for CI without polling GitHub$/;
  const routeBash = () => ({ action: 'route', command: 'ROUTED gh pr checks 5' });
  let clock = 1000000;
  const agent = fakeAgent([1, 2, 3].map(() => wire.readAnswerGoAhead));
  const out = [1, 2, 3].map(() => {
    const { deps } = gateDeps(agent, { now: () => clock, testRoute: { routeBash } });
    clock += 10000;
    return preToolUse.run(gateCtx('gh pr checks 5', { env }), deps);
  });
  assert.deepEqual(out[0].json.hookSpecificOutput, { hookEventName: 'PreToolUse', updatedInput: { command: 'ROUTED gh pr checks 5' } });
  const both = out[2].json.hookSpecificOutput;
  assert.deepEqual(both.updatedInput, { command: 'ROUTED gh pr checks 5' });
  assert.match(both.additionalContext, wait);
  assert.equal(both.permissionDecision, undefined);
});

test('AC13.3: a third gh pr checks 6 in the same window carries none', () => {
  const { env } = hintEnv();
  assert.deepEqual(hintRun(env, ['gh pr checks 5', 'gh pr checks 5', 'gh pr checks 6']), [{}, {}, {}]);
});

test('AC13.1: a count 300 s apart stops counting: the third read after a pause starts over', () => {
  const { env } = hintEnv();
  let clock = 1000000;
  const agent = fakeAgent([1, 2, 3, 4].map(() => wire.readAnswerGoAhead));
  const out = [0, 10000, 20000, 400000].map((at) => {
    clock = 1000000 + at;
    const { deps } = gateDeps(agent, { now: () => clock });
    return checkGhReadGate(gateCtx('gh pr checks 5', { env }), deps);
  });
  assert.deepEqual(out, [{}, {}, { context: LINE('ci --pr 5') }, {}]);
});

test('AC13.4: an unwritable count-file dir gives no hint and blocks nothing', chmodDenialSkip('root ignores mode bits'), (t) => {
  const locked = hintEnv();
  fs.chmodSync(locked.dir, 0o500);
  t.after(() => fs.chmodSync(locked.dir, 0o700));
  assert.deepEqual(hintRun(locked.env, ['gh pr checks 5', 'gh pr checks 5', 'gh pr checks 5']), [{}, {}, {}]);
  assert.equal(fs.existsSync(locked.file), false);
});

test('AC13.4: a count file replaced by a symlink gives no hint, blocks nothing and leaves its target alone', { skip: process.platform === 'win32' && 'symlink' }, () => {
  const linked = hintEnv();
  const target = path.join(scratchDir('ct-ghchecks-target-', { realpath: true }), 'other.json');
  fs.writeFileSync(target, 'keep me');
  fs.symlinkSync(target, linked.file);
  assert.deepEqual(hintRun(linked.env, ['gh pr checks 5', 'gh pr checks 5', 'gh pr checks 5']), [{}, {}, {}]);
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep me');
});

test('no session id gives no hint and writes no file; with no gate on the machine the list is not read', () => {
  const { dir, env } = hintEnv();
  const seen = { typedReads: 0 };
  for (const gateAbsent of [() => true, () => false]) {
    const out = hintRun(env, ['gh pr checks 5', 'gh pr checks 5', 'gh pr checks 5'], { session: null, gateAbsent, typedReads: (...a) => { seen.typedReads += 1; return typedReads(...a); } });
    assert.deepEqual(out, [{}, {}, {}]);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  // With the gate present the asks still read the list (3 calls); with it absent nothing does.
  assert.equal(seen.typedReads, 3);
});

test('AC13.1 with no gate on the machine: the third gh pr checks still hints, and another command never reads the list', () => {
  const { env } = hintEnv();
  const seen = { typedReads: 0 };
  const counting = { gateAbsent: () => true, typedReads: (...a) => { seen.typedReads += 1; return typedReads(...a); } };
  assert.deepEqual(hintRun(env, ['gh pr checks 5', 'gh pr checks 5', 'gh pr checks 5'], counting), [{}, {}, { context: LINE('ci --pr 5') }]);
  assert.equal(seen.typedReads, 3);
  assert.deepEqual(hintRun(env, ['gh issue view 5', 'gh pr view 5', 'echo pr; gh --version'], counting), [{}, {}, {}]);
  assert.equal(seen.typedReads, 3);
});

test('one command reading a PR with gh pr checks more than once counts once for it', () => {
  const { env, file } = hintEnv();
  // A merge-gate loop that reads PR 5 twice per call scores 1 a call, so one earlier read does not hint it.
  const out = hintRun(env, ['gh pr checks 5', 'gh pr checks 5 && gh pr checks 5 --json state', 'gh pr checks 5 || gh pr checks 5 && gh pr checks 5']);
  assert.deepEqual(out, [{}, {}, { context: LINE('ci --pr 5') }]);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8'))['5'].length, 3);
  // Two PRs in one command each count once.
  const { env: env2, file: file2 } = hintEnv();
  hintRun(env2, ['gh pr checks 5 && gh pr checks 6 && gh pr checks 5']);
  // hintRun's clock moves 10 s before its first call: nowSec is 1010.
  assert.deepEqual(JSON.parse(fs.readFileSync(file2, 'utf8')), { 5: [1010], 6: [1010] });
});

test('gh pr checks of another repository (-R, --repo, a GH_REPO= prefix) neither counts nor hints', () => {
  for (const command of ['gh pr checks 5 -R other/thing', 'gh pr checks 5 --repo other/thing', 'gh pr checks 5 --repo=other/thing', 'GH_REPO=other/thing gh pr checks 5']) {
    for (const gateAbsent of [() => true, () => false]) {
      const { dir, env } = hintEnv();
      assert.deepEqual(hintRun(env, [command, command, command], { gateAbsent }), [{}, {}, {}], command);
      assert.deepEqual(fs.readdirSync(dir), [], command);
    }
  }
});

test('the hint\'s text test is linear: a long run of pr words with no checks skips the list, and order still decides', () => {
  const { env } = hintEnv();
  const seen = { typedReads: 0 };
  const counting = { gateAbsent: () => true, typedReads: (...a) => { seen.typedReads += 1; return typedReads(...a); } };
  // About 2 s on the spanning regex this replaced; with no gate and no checks word after a pr word, the list is never read.
  assert.deepEqual(hintRun(env, ['echo ' + 'pr '.repeat(40000), 'echo checks; gh pr view 5', 'echo prchecks pr-x'], counting), [{}, {}, {}]);
  assert.equal(seen.typedReads, 0);
  // A checks after the first pr, in any case and past other words, still reads the list (each holds a gh
  // word, which the earlier gh prefilter needs).
  hintRun(env, ['gh --version; echo PR; echo Checks', 'gh --version; echo pr ' + 'pr '.repeat(1000) + 'checks'], counting);
  assert.equal(seen.typedReads, 2);
});

test('a gh pr checks naming no number counts under one shared key and hints with the placeholder', () => {
  const { env, file } = hintEnv();
  assert.deepEqual(hintRun(env, ['gh pr checks', 'gh pr checks', 'gh pr checks']), [{}, {}, { context: LINE('ci --pr <number>') }]);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))), ['_']);
});

// ---- countCheck ----

test('countCheck refuses a file another user owns before emptying it', { skip: typeof process.getuid !== 'function' && 'no uid on this platform' }, (t) => {
  const { countCheck } = require('../../../plugin/bin/lib/hooks/checks-count');
  const { env, file } = hintEnv();
  const before = JSON.stringify({ 5: [999] });
  fs.writeFileSync(file, before, { mode: 0o600 });
  // The read's owner check sees this user; the write's sees another, as a file swapped in between would.
  const uid = process.getuid();
  let calls = 0;
  t.mock.method(process, 'getuid', () => { calls += 1; return calls === 1 ? uid : uid + 1; });
  assert.equal(countCheck(SESSION, '5', { env, nowSec: 1000 }), null);
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'the foreign file is left whole');
});

test('countCheck drops entries older than 300 s and keeps keys apart', () => {
  const { env, file } = hintEnv();
  const at = (key, nowSec) => countCheck(SESSION, key, { env, nowSec });
  assert.equal(at('5', 1000), 1);
  assert.equal(at('5', 1100), 2);
  assert.equal(at('6', 1100), 1);
  // 1000 is 400 s old and goes; 1100 is exactly 300 s old and stays.
  assert.equal(at('5', 1400), 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { 5: [1100, 1400], 6: [1100] });
  // Every key is trimmed, not just the one counted: at 1401 key 5's 1100 and all of key 6 (nothing left) go.
  assert.equal(at('5', 1401), 2);
  assert.equal(at('7', 1401), 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { 5: [1400, 1401], 7: [1401] });
  assert.equal(at('7', 1500), 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { 5: [1400, 1401], 7: [1401, 1500] });
  assert.equal(fs.readFileSync(file, 'utf8').includes('\n'), false);
});

test('countCheck treats unparseable or non-object JSON as empty and rewrites it', () => {
  for (const bytes of ['{not json', '[1,2,3]', '"text"', 'null', '', '{"5":"x"}']) {
    const { env, file } = hintEnv();
    fs.writeFileSync(file, bytes);
    assert.equal(countCheck(SESSION, '5', { env, nowSec: 2000 }), 1, JSON.stringify(bytes));
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { 5: [2000] }, JSON.stringify(bytes));
  }
});

test('countCheck and checksCountPath: an id outside the session pattern, a directory at the path and a missing env give null or throw', () => {
  const { dir, env, file } = hintEnv();
  assert.equal(checksCountPath(SESSION, { env }), file);
  for (const id of ['', '../x', 'a/b', 'a b', null, undefined, 5]) {
    assert.equal(checksCountPath(id, { env }), null, String(id));
    assert.equal(countCheck(id, '5', { env, nowSec: 1 }), null, String(id));
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  fs.mkdirSync(file);
  assert.equal(countCheck(SESSION, '5', { env, nowSec: 1 }), null);
  assert.throws(() => checksCountPath(SESSION, {}), /env/i);
  assert.throws(() => countCheck(SESSION, '5', { nowSec: 1 }), /env/i);
});
