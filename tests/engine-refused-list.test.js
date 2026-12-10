'use strict';

// #6489: the engine's test sandbox refuses to start a setuid program, so the card's tests.affected leaves out
// the suites that need the real `ps` (`--exclude-from tests/sandbox-refused-suites.txt`). Opening that is a
// widening, and a suite that truly needs it is a candidate for leaving out. This pins the card to the list
// and proves every listed suite carries a known cause and really reaches it. Modelled on
// tests/engine-loopback-list.test.js.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { readExcludeList } = require('../tools/run-tests.js');
const { parseProjectCard, validateProjectCard } = require('../plugin/bin/lib/engine/shapes.js');
const { AFFECTED } = require('../plugin/bin/lib/engine/admit.js');
const { stripComments, stripperVerdict } = require('./helpers/strip-comments');
const { readText } = require('./helpers/read-skill');

const ROOT = path.resolve(__dirname, '..');
const LIST = 'tests/sandbox-refused-suites.txt';
const LOOPBACK_LIST = 'tests/loopback-suites.txt';

const read = (rel) => readText(path.join(ROOT, rel));
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

// A cause is checked by proving the suite's code (comments blanked) reaches what the sandbox refuses.
const CAUSES = {
  // The real probe for this process: `pidStartTime(process.pid)` with no second argument, so no injected exec;
  // or the suite starts `ps` itself (#6751); or it requires lane/shell-claim and calls claimShell/acquireShell
  // with a brace-free object literal that spreads nothing and names no listProcesses, so shell-claim's freshListing
  // runs proc-read's /bin/ps (#6945); or it requires lane/queue and calls findHoldingEntry with listProcesses named
  // nowhere in the suite, so laneDeps' default lists processes through weight.js's ps (#6945).
  'setuid ps': (code) => (/run-liveness\/process-probe/.test(code) && /\bpidStartTime\(\s*process\.pid\s*\)/.test(code))
    || /\b(?:spawnSync|spawn|execFileSync|execFile)\(\s*(['"`])(?:\/bin\/)?ps\1/.test(code)
    || (/lane\/shell-claim/.test(code)
      && (code.match(/\b(?:claimShell|acquireShell)\(\s*\{[^{}]*\}\s*\)/g) || []).some((call) => !/\blistProcesses\b/.test(call) && !call.includes('...')))
    || (/lane\/queue/.test(code) && /\bfindHoldingEntry\(/.test(code) && !/\blistProcesses\b/.test(code)),
};

// [{ entry, cause }] — cause is what follows `# refused: ` in the comment line right above the entry, up to the
// dash; null when the line above is not such a comment.
function listEntries(text) {
  const out = [];
  let prev = '';
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '').trim();
    if (line === '') { prev = ''; continue; }
    if (line.startsWith('#')) { prev = line; continue; }
    const m = /^# refused: (.+?)(?: — .+)?$/.exec(prev);
    out.push({ entry: line, cause: m ? m[1] : null });
    prev = '';
  }
  return out;
}

// One message per problem in `text`; [] means the list is sound.
function refusedProblems(text, { existsFn = exists, readFn = read } = {}) {
  const problems = [];
  for (const { entry, cause } of listEntries(text)) {
    if (!existsFn(entry)) { problems.push(`${entry}: no such file`); continue; }
    if (cause === null) { problems.push(`${entry}: no "# refused: <cause> — <reason>" comment right above it`); continue; }
    if (!Object.hasOwn(CAUSES, cause)) { problems.push(`${entry}: unknown cause "${cause}"`); continue; }
    const src = readFn(entry);
    const code = stripComments(src);
    if (stripperVerdict(src, code) !== 'ok' || !CAUSES[cause](code)) problems.push(`${entry}: does not reach ${cause}`);
  }
  return problems;
}

const REAL = 'tests/bin-lib/run-liveness/real-ps.test.js';
const COMMENT = '# refused: setuid ps — the sandbox refuses to start the setuid-root ps\n';

test('AC5.1 AC5.2: the card names both lists, in a value the engine admits', () => {
  const card = parseProjectCard(read('.claude-tweaks/project-card.yml'));
  assert.ok(card.tests.affected.includes(`--exclude-from ${LOOPBACK_LIST}`));
  assert.ok(card.tests.affected.includes(`--exclude-from ${LIST}`));
  assert.match(card.tests.affected, AFFECTED);
  assert.deepEqual(validateProjectCard(card), { ok: true, errors: [] });
});

test('AC7.1 AC7.2: every listed suite exists, names a known cause above it, and reaches it', () => {
  const text = read(LIST);
  assert.deepEqual(refusedProblems(text), []);
});

test('AC7.1: the list holds exactly these five files, and nothing else', () => {
  assert.deepEqual([...readExcludeList(read(LIST), { exists })].sort(), [
    'tests/bin-lib/lane/queue-real-ps.test.js',
    'tests/bin-lib/lane/watcher-real-ps.test.js',
    'tests/bin-lib/reconcile/archive-merged-real-ps.test.js',
    'tests/bin-lib/run-liveness/real-ps.test.js',
    'tests/test-container-setup-real-ps.test.js',
  ]);
});

test('AC7.2: a listed file that does not exist fails the check', () => {
  const text = `${COMMENT}tests/no-such.test.js\n`;
  assert.deepEqual(refusedProblems(text), ['tests/no-such.test.js: no such file']);
  assert.throws(() => readExcludeList(text, { exists }));
});

test('AC7.2: an entry with no comment fails the check', () => {
  assert.equal(refusedProblems(`${REAL}\n`).length, 1);
  assert.match(refusedProblems(`${REAL}\n`)[0], /no "# refused/);
  // a comment separated from the entry by a blank line is not "right above"
  assert.match(refusedProblems(`${COMMENT}\n${REAL}\n`)[0], /no "# refused/);
  // a comment that does not start with `# refused: ` is not one either
  assert.match(refusedProblems(`# needs ps\n${REAL}\n`)[0], /no "# refused/);
});

test('AC7.2: an entry with an unknown cause fails the check', () => {
  assert.deepEqual(refusedProblems(`# refused: loopback — x\n${REAL}\n`), [`${REAL}: unknown cause "loopback"`]);
  assert.deepEqual(refusedProblems(`# refused: toString — x\n${REAL}\n`), [`${REAL}: unknown cause "toString"`]);
});

test('AC7.2: an entry whose suite never calls pidStartTime fails the check', () => {
  const rel = 'tests/run-tests-shard.test.js';
  assert.ok(exists(rel));
  assert.deepEqual(refusedProblems(`${COMMENT}${rel}\n`), [`${rel}: does not reach setuid ps`]);
});

test('AC7.2: a suite that only calls pidStartTime through an injected exec does not pass', () => {
  const rel = 'tests/bin-lib/run-liveness/process-probe.test.js';
  assert.ok(/require\([^)]*run-liveness\/process-probe/.test(read(rel)) && /\bpidStartTime\(/.test(read(rel)));
  assert.deepEqual(refusedProblems(`${COMMENT}${rel}\n`), [`${rel}: does not reach setuid ps`]);
  const only = (src) => refusedProblems(`${COMMENT}${REAL}\n`, { readFn: () => src });
  assert.equal(only("require('../run-liveness/process-probe'); pidStartTime(process.pid, { platform: 'linux' });\n").length, 1);
});

test('AC7.2: a pidStartTime call only in a comment, or without the process-probe require, does not count', () => {
  const only = (src) => refusedProblems(`${COMMENT}${REAL}\n`, { readFn: () => src });
  assert.deepEqual(only("const p = require('x/run-liveness/process-probe');\n// pidStartTime(1)\n").length, 1);
  assert.deepEqual(only('pidStartTime(process.pid);\n').length, 1);
  assert.deepEqual(only("require('../run-liveness/process-probe'); pidStartTime(process.pid);\n"), []);
});

test('#6751: a suite that starts ps itself passes; a ps spawn only in a comment, or of another program, does not', () => {
  const only = (src) => refusedProblems(`${COMMENT}${REAL}\n`, { readFn: () => src });
  assert.deepEqual(only("spawnSync('ps', ['-o', 'args=', '-p', '1']);\n"), []);
  assert.deepEqual(only("execFileSync('/bin/ps', ['-p', '1']);\n"), []);
  assert.equal(only("// spawnSync('ps', ['-p', '1']);\n").length, 1);
  assert.equal(only("spawnSync('pstree', []);\n").length, 1);
  assert.equal(only("spawnSync('git', ['ps']);\n").length, 1);
});

test('#6945: a suite that calls claimShell or acquireShell with no listProcesses passes; one that injects listProcesses, or names it only in a comment, does not', () => {
  const only = (src) => refusedProblems(`${COMMENT}${REAL}\n`, { readFn: () => src });
  assert.deepEqual(only("require('../lane/shell-claim'); claimShell({ claimsDir, shellPid: 1 });\n"), []);
  assert.deepEqual(only("require('../lane/shell-claim'); acquireShell({ sessionPid: 1, processes });\n"), []);
  assert.equal(only("require('../lane/shell-claim'); claimShell({ claimsDir, listProcesses: () => [] });\n").length, 1);
  assert.equal(only("require('../lane/shell-claim');\n// claimShell({ claimsDir })\n").length, 1);
  assert.equal(only('claimShell({ claimsDir });\n').length, 1);
  // a spread may carry listProcesses in, so it never counts as a call with none
  assert.equal(only("require('../lane/shell-claim'); claimShell({ ...opts });\n").length, 1);
});

test('#6945: a suite that calls findHoldingEntry with no listProcesses anywhere passes; one that injects it, or calls it only in a comment, does not', () => {
  const only = (src) => refusedProblems(`${COMMENT}${REAL}\n`, { readFn: () => src });
  assert.deepEqual(only("require('../lane/queue'); findHoldingEntry({ pid: 1, deps: { env } });\n"), []);
  assert.equal(only("require('../lane/queue'); findHoldingEntry({ pid: 1, deps: { env, listProcesses: () => [] } });\n").length, 1);
  assert.equal(only("require('../lane/queue');\n// findHoldingEntry({ pid: 1 })\n").length, 1);
  assert.equal(only('findHoldingEntry({ pid: 1 });\n').length, 1);
});

test('AC8.1: the CI workflow names no exclusion list, so CI runs every suite', () => {
  assert.ok(!read('.github/workflows/test.yml').includes('--exclude-from'));
});
