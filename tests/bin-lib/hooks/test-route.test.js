// tests/bin-lib/hooks/test-route.test.js — #6630: the test-route decision. A typed, declared test
// command is routed to `ct-test-run -- <command>`; a runner the declaration does not name is noticed;
// every doubt leaves the call as typed, with the reason the hook logs. `decide` is pure over the
// payload and its injected answers, so each case runs in-process against a fixture checkout.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const {
  decide, sessionFilePath, readSession, writeSession, holdsRule, checkoutRoot,
  PERMISSION_MODES, RULE, REASONS, TRIGGER_WORDS, STEPS,
} = require('../../../plugin/bin/lib/hooks/test-route');

// The verify declaration every fixture starts from; each case adds or replaces `testRuns`.
const BASE = { checks: { tests: { unit: 'npm test' } }, rules: [{ match: '**', suites: ['unit'], static: true }] };
const DECL = {
  ...BASE,
  testRuns:{ commands: [{ run: 'npm test' }], files: ['tests/**/*.test.js'], ignore: ['npx vitest --version'] },
};

// A checkout with a `.git` directory, a `sub/` folder and (unless `decl` is null) a verify declaration
// holding `decl` (an object, or a string written as is), plus a temp folder and a home folder for env.
// `name` is the checkout folder's name.
function fixture(decl = DECL, name = 'repo') {
  const base = scratchDir('ct-test-route-', { realpath: true });
  const root = path.join(base, name);
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, 'sub'));
  fs.mkdirSync(path.join(root, '.claude-tweaks'));
  if (decl !== null) {
    fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), typeof decl === 'string' ? decl : JSON.stringify(decl));
  }
  const tmp = path.join(base, 'tmp');
  const home = path.join(base, 'home');
  fs.mkdirSync(tmp);
  fs.mkdirSync(home);
  return { base, root, tmp, home, env: { TMPDIR: tmp, TEMP: tmp, HOME: home } };
}

function payload(fx, command, mode = 'default') {
  return { tool_name: 'Bash', tool_input: { command, description: 'd', timeout: 5000 }, cwd: fx.root, session_id: 's1', permission_mode: mode };
}

function run(fx, command, { mode = 'default', session = null, deps = {}, p } = {}) {
  return decide(p || payload(fx, command, mode), { env: fx.env, homeDir: () => fx.home, session, ...deps });
}

function writeSettings(dir, allow, key = 'allow') {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ permissions: { [key]: allow } }));
}

function hasKeyDeep(value, key) {
  if (value === null || typeof value !== 'object') return false;
  return Object.keys(value).some((k) => k === key || hasKeyDeep(value[k], key));
}

test('AC1.1: npm test tests/a.test.js routes to ct-test-run -- npm test tests/a.test.js', () => {
  const fx = fixture();
  const r = run(fx, 'npm test tests/a.test.js');
  assert.equal(r.action, 'route');
  assert.equal(r.command, 'ct-test-run -- npm test tests/a.test.js');
  assert.equal(r.spelling, 'npm test');
  assert.equal(hasKeyDeep(r, 'permissionDecision'), false);
});

test('AC2.1: cd sub && npm test x; echo done routes only the test command', () => {
  const fx = fixture();
  const r = run(fx, 'cd sub && npm test x; echo done');
  assert.equal(r.action, 'route');
  assert.equal(r.command, 'cd sub && ct-test-run -- npm test x; echo done');
});

const ROUTED = [
  ['npm test tests/a.test.js', 'ct-test-run -- npm test tests/a.test.js'],
  ['cd sub && npm test x; echo done', 'cd sub && ct-test-run -- npm test x; echo done'],
  ['for f in a b; do npm test $f; done', 'for f in a b; do ct-test-run -- npm test $f; done'],
  ['(npm test a)', '(ct-test-run -- npm test a)'],
  ['CI=1 npm test -- a', 'CI=1 ct-test-run -- npm test -- a'],
  ['if npm test; then echo ok; fi', 'if ct-test-run -- npm test; then echo ok; fi'],
  ['git commit -qm "a b" <<EOF\nnpm test\nEOF\nnpm test b', 'git commit -qm "a b" <<EOF\nnpm test\nEOF\nct-test-run -- npm test b'],
  // A substitution is part of its word for the walk, so a program word inside one is not counted.
  ['npm test $(ls tests); echo $(npm --version)', 'ct-test-run -- npm test $(ls tests); echo $(npm --version)'],
];

test('AC2.2: a declared command in a for body and in a subshell is routed in place', () => {
  const fx = fixture();
  for (const [typed, routed] of ROUTED.slice(2)) {
    const r = run(fx, typed);
    assert.equal(r.action, 'route', typed);
    assert.equal(r.command, routed, typed);
  }
});

test('a declared command the placement cannot prove is left with rewrite-unverified', () => {
  const fx = fixture();
  // A substituted program word, a quoted one, a body the walk reads as commands but the placement
  // skips (a shell's heredoc), and a backtick the placement does not follow.
  // The last row passes the placement's count (one `npm` at a command position for the lexer, one
  // segment with program `npm` for the walk) but at different places: only the re-walk catches it.
  const rows = ['X=npm; $X test', '"npm" test', 'bash <<EOF\nnpm test\nEOF', 'echo `date`; npm test', 'X=npm; $X test a; (( 1 | npm ))'];
  for (const typed of rows) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, 'rewrite-unverified', typed);
    assert.equal(r.spelling, 'npm test', typed);
  }
});

test('AC3.1: CT_TEST_RUN_DIRECT=1 npm test is a bypass', () => {
  const fx = fixture();
  const r = run(fx, 'CT_TEST_RUN_DIRECT=1 npm test');
  assert.equal(r.action, 'bypass');
  assert.equal(r.reason, 'bypass');
  assert.equal(r.spelling, 'npm test');
});

test('a bypass assignment on a later segment is no bypass, and its line is left whole', () => {
  const fx = fixture();
  for (const typed of ['cd sub && CT_TEST_RUN_DIRECT=1 npm test a', 'npm test a; CT_TEST_RUN_DIRECT=1 npm test b']) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, 'rewrite-unverified', typed);
    assert.equal(r.spelling, 'npm test', typed);
  }
});

test('AC6.1: auto mode with no rule leaves the call and reports no-permission-rule', () => {
  const fx = fixture();
  for (const mode of ['auto', 'dontAsk']) {
    const r = run(fx, 'npm test', { mode });
    assert.equal(r.action, 'leave', mode);
    assert.equal(r.reason, 'no-permission-rule', mode);
    assert.equal(r.spelling, 'npm test', mode);
  }
});

test('AC6.2: the rule in any one of the three files routes in auto mode', () => {
  const repo = fixture();
  writeSettings(path.join(repo.root, '.claude'), [RULE]);
  assert.equal(run(repo, 'npm test', { mode: 'auto' }).action, 'route');

  const local = fixture();
  fs.mkdirSync(path.join(local.root, '.claude'));
  fs.writeFileSync(path.join(local.root, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { allow: [RULE] } }));
  assert.equal(run(local, 'npm test', { mode: 'auto' }).action, 'route');

  const user = fixture();
  writeSettings(path.join(user.home, '.claude'), ['Bash(ls:*)', RULE]);
  assert.equal(run(user, 'npm test', { mode: 'auto' }).action, 'route');
});

test('AC6.3: default mode routes with and without the rule', () => {
  const fx = fixture();
  for (const mode of ['default', 'acceptEdits', 'plan', 'bypassPermissions']) {
    assert.equal(run(fx, 'npm test', { mode }).action, 'route', mode);
  }
  writeSettings(path.join(fx.root, '.claude'), [RULE]);
  assert.equal(run(fx, 'npm test', { mode: 'default' }).action, 'route');
});

test('unknown or absent permission_mode leaves the call with unknown-mode', () => {
  const fx = fixture();
  for (const mode of [undefined, 'yolo', 'constructor']) {
    const p = payload(fx, 'npm test', mode);
    if (mode === undefined) delete p.permission_mode;
    const r = run(fx, 'npm test', { p });
    assert.equal(r.action, 'leave', String(mode));
    assert.equal(r.reason, 'unknown-mode', String(mode));
  }
});

test('AC7.1: npx vitest run is noticed with its spelling', () => {
  const fx = fixture();
  const r = run(fx, 'npx vitest run');
  assert.equal(r.action, 'leave');
  assert.equal(r.reason, 'not-declared');
  assert.equal(r.spelling, 'npx vitest run');
});

test('the runner notice reads each front and its spelling', () => {
  const fx = fixture();
  const cases = [
    ['vitest run a.test.js', 'vitest run'],
    ['jest', 'jest'],
    ['pytest -q', 'pytest'],
    ['node --test a.test.js', 'node --test'],
    ['cargo test', 'cargo test'],
    ['go test ./...', 'go test'],
    ['npm exec vitest', 'npm exec vitest'],
    ['npm run test:unit', 'npm run test:unit'],
    ['pnpm --filter web exec vitest run', 'pnpm --filter web exec vitest run'],
    ['pnpm test', 'pnpm test'],
    ['yarn test:e2e', 'yarn test:e2e'],
    ['bunx jest --watch', 'bunx jest'],
  ];
  for (const [typed, spelling] of cases) {
    const r = run(fx, typed);
    assert.equal(r.reason, 'not-declared', typed);
    assert.equal(r.spelling, spelling, typed);
  }
  for (const typed of ['npm run build', 'node a.js', 'go build', 'yarn install', 'npm install vitest']) {
    assert.equal(run(fx, typed).reason, undefined, typed);
  }
});

test('AC7.2: a spelling matching an ignore entry logs nothing', () => {
  const fx = fixture();
  const r = run(fx, 'npx vitest --version');
  assert.equal(r.action, 'leave');
  assert.equal(r.reason, undefined);
});

test('AC7.3: testRuns false logs nothing', () => {
  const fx = fixture({ ...BASE, testRuns: false });
  for (const typed of ['npx vitest run', 'npm test']) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, undefined, typed);
  }
});

test('no verify declaration logs nothing', () => {
  const fx = fixture(null);
  for (const typed of ['npx vitest run', 'npm test', 'npm test "unterminated']) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, undefined, typed);
  }
});

test('AC8.1: a verify declaration with no testRuns key notices a runner and never routes', () => {
  const fx = fixture(BASE);
  for (const [typed, spelling] of [['npm test', 'npm test'], ['node --test a.test.js', 'node --test']]) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, 'not-declared', typed);
    assert.equal(r.spelling, spelling, typed);
  }
});

test('AC10.1: a line the scanner cannot read to its end is left and reported unread-line', () => {
  const fx = fixture();
  const long = 'npm test ' + 'a'.repeat(65537 - 'npm test '.length);
  assert.equal(long.length, 65537);
  for (const typed of ['npm test "unterminated', long, 'npm test \\', 'cat <<EOF\nnpm test']) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed.slice(0, 40));
    assert.equal(r.reason, 'unread-line', typed.slice(0, 40));
    assert.equal(r.spelling, typed.slice(0, 80), typed.slice(0, 40));
  }
  // Test word or not: any unread line in a checkout whose declaration was read is logged.
  const commit = run(fx, 'git commit -m "unterminated');
  assert.equal(commit.reason, 'unread-line');
  assert.equal(commit.spelling, 'git commit -m "unterminated');
  assert.equal(run(fixture(BASE), 'git commit -m "unterminated').reason, 'unread-line');
  // testRuns: false (step 2 stops) logs nothing.
  const declined = run(fixture({ ...BASE, testRuns: false }), 'git commit -m "unterminated');
  assert.equal(declined.action, 'leave');
  assert.equal(declined.reason, undefined);
});

test('AC14.1: the exact allow string counts in each file', () => {
  const fx = fixture();
  const opts = { env: fx.env, homeDir: () => fx.home };
  assert.equal(holdsRule(fx.root, opts), false);
  writeSettings(path.join(fx.root, '.claude'), [RULE]);
  assert.equal(holdsRule(fx.root, opts), true);

  const local = fixture();
  fs.mkdirSync(path.join(local.root, '.claude'));
  fs.writeFileSync(path.join(local.root, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { allow: [RULE] } }));
  assert.equal(holdsRule(local.root, { env: local.env, homeDir: () => local.home }), true);

  const user = fixture();
  writeSettings(path.join(user.home, '.claude'), [RULE]);
  assert.equal(holdsRule(user.root, { env: user.env, homeDir: () => user.home }), true);
});

test('AC14.2: Bash(ct-test-run *), Bash(*) and the string under deny do not count', () => {
  const fx = fixture();
  const opts = { env: fx.env, homeDir: () => fx.home };
  for (const allow of [['Bash(ct-test-run *)'], ['Bash(*)'], ['Bash'], 'Bash(ct-test-run:*)']) {
    writeSettings(path.join(fx.root, '.claude'), allow);
    assert.equal(holdsRule(fx.root, opts), false, JSON.stringify(allow));
  }
  writeSettings(path.join(fx.root, '.claude'), [RULE], 'deny');
  assert.equal(holdsRule(fx.root, opts), false);
  fs.writeFileSync(path.join(fx.root, '.claude', 'settings.json'), `{"permissions":{"allow":["${RULE}"]`);
  assert.equal(holdsRule(fx.root, opts), false, 'malformed JSON holds no rule');
});

test('AC14.3: CLAUDE_CONFIG_DIR moves the user file', () => {
  const fx = fixture();
  const config = path.join(fx.base, 'config');
  writeSettings(config, [RULE]);
  assert.equal(holdsRule(fx.root, { env: fx.env, homeDir: () => fx.home }), false);
  assert.equal(holdsRule(fx.root, { env: { ...fx.env, CLAUDE_CONFIG_DIR: config }, homeDir: () => fx.home }), true);
  // With the variable set, the home folder's file is not read.
  writeSettings(path.join(fx.home, '.claude'), [RULE]);
  const elsewhere = path.join(fx.base, 'empty-config');
  assert.equal(holdsRule(fx.root, { env: { ...fx.env, CLAUDE_CONFIG_DIR: elsewhere }, homeDir: () => fx.home }), false);
});

test('routing off leaves a declared call with routing-off', () => {
  const fx = fixture();
  const r = run(fx, 'npm test', { session: { routing: 'off' } });
  assert.equal(r.action, 'leave');
  assert.equal(r.reason, 'routing-off');
  assert.equal(r.spelling, 'npm test');
});

test('an invalid declaration leaves a runner call with invalid-declaration', () => {
  for (const decl of ['{ not json', { ...BASE, testRuns: { commands: [], files: ['tests/**/*.test.js'] } }]) {
    const fx = fixture(decl);
    for (const typed of ['npm test', 'npx vitest run']) {
      const r = run(fx, typed);
      assert.equal(r.action, 'leave', typed);
      assert.equal(r.reason, 'invalid-declaration', typed);
    }
    const ls = run(fx, 'ls -la');
    assert.equal(ls.action, 'leave');
    assert.equal(ls.reason, undefined);
  }
});

test('non-literal cd leaves the call with checkout-unknown', () => {
  const fx = fixture();
  const shapes = [
    'cd "$D" && npm test',
    'cd $(pwd) && npm test',
    'cd - && npm test',
    'cd && npm test',
    'cd ~/x && npm test',
    'cd su* && npm test',
    'pushd sub && npm test',
    'cd nope && npm test',
  ];
  for (const typed of shapes) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, 'checkout-unknown', typed);
    assert.equal(r.spelling, 'npm test', typed);
  }
});

test('a glob cd target that also exists as a literal folder leaves the call with checkout-unknown', () => {
  const fx = fixture();
  // bash 3.2, bash 5 and zsh each enter `w` for `cd [w]` when both `w` and `[w]` exist, while the walk
  // resolves the literal `[w]`; here `w` is another checkout, so only the glob check stops a wrong route.
  fs.mkdirSync(path.join(fx.root, '[w]'));
  fs.mkdirSync(path.join(fx.root, 'w', '.git'), { recursive: true });
  const r = run(fx, 'cd [w] && npm test');
  assert.equal(r.action, 'leave');
  assert.equal(r.reason, 'checkout-unknown');
});

test('a glob character in the checkout\'s own path is a folder name, not a glob', () => {
  const fx = fixture(DECL, 'repo[x]');
  assert.equal(run(fx, 'npm test').command, 'ct-test-run -- npm test');
  assert.equal(run(fx, 'cd sub && npm test').action, 'route');
  // A cd back up out of a folder adds nothing a shell could expand.
  const up = run({ ...fx, root: path.join(fx.root, 'sub') }, 'cd .. && npm test');
  assert.equal(up.action, 'route');
  // What a cd spells is still read for a glob.
  fs.mkdirSync(path.join(fx.root, '[w]'));
  fs.mkdirSync(path.join(fx.root, 'w', '.git'), { recursive: true });
  assert.equal(run(fx, 'cd [w] && npm test').reason, 'checkout-unknown');
  // A quoted glob character is literal text in bash: the cd is read as written.
  assert.equal(run(fx, 'cd "[w]" && npm test').action, 'route');
});

test('a cd that spells the checkout\'s own glob-bearing path again is read as a glob', () => {
  const fx = fixture(DECL, 'repo[x]');
  // A sibling checkout `repox` is what bash's glob `repo[x]` matches: bash 3.2 and bash 5 each enter
  // <base>/repox/sub for `cd <base>/repo[x]/sub` and `cd ../repo[x]/sub` (checked in a scratch script).
  fs.mkdirSync(path.join(fx.base, 'repox', '.git'), { recursive: true });
  fs.mkdirSync(path.join(fx.base, 'repox', 'sub'));
  for (const typed of [`cd ${path.join(fx.root, 'sub')} && npm test`, 'cd ../repo[x]/sub && npm test']) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, 'checkout-unknown', typed);
  }
});

test('a cd target that is a file, not a folder, leaves the call with checkout-unknown', () => {
  const fx = fixture();
  // The cd fails and the next command runs where the shell was; the file sits in another checkout.
  fs.mkdirSync(path.join(fx.root, 'w', '.git'), { recursive: true });
  fs.writeFileSync(path.join(fx.root, 'w', 'f'), 'x');
  const r = run(fx, 'cd w/f; npm test');
  assert.equal(r.action, 'leave');
  assert.equal(r.reason, 'checkout-unknown');
});

test('a line past the walk\'s cwd cap leaves the call with checkout-unknown', () => {
  const fx = fixture();
  // Five brace groups, each with its own relative cd, leave 2^5 cwds: past CWD_SET_CAP (16) the walk
  // collapses to its start, a stand-in this module never routes from.
  const r = run(fx, '{ cd a1; }; { cd a2; }; { cd a3; }; { cd a4; }; { cd a5; }; npm test');
  assert.equal(r.action, 'leave');
  assert.equal(r.reason, 'checkout-unknown');
});

test('a segment visited under cwds in two checkouts leaves the call with checkout-unknown', () => {
  const fx = fixture();
  const other = fixture();
  const r = run(fx, `cd ${JSON.stringify(other.root)} || true; npm test`);
  assert.equal(r.reason, 'checkout-unknown');
  // A cd into another declaring checkout routes there, and the result names that checkout.
  const routed = run(fx, `cd ${JSON.stringify(path.join(other.root, 'sub'))} && npm test`);
  assert.equal(routed.action, 'route');
  assert.equal(routed.worktree, fs.realpathSync.native(other.root));
});

test('a declared command behind a prefix word is never routed', () => {
  const fx = fixture();
  for (const typed of ['time npm test', 'env CI=1 npm test', 'nice npm test', '! npm test', '/usr/bin/env npm test']) {
    assert.notEqual(run(fx, typed).action, 'route', typed);
  }
});

test('argument words are untouched', () => {
  const fx = fixture();
  for (const typed of ['git commit -m "fix npm test"', 'grep -rn "npm test" docs/', 'echo npm test']) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, undefined, typed);
  }
});

test('idempotent: a routed line is left as typed', () => {
  const fx = fixture();
  for (const [, routed] of ROUTED) {
    const r = run(fx, routed);
    assert.equal(r.action, 'leave', routed);
    assert.equal(r.reason, undefined, routed);
  }
});

test('a ct-whole-suite line is left alone (step 4 is release two)', () => {
  const fx = fixture();
  const r = run(fx, 'ct-whole-suite -- npm test');
  assert.equal(r.action, 'leave');
  assert.equal(r.reason, undefined);
});

test('decide reads no process.env', () => {
  const fx = fixture();
  assert.throws(() => decide(payload(fx, 'npm test'), { homeDir: () => fx.home, session: null }), TypeError);
  assert.throws(() => decide(payload(fx, 'npm test')), TypeError);
});

test('a call that is not a Bash command is left with nothing to log', () => {
  const fx = fixture();
  assert.deepEqual(decide({ tool_name: 'Write', tool_input: { file_path: 'x' }, cwd: fx.root }, { env: fx.env, session: null }), { action: 'leave' });
  assert.deepEqual(decide({ tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: 'relative' }, { env: fx.env, session: null }), { action: 'leave' });
});

test('the session file lives under envTmpdir and off is sticky', () => {
  const fx = fixture();
  assert.equal(sessionFilePath('s1', fx.env), path.join(fx.env.TMPDIR, 'claude-tweaks-test-route-s1.json'));
  assert.equal(sessionFilePath('', fx.env), null);
  assert.equal(sessionFilePath('  ', fx.env), null);
  assert.equal(sessionFilePath('../x', fx.env), null);
  assert.throws(() => sessionFilePath('s1'), TypeError);
  assert.equal(readSession('s1', fx.env), null);
  assert.equal(writeSession('s1', fx.env, { v: 1, routing: 'on' }), true);
  assert.equal(writeSession('s1', fx.env, { routing: 'off', reason: 'denied' }), true);
  assert.equal(writeSession('s1', fx.env, { routing: 'on' }), true);
  assert.deepEqual(readSession('s1', fx.env), { v: 1, routing: 'off', reason: 'denied' });
  fs.writeFileSync(sessionFilePath('s2', fx.env), 'not json');
  assert.equal(readSession('s2', fx.env), null);
  assert.equal(writeSession('', fx.env, { routing: 'on' }), false);
  assert.equal(writeSession('s3', { TMPDIR: path.join(fx.base, 'missing'), TEMP: path.join(fx.base, 'missing') }, { routing: 'on' }), false);
});

test('declared returns the cache entry', () => {
  const fx = fixture();
  const real = fs.realpathSync.native(fx.root);
  const decl = path.join(real, '.claude-tweaks', 'verify-scope.json');
  const st = fs.lstatSync(decl);
  const r = run(fx, 'ls -la');
  assert.deepEqual(r.declared, { root: real, decl, mtimeMs: st.mtimeMs, size: st.size, words: ['npm'] });
  const none = fixture(null);
  const noneReal = fs.realpathSync.native(none.root);
  assert.deepEqual(run(none, 'ls').declared, {
    root: noneReal, decl: path.join(noneReal, '.claude-tweaks', 'verify-scope.json'), mtimeMs: null, size: null, words: [],
  });
});

test('checkoutRoot walks up to the nearest .git entry, a file included', () => {
  const fx = fixture();
  const real = fs.realpathSync.native(fx.root);
  assert.equal(checkoutRoot(path.join(fx.root, 'sub')), real);
  const linked = path.join(fx.root, 'sub', 'wt');
  fs.mkdirSync(linked);
  fs.writeFileSync(path.join(linked, '.git'), 'gitdir: /elsewhere\n');
  assert.equal(checkoutRoot(linked), fs.realpathSync.native(linked));
  assert.equal(checkoutRoot(path.join(fx.base, 'tmp')), null);
});

test('the modes constant lists six modes and marks bypassPermissions observed', () => {
  assert.deepEqual(Object.keys(PERMISSION_MODES).sort(), ['acceptEdits', 'auto', 'bypassPermissions', 'default', 'dontAsk', 'plan']);
  assert.equal(PERMISSION_MODES.bypassPermissions.known, 'observed');
  assert.equal(PERMISSION_MODES.auto.routes, 'with-rule');
  assert.equal(PERMISSION_MODES.dontAsk.routes, 'with-rule');
  assert.ok(Object.isFrozen(PERMISSION_MODES) && Object.isFrozen(PERMISSION_MODES.auto));
});

test('the exported vocabularies hold their planned values', () => {
  assert.equal(RULE, 'Bash(ct-test-run:*)');
  assert.deepEqual(REASONS.unrouted, ['unread-line', 'checkout-unknown', 'routing-off', 'no-permission-rule', 'unknown-mode', 'not-declared', 'rewrite-unverified', 'invalid-declaration']);
  assert.deepEqual(REASONS.refused, ['wrapper', 'script']);
  assert.deepEqual(REASONS.bypass, ['bypass']);
  assert.deepEqual(TRIGGER_WORDS, ['vitest', 'jest', 'mocha', 'pytest', 'node', 'cargo', 'go', 'npx', 'npm', 'pnpm', 'yarn', 'bunx', 'ct-test-run', 'CT_TEST_RUN_DIRECT', 'sh', 'bash', 'zsh', 'dash', 'python', 'python3', 'source', '.']);
  assert.ok(Object.isFrozen(TRIGGER_WORDS));
  assert.deepEqual(STEPS.map((s) => s.name), ['bypass', 'checkout', 'scan', 'route', 'notice']);
});
