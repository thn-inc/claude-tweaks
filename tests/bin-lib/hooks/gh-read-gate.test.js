'use strict';
// gh-read-gate.js (#6727): the PreToolUse hook's closed list of typed `gh` reads. typedReads walks a
// Bash command's segments and returns one { url, api, detail } per read on the list, keyed on the
// repository gh would address from that segment's cwd. The URL is for counting only; every other gh
// command, a write-shaped `gh api` call and an unreadable or mutating graphql query return nothing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { typedReads, MAX_HOOK_HOLD_MS, TYPED_READS } = require('../../../plugin/bin/lib/hooks/gh-read-gate');
const { GH_READ_GROUPS } = require('../../../plugin/bin/lib/hooks/git-command');
const { shouldRunFull } = require('../../../plugin/bin/lib/hooks/bash-prefilter');
const { scratchDir } = require('../../helpers/tmp-dir');
const { initRepo, fixtureGit, cleanGitEnv } = require('../../helpers/git-fixtures');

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
  ['gh run watch 123', `${B}/actions/runs/123`, 'rest', 'run watch'],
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
  ['gh pr checks -i 10 5 --watch', `${B}/pulls/5`, 'graphql', 'pr checks'],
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

for (const [command, url, api, detail] of AC13_ROWS) {
  test(`AC13.1: typedReads returns the expected { url, api, detail } for: ${command}`, () => {
    assert.deepEqual(reads(command), [{ url, api, detail }]);
  });
}

test('AC13.1: after `cd {other-repo} &&` the read is keyed on that repository, not the start cwd', () => {
  // bash 3.2 and 5 run the gh after a successful cd in the cd's directory, so gh reads its origin.
  assert.deepEqual(reads(`cd ${GADGETS} && gh pr view 5`), [{ url: 'https://api.github.com/repos/acme/gadgets/pulls/5', api: 'graphql', detail: 'pr view' }]);
  assert.deepEqual(reads(`cd ${GADGETS}; gh pr view 5`, { cwd: BARE }), [{ url: 'https://api.github.com/repos/acme/gadgets/pulls/5', api: 'graphql', detail: 'pr view' }]);
});

test('AC13.1: a segment the walk visits under two cwds is read in the later one, past the cd', () => {
  // bash 3.2 and 5 (a logging gh stub, stub-only PATH) run each of these gh in gadgets: a brace group's
  // cd persists, and `cd x || true` runs gh where the cd succeeded.
  const gadgets5 = [{ url: 'https://api.github.com/repos/acme/gadgets/pulls/5', api: 'graphql', detail: 'pr view' }];
  assert.deepEqual(reads(`{ cd ${GADGETS}; }; gh pr view 5`), gadgets5);
  assert.deepEqual(reads(`cd ${GADGETS} || true; gh pr view 5`), gadgets5);
  // A later visit with no read keeps the earlier one: bash 3.2 and 5 run this gh in widgets.
  assert.deepEqual(reads(`cd ${path.join(BARE, 'missing')} || true; gh pr view 5`), [{ url: `${B}/pulls/5`, api: 'graphql', detail: 'pr view' }]);
  // A later visit with no read in a directory that exists drops the earlier read: bash 3.2 and 5 run this gh
  // in bare, which has no origin, so gh reads no repository and nothing is counted.
  assert.deepEqual(reads(`{ cd ${GADGETS}; }; { cd ${BARE}; }; gh pr view 5`), []);
  // A subshell's cd is undone: bash 3.2 and 5 run this gh in widgets.
  assert.deepEqual(reads(`(cd ${GADGETS}); gh pr view 5`), [{ url: `${B}/pulls/5`, api: 'graphql', detail: 'pr view' }]);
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

test('MAX_HOOK_HOLD_MS is the measured value docs/hooks.md records', () => {
  const doc = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'docs', 'hooks.md'), 'utf8');
  const m = /^MAX_HOOK_HOLD_MS = (\d+)$/m.exec(doc);
  assert.ok(m, 'docs/hooks.md lost its MAX_HOOK_HOLD_MS line');
  assert.equal(MAX_HOOK_HOLD_MS, Number(m[1]));
  assert.equal(MAX_HOOK_HOLD_MS, 60000);
});

const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });

test('AC14.1: every command AC13.1 returns a read for is reported run by shouldRunFull(\'pre-tool-use\', …)', () => {
  const read = [...AC13_ROWS.map(([c]) => c), `cd ${GADGETS} && gh pr view 5`, 'GH_REPO=other/thing gh issue list', 'gh pr view 5 && gh pr checks 5'];
  for (const command of read) {
    assert.ok(reads(command, { cwd: command.startsWith('GH_REPO=') ? BARE : WIDGETS }).length > 0, `no read for ${command}: fix the list`);
    assert.equal(shouldRunFull('pre-tool-use', bash(command)), true, `prefilter skips ${JSON.stringify(command)} although typedReads reads it`);
  }
});

test('AC14.2: gh --version, gh config list and ls are skip, and the prefilter loads neither gh-read-gate.js nor agent-ask.js for them', () => {
  const prefilter = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'hooks', 'bash-prefilter.js');
  const script = [
    "const { earlyGate } = require(process.argv[1]);",
    "const out = [];",
    "for (const command of ['gh --version', 'gh config list', 'ls']) {",
    "  const r = earlyGate('pre-tool-use', () => JSON.stringify({ tool_name: 'Bash', tool_input: { command } }));",
    "  out.push({ command, skip: r.skip });",
    "}",
    "const loaded = Object.keys(require.cache).map((p) => p.replace(/\\\\/g, '/'));",
    "out.push({ gate: loaded.some((p) => p.endsWith('/lib/hooks/gh-read-gate.js')), ask: loaded.some((p) => p.endsWith('/lib/gh-cache/agent-ask.js')), prefilter: loaded.some((p) => p.endsWith('/lib/hooks/bash-prefilter.js')) });",
    "process.stdout.write(JSON.stringify(out));",
  ].join('\n');
  const r = spawnSync(process.execPath, ['-e', script, prefilter], { encoding: 'utf8', env: ENV, windowsHide: true, timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.slice(0, 3), [
    { command: 'gh --version', skip: true }, { command: 'gh config list', skip: true }, { command: 'ls', skip: true },
  ]);
  // The probe sees the prefilter itself, so a false "not loaded" cannot come from a blind cache read.
  assert.deepEqual(out[3], { gate: false, ask: false, prefilter: true });
});
