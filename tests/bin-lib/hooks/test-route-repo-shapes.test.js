// tests/bin-lib/hooks/test-route-repo-shapes.test.js — #6630 AC12: every command shape in the
// repository hook's own tests (tests/direct-test-run-guard.test.js) that names a declared command,
// run through the test-route decision against a checkout declaring `run: 'node --test'`. Each row's
// expected action is written from the design's steps (docs/superpowers/specs/2026-12-05-local-
// machine-cost-in-every-repository/design.md, "The hook"), never from `decide`'s output:
//   route   a declared command at a command position, plain or in a loop, subshell, group or
//           condition. The `evals/` rows route too: the design has no evals exemption, and
//           `ct-test-run` judges the files.
//   refuse  behind `timeout`, `time`, `nice`, `env`, `xargs`, `bash -c` or `sh -c` (step 5), or a
//           script outside the checkout whose text starts the declared command (step 6).
//   leave   behind `sudo`, `nohup`, `exec`, `command`, `!`, `eval`, `parallel` or `find -exec`; a
//           spelling that is not the declared one (a path-qualified node, npx node@20, node options
//           before `--test`); a script inside the checkout; no script operand; an unknown cwd.
// The guard's fake paths `/repo` and `/tmp` become a fixture checkout and a folder outside it,
// each single-quoted.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scratchDir } = require('../../helpers/tmp-dir');
const { shellQuote } = require('../../helpers/shell-quote');
const { decide } = require('../../../plugin/bin/lib/hooks/test-route');

const TEST_RUNS = { commands: [{ run: 'node --test' }], files: ['tests/**/*.test.js'] };
const DECL = { checks: { tests: { unit: 'npm test' } }, rules: [{ match: '**', suites: ['unit'], static: true }], testRuns: TEST_RUNS };

// DENY_ROWS of the classifier.
const DENY_ROWS = [
  ['node --test "$TEST_FILE"', 'route'],
  ['for i in 1 2 3; do node --test tests/a.test.js; done', 'route'],
  ['for i in 1 2 3; do sh -c "node --test tests/a.test.js"; done', 'refuse'],
  ["seq 3 | xargs -n1 sh -c 'node --test tests/a.test.js'", 'refuse'],
  ['node --test tests/a.test.js tests/b.test.js', 'route'],
  ['node --test --test-reporter=tap tests/bin-lib/verify/*.test.js', 'route'],
  ['node --test', 'route'],
  ['node --test tests/', 'route'],
  ['node --test tests', 'route'],
  ['node --test $(git diff --name-only main)', 'route'],
  ['FOO=1 /opt/homebrew/bin/node --test tests/a.test.js tests/b.test.js | tail -5', 'leave'],
  ['npx -y node@20 --test tests/a.test.js tests/b.test.js', 'leave'],
  ['for f in tests/a.test.js tests/b.test.js; do node --test "$f"; done', 'route'],
  ['for f in tests/*.test.js; do node "$f"; done', 'leave'],
  ['while read f; do node --test "$f"; done < list.txt', 'route'],
  ['ls tests/*.test.js | xargs -n1 node --test', 'refuse'],
  ['find tests -name "*.test.js" -exec node --test {} \\;', 'leave'],
  ['sh -c "node --test tests/a.test.js tests/b.test.js"', 'refuse'],
  ['timeout 600 node --test tests/a.test.js tests/b.test.js', 'refuse'],
  ['time node --test tests/a.test.js tests/b.test.js', 'refuse'],
  ['env FOO=1 node --test tests/a.test.js tests/b.test.js', 'refuse'],
  ['nice -n 10 node --test tests/a.test.js tests/b.test.js', 'refuse'],
  ['command node --test tests/a.test.js tests/b.test.js', 'leave'],
  ['exec node --test tests/a.test.js tests/b.test.js', 'leave'],
  ['! node --test tests/a.test.js tests/b.test.js', 'leave'],
  ['while node --test tests/a.test.js; do sleep 1; done', 'route'],
  ['until node --test tests/a.test.js; do sleep 1; done', 'route'],
  ['if node --test tests/a.test.js tests/b.test.js; then echo ok; fi', 'route'],
  ['if false; then :; elif node --test tests/a.test.js tests/b.test.js; then :; fi', 'route'],
  ['bash -o pipefail -c "node --test tests/a.test.js tests/b.test.js"', 'refuse'],
  ['(node --test tests/a.test.js tests/b.test.js)', 'route'],
  ['{ node --test tests/a.test.js tests/b.test.js; }', 'route'],
  ['bash -euo pipefail -c "node --test tests/a.test.js tests/b.test.js"', 'refuse'],
  ['for f in tests/a.test.js tests/b.test.js; do sh -c "node --test $f"; done', 'refuse'],
  ['for f in $(ls tests); do sh -c "node --test $f"; done', 'refuse'],
  ['while read f; do sh -c "node --test $f"; done < list.txt', 'refuse'],
  ['for f in a b; do node --test tests/a.test.js --test-name-pattern "$f"; done', 'route'],
  ['while read f; do node --test tests/a.test.js --test-name-pattern "$f"; done < list.txt', 'route'],
  ['node --env-file .env --test tests/a.test.js tests/b.test.js', 'leave'],
  ['node --test --trace-warnings tests/a.test.js tests/b.test.js', 'route'],
  ['for i in 1 2; do node --test -e "x" tests/a.test.js; done', 'route'],
  ['node --test -- tests/a.test.js tests/b.test.js', 'route'],
  ['npx -p node@20 node --test tests/a.test.js tests/b.test.js', 'leave'],
  ['npx --package node@20 node --test tests/a.test.js tests/b.test.js', 'leave'],
  ['sudo node --test tests/a.test.js tests/b.test.js', 'leave'],
  ['eval "node --test tests/a.test.js tests/b.test.js"', 'leave'],
  ['eval node --test tests/a.test.js tests/b.test.js', 'leave'],
  ['F="tests/a.test.js tests/b.test.js"; node --test $F', 'route'],
  ['ls tests | xargs -n 1 node --test', 'refuse'],
  ['ls tests | parallel -j 2 node --test {}', 'leave'],
  // The rows just below the classifier rows, and the trailing-slash rows.
  ['cd scripts && node --test', 'route'],
  ['bash -lc "node --test tests/a.test.js tests/b.test.js"', 'refuse'],
  ['node --test tests/a.test.js > out.txt 2>&1', 'route'],
  ['node --test tests/a.test.js >out.txt', 'route'],
];

// ALLOW_ROWS of the classifier.
const ALLOW_ROWS = [
  ['node --test tests/a.test.js', 'route'],
  ['node tests/a.test.js', 'leave'],
  ['node --test --test-name-pattern foo tests/a.test.js', 'route'],
  ['node --test --test-reporter tap tests/a.test.js', 'route'],
  ['F=tests/a.test.js; node --test "$F"', 'route'],
  ['node tools/run-tests.js tests/a.test.js tests/b.test.js', 'leave'],
  ['node scripts/x.js --test', 'leave'],
  ['cd evals && node --test tests/', 'route'],
  ['node --test evals/tests/a.test.js evals/tests/b.test.js', 'route'],
  ['git commit -m "run node --test a.test.js b.test.js"', 'leave'],
  ['echo "node --test a.test.js b.test.js"', 'leave'],
  ['git grep -n "node --test" -- docs', 'leave'],
  ['for f in a b; do :; done && node --test tests/a.test.js', 'route'],
  ['for f in scripts/a.js scripts/b.js; do node "$f"; done', 'leave'],
  ['while read f; do node "$f"; done < list.txt', 'leave'],
  ['timeout 600 node --test tests/a.test.js', 'refuse'],
  ['time node tools/run-tests.js tests/a.test.js tests/b.test.js', 'leave'],
  ['env NODE_OPTIONS=--trace-warnings node scripts/x.js --test', 'leave'],
  ['if node --test tests/a.test.js; then echo ok; fi', 'route'],
  ['timeout 600 git log --grep "node --test a b"', 'leave'],
  ['git ls-files tests | xargs grep -n node tests/a.test.js', 'leave'],
  ['find tests -exec grep -n node tests/a.test.js tests/b.test.js \\;', 'leave'],
  ['node --test --env-file .env tests/a.test.js', 'route'],
  ['node --test --conditions dev tests/a.test.js', 'route'],
  ['for i in 1 2; do node -e "x" tests/a.test.js; done', 'leave'],
  ['for i in 1 2; do node -p "x" tests/a.test.js; done', 'leave'],
  ['F="tests/a.test.js tests/b.test.js"; node --test "$F"', 'route'],
  // After pushd or popd the cwd is unknown: left (checkout-unknown).
  ['pushd evals && node --test tests/', 'leave'],
  ['pushd tests && node --test a.test.js b.test.js', 'leave'],
  ['popd; node --test tests/a.test.js tests/b.test.js', 'leave'],
];

// DENIED_PREFIXES, each before `node --test tests/a.test.js tests/b.test.js`, and the two rows after them.
const PREFIX_TWO = 'node --test tests/a.test.js tests/b.test.js';
const PREFIX_ROWS = [
  // A `--` after env's NAME=VALUE words is its command: /usr/bin/env and GNU env each exit 127 with
  // "--: No such file or directory" (checked from a scratch script), so node --test never starts.
  ['env -i -u HOME --unset=PATH FOO=1 --', 'leave'],
  ['/usr/bin/env', 'refuse'],
  ['time -p', 'refuse'],
  ['nice -5', 'refuse'],
  ['nice --adjustment=3', 'refuse'],
  ['nohup', 'leave'],
  ['command -p', 'leave'],
  ['exec -a name -c -l', 'leave'],
  ['timeout -k 5 -s KILL --preserve-status 600', 'refuse'],
  ['gtimeout --signal=TERM 10m', 'refuse'],
  ['timeout 600 env FOO=1 nice', 'refuse'],
  ['sudo -u root -E -n -H', 'leave'],
  ['sudo --', 'leave'],
].map(([prefix, action]) => [`${prefix} ${PREFIX_TWO}`, action]).concat([
  ['timeout 600 bash -c "node --test tests/a.test.js tests/b.test.js"', 'refuse'],
  ['bash +o posix -e -c "node --test tests/a.test.js tests/b.test.js"', 'refuse'],
]);

// The script-scan rows whose script text holds `node --test`: SCAN_RULE_ROWS (/tmp/loop.sh and
// /repo/sub/-x), the AC8.1 rows over /tmp/loop.sh, and the source/stdin rows. JS_ROWS hold no
// `node --test` text (their scripts spawn `process.execPath` with a separate '--test'), so none is here.
const SCRIPT_ROWS = [
  ['bash -o pipefail /tmp/loop.sh', 'refuse'],
  ['bash -x /tmp/loop.sh', 'refuse'],
  ['bash --norc /tmp/loop.sh', 'refuse'],
  ['cd /repo/sub && bash -- -x', 'leave'],
  ['source > out /tmp/loop.sh', 'refuse'],
  ['source >out /tmp/loop.sh', 'refuse'],
  ['bash -c "cat" < /tmp/loop.sh', 'leave'],
  ['bash < /tmp/loop.sh', 'leave'],
  ['bash /tmp/loop.sh', 'refuse'],
  ['/tmp/loop.sh', 'refuse'],
  ['source /tmp/loop.sh', 'refuse'],
  ['. /tmp/loop.sh', 'refuse'],
  ['sh < /tmp/loop.sh', 'leave'],
  ['zsh < /tmp/loop.sh', 'leave'],
  ['bash </tmp/loop.sh', 'leave'],
];

// The evals/ exemption rows (the guard's lines 223 and 535).
const EVALS_ROWS = [
  ['cd evals && node --test', 'route'],
  ['node --test evals/x.test.js tests/a.test.js tests/b.test.js', 'route'],
  ['node --test evals/x.test.js evals/y.test.js', 'route'],
];

// The win32 rows (the guard's lines 382 and 412), run with pathImpl: path.win32.
const WIN32_ROWS = [
  ['C:/repo', 'node --test tests/a.test.js tests/b.test.js', 'route'],
  ['C:/repo', '"C:/nodejs/node.exe" --test tests/a.test.js', 'leave'],
  ['C:\\repo', 'cd tests && node --test a.test.js b.test.js', 'route'],
  ['C:\\repo', 'cd C:/repo/tests && node --test a.test.js b.test.js', 'route'],
  ['C:\\repo', 'node --test D:/other/tests/a.test.js D:/other/tests/b.test.js', 'route'],
  ['C:\\repo', 'cd D:/other/tests && cd .. && node --test tests/a.test.js tests/b.test.js', 'route'],
  ['C:\\repo', 'cd evals && node --test tests/', 'route'],
  ['C:\\repo', 'node --test evals/a.test.js evals/b.test.js', 'route'],
  ['C:\\repo', 'cd evals && node --test', 'route'],
  // ct-test-run on win32 starts its child through cmd.exe, which cannot take a word that needs quoting.
  ['C:\\repo', "node --test 'tests/a b.test.js'", 'leave'],
];

function fixture() {
  const base = scratchDir('ct-test-route-shapes-', { realpath: true });
  const root = path.join(base, 'repo');
  for (const dir of ['.git', '.claude-tweaks', 'tests', 'evals/tests', 'scripts', 'sub']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude-tweaks', 'verify-scope.json'), JSON.stringify(DECL));
  fs.writeFileSync(path.join(root, 'sub', '-x'), 'node --test a.test.js\n');
  const tmp = path.join(base, 'scratch');
  fs.mkdirSync(tmp);
  fs.writeFileSync(path.join(tmp, 'loop.sh'), 'node --test a.test.js\n');
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  return { root, tmp, home, env: { TMPDIR: base, TEMP: base, HOME: home } };
}

function payload(command, cwd) {
  return { tool_name: 'Bash', tool_input: { command }, cwd, session_id: 's1', permission_mode: 'default' };
}

test('AC12.1: every repo-hook shape naming a declared command is routed, refused or left as the design says', () => {
  const fx = fixture();
  const posix = [...DENY_ROWS, ...ALLOW_ROWS, ...PREFIX_ROWS, ...SCRIPT_ROWS, ...EVALS_ROWS];
  for (const [shape, action] of posix) {
    // One pass, so a fixture path that itself holds `/tmp/` is never rewritten again.
    const command = shape.replace(/\/repo|\/tmp\//g, (m) => (m === '/repo' ? shellQuote(fx.root) : `${shellQuote(fx.tmp)}/`));
    const r = decide(payload(command, fx.root), { env: fx.env, homeDir: () => fx.home, session: null });
    assert.equal(r.action, action, shape);
    if (action === 'route') assert.ok(r.command.includes('ct-test-run -- node --test'), shape);
    if (action === 'refuse') assert.ok(r.reason === 'wrapper' || r.reason === 'script', shape);
  }

  // win32: C:\repo and D:\other are declaring checkouts; nothing is read from the disk.
  const checkouts = ['C:\\repo', 'D:\\other'];
  const win = {
    env: fx.env,
    homeDir: () => fx.home,
    session: null,
    pathImpl: path.win32,
    platform: 'win32',
    realpath: (p) => path.win32.resolve(p),
    isDirectory: () => true,
    checkoutRoot: (dir) => checkouts.find((root) => dir === root || dir.startsWith(`${root}\\`)) || null,
    readTestRuns: () => ({ status: 'declared', ...TEST_RUNS }),
    readFile: () => null,
  };
  for (const [cwd, shape, action] of WIN32_ROWS) {
    const r = decide(payload(shape, cwd), win);
    assert.equal(r.action, action, shape);
  }
  assert.equal(decide(payload(WIN32_ROWS[5][1], 'C:\\repo'), win).worktree, 'D:\\other');
  assert.equal(decide(payload(WIN32_ROWS[9][1], 'C:\\repo'), win).reason, 'win32-quoting');

  assert.ok(posix.length + WIN32_ROWS.length >= 40, `${posix.length + WIN32_ROWS.length} rows`);
});
