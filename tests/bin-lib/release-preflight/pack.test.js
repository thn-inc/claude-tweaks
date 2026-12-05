'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { gatherReleasePreflight, PROBE_NAMES, isBotAuthor, isReleasePr } = require('../../../plugin/bin/lib/release-preflight/pack.js');
const { identityArgs } = require('../../../plugin/bin/lib/gh-cache/repo-identity');

// The identity read goes through the machine cache keyed by the cwd's origin: switch it off so a
// direct `node --test <file>` never reads or writes ~/.claude-tweaks/gh-cache (as tools/run-tests.js does).
let priorGhCacheDir;
test.before(() => { priorGhCacheDir = process.env.CT_GH_CACHE_DIR; process.env.CT_GH_CACHE_DIR = 'off'; });
test.after(() => {
  if (priorGhCacheDir === undefined) delete process.env.CT_GH_CACHE_DIR;
  else process.env.CT_GH_CACHE_DIR = priorGhCacheDir;
});

const ROOT = '/repo';
const SHA = 'a'.repeat(40);
const LOG = (subjects, bodies = []) => subjects.map((s, i) => `${String(i).repeat(40)}\x1f${s}\x1f${bodies[i] || ''}\x1e\n`).join('');

function fakeDeps(o = {}) {
  const workflowFiles = Object.fromEntries(Object.entries(o.workflows || {}).map(([name, text]) => [path.join(ROOT, '.github/workflows', name), text]));
  const files = { [path.join(ROOT, '.claude-tweaks/policy.yml')]: o.policy === undefined ? 'integration-model: pr-first\n' : o.policy, ...workflowFiles, ...(o.files || {}) };
  const calls = { git: [], gh: [], lsTree: [] };
  return {
    calls,
    deps: {
      git: (args) => {
        const key = args.join(' ');
        calls.git.push(key);
        if (args[0] === 'ls-tree') {
          calls.lsTree.push(args);
          if (o.lsTree === undefined) throw new Error(`unexpected git: ${key}`);
          return o.lsTree;
        }
        if (key === 'rev-parse --show-toplevel') return `${ROOT}\n`;
        if (key === 'symbolic-ref --short refs/remotes/origin/HEAD') {
          if (o.noSymbolicRef) throw new Error('fatal: ref refs/remotes/origin/HEAD is not a symbolic ref');
          return `${o.originHead === undefined ? 'origin/main' : o.originHead}\n`;
        }
        if (key === 'remote show origin') {
          if (o.noRemoteShow) throw new Error('fatal: could not query remote');
          return `* remote origin\n  Fetch URL: git@github.com:o/r.git\n  HEAD branch: ${o.remoteShowHead === undefined ? 'main' : o.remoteShowHead}\n`;
        }
        if (key === 'branch --show-current') {
          if (o.noCurrentBranch) throw new Error('fatal: not a git repository');
          return `${o.currentBranch === undefined ? 'main' : o.currentBranch}\n`;
        }
        if (key.startsWith('rev-parse --verify --quiet refs/remotes/origin/')) { if (o.noOriginRef) throw new Error('fatal: Needed a single revision'); return `${SHA}\n`; }
        if (key.startsWith('rev-parse ')) return `${SHA}\n`;
        if (key.startsWith('tag --merged')) return o.noTag ? '' : (o.mergedTag === undefined ? 'v1.2.0\n' : o.mergedTag);
        // #2954: pr-first reads the all-parents walk (no --first-parent flag);
        // local-merge keeps --first-parent — the mock answers `log` either way.
        // `o.mergeFixture`: a GitHub-default --no-ff PR merge — the
        // first-parent walk sees only the (unconventional) merge subject; the
        // all-parents walk also reaches the branch's own feat: commit via the
        // merge's second parent.
        if (args[0] === 'log') {
          if (o.mergeFixture) {
            return args.includes('--first-parent')
              ? LOG(['Merge pull request #1 from org/feat'])
              : LOG(['Merge pull request #1 from org/feat', 'feat(x): y']);
          }
          return LOG(o.subjects === undefined ? ['feat: a'] : o.subjects, o.bodies);
        }
        if (key === 'tag -l v*') return `${(o.tags === undefined ? ['v1.2.0'] : o.tags).join('\n')}\n`;
        if (key.startsWith('show ')) {
          const spec = args[1];
          const text = (o.show || {})[spec];
          if (text === undefined) {
            const [rev, file] = spec.split(':');
            throw new Error(`fatal: path '${file}' does not exist in '${rev}'`);
          }
          return text;
        }
        throw new Error(`unexpected git: ${key}`);
      },
      execFileAsync: async (cmd, args) => {
        calls.gh.push(`${cmd} ${args.join(' ')}`);
        if (o.ghFail) throw Object.assign(new Error(o.ghFail), { code: o.ghCode });
        const key = args.join(' ');
        if (key.startsWith('pr list')) return JSON.stringify(o.prs || []);
        if (key.startsWith('pr view')) return JSON.stringify({ commits: o.prCommits || [] });
        if (key === identityArgs(null).join(' ')) return JSON.stringify({ nameWithOwner: 'o/r', owner: { login: 'o' }, name: 'r', url: o.repoUrl || 'https://github.com/o/r', defaultBranchRef: { name: 'main' }, isPrivate: false });
        if (/^api repos\/o\/r\/commits\/.*\/check-runs/.test(key)) return JSON.stringify(o.checkRuns || { total_count: 0, check_runs: [] });
        // `gh api … --jq .sha` prints the bare value, not a JSON document.
        if (key.startsWith('api repos/o/r/commits/')) return `${o.headSha || SHA}\n`;
        throw new Error(`unexpected gh: ${key}`);
      },
      readFile: (p) => (p in files ? files[p] : null),
      readdir: (p) => ((o.workflows && p === path.join(ROOT, '.github/workflows')) ? Object.keys(o.workflows) : []),
      now: () => 1000,
      probeTimeoutMs: 2000,
    },
  };
}

test('PROBE_NAMES is the record\'s eight fields in order', () => {
  assert.deepStrictEqual(PROBE_NAMES, ['engine', 'lastTag', 'unreleased', 'proposedVersion', 'releasePr', 'ciTip', 'openReleasePrConflict', 'hook']);
});

test('AC 1 (pr-first): one unreleased feat since v1.2.0 → proposedVersion 1.3.0 minor, unreleased lists the parsed commit, tipRef is origin/main', async () => {
  const { deps } = fakeDeps();
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.engine.value, 'pr-first');
  assert.strictEqual(pack.tipRef, 'origin/main');
  assert.deepStrictEqual(pack.lastTag.value, { tag: 'v1.2.0', version: '1.2.0', tipRef: 'origin/main' });
  assert.strictEqual(pack.unreleased.value.commits.length, 1);
  assert.strictEqual(pack.unreleased.value.commits[0].type, 'feat');
  assert.deepStrictEqual(pack.proposedVersion.value, { version: '1.3.0', part: 'minor', base: '1.2.0', baseSource: 'tag', preMajor: false, bumpMinorPreMajor: true, bumpPatchForMinorPreMajor: false, tipRef: 'origin/main' });
  for (const k of PROBE_NAMES) assert.ok(k in pack && typeof pack[k].ok === 'boolean', k);
});

test('AC 2: zero commits since the tag → unreleased is empty and proposedVersion degrades naming nothing to release', async () => {
  const { deps } = fakeDeps({ subjects: [] });
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.deepStrictEqual(pack.unreleased.value.commits, []);
  assert.strictEqual(pack.proposedVersion.ok, false);
  assert.match(pack.proposedVersion.error, /nothing to release/);
});

test('#2954 (pr-first): a --no-ff GitHub merge carrying one feat: commit on its second parent — proposedVersion follows release-please\'s own all-parents range, not the first-parent spine', async () => {
  const { deps, calls } = fakeDeps({ mergeFixture: true, mergedTag: 'v0.2.0\n', tags: ['v0.2.0'] });
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.engine.value, 'pr-first');
  // Red against the first-parent walk: that range sees only the merge's own
  // unconventional subject, so bumpPart would return 'none' and this would
  // throw "nothing to release" instead.
  assert.strictEqual(pack.proposedVersion.ok, true);
  assert.strictEqual(pack.proposedVersion.value.version, '0.3.0');
  assert.strictEqual(pack.proposedVersion.value.part, 'minor');
  assert.ok(pack.unreleased.value.commits.some((c) => c.type === 'feat' && c.scope === 'x'));
  assert.ok(calls.git.some((c) => c.startsWith('log ') && !c.includes('--first-parent')));
});

test('#2954 (local-merge): the same --no-ff merge fixture keeps the first-parent result — only the merge\'s own unconventional subject is seen, so proposedVersion still degrades to nothing-to-release', async () => {
  const { deps, calls } = fakeDeps({ mergeFixture: true, mergedTag: 'v0.2.0\n', tags: ['v0.2.0'], policy: 'integration-model: local-merge\n' });
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.engine.value, 'local-merge');
  assert.strictEqual(pack.unreleased.value.commits.length, 1);
  assert.strictEqual(pack.unreleased.value.commits[0].unconventional, true);
  assert.strictEqual(pack.proposedVersion.ok, false);
  assert.match(pack.proposedVersion.error, /nothing to release/);
  assert.ok(calls.git.some((c) => c.startsWith('log --first-parent')));
});

test('AC 8 (local-merge): the same fixture yields the same unreleased/proposedVersion shape; releasePr is none, ciTip n/a, hook follows the policy key', async () => {
  const a = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ policy: 'integration-model: local-merge\nrelease-hook: ./publish.sh\n' }).deps });
  assert.strictEqual(a.engine.value, 'local-merge');
  assert.deepStrictEqual(a.proposedVersion.value, { version: '1.3.0', part: 'minor', base: '1.2.0', baseSource: 'tag', preMajor: false, bumpMinorPreMajor: true, bumpPatchForMinorPreMajor: false, tipRef: 'origin/main' });
  assert.strictEqual(a.unreleased.value.commits[0].type, 'feat');
  assert.deepStrictEqual(a.releasePr, { ok: true, value: 'none', durationMs: 0 });
  assert.deepStrictEqual(a.ciTip, { ok: true, value: 'n/a', durationMs: 0 });
  assert.deepStrictEqual(a.openReleasePrConflict.value, false);
  assert.strictEqual(a.hook.value, true);
  const b = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ policy: 'integration-model: local-merge\nrelease-hook: false\n' }).deps });
  assert.strictEqual(b.hook.value, false);
});

test('AC 6: integration-model unset → engine, releasePr and hook all degrade naming engine unresolved; git fields still resolve', async () => {
  const { deps } = fakeDeps({ policy: '' });
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.engine.ok, false);
  assert.match(pack.engine.error, /integration-model unresolved/);
  for (const k of ['releasePr', 'hook', 'ciTip', 'openReleasePrConflict']) { assert.strictEqual(pack[k].ok, false, k); assert.match(pack[k].error, /engine unresolved/, k); }
  assert.strictEqual(pack.lastTag.ok, true);
  const bad = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ policy: 'integration-model: gitlab\n' }).deps });
  assert.strictEqual(bad.engine.ok, false);
});

// #6006: the factory layer reaches the pack through deps.env (no HOME, so no factory file is read).
test('release-preflight: a factory integration-model pin is a configured engine', async () => {
  const factoryEnv = { CLAUDE_TWEAKS_FACTORY_POLICY: 'integration-model: local-merge\n' };
  const pinned = await gatherReleasePreflight({ cwd: ROOT, deps: { ...fakeDeps({ policy: '' }).deps, env: factoryEnv } });
  assert.deepStrictEqual([pinned.engine.ok, pinned.engine.value, pinned.ciTip.value], [true, 'local-merge', 'n/a']);
  // policy.yml still beats the factory pin.
  const repo = await gatherReleasePreflight({ cwd: ROOT, deps: { ...fakeDeps().deps, env: factoryEnv } });
  assert.strictEqual(repo.engine.value, 'pr-first');
  // An invalid factory value is not a configured engine.
  const bad = await gatherReleasePreflight({ cwd: ROOT, deps: { ...fakeDeps({ policy: '' }).deps, env: { CLAUDE_TWEAKS_FACTORY_POLICY: 'integration-model: gitlab\n' } } });
  assert.match(bad.engine.error, /integration-model unresolved/);
});

test('ruling 3: without origin/{branch} the tip is refs/heads/{branch}; integration-branch policy renames it', async () => {
  const { deps, calls } = fakeDeps({ noOriginRef: true, policy: 'integration-model: local-merge\nintegration-branch: develop\n' });
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.branch, 'develop');
  assert.strictEqual(pack.tipRef, 'refs/heads/develop');
  assert.ok(calls.git.some((c) => c === 'rev-parse --verify --quiet refs/remotes/origin/develop'));
});

test('#2422 AC 1: no integration-branch policy key + non-main default branch → resolves via origin/HEAD, never falls back to a literal "main"', async () => {
  const { deps } = fakeDeps({ policy: 'integration-model: local-merge\n', originHead: 'origin/master' });
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.branch, 'master');
  assert.strictEqual(pack.tipRef, 'origin/master');
});

test('#2422: symbolic-ref refs/remotes/origin/HEAD unset locally falls back to `git remote show origin`\'s HEAD branch', async () => {
  const { deps, calls } = fakeDeps({ policy: 'integration-model: local-merge\n', noSymbolicRef: true, remoteShowHead: 'trunk' });
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.branch, 'trunk');
  assert.ok(calls.git.includes('remote show origin'));
});

test('#2422: no `origin` remote at all falls back to the current checked-out branch, never a hardcoded "main" — a repo with no other signal (real-world: acceptance.test.js\'s no-origin fixture)', async () => {
  const { deps, calls } = fakeDeps({ policy: 'integration-model: local-merge\n', noSymbolicRef: true, noRemoteShow: true, currentBranch: 'trunk' });
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.branch, 'trunk');
  assert.ok(calls.git.includes('branch --show-current'));
});

test('#2422: origin-derived resolution wins over the current-branch fallback when both are available (the current branch can be switched underfoot by a concurrent session — integration-branch.md\'s anti-pattern)', async () => {
  const { deps } = fakeDeps({ policy: 'integration-model: local-merge\n', originHead: 'origin/release', currentBranch: 'some-feature-branch' });
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.branch, 'release');
});

test('#2422: no policy key, no origin, and no current branch either degrades every probe (preamble failure) rather than guessing "main"', async () => {
  const { deps } = fakeDeps({ policy: 'integration-model: local-merge\n', noSymbolicRef: true, noRemoteShow: true, noCurrentBranch: true });
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.branch, null);
  assert.match(pack.engine.error, /preamble failed: .*integration branch unresolved/);
});

test('ruling 12: the base is the highest of the v* tags, the manifest at tipRef and the first-parent tag — never a guessed 0.0.0', async () => {
  // No tag anywhere, a bootstrap-seeded manifest at the tip: the manifest is
  // the base, read through `git show {tipRef}:` rather than the worktree.
  const withManifest = fakeDeps({ noTag: true, tags: [], subjects: ['feat: first'], show: { 'origin/main:.release-please-manifest.json': '{\n  ".": "0.1.0"\n}\n' } });
  const a = await gatherReleasePreflight({ cwd: ROOT, deps: withManifest.deps });
  assert.strictEqual(a.lastTag.ok, false);
  assert.match(a.lastTag.error, /no v\* tag reachable from origin\/main/);
  // This fixture resolves pr-first (the default) — #2954: the history walk
  // this depends on omits --first-parent under that engine.
  assert.ok(withManifest.calls.git.some((c) => c.startsWith('log ') && c.endsWith(' origin/main')));
  assert.deepStrictEqual(a.proposedVersion.value, { version: '0.2.0', part: 'minor', base: '0.1.0', baseSource: 'manifest', preMajor: true, bumpMinorPreMajor: true, bumpPatchForMinorPreMajor: false, tipRef: 'origin/main' });
  // A manifest ahead of every tag wins over the tag.
  const ahead = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ tags: ['v1.2.0'], show: { 'origin/main:.release-please-manifest.json': '{ ".": "1.5.0" }' } }).deps });
  assert.deepStrictEqual(ahead.proposedVersion.value, { version: '1.6.0', part: 'minor', base: '1.5.0', baseSource: 'manifest', preMajor: false, bumpMinorPreMajor: true, bumpPatchForMinorPreMajor: false, tipRef: 'origin/main' });
  // A higher tag that is NOT on the first-parent chain (describe never sees it)
  // still raises the base above the reachable one.
  const offChain = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ tags: ['v1.2.0', 'v2.0.0', 'vnope'] }).deps });
  assert.deepStrictEqual(offChain.proposedVersion.value, { version: '2.1.0', part: 'minor', base: '2.0.0', baseSource: 'tag', preMajor: false, bumpMinorPreMajor: true, bumpPatchForMinorPreMajor: false, tipRef: 'origin/main' });
  // Nothing resolves a base: degrade, never offer 0.0.1.
  const bare = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ noTag: true, tags: [], subjects: ['fix: x'] }).deps });
  assert.strictEqual(bare.proposedVersion.ok, false);
  assert.match(bare.proposedVersion.error, /no version base resolvable \(no v\* tag, no manifest at origin\/main\)/);
  // A manifest that is not valid JSON carries no version — it does not take the probe down.
  const broken = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ noTag: true, tags: [], subjects: ['fix: x'], show: { 'origin/main:.release-please-manifest.json': '{ not json' } }).deps });
  assert.match(broken.proposedVersion.error, /no version base resolvable/);
});

test('unreleased commits carry the breaking-change note alongside the flag', async () => {
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ subjects: ['feat!: drop the old flag'] }).deps });
  assert.strictEqual(pack.unreleased.value.commits[0].breaking, true);
  assert.strictEqual(pack.unreleased.value.commits[0].breakingNote, 'drop the old flag');
  const plain = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps().deps });
  assert.strictEqual(plain.unreleased.value.commits[0].breakingNote, null);
});

test('ruling 12: a release-please-config.json at tipRef routes the manifest read through release-local/manifest.js', async () => {
  const show = {
    'origin/main:release-please-config.json': '{ "packages": { ".": { "release-type": "node" } } }',
    'origin/main:package.json': '{\n  "name": "x",\n  "version": "3.4.0"\n}\n',
  };
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ tags: ['v1.2.0'], show }).deps });
  assert.deepStrictEqual(pack.proposedVersion.value, { version: '3.5.0', part: 'minor', base: '3.4.0', baseSource: 'manifest', preMajor: false, bumpMinorPreMajor: true, bumpPatchForMinorPreMajor: false, tipRef: 'origin/main' });
});

test('#3470: the tip root listing is read with -z, so a ruby *.gemspec glob target resolves from NUL-delimited names', async () => {
  const show = {
    'origin/main:release-please-config.json': '{ "packages": { ".": { "release-type": "ruby" } } }',
    'origin/main:Foo.gemspec': 'Gem::Specification.new do |spec|\n  spec.version = "1.5.0"\nend\n',
  };
  const { deps, calls } = fakeDeps({ tags: ['v1.2.0'], show, lsTree: 'Foo.gemspec\0README.md\0' });
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.deepStrictEqual(calls.lsTree[0], ['ls-tree', '--name-only', '-z', '--end-of-options', 'origin/main']);
  // The gemspec's 1.5.0 outranks tag 1.2.0 only if the glob resolved to Foo.gemspec.
  assert.deepStrictEqual(pack.proposedVersion.value, { version: '1.6.0', part: 'minor', base: '1.5.0', baseSource: 'manifest', preMajor: false, bumpMinorPreMajor: true, bumpPatchForMinorPreMajor: false, tipRef: 'origin/main' });
});

test('#2327 AC 2: a 0.x base with a breaking commit reports part: minor, preMajor: true (bump-minor-pre-major defaults true)', async () => {
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ noTag: true, tags: ['v0.4.2'], subjects: ['feat!: drop the old flag'] }).deps });
  assert.deepStrictEqual(pack.proposedVersion.value, { version: '0.5.0', part: 'minor', base: '0.4.2', baseSource: 'tag', preMajor: true, bumpMinorPreMajor: true, bumpPatchForMinorPreMajor: false, tipRef: 'origin/main' });
});

test('#2327: bump-minor-pre-major: false in release-please-config.json at tipRef overrides the default — a 0.x breaking commit stays major', async () => {
  const show = { 'origin/main:release-please-config.json': '{ "packages": { ".": { "release-type": "node", "bump-minor-pre-major": false } } }' };
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ noTag: true, tags: ['v0.4.2'], subjects: ['feat!: drop the old flag'], show }).deps });
  assert.deepStrictEqual(pack.proposedVersion.value, { version: '1.0.0', part: 'major', base: '0.4.2', baseSource: 'tag', preMajor: true, bumpMinorPreMajor: false, bumpPatchForMinorPreMajor: false, tipRef: 'origin/main' });
});

test('the pre-major flags the bump was computed from are reported on the pack: the config values when set, the resolved defaults when unset', async () => {
  const show = { 'origin/main:release-please-config.json': '{ "packages": { ".": { "release-type": "node", "bump-minor-pre-major": false, "bump-patch-for-minor-pre-major": true } } }' };
  const set = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ noTag: true, tags: ['v0.4.2'], subjects: ['feat: x'], show }).deps });
  assert.deepStrictEqual(set.proposedVersion.value, { version: '0.4.3', part: 'patch', base: '0.4.2', baseSource: 'tag', preMajor: true, bumpMinorPreMajor: false, bumpPatchForMinorPreMajor: true, tipRef: 'origin/main' });
  const unset = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ noTag: true, tags: ['v0.4.2'], subjects: ['feat: x'] }).deps });
  assert.deepStrictEqual(unset.proposedVersion.value, { version: '0.5.0', part: 'minor', base: '0.4.2', baseSource: 'tag', preMajor: true, bumpMinorPreMajor: true, bumpPatchForMinorPreMajor: false, tipRef: 'origin/main' });
});

const hookOf = async (workflows) => (await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ workflows }).deps })).hook.value;

test('hook (pr-first): the `on:` trigger decides, not any release: line — block, flow and scalar forms (ruling 10)', async () => {
  // A job NAMED release, beside the word "published" in a run step: the two
  // whole-file regexes this replaced called that a release hook.
  assert.strictEqual(await hookOf({ 'ci.yml': 'on: [push]\njobs:\n  release:\n    steps:\n      - run: echo published\n' }), false);
  assert.strictEqual(await hookOf({ 'publish.yml': 'on:\n  release:\n    types: [published]\njobs: {}\n' }), true);
  assert.strictEqual(await hookOf({ 'publish.yml': 'on: { release: { types: [published] } }\njobs: {}\n' }), true);
  assert.strictEqual(await hookOf({ 'publish.yml': 'on: release\njobs: {}\n' }), true);
  assert.strictEqual(await hookOf({ 'publish.yml': 'on: [push, release]\njobs: {}\n' }), true);
  // a quoted key (YAML 1.1 boolean dodge) is the same trigger
  assert.strictEqual(await hookOf({ 'publish.yml': '"on":\n  release:\n    types: [published]\njobs: {}\n' }), true);
  assert.strictEqual(await hookOf({ 'publish.yml': "'on': release\njobs: {}\n" }), true);
  assert.strictEqual(await hookOf({ 'publish.yml': 'on:\n  release:\n    types: [created]\njobs: {}\n' }), false);
  assert.strictEqual(await hookOf({ 'ci.yml': 'on: [push]\n' }), false);
  assert.strictEqual(await hookOf({ 'ci.yml': 'on: [push]\n', 'publish.yml': 'on:\n  release:\n    types: [published]\n' }), true);
  assert.strictEqual((await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps().deps })).hook.value, false);
});

test('hook (pr-first): CRLF workflows are scanned like LF ones — a Windows checkout of mirror-marketplace.yml is a release hook (#3040)', async () => {
  // Byte-shape of this repo's own .github/workflows/mirror-marketplace.yml on a
  // core.autocrlf checkout: `on:\r` never matched ON_LINE_RE's `(.*)$`.
  const mirror = 'name: mirror-marketplace\n\non:\n  release:\n    types: [published]\n\npermissions:\n  contents: write\n\njobs:\n  mirror:\n    runs-on: ubuntu-latest\n'.replace(/\n/g, '\r\n');
  assert.strictEqual(await hookOf({ 'mirror-marketplace.yml': mirror }), true);
  assert.strictEqual(await hookOf({ 'publish.yml': 'on: release\r\njobs: {}\r\n' }), true);
  assert.strictEqual(await hookOf({ 'publish.yml': 'on:\r\n  release:\r\n    types:\r\n      - published\r\n' }), true);
  assert.strictEqual(await hookOf({ 'publish.yml': 'on:\r\n  release:\r\n    types: [created]\r\njobs: {}\r\n' }), false);
});

test('hook (pr-first): an inline comment directly on `on:` or `release:` does not hide the block below it (#3040)', async () => {
  // ON_LINE_RE's `[ \t]*` eats the gap before `#`, so the captured value is `# trigger` —
  // stripComment must strip a comment that starts the value, not only one after whitespace.
  const commentedOn = 'on:  # trigger\n  release:\n    types: [published]\n';
  assert.strictEqual(await hookOf({ 'publish.yml': commentedOn }), true);
  assert.strictEqual(await hookOf({ 'publish.yml': commentedOn.replace(/\n/g, '\r\n') }), true);
  assert.strictEqual(await hookOf({ 'publish.yml': 'on:\n  release:  # note\n    types: [published]\n' }), true);
  assert.strictEqual(await hookOf({ 'ci.yml': 'on: [push]  # ci only\n' }), false);
});

test("engine honours the run's pinned config.yml over policy.yml (ruling 13)", async () => {
  const runDir = path.join(ROOT, '.claude-tweaks/pipelines/2026-09-12T000000-release');
  const { deps } = fakeDeps({ files: { [path.join(runDir, 'config.yml')]: 'integration-model: local-merge\n' } });
  const pack = await gatherReleasePreflight({ cwd: ROOT, root: ROOT, runDir, deps });
  assert.strictEqual(pack.engine.ok, true);
  assert.strictEqual(pack.engine.value, 'local-merge');
  assert.strictEqual(pack.ciTip.value, 'n/a');
  // Without the run dir the same fixture resolves policy.yml's own value.
  const unpinned = await gatherReleasePreflight({ cwd: ROOT, root: ROOT, deps: fakeDeps().deps });
  assert.strictEqual(unpinned.engine.value, 'pr-first');
});

test('a caller-supplied root is used as-is — the pack never spawns its own rev-parse --show-toplevel', async () => {
  const { deps, calls } = fakeDeps();
  const pack = await gatherReleasePreflight({ cwd: ROOT, root: ROOT, deps });
  assert.strictEqual(pack.engine.value, 'pr-first');
  assert.deepStrictEqual(calls.git.filter((c) => c === 'rev-parse --show-toplevel'), []);
});

test('--only limits the probes gathered; the rest are absent from the pack', async () => {
  const pack = await gatherReleasePreflight({ cwd: ROOT, only: ['engine', 'lastTag'], deps: fakeDeps().deps });
  assert.deepStrictEqual(Object.keys(pack).filter((k) => PROBE_NAMES.includes(k)), ['engine', 'lastTag']);
});

test('a probe that throws degrades only itself (a git failure in tag --merged leaves engine ok)', async () => {
  const { deps } = fakeDeps();
  deps.git = ((orig) => (args) => { if (args[0] === 'tag' && args[1] === '--merged') throw new Error('fatal: not a git repository'); return orig(args); })(deps.git);
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.lastTag.ok, false);
  assert.match(pack.lastTag.error, /not a git repository/);
  assert.strictEqual(pack.engine.ok, true);
});

test('isBotAuthor / isReleasePr helpers', () => {
  assert.strictEqual(isBotAuthor({ login: 'github-actions', name: 'github-actions[bot]', email: '41898282+github-actions[bot]@users.noreply.github.com' }), true);
  assert.strictEqual(isBotAuthor({ login: 'release-please[bot]', name: '', email: '' }), true);
  assert.strictEqual(isBotAuthor({ login: 'thomas', name: 'Thomas', email: 't@x' }), false);
  assert.strictEqual(isReleasePr({ headRefName: 'release-please--branches--main', title: 'x' }, 'main'), true);
  assert.strictEqual(isReleasePr({ headRefName: 'release-please--branches--main--components--web', title: 'x' }, 'main'), true);
  // #3931: the title never selects, and another target branch's release PR is not this one.
  assert.strictEqual(isReleasePr({ headRefName: 'feature', title: 'chore(main): release 1.3.0' }, 'main'), false);
  assert.strictEqual(isReleasePr({ headRefName: 'release-please--branches--develop', title: 'x' }, 'main'), false);
  assert.strictEqual(isReleasePr({ headRefName: 'release-please--branches--main-next', title: 'x' }, 'main'), false);
  assert.strictEqual(isReleasePr({ headRefName: 'feature', title: 'chore: release notes' }, 'main'), false);
});

const DEVELOP = { policy: 'integration-model: pr-first\nintegration-branch: develop\n' };
const HUMAN = { number: 12, state: 'OPEN', mergeable: 'MERGEABLE', headRefName: 'feature/x', title: 'chore: release 1.4.0 review follow-ups' };
const RP = { number: 10, state: 'OPEN', mergeable: 'MERGEABLE', headRefName: 'release-please--branches--develop', title: 'chore(develop): release 1.4.0' };

test('#3931: a newer human PR with a release title never outranks release-please\'s own PR', async () => {
  const both = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ ...DEVELOP, prs: [HUMAN, RP] }).deps });
  assert.strictEqual(both.releasePr.value.number, 10);
});

test('#3931: a title-only match alone is never the release PR — the probe degrades naming it', async () => {
  const alone = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ ...DEVELOP, prs: [HUMAN] }).deps });
  assert.strictEqual(alone.releasePr.ok, false);
  assert.match(alone.releasePr.error, /release PR not identified: #12 has a release title but head feature\/x/);
});

test('#3931: two open PRs on release-please--branches--{branch} heads are inconclusive', async () => {
  const two = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ ...DEVELOP, prs: [{ ...RP, number: 11, headRefName: 'release-please--branches--develop--components--web' }, RP] }).deps });
  assert.strictEqual(two.releasePr.ok, false);
  assert.match(two.releasePr.error, /release PR search inconclusive: 2 open PRs .*#11, #10/);
});

test('#3931: ciTip\'s gh api calls carry an Enterprise origin\'s host; an exported GH_HOST wins', async () => {
  const ghe = fakeDeps({ repoUrl: 'https://ghe.example.com/o/r' });
  ghe.deps.env = {};
  const a = await gatherReleasePreflight({ cwd: ROOT, deps: ghe.deps });
  assert.strictEqual(a.ciTip.ok, true, a.ciTip.error);
  const api = ghe.calls.gh.filter((c) => c.startsWith('gh api '));
  assert.strictEqual(api.length, 2, api.join(' | '));
  for (const c of api) assert.ok(c.endsWith(' --hostname ghe.example.com'), c);
  const pinned = fakeDeps({ repoUrl: 'https://ghe.example.com/o/r' });
  pinned.deps.env = { GH_HOST: 'other.example.com' };
  await gatherReleasePreflight({ cwd: ROOT, deps: pinned.deps });
  assert.ok(!pinned.calls.gh.some((c) => c.includes('--hostname')), pinned.calls.gh.join(' | '));
  const dotcom = fakeDeps();
  dotcom.deps.env = {};
  await gatherReleasePreflight({ cwd: ROOT, deps: dotcom.deps });
  assert.ok(!dotcom.calls.gh.some((c) => c.includes('--hostname')), dotcom.calls.gh.join(' | '));
});

test('releasePr (pr-first): the open release-please PR, or none', async () => {
  const withPr = fakeDeps({ prs: [{ number: 7, state: 'OPEN', mergeable: 'MERGEABLE', headRefName: 'feature', title: 'x' }, { number: 9, state: 'OPEN', mergeable: 'CONFLICTING', headRefName: 'release-please--branches--main', title: 'chore(main): release 1.3.0' }] });
  const a = await gatherReleasePreflight({ cwd: ROOT, deps: withPr.deps });
  assert.deepStrictEqual(a.releasePr.value, { number: 9, state: 'OPEN', mergeable: 'CONFLICTING', headRefName: 'release-please--branches--main', title: 'chore(main): release 1.3.0' });
  assert.ok(withPr.calls.gh.some((c) => c.startsWith('gh pr list --state open')));
  const none = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ prs: [] }).deps });
  assert.strictEqual(none.releasePr.value, 'none');
  assert.strictEqual(none.openReleasePrConflict.value, false);
});

test('releasePr: a full page with no match is inconclusive, never "none"', async () => {
  const page = (n) => Array.from({ length: n }, (unused, i) => ({ number: i + 1, state: 'OPEN', mergeable: 'MERGEABLE', headRefName: `feature-${i}`, title: 'x' }));
  const full = fakeDeps({ prs: page(200) });
  const overflowed = await gatherReleasePreflight({ cwd: ROOT, deps: full.deps });
  assert.strictEqual(overflowed.releasePr.ok, false);
  assert.match(overflowed.releasePr.error, /release PR search inconclusive: more than 200 open PRs/);
  assert.match(overflowed.openReleasePrConflict.error, /^releasePr unresolved: release PR search inconclusive/);
  assert.ok(full.calls.gh.some((c) => c.includes('--limit 200')), full.calls.gh.join(' | '));
  // A match inside a full page is a match — the limit only makes a MISS unsafe.
  const matched = page(200);
  matched[7] = { number: 8, state: 'OPEN', mergeable: 'MERGEABLE', headRefName: 'release-please--branches--main', title: 'chore(main): release 1.3.0' };
  const found = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ prs: matched }).deps });
  assert.strictEqual(found.releasePr.value.number, 8);
});

test('AC 7: openReleasePrConflict is true when the newest PR commit has a human author, false when every author is a bot', async () => {
  const pr = [{ number: 9, state: 'OPEN', mergeable: 'MERGEABLE', headRefName: 'release-please--branches--main', title: 'chore(main): release 1.3.0' }];
  const bot = { login: 'github-actions', name: 'github-actions[bot]', email: '41898282+github-actions[bot]@users.noreply.github.com' };
  const human = { login: 'thomas', name: 'Thomas', email: 't@x' };
  const clean = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ prs: pr, prCommits: [{ oid: 'a', authors: [bot] }] }).deps });
  assert.strictEqual(clean.openReleasePrConflict.value, false);
  const edited = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ prs: pr, prCommits: [{ oid: 'a', authors: [bot] }, { oid: 'b', authors: [human] }] }).deps });
  assert.strictEqual(edited.openReleasePrConflict.value, true);
  // A human commit the bot later built on top of is still a human edit — the
  // last commit alone never decides it.
  const buried = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ prs: pr, prCommits: [{ oid: 'a', authors: [bot] }, { oid: 'b', authors: [human] }, { oid: 'c', authors: [bot] }] }).deps });
  assert.strictEqual(buried.openReleasePrConflict.value, true);
  // Authorship GitHub did not return is unknown, never "a human edited it".
  const unknown = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ prs: pr, prCommits: [{ oid: 'a', authors: [bot] }, { oid: 'b', authors: [] }] }).deps });
  assert.strictEqual(unknown.openReleasePrConflict.ok, false);
  assert.match(unknown.openReleasePrConflict.error, /release PR commit authorship unavailable/);
});

test('a dependency that fails is named in the dependent field\'s error, never reported as the dependent\'s own failure', async () => {
  const down = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ ghFail: 'spawn gh ENOENT', ghCode: 'ENOENT' }).deps });
  assert.match(down.openReleasePrConflict.error, /^releasePr unresolved: .*spawn gh ENOENT/);
  const { deps } = fakeDeps();
  deps.git = ((orig) => (args) => { if (args[0] === 'tag' && args[1] === '--merged') throw new Error('fatal: not a git repository'); return orig(args); })(deps.git);
  const broken = await gatherReleasePreflight({ cwd: ROOT, deps });
  for (const k of ['lastTag', 'unreleased', 'proposedVersion']) assert.match(broken[k].error, /^history unresolved: .*not a git repository/, k);
});

test('ciTip (pr-first): a cancelled, action_required or stale tip run is pending, never failure (#3467 family rule)', async () => {
  const runs = { total_count: 4, check_runs: [{ status: 'completed', conclusion: 'success', head_sha: SHA }, { status: 'completed', conclusion: 'cancelled' }, { status: 'completed', conclusion: 'action_required' }, { status: 'completed', conclusion: 'stale' }] };
  const r = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ checkRuns: runs }).deps });
  assert.equal(r.ciTip.value.state, 'pending');
  assert.deepEqual([r.ciTip.value.success, r.ciTip.value.failure, r.ciTip.value.pending], [1, 0, 3]);
  const red = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ checkRuns: { total_count: 2, check_runs: [{ status: 'completed', conclusion: 'cancelled', head_sha: SHA }, { status: 'completed', conclusion: 'failure' }] } }).deps });
  assert.equal(red.ciTip.value.state, 'failure', 'a failing run still reads failure');
});

test('ciTip (pr-first): the branch is asked by name, paginated, with local/remote skew recorded (ruling 11); AC 3: a gh failure degrades ciTip and releasePr alone', async () => {
  const runs = { total_count: 3, check_runs: [{ status: 'completed', conclusion: 'success', head_sha: SHA }, { status: 'completed', conclusion: 'failure' }, { status: 'in_progress', conclusion: null }] };
  const fresh = fakeDeps({ checkRuns: runs });
  const ok = await gatherReleasePreflight({ cwd: ROOT, deps: fresh.deps });
  assert.deepStrictEqual(ok.ciTip.value, { ref: 'main', headSha: SHA, localSha: SHA, tipBehind: false, state: 'failure', total: 3, success: 1, failure: 1, pending: 1, truncated: false });
  // per_page in the query string, never as `-f`: an -f/-F parameter makes gh
  // api POST, and this endpoint 404s on a POST.
  assert.ok(fresh.calls.gh.includes('gh api repos/o/r/commits/main/check-runs?per_page=100'), fresh.calls.gh.join(' | '));
  assert.ok(!fresh.calls.gh.some((c) => c.includes(' -f ') || c.includes(' -F ')), fresh.calls.gh.join(' | '));
  // The pack never fetches, so the local origin/main ref can trail the branch's
  // real tip at GitHub — that skew is recorded, not silently absorbed.
  const behind = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ checkRuns: { total_count: 1, check_runs: [{ status: 'completed', conclusion: 'success', head_sha: 'b'.repeat(40) }] } }).deps });
  assert.strictEqual(behind.ciTip.value.headSha, 'b'.repeat(40));
  assert.strictEqual(behind.ciTip.value.localSha, SHA);
  assert.strictEqual(behind.ciTip.value.tipBehind, true);
  // 150 runs on the commit, 100 on the page: the counts describe the page only.
  const many = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ checkRuns: { total_count: 150, check_runs: Array.from({ length: 100 }, () => ({ status: 'completed', conclusion: 'success', head_sha: SHA })) } }).deps });
  assert.strictEqual(many.ciTip.value.truncated, true);
  assert.strictEqual(many.ciTip.value.total, 150);
  assert.strictEqual(many.ciTip.value.success, 100);
  // No runs at all: the head sha comes from the commit itself.
  const none = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ headSha: 'c'.repeat(40) }).deps });
  assert.strictEqual(none.ciTip.value.state, 'none');
  assert.strictEqual(none.ciTip.value.headSha, 'c'.repeat(40));
  const down = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ ghFail: 'spawn gh ENOENT', ghCode: 'ENOENT' }).deps });
  assert.strictEqual(down.ciTip.ok, false);
  assert.strictEqual(down.releasePr.ok, false);
  assert.strictEqual(down.openReleasePrConflict.ok, false);
  assert.strictEqual(down.engine.ok, true);
  assert.strictEqual(down.proposedVersion.ok, true);
  assert.strictEqual(down.hook.ok, true);
});

test('ruling 13: a failing preamble degrades every probe and the pack is still produced', async () => {
  const { deps } = fakeDeps();
  deps.readFile = (p) => { if (p === path.join(ROOT, '.claude-tweaks/policy.yml')) throw Object.assign(new Error(`EISDIR: illegal operation on a directory, read '${p}'`), { code: 'EISDIR' }); return null; };
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.branch, null);
  assert.strictEqual(pack.tipRef, null);
  for (const k of PROBE_NAMES) {
    assert.strictEqual(pack[k].ok, false, k);
    assert.match(pack[k].error, /preamble failed: .*EISDIR/, k);
  }
});

test('a hung probe is bounded by the timeout and degrades itself only', async () => {
  const { deps } = fakeDeps();
  deps.execFileAsync = () => new Promise(() => {});
  deps.probeTimeoutMs = 20;
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.releasePr.ok, false);
  assert.match(pack.releasePr.error, /timeout after 20ms/);
  assert.strictEqual(pack.lastTag.ok, true);
});

test('AC7.1: the unreleased probe returns fixes and refs for each commit — [10, 12] and [11] for a bundle with #11 kept open', async () => {
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ subjects: ['fix: bundle (#10)', 'chore: plain'], bodies: ['Release-Note: A.\n\nFixes #10\nRefs #11\nFixes #12', ''] }).deps });
  const [bundle] = pack.unreleased.value.commits;
  assert.deepStrictEqual([bundle.fixes, bundle.refs], [[10, 12], [11]]);
});

test('AC7.2: the unreleased probe returns two empty lists for a commit with neither line', async () => {
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps: fakeDeps({ subjects: ['fix: bundle (#10)', 'chore: plain'], bodies: ['Fixes #10', ''] }).deps });
  const plain = pack.unreleased.value.commits[1];
  assert.deepStrictEqual([plain.fixes, plain.refs], [[], []]);
});

// default exec bounds (#5050): each runner's spawn is recorded by command, in order. The async runner is
// started inside exercise (so it sees the stubs) and awaited after the probe returns.
const PACK_MOD = require.resolve('../../../plugin/bin/lib/release-preflight/pack.js');
const execBounds = async (cmd, env) => {
  const { captureExecTimeouts } = require('../../helpers/gh-timeout-probe');
  const pending = [];
  const seen = captureExecTimeouts({
    env,
    modulePaths: [PACK_MOD],
    exercise: (setEnv) => {
      setEnv();
      const deps = require(PACK_MOD).defaultDeps(process.cwd());
      if (cmd === 'git') deps.git(['--version']);
      else pending.push(deps.execFileAsync(cmd, ['--version']));
    },
  });
  await Promise.all(pending);
  return seen;
};

test('default exec bounds (#5050): the sync git runner follows CLAUDE_TWEAKS_GIT_TIMEOUT_MS above the floor', async () => {
  const seen = await execBounds('git', { CLAUDE_TWEAKS_GIT_TIMEOUT_MS: '90000' });
  assert.strictEqual(seen.git[0], 90000);
  assert.deepStrictEqual(seen.node, []);
});

test('default exec bounds (#5050): the sync git runner keeps the 30000 default when the env is unset', async () => {
  const seen = await execBounds('git', { CLAUDE_TWEAKS_GIT_TIMEOUT_MS: undefined });
  assert.strictEqual(seen.git[0], 30000);
});

test('default exec bounds (#5050): the async gh runner follows CLAUDE_TWEAKS_GH_TIMEOUT_MS above the floor', async () => {
  const seen = await execBounds('gh', { CLAUDE_TWEAKS_GH_TIMEOUT_MS: '45000' });
  assert.strictEqual(seen.gh[0], 45000);
  assert.deepStrictEqual(seen.node, []);
});

test('default exec bounds (#5050): the async gh runner keeps the 30000 default when the env is unset or below the floor', async () => {
  const unset = await execBounds('gh', { CLAUDE_TWEAKS_GH_TIMEOUT_MS: undefined });
  assert.strictEqual(unset.gh[0], 30000, 'unset');
  const low = await execBounds('gh', { CLAUDE_TWEAKS_GH_TIMEOUT_MS: '10000' });
  assert.strictEqual(low.gh[0], 30000, '10000');
});

test('ciTip (pr-first): the repository is read with the cached-identity argv, whose slug and url the api calls use', async () => {
  const { deps, calls } = fakeDeps();
  const pack = await gatherReleasePreflight({ cwd: ROOT, deps });
  assert.strictEqual(pack.ciTip.ok, true, pack.ciTip.error);
  assert.deepStrictEqual(calls.gh.filter((c) => c.startsWith('gh repo view')), [`gh ${identityArgs(null).join(' ')}`]);
  assert.ok(calls.gh.some((c) => c.startsWith('gh api repos/o/r/commits/')), calls.gh.join(' | '));
});
