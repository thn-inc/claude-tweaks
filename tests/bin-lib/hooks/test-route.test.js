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
const { shellQuote } = require('../../helpers/shell-quote');
const {
  decide, routeBash, sessionFilePath, readSession, writeSession, holdsRule, checkoutRoot,
  PERMISSION_MODES, RULE, REASONS, TRIGGER_WORDS, STEPS, WRAPPER_TEXT, SCRIPT_TEXT,
} = require('../../../plugin/bin/lib/hooks/test-route');
const { resetCheckoutRootMemo } = require('../../../plugin/bin/lib/hooks/test-route-gate');

// The verify declaration every fixture starts from; each case adds or replaces `testRuns`.
const BASE = { checks: { tests: { unit: 'npm test' } }, rules: [{ match: '**', suites: ['unit'], static: true }] };
const DECL = {
  ...BASE,
  testRuns: { commands: [{ run: 'npm test' }], files: ['tests/**/*.test.js'], ignore: ['npx vitest --version'] },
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

// bash 3.2, bash 5 and zsh each run a stub npm for every logged row (both runs for the last one) and run no
// npm for any row left with nothing logged (`X=$(ct-test-run -- npm test)` runs ct-test-run, already routed).
test('#6630: a declared command inside a substitution is left with rewrite-unverified, and its line is not routed', () => {
  const fx = fixture();
  // A `'` inside double quotes is literal and `$'…'` is one span, so neither hides a later substitution
  // (bash 3.2, bash 5 and zsh run npm for each of these three rows too).
  for (const typed of ['X=$(npm test)', 'echo `npm test`', 'echo "$(npm test)"', 'echo "`npm test`"', 'npm test a; X=$(npm test b)',
    'echo "it\'s" ; X=$(npm test)', 'echo "it\'s $(npm test)"', "echo $'a' ; X=$(npm test)",
    // A `#` comment is skipped to its line's end, so its apostrophe opens no quote; a `#` inside a word is no
    // comment (bash 3.2, bash 5 and zsh run npm for both rows).
    "echo x # it's\nX=$(npm test)", 'echo a#b ; X=$(npm test)',
    // A `#` right after a substitution's `)` continues the word (all three shells print `#x` and run npm).
    'echo $(true)#x ; X=$(npm test)']) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, 'rewrite-unverified', typed);
    assert.equal(r.spelling, 'npm test', typed);
  }
  for (const typed of ["echo '$(npm test)'", 'X=$(ct-test-run -- npm test)', 'echo $(echo npm test)', 'echo x # $(npm test)']) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, undefined, typed);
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
  for (const [typed, lead] of [['npm test "unterminated', 'npm'], [long, 'npm'], ['npm test \\', 'npm'], ['cat <<EOF\nnpm test', 'cat']]) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed.slice(0, 40));
    assert.equal(r.reason, 'unread-line', typed.slice(0, 40));
    assert.equal(r.spelling, lead, typed.slice(0, 40));
  }
  // Test word or not: any unread line in a checkout whose declaration was read is logged.
  const commit = run(fx, 'git commit -m "unterminated');
  assert.equal(commit.reason, 'unread-line');
  assert.equal(commit.spelling, 'git');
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

test('AC14.2: Bash(ct-test-run *), Bash(*), the exact string as a non-array allow, and the string under deny do not count', () => {
  const fx = fixture();
  const opts = { env: fx.env, homeDir: () => fx.home };
  // The last row is the exact rule string as `allow` itself, not inside an array: an allow that is not an
  // array holds no rule. The exact string under deny is its own row below.
  for (const allow of [['Bash(ct-test-run *)'], ['Bash(*)'], ['Bash'], RULE]) {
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

// --- refusals: wrappers and scripts ---

const WRAPPED = [
  ['timeout 60 npm test', 'timeout'],
  ['bash -c "npm test"', 'bash -c'],
  ['xargs npm test', 'xargs'],
  ['sh -c "npm test"', 'sh -c'],
  ['time npm test', 'time'],
  ['nice -n 5 npm test', 'nice'],
  ['env FOO=1 npm test', 'env'],
];

test('AC4.1: timeout, bash -c and xargs around a declared command are refused with the command to type', () => {
  const fx = fixture();
  for (const [typed, wrapper] of WRAPPED) {
    const r = run(fx, typed);
    assert.equal(r.action, 'refuse', typed);
    assert.equal(r.reason, 'wrapper', typed);
    assert.equal(r.spelling, 'npm test', typed);
    assert.ok(r.message.endsWith('\n\nnpm test'), typed);
    assert.equal(r.message, WRAPPER_TEXT('npm test', wrapper, 'npm test'), typed);
    assert.equal(r.worktree, fs.realpathSync.native(fx.root), typed);
  }
  // The storyboard's text (Scene 2), its display wraps joined with spaces.
  assert.equal(
    WRAPPER_TEXT('npx vitest run', 'timeout', 'npx vitest run src/cart/total.test.ts'),
    'claude-tweaks: this call starts the declared test command `npx vitest run` from inside `timeout`, where it cannot be routed. '
      + 'Type the test command on its own:\n\nnpx vitest run src/cart/total.test.ts',
  );
  // The wrapped command is reprinted as typed, its arguments and quotes kept, at most 200 characters.
  assert.ok(run(fx, "timeout -k 5 600 npm test 'tests/a b.test.js' x").message.endsWith("\n\nnpm test 'tests/a b.test.js' x"));
  const long = `npm test ${'a'.repeat(300)}`;
  assert.ok(WRAPPER_TEXT('npm test', 'timeout', long).endsWith(`\n\n${long.slice(0, 200)}`));
  assert.ok(run(fx, `timeout 60 ${long}`).message.endsWith(`\n\n${long.slice(0, 200)}`));
});

test('a wrapper is read through nested wrappers and -c texts, at most three -c texts deep', () => {
  const fx = fixture();
  for (const typed of ['timeout 600 env FOO=1 nice npm test', 'timeout 600 bash -c "npm test"', 'ls | xargs -n1 sh -c \'npm test\'', 'bash -o pipefail -c "cd sub && npm test x"', '/usr/bin/env npm test']) {
    const r = run(fx, typed);
    assert.equal(r.action, 'refuse', typed);
    assert.equal(r.reason, 'wrapper', typed);
  }
  // The outermost wrapper is the one named.
  assert.match(run(fx, 'timeout 600 bash -c "npm test"').message, /from inside `timeout`/);
  assert.match(run(fx, 'env FOO=1 timeout 60 npm test').message, /from inside `env`/);
  let typed = 'npm test';
  for (let depth = 1; depth <= 4; depth += 1) {
    typed = `bash -c ${shellQuote(typed)}`;
    assert.equal(run(fx, typed).action, depth <= 3 ? 'refuse' : 'leave', typed);
  }
});

test('a declared command behind sudo, nohup, exec, command, !, eval or coproc is left and logged prefixed; behind parallel or find -exec with nothing logged', () => {
  const fx = fixture();
  const prefixed = ['sudo npm test', 'nohup npm test', 'exec npm test', 'command npm test', '! npm test', 'builtin npm test', 'eval "npm test"', 'eval npm test',
    'coproc npm test', 'sudo timeout 60 npm test', 'timeout 60 sudo npm test', 'bash -c "sudo npm test"'];
  for (const typed of prefixed) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, 'prefixed', typed);
    assert.equal(r.spelling, 'npm test', typed);
    assert.equal(r.worktree, fs.realpathSync.native(fx.root), typed);
  }
  for (const typed of ['ls | parallel npm test', 'find . -exec npm test {} \\;']) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, undefined, typed);
  }
  // A wrapper option the reading does not model ends it: the program is then that option word.
  for (const typed of ['timeout --bogus 60 npm test', 'bash script.sh -c "npm test"']) assert.equal(run(fx, typed).action, 'leave', typed);
});

test('a wrapped declared command whose checkout is unknown is left with checkout-unknown, never refused', () => {
  const fx = fixture();
  for (const typed of ['cd "$D" && timeout 60 npm test', 'pushd sub && bash -c "npm test"']) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, 'checkout-unknown', typed);
    assert.equal(r.spelling, 'npm test', typed);
  }
});

test('a -c text\'s own cwd decides: an unknown one is left, a non-declaring checkout logs nothing, another declaring one is named', () => {
  const fx = fixture();
  fs.mkdirSync(path.join(fx.root, 'x'));
  const plain = scratchDir('ct-test-route-plain-', { realpath: true });
  const bare = fixture(null);
  const other = fixture();
  const unknown = [
    'bash -c \'cd "$D" && npm test\'',
    'timeout 60 sh -c \'pushd x; npm test\'',
    'bash -c \'cd [s]ub && npm test\'',
    `bash -c ${shellQuote(`cd ${plain} && npm test`)}`,
    `bash -c ${shellQuote(`cd ${plain} && sh -c "npm test"`)}`,
  ];
  for (const typed of unknown) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, 'checkout-unknown', typed);
    assert.equal(r.spelling, 'npm test', typed);
  }
  const none = run(fx, `bash -c ${shellQuote(`cd ${bare.root} && npm test`)}`);
  assert.equal(none.action, 'leave');
  assert.equal(none.reason, undefined);
  const elsewhere = run(fx, `bash -c ${shellQuote(`cd ${path.join(other.root, 'sub')} && npm test`)}`);
  assert.equal(elsewhere.action, 'refuse');
  assert.equal(elsewhere.worktree, fs.realpathSync.native(other.root));
  // The text's own cd within this checkout is still this checkout.
  assert.equal(run(fx, 'bash -c \'cd sub && npm test\'').worktree, fs.realpathSync.native(fx.root));
  // After `cd … || true` the walk visits `npm test` under both cwds: one segment whose visits sit in two
  // checkouts is unknown.
  const split = run(fx, `bash -c ${shellQuote(`cd ${path.join(other.root, 'sub')} || true; npm test`)}`);
  assert.equal(split.action, 'leave');
  assert.equal(split.reason, 'checkout-unknown');
  assert.equal(split.spelling, 'npm test');
});

// A folder outside every checkout holding the named files, and the path of each.
function scriptDir(files) {
  const dir = scratchDir('ct-test-route-script-', { realpath: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

const SCRIPT_CALLS = (dir) => [
  [`bash ${shellQuote(path.join(dir, 's.sh'))}`, path.join(dir, 's.sh')],
  [`node ${shellQuote(path.join(dir, 's.js'))}`, path.join(dir, 's.js')],
  [shellQuote(path.join(dir, 's.sh')), path.join(dir, 's.sh')],
  [`cd ${shellQuote(dir)} && bash ./s.sh`, path.join(dir, 's.sh')],
];

test('AC5.1: a script outside the checkout that starts npm test is refused with the line to use inside it', () => {
  const fx = fixture();
  const dir = scriptDir({ 's.sh': 'set -e\nfor f in tests/*.test.js; do npm test "$f"; done\n', 's.js': "require('child_process').execSync('npm test ' + f);\n" });
  for (const [typed, file] of SCRIPT_CALLS(dir)) {
    const r = run(fx, typed);
    assert.equal(r.action, 'refuse', typed);
    assert.equal(r.reason, 'script', typed);
    assert.equal(r.spelling, 'npm test', typed);
    assert.ok(r.message.includes('ct-test-run -- npm test <file>'), typed);
    assert.ok(r.message.includes('CT_TEST_RUN_DIRECT=1'), typed);
    assert.equal(r.message, SCRIPT_TEXT(file, 'npm test'), typed);
  }
  assert.equal(
    SCRIPT_TEXT('/tmp/scratch/mutants.js', 'npx vitest run'),
    'claude-tweaks: /tmp/scratch/mutants.js starts the declared test command `npx vitest run` itself, where it takes no test slot and nothing records what it costs. '
      + 'Start each run through the entry inside the script:\n\nct-test-run -- npx vitest run <file>\n\n'
      + 'Not a test run? Start the call with CT_TEST_RUN_DIRECT=1. The call then runs as typed and is written to the cost log as a bypass.',
  );
  // Each interpreter reads its options before the script operand.
  // A path-qualified interpreter is read by its name.
  const sh = shellQuote(path.join(dir, 's.sh'));
  for (const typed of [`bash -x -o pipefail ${sh}`, `node -r ./x.js ${shellQuote(path.join(dir, 's.js'))}`, `source > out ${sh}`, `/bin/bash ${sh}`]) {
    assert.equal(run(fx, typed).reason, 'script', typed);
  }
});

test('AC5.2: the same script holding ct-test-run -- npm test is allowed', () => {
  const fx = fixture();
  const dir = scriptDir({ 's.sh': 'for f in a b; do ct-test-run --  npm test "$f"; done\n', 's.js': "execSync('ct-test-run -- npm test ' + f);\n" });
  for (const [typed] of SCRIPT_CALLS(dir)) {
    const r = run(fx, typed);
    assert.deepEqual(Object.keys(r).sort(), ['action', 'declared'], typed);
    assert.equal(r.action, 'leave', typed);
  }
  // One run that does not follow the entry is enough to refuse.
  const mixed = scriptDir({ 's.sh': 'ct-test-run -- npm test a\nnpm test b\n' });
  assert.equal(run(fx, `bash ${shellQuote(path.join(mixed, 's.sh'))}`).reason, 'script');
});

test('AC5.3: a script over 256 KB or unreadable is allowed', () => {
  const fx = fixture();
  const at = 'npm test a\n';
  const dir = scriptDir({
    'big.sh': at + '#'.repeat(262145 - at.length),
    'cap.sh': at + '#'.repeat(262144 - at.length),
    runner: at,
    shebang: `#!/bin/sh\n${at}`,
  });
  fs.mkdirSync(path.join(dir, 'd.sh'));
  assert.equal(fs.statSync(path.join(dir, 'big.sh')).size, 262145);
  const leave = [`bash ${shellQuote(path.join(dir, 'big.sh'))}`, `bash ${shellQuote(path.join(dir, 'missing.sh'))}`, `bash ${shellQuote(path.join(dir, 'd.sh'))}`, shellQuote(path.join(dir, 'runner'))];
  for (const typed of leave) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, undefined, typed);
  }
  // At the cap, and an extensionless script that starts `#!`, it is read.
  assert.equal(run(fx, `bash ${shellQuote(path.join(dir, 'cap.sh'))}`).reason, 'script');
  assert.equal(run(fx, shellQuote(path.join(dir, 'shebang'))).reason, 'script');
  // Every read asks for at most 262144 bytes.
  const asked = [];
  const readFile = (abs, max) => { asked.push(max); return fs.readFileSync(abs, 'utf8'); };
  run(fx, `bash ${shellQuote(path.join(dir, 'cap.sh'))}`, { deps: { readFile } });
  assert.deepEqual(asked, [262144]);
});

test('a script inside the checkout is never read', () => {
  const fx = fixture();
  fs.mkdirSync(path.join(fx.root, 'scripts'));
  fs.writeFileSync(path.join(fx.root, 'scripts', 's.sh'), 'npm test\n');
  const read = [];
  const readFile = (abs) => { read.push(abs); return 'npm test\n'; };
  for (const typed of ['bash scripts/s.sh', './scripts/s.sh', `bash ${shellQuote(path.join(fx.root, 'scripts', 's.sh'))}`, 'cd scripts && bash s.sh']) {
    const r = run(fx, typed, { deps: { readFile } });
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, undefined, typed);
  }
  assert.deepEqual(read, []);
});

test('a script through a symlink is judged where it really lies', () => {
  const fx = fixture();
  const dir = scriptDir({ 's.sh': 'npm test\n' });
  fs.mkdirSync(path.join(fx.root, 'scripts'));
  fs.writeFileSync(path.join(fx.root, 'scripts', 'in.sh'), 'npm test\n');
  try {
    fs.symlinkSync(path.join(dir, 's.sh'), path.join(fx.root, 'out.sh'));
    fs.symlinkSync(path.join(fx.root, 'scripts', 'in.sh'), path.join(dir, 'in.sh'));
  } catch {
    return; // no symlink privilege (Windows CI)
  }
  assert.equal(run(fx, 'bash out.sh').reason, 'script');
  assert.equal(run(fx, `bash ${shellQuote(path.join(dir, 'in.sh'))}`).reason, undefined);
});

test('a script call behind a prefix word is left with nothing logged, as the wrapper step leaves a declared command there', () => {
  const fx = fixture();
  const dir = scriptDir({ 's.sh': 'npm test\n' });
  const sh = shellQuote(path.join(dir, 's.sh'));
  for (const typed of [`sudo bash ${sh}`, `nohup bash ${sh}`, `exec bash ${sh}`, `time bash ${sh}`, `env X=1 ${sh}`, `command bash ${sh}`]) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, undefined, typed);
  }
  assert.equal(run(fx, `bash ${sh}`).reason, 'script');
});

test('a script call whose cwd is not known for certain is allowed with nothing logged', () => {
  const fx = fixture();
  const dir = scriptDir({ 's.sh': 'npm test\n' });
  const abs = shellQuote(path.join(dir, 's.sh'));
  fs.writeFileSync(path.join(fx.root, 'f'), 'x');
  // After a pushd, past the walk's cwd cap, after a cd into a file, and under two cwds.
  for (const typed of [`pushd sub && bash ${abs}`, `{ cd a1; }; { cd a2; }; { cd a3; }; { cd a4; }; { cd a5; }; bash ${abs}`, `cd f; bash ${abs}`, `cd sub || true; bash ${abs}`]) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, undefined, typed);
  }
  // The same call from a known cwd is refused.
  assert.equal(run(fx, `cd sub && bash ${abs}`).reason, 'script');
});

test('a script operand that is a declared command\'s or a runner\'s argument is not a script', () => {
  const fx = fixture({ ...BASE, testRuns: { commands: [{ run: 'node --test' }], files: ['tests/**/*.test.js'] } });
  // Text that starts node --test when read as a shell script and as JavaScript, so any read refuses.
  const dir = scriptDir({ 'a.test.js': "node --test x\nexecSync('node --test x');\n" });
  assert.equal(run(fx, `bash ${shellQuote(path.join(dir, 'a.test.js'))}`).reason, 'script');
  assert.equal(run(fx, `node ${shellQuote(path.join(dir, 'a.test.js'))}`).reason, 'script');
  assert.equal(run(fx, `node --test ${shellQuote(path.join(dir, 'a.test.js'))}`).action, 'route');
  // node -e, a shell's -c and a stdin script have no script operand.
  const file = shellQuote(path.join(dir, 'a.test.js'));
  for (const typed of [`node -e ${file}`, `node --eval=1 ${file}`, `bash -c ${file}`, `bash -ec ${file}`, `bash < ${file}`]) {
    assert.equal(run(fx, typed).reason, undefined, typed);
  }
});

test('printed commands pass', () => {
  const fx = fixture();
  for (const [typed] of WRAPPED) {
    const printed = run(fx, typed).message.split('\n\n').pop();
    const again = run(fx, printed);
    assert.equal(again.action, 'route', printed);
    assert.equal(again.command, `ct-test-run -- ${printed}`, printed);
  }
  const dir = scriptDir({ 's.sh': 'npm test a\n', 's.js': "execSync('npm test a');\n" });
  for (const [typed] of SCRIPT_CALLS(dir)) {
    assert.equal(run(fx, typed).action, 'refuse', typed);
    assert.equal(run(fx, `CT_TEST_RUN_DIRECT=1 ${typed}`).action, 'bypass', typed);
  }
});

test('a nested source in a script is not followed', () => {
  const fx = fixture();
  const dir = scriptDir({ 'b.sh': 'npm test\n' });
  fs.writeFileSync(path.join(dir, 'a.sh'), `source ${shellQuote(path.join(dir, 'b.sh'))}\n. ./b.sh\n`);
  const r = run(fx, `bash ${shellQuote(path.join(dir, 'a.sh'))}`);
  assert.equal(r.action, 'leave');
  assert.equal(r.reason, undefined);
});

// Each row: the script text, and whether the script starts `npm test` itself.
function scriptCases(fx, name, cases) {
  for (const [text, refused] of cases) {
    const dir = scriptDir({ [name]: `${text}\n` });
    const r = run(fx, shellQuote(path.join(dir, name)));
    assert.equal(r.reason, refused ? 'script' : undefined, `${name}: ${text}`);
  }
}

test('a shell script starts a declared command only at a command position, outside a comment', () => {
  scriptCases(fixture(), 's.sh', [
    ['npm test', true], ['  npm test', true], ['x=$(npm test)', true], ['a && npm\ttest', true], ['(npm test)', true], ['a|npm test', true],
    ['a; npm test', true], ['a || npm test', true], ['{ npm test; }', true], ['if true; then npm test; fi', true], ['for f in a; do npm test "$f"; done', true],
    ['if false; then :; else npm test; fi', true], ['CI=1 A=2 npm test', true], ['echo `npm test`', true], ['npm test # run the suite', true],
    ['"npm test"', false], ['echo npm test', false], ['echo "run npm test now"', false], ['npm test:unit', false], ['npm tests', false],
    ['xnpm test', false], ['echo npm-test', false], ['ct-test-run -- npm test', false], ['ct-test-run --   npm test', false],
    ['npm\ntest', false], ['npmtest', false], ['# run: npm test', false], ['  # npm test', false], ['echo hi # then npm test', false],
    ['cat <<EOF\nnpm test\nEOF', false], ['X=1 echo npm test', false], ['donpm test', false],
    ['if npm test; then :; fi', true], ['if false; then :; elif npm test; then :; fi', true], ['while npm test; do :; done', true],
    ['until npm test; do :; done', true], ['! npm test', true], ['time npm test', true],
  ]);
});

// The quote state is read from the script's start, and a position word counts only at a command position.
// bash 3.2, bash 5 and zsh each run a stub npm for every refused row and for none of the allowed ones,
// except `echo "$(npm test)"`: all three run it, and it is allowed on purpose (a substitution inside double
// quotes is not read; a deny takes the allow side on doubt).
test('#6630: a shell script\'s declared command inside quotes or after a non-command position word is allowed', () => {
  scriptCases(fixture(), 's.sh', [
    ['x="npm test"', false], ['echo "Check if npm test passes"', false], ['echo "a | npm test"', false],
    ['printf "%s\\n" "(npm test)"', false], ['echo time npm test', false], ["x='npm test'", false], ["echo 'a; npm test'", false],
    ['echo then npm test', false], ['echo "line one\nnpm test"', false], ['echo "a\\" ; npm test"', false], ['echo a#"b; npm test"', false],
    ['echo "$(npm test)"', false],
    ['npm test', true], ['echo "it\'s"; npm test', true], ["# don't\nnpm test", true], ['echo "a" ; npm test', true],
    ['echo \\"; npm test', true], ['echo a#b; npm test', true], ['x=$(npm test)', true], ['if true; then npm test; fi', true],
    // A `#` right after a substitution's closing `)` or backtick is part of the word, so the line goes on; after
    // a subshell's `)` it starts a comment (bash 3.2, bash 5 and zsh run npm for the first three only).
    ['echo $(true)#x ; npm test', true], ['echo $((1))#x ; npm test', true], ['echo `true`#x ; npm test', true], ['(true)#x ; npm test', false],
  ]);
});

test('a JavaScript script starts a declared command only in a process-start call\'s string argument', () => {
  scriptCases(fixture(), 's.js', [
    ["require('child_process').execSync('npm test ' + f);", true],
    ["cp.spawnSync('bash', ['-c', 'npm test a']);", true],
    ['exec(`npm test ${f}`, cb);', true],
    ['execFileSync("sh", ["-c", "cd x && npm test"]);', true],
    ["spawn ('npm test', { shell: true });", true],
    ["console.log('npm test');", false],
    ["const c = 'npm test'; run(c);", false],
    ["// execSync('npm test')", false],
    ["/* spawnSync('npm test') */ x();", false],
    ["execSync('ct-test-run -- npm test ' + f);", false],
    ["execSync('echo npm test');", false],
    ["execSync(cmd); const note = 'npm test';", false],
    ["spawnSync('npm', ['test']);", false],
    ["execSync('npm test", false],
    // Only strings at the call's own argument depth (or in an array there) count.
    ["exec(cmd, () => log('npm test failed'));", false],
    ["exec(cmd, { env: { NOTE: 'npm test' } });", false],
    ["execSync(fmt('npm test'));", false],
    ["exec(cmd, (err) => { if (err) console.error('npm test failed'); });", false],
  ]);
});

test('a Python script starts a declared command only in a subprocess or os.system string argument', () => {
  scriptCases(fixture(), 's.py', [
    ["subprocess.run('npm test a', shell=True)", true],
    ['os.system("npm test")', true],
    ["subprocess.check_output(['bash', '-c', 'npm test'])", true],
    ['subprocess.Popen(f"npm test {x}", shell=True)', true],
    ["print('npm test')", false],
    ["# subprocess.run('npm test')", false],
    ['"""Run npm test by hand."""', false],
    ["subprocess.run(['npm', 'test'])", false],
    ["subprocess.run(cmd, env={'NOTE': 'npm test'})", false],
    ["subprocess.run(fmt('npm test'), shell=True)", false],
    ["run('npm test')", false],
  ]);
});

test('a script\'s kind comes from its interpreter, its extension or its #! line; any other is allowed', () => {
  const fx = fixture();
  const dir = scriptDir({
    'js.txt': "execSync('npm test');\n",
    'sh.txt': 'npm test\n',
    'node-env': "#!/usr/bin/env -S node --no-warnings\nexecSync('npm test');\n",
    'py-bin': "#!/usr/bin/python3\nos.system('npm test')\n",
    'rb': '#!/usr/bin/env ruby\nsystem("npm test")\nnpm test\n',
    'sh-shebang-js-text': "#!/bin/bash\nexecSync('npm test');\n",
  });
  const q = (name) => shellQuote(path.join(dir, name));
  assert.equal(run(fx, `node ${q('js.txt')}`).reason, 'script');
  assert.equal(run(fx, `bash ${q('sh.txt')}`).reason, 'script');
  assert.equal(run(fx, `bash ${q('js.txt')}`).reason, undefined);
  assert.equal(run(fx, q('node-env')).reason, 'script');
  assert.equal(run(fx, q('py-bin')).reason, 'script');
  assert.equal(run(fx, q('rb')).reason, undefined);
  assert.equal(run(fx, q('sh-shebang-js-text')).reason, undefined);
});

test('with routing off, a wrapped declared command is left with routing-off, never refused', () => {
  const fx = fixture();
  for (const [typed] of WRAPPED) {
    const r = run(fx, typed, { session: { routing: 'off' } });
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, 'routing-off', typed);
    assert.equal(r.spelling, 'npm test', typed);
    assert.equal(r.message, undefined, typed);
  }
});

test('with routing off, a script that starts a declared command is left with routing-off, never refused', () => {
  const fx = fixture();
  const dir = scriptDir({ 's.sh': 'npm test a\n', 's.js': "execSync('npm test a');\n" });
  for (const [typed] of SCRIPT_CALLS(dir)) {
    const r = run(fx, typed, { session: { routing: 'off' } });
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, 'routing-off', typed);
    assert.equal(r.spelling, 'npm test', typed);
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

test('decide throws a TypeError when deps carries no env, rather than falling back to process.env', () => {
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
  assert.deepEqual(REASONS.unrouted, ['unread-line', 'checkout-unknown', 'routing-off', 'no-permission-rule', 'unknown-mode', 'not-declared', 'rewrite-unverified', 'invalid-declaration',
    'prefixed', 'glued-redirect', 'path-qualified', 'win32-quoting']);
  assert.deepEqual(REASONS.refused, ['wrapper', 'script']);
  assert.deepEqual(REASONS.bypass, ['bypass']);
  assert.deepEqual(TRIGGER_WORDS, ['vitest', 'jest', 'mocha', 'pytest', 'node', 'cargo', 'go', 'npx', 'npm', 'pnpm', 'yarn', 'bunx', 'ct-test-run', 'CT_TEST_RUN_DIRECT', 'sh', 'bash', 'zsh', 'dash', 'python', 'python3', 'source', '.']);
  assert.ok(Object.isFrozen(TRIGGER_WORDS));
  assert.deepEqual(STEPS.map((s) => s.name), ['bypass', 'checkout', 'scan', 'wrapper', 'script', 'route', 'notice']);
});

// --- #6630 review fixes ---

test('a declared command with a redirection glued to a word is left and logged glued-redirect, never routed', () => {
  const fx = fixture();
  for (const typed of ['npm test>/dev/null', 'npm test>out.log 2>&1', 'npm test<in.txt', 'npm test&>log']) {
    const r = run(fx, typed);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, 'glued-redirect', typed);
    assert.equal(r.spelling, 'npm test', typed);
  }
  // The spaced spelling, and a redirection glued to an argument past the declared words, match as typed:
  // routed as before.
  assert.equal(run(fx, 'npm test >/dev/null').action, 'route');
  assert.equal(run(fx, 'npm test a.test.js>/dev/null').action, 'route');
  // A runner the declaration does not name is noticed through the glued word too.
  const node = run(fx, 'node --test>/dev/null');
  assert.equal(node.reason, 'not-declared');
  assert.equal(node.spelling, 'node --test');
});

test('a declared command run through a path-qualified program is left and logged path-qualified, never routed', () => {
  const fx = fixture();
  const r = run(fx, '/usr/local/bin/npm test a.test.js');
  assert.equal(r.action, 'leave');
  assert.equal(r.reason, 'path-qualified');
  assert.equal(r.spelling, '/usr/local/bin/npm test');
  const node = run(fixture({ ...BASE, testRuns: { commands: [{ run: 'node --test' }], files: ['tests/**/*.test.js'] } }), '/opt/homebrew/bin/node --test a.test.js');
  assert.equal(node.reason, 'path-qualified');
  assert.equal(node.spelling, '/opt/homebrew/bin/node --test');
  // A path-qualified runner the declaration does not name is noticed under its base name.
  assert.equal(run(fx, '/usr/bin/node --test x').reason, 'not-declared');
});

test('on win32 a routed command holding a word that needs quoting is left with win32-quoting; plain words still route', () => {
  const fx = fixture();
  const win = { deps: { platform: 'win32' } };
  for (const typed of ["npm test 'tests/a b.test.js'", 'npm test "a&b"', 'cd sub && npm test x y\\ z']) {
    const r = run(fx, typed, win);
    assert.equal(r.action, 'leave', typed);
    assert.equal(r.reason, 'win32-quoting', typed);
    assert.equal(r.spelling, 'npm test', typed);
  }
  // A redirection and its target are the shell's, never handed to ct-test-run.
  for (const typed of ['npm test tests/a.test.js', 'npm test a.test.js > out.txt 2>&1']) {
    const r = run(fx, typed, win);
    assert.equal(r.action, 'route', typed);
  }
  // The same quoted word routes on any other platform, and with no platform given.
  for (const deps of [{ platform: 'darwin' }, { platform: 'linux' }, {}]) {
    assert.equal(run(fx, "npm test 'tests/a b.test.js'", { deps }).action, 'route', JSON.stringify(deps));
  }
  // A wrapped command whose retyped form needs quoting on win32 is left the same way, never refused.
  const wrapped = run(fx, "timeout 60 npm test 'a b'", win);
  assert.equal(wrapped.action, 'leave');
  assert.equal(wrapped.reason, 'win32-quoting');
  assert.equal(run(fx, 'timeout 60 npm test a', win).action, 'refuse');
});

test('a wrapped declared command is refused only when the retyped command would route; otherwise left with the route step\'s reason', () => {
  const fx = fixture();
  for (const mode of ['auto', 'dontAsk']) {
    const r = run(fx, 'timeout 60 npm test', { mode });
    assert.equal(r.action, 'leave', mode);
    assert.equal(r.reason, 'no-permission-rule', mode);
    assert.equal(r.spelling, 'npm test', mode);
  }
  for (const mode of [undefined, 'yolo']) {
    const p = payload(fx, 'bash -c "npm test"', mode);
    if (mode === undefined) delete p.permission_mode;
    const r = run(fx, 'bash -c "npm test"', { p });
    assert.equal(r.action, 'leave', String(mode));
    assert.equal(r.reason, 'unknown-mode', String(mode));
  }
  // With the rule, auto mode refuses as default mode does.
  writeSettings(path.join(fx.root, '.claude'), [RULE]);
  for (const mode of ['auto', 'dontAsk', 'default']) assert.equal(run(fx, 'timeout 60 npm test', { mode }).reason, 'wrapper', mode);
});

test('a heredoc body fed to a program that is not a data reader is never refused', () => {
  const fx = fixture();
  const dir = scriptDir({ 's.sh': 'npm test\n' });
  const sh = shellQuote(path.join(dir, 's.sh'));
  const bodies = [
    'psql <<EOF\ntimeout 60 npm test\nEOF',
    "ssh host bash <<'EOF'\ntimeout 60 npm test\nEOF",
    "curl -X POST -d @- https://example.invalid/x <<'EOF'\ntimeout 60 npm test\nEOF",
    "cat <<'EOF' | sed s/a/b/ > notes.md\ntimeout 60 npm test\nEOF",
    "ssh host bash <<'EOF'\nbash -c 'npm test'\nEOF",
    `ssh host bash <<'EOF'\nbash ${sh}\nEOF`,
  ];
  for (const typed of bodies) {
    const r = run(fx, typed);
    assert.notEqual(r.action, 'refuse', typed);
    assert.equal(r.reason, undefined, typed);
  }
  // A -c text's own heredoc body is passed by the same way.
  assert.notEqual(run(fx, `bash -c ${shellQuote('psql <<EOF\ntimeout 60 npm test\nEOF')}`).action, 'refuse');
  // Outside the body the same text is still refused.
  assert.equal(run(fx, 'psql <<EOF\nselect 1\nEOF\ntimeout 60 npm test').reason, 'wrapper');
  assert.equal(run(fx, `psql <<EOF\nselect 1\nEOF\nbash ${sh}`).reason, 'script');
});

test('an unread line logs only its first program word, never its arguments or assignments', () => {
  const fx = fixture();
  const rows = [
    ['curl -H "Authorization: Bearer sk-secret', 'curl'],
    ['TOKEN=sk-secret curl "x', 'curl'],
    ['export KEY=sk-secret "x', 'export'],
    ['A="sk secret" curl "x', undefined],
    ['"$(cat token)" "x', undefined],
  ];
  for (const [typed, lead] of rows) {
    const r = run(fx, typed);
    assert.equal(r.reason, 'unread-line', typed);
    assert.equal(r.spelling, lead, typed);
    assert.doesNotMatch(JSON.stringify(r), /sk-secret|sk secret|token/, typed);
  }
});

test('a program word holding a slash with no script extension is read only up to its #! line', () => {
  const fx = fixture();
  const dir = scriptDir({ tool: '\x7fELF' + 'npm test\n'.repeat(10), shebang: '#!/bin/sh\nnpm test a\n' });
  const heads = [];
  const fulls = [];
  const deps = {
    readHead: (abs, max) => { heads.push([path.basename(abs), max]); return fs.readFileSync(abs, 'utf8').slice(0, max); },
    readFile: (abs, max) => { fulls.push([path.basename(abs), max]); return fs.readFileSync(abs, 'utf8'); },
  };
  const tool = run(fx, shellQuote(path.join(dir, 'tool')), { deps });
  assert.equal(tool.action, 'leave');
  assert.equal(tool.reason, undefined);
  assert.deepEqual(heads, [['tool', 512]]);
  assert.deepEqual(fulls, [], 'a file whose head names no script is never read whole');
  heads.length = 0;
  assert.equal(run(fx, shellQuote(path.join(dir, 'shebang')), { deps }).reason, 'script');
  assert.deepEqual(heads, [['shebang', 512]]);
  assert.deepEqual(fulls, [['shebang', 262144]]);
  // A script with an extension needs no head read.
  heads.length = 0;
  fulls.length = 0;
  const ext = scriptDir({ 's.sh': 'npm test\n' });
  assert.equal(run(fx, shellQuote(path.join(ext, 's.sh')), { deps }).reason, 'script');
  assert.deepEqual(heads, []);
});

test('routeBash returns the decision when working out the log target throws', () => {
  const fx = fixture();
  const refusal = { action: 'refuse', reason: 'wrapper', spelling: 'npm test', message: 'M', worktree: fx.root };
  const route = { action: 'route', command: 'ct-test-run -- npm test', spelling: 'npm test' };
  const ctx = { env: fx.env, homeDir: () => fx.home, input: payload(fx, 'timeout 60 npm test') };
  const throwing = () => { throw new Error('commonDirFor fault'); };
  assert.deepEqual(routeBash(ctx, { decide: () => refusal, commonDirFor: throwing }), refusal);
  assert.deepEqual(routeBash(ctx, { decide: () => ({ action: 'leave', reason: 'not-declared', spelling: 'npx vitest' }), commonDirFor: throwing }),
    { action: 'leave', reason: 'not-declared', spelling: 'npx vitest' });
  // A route logs nothing, so it never reaches the log target.
  assert.deepEqual(routeBash(ctx, { decide: () => route, commonDirFor: throwing }), route);
});

test('routeBash hands decide the platform it is given, and process.platform when none is', () => {
  const fx = fixture();
  const ctx = { env: fx.env, homeDir: () => fx.home, input: payload(fx, 'ls') };
  const seen = [];
  const decideSpy = (input, deps) => { seen.push(deps.platform); return { action: 'leave' }; };
  routeBash(ctx, { decide: decideSpy, platform: 'win32' });
  routeBash(ctx, { decide: decideSpy });
  assert.deepEqual(seen, ['win32', process.platform]);
});

test('checkoutRoot keeps its answer per pathImpl and folder until the memo is reset', () => {
  const fx = fixture();
  const real = fs.realpathSync.native(fx.root);
  const dir = path.join(fx.root, 'sub', 'nested');
  fs.mkdirSync(dir);
  resetCheckoutRootMemo();
  assert.equal(checkoutRoot(dir), real);
  // A .git made after the first answer is not seen until the memo is reset.
  fs.mkdirSync(path.join(dir, '.git'));
  assert.equal(checkoutRoot(dir), real);
  resetCheckoutRootMemo();
  assert.equal(checkoutRoot(dir), fs.realpathSync.native(dir));
  // An injected realpath or lstatType is never kept.
  let calls = 0;
  const lstatType = () => { calls += 1; return { type: 'directory' }; };
  checkoutRoot(dir, { lstatType });
  checkoutRoot(dir, { lstatType });
  assert.equal(calls, 2);
});

test('checkoutRoot walks a win32 path up to the nearest .git and stops at the drive root', () => {
  const tree = new Map([['C:\\repo\\.git', 'directory'], ['D:\\wt\\.git', 'file']]);
  const looked = [];
  const lstatType = (p) => { looked.push(p); return { type: tree.get(p) || 'missing' }; };
  const opts = { pathImpl: path.win32, realpath: (p) => path.win32.resolve(p), lstatType };
  assert.equal(checkoutRoot('C:\\repo\\src\\lib', opts), 'C:\\repo');
  assert.deepEqual(looked, ['C:\\repo\\src\\lib\\.git', 'C:\\repo\\src\\.git', 'C:\\repo\\.git']);
  assert.equal(checkoutRoot('D:/wt/a', opts), 'D:\\wt');
  looked.length = 0;
  assert.equal(checkoutRoot('C:\\elsewhere\\x', opts), null);
  assert.deepEqual(looked, ['C:\\elsewhere\\x\\.git', 'C:\\elsewhere\\.git', 'C:\\.git'], 'stops at C:\\');
  // A lookup that fails with anything but "missing" is no answer.
  assert.equal(checkoutRoot('C:\\x', { ...opts, lstatType: () => ({ type: 'unreadable' }) }), null);
  // A relative win32 path is none.
  assert.equal(checkoutRoot('repo\\x', opts), null);
});
