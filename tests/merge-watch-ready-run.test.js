// tests/merge-watch-ready-run.test.js — #5153 AC7.1: the Step 2.5 bounded watch's 0) arm re-runs
// bin/ready-run.js and keeps watching while the read is `awaiting`. Extract-and-run: the fence is
// pulled out of the live pr-first-merge.md by a structural anchor (the **Bounded watch (** heading
// and the next bash fence), every {placeholder} is substituted literally, and exactly that string
// runs under bash and (when present) zsh against shell-function stubs for gh/sleep/date and a stub
// bin/ready-run.js reached through CLAUDE_PLUGIN_ROOT. Observable outcome = the RC the fence leaves
// plus how many times the stub CLI was called.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readText } = require('./helpers/read-skill');

const GATE = readText(path.join(__dirname, '..', 'plugin', 'skills', '_shared', 'pr-first-merge.md'));

const WATCH_RE = /\*\*Bounded watch \([^\n]*\n[\s\S]*?```bash\r?\n([\s\S]*?DEADLINE=[\s\S]*?)\r?\n```/;
const PARK_RE = /^[ ]*```bash\r?\n([ ]*printf 'Parked by merge-verification[\s\S]*?)\r?\n[ ]*```/m;
const watchFence = (text) => { const m = WATCH_RE.exec(text); assert.ok(m, 'bounded-watch fence not found'); return m[1]; };
const parkFence = (text) => { const m = PARK_RE.exec(text); assert.ok(m, 'park-comment fence not found'); return m[1]; };

const SHA = 'c'.repeat(40);
const fwd = (p) => p.split(path.sep).join('/');

const STUB_CLI = `'use strict';
const fs = require('fs'); const path = require('path');
const d = process.env.STUB_DIR; const f = path.join(d, 'ready-n');
let n = 0; try { n = Number(fs.readFileSync(f, 'utf8')); } catch (e) { /* first call */ }
fs.writeFileSync(f, String(n + 1));
fs.appendFileSync(path.join(d, 'ready-calls.log'), process.argv.slice(2).join(' ') + '\\n');
const seq = (process.env.READY_SEQ || '').split(',');
const v = seq[Math.min(n, seq.length - 1)];
if (v === '__fail') { console.log(JSON.stringify({ state: 'met' })); process.exit(3); } // valid output + non-zero exit: only the CLI-line guard can stop it
if (v === '__nostate') console.log('{}');
else if (v === '__garbage') console.log('not json');
else console.log(JSON.stringify({ state: v }));
`;

const DATE_STUB = 'date() { n=$(cat "$STUB_DIR/date-n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$STUB_DIR/date-n"; if [ "$n" -eq 1 ] || [ "$DATE_MODE" != jump ]; then echo 1000; else echo 5000; fi; }';
// gh stub: `pr checks … --json` prints $CHECKS_JSON (default []) and exits $JSON_RC (default 0); plain
// `pr checks` exits $CHECKS_RC (default 0); `run list` prints $RUNS_JSON (default []).
const GH_STUB = 'gh() { case "$1 $2" in "pr checks") case "$*" in *--json*) printf \'%s\\n\' "${CHECKS_JSON:-[]}"; return "${JSON_RC:-0}";; esac; return "${CHECKS_RC:-0}";; "run list") printf \'%s\\n\' "${RUNS_JSON:-[]}";; esac; }';
const STUBS = [
  GH_STUB,
  'sleep() { :; }',
  DATE_STUB,
].join('\n');

function hasShell(bin, probe) {
  const r = spawnSync(bin, probe, { encoding: 'utf8', windowsHide: true });
  return !r.error && r.status === 0;
}
const SHELLS = [
  { name: 'bash', bin: 'bash', args: ['--noprofile', '--norc', '-c'], present: hasShell('bash', ['--noprofile', '--norc', '-c', ':']) },
  { name: 'zsh', bin: 'zsh', args: ['-f', '-c'], present: hasShell('zsh', ['-f', '-c', ':']) },
];

// Substitute every placeholder literally against a fresh per-run scratch dir.
const TMP_DIRS = [];
after(() => { for (const d of TMP_DIRS) fs.rmSync(d, { recursive: true, force: true }); });
function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-watch-'));
  TMP_DIRS.push(dir);
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.writeFileSync(path.join(dir, 'bin', 'ready-run.js'), STUB_CLI);
  fs.mkdirSync(path.join(dir, 'bin', 'lib', 'pr-checks'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'plugin', 'bin', 'lib', 'pr-checks', 'classify.js'), path.join(dir, 'bin', 'lib', 'pr-checks', 'classify.js'));
  fs.copyFileSync(path.join(__dirname, '..', 'plugin', 'bin', 'lib', 'ci-job-template.js'), path.join(dir, 'bin', 'lib', 'ci-job-template.js'));
  const paths = {
    '{pr-checks-path}': fwd(path.join(dir, 'pr-checks.txt')),
    '{pr-runs-path}': fwd(path.join(dir, 'pr-runs.json')),
    '{pr-checks-json-path}': fwd(path.join(dir, 'pr-checks-json.json')),
    '{pr-ready-path}': fwd(path.join(dir, 'pr-ready.json')),
    '{park-comment-path}': fwd(path.join(dir, 'park-comment.md')),
  };
  return { dir, paths };
}
// #3468: the settle-window anchors default to long past, so the window is closed unless a test opens it.
const PAST = '2026-01-01T00:00:00Z';
function substitute(fence, paths, anchors = {}) {
  let s = fence.split('{owner}/{repo}').join('o/r');
  s = s.split('{pr-number}').join('7').split('{headRefOid}').join(SHA);
  s = s.split('{head-committed-at}').join(anchors.headCommittedAt ?? PAST).split('{pr-created-at}').join(anchors.prCreatedAt ?? PAST);
  for (const [k, v] of Object.entries(paths)) s = s.split(k).join(v);
  assert.doesNotMatch(s, /\{[a-z-]+\}/, 'an unsubstituted placeholder survives in the fence');
  return s;
}
function run(shell, script, dir, env) {
  const r = spawnSync(shell.bin, [...shell.args, script], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, STUB_DIR: fwd(dir), CLAUDE_PLUGIN_ROOT: fwd(dir), DATE_MODE: 'flat', ...env },
  });
  assert.equal(r.error, undefined, `${shell.name} failed to spawn`);
  return r;
}
function runWatch(shell, fence, readySeq, extraEnv = {}, anchors = {}) {
  const { dir, paths } = sandbox();
  const script = `${STUBS}\n${substitute(fence, paths, anchors)}\necho "RC=$RC"`;
  const r = run(shell, script, dir, { READY_SEQ: readySeq, ...extraEnv });
  const m = /^RC=(\d+)$/m.exec(r.stdout);
  assert.ok(m, `${shell.name}: no RC line.\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
  let calls = [];
  try { calls = fs.readFileSync(path.join(dir, 'ready-calls.log'), 'utf8').trim().split('\n').filter(Boolean); } catch (e) { /* none */ }
  return { rc: Number(m[1]), calls, stderr: r.stderr };
}

const FENCE = watchFence(GATE);

for (const shell of SHELLS) {
  const t = (name, fn) => test(`${name} [${shell.name}]`, { skip: shell.present ? false : `${shell.name} not on PATH — loop not executed under it` }, fn);

  t('AC7.1: an awaiting ready-run read resumes the watch until met (RC=0 after two ready-run calls)', () => {
    const r = runWatch(shell, FENCE, 'awaiting,met');
    assert.equal(r.rc, 0);
    assert.equal(r.calls.length, 2);
    assert.equal(r.calls[0], `--pr 7 --sha ${SHA}`);
  });

  t('AC7.1: awaiting past the deadline ends RC=124 (checks-pending-timeout)', () => {
    const r = runWatch(shell, FENCE, 'awaiting,awaiting,awaiting', { DATE_MODE: 'jump' });
    assert.equal(r.rc, 124);
    assert.equal(r.calls.length, 1);
  });

  t('red and draft-skip-without-ready-trigger end RC=3', () => {
    for (const state of ['red', 'draft-skip-without-ready-trigger']) {
      const r = runWatch(shell, FENCE, state);
      assert.equal(r.rc, 3, state);
      assert.equal(r.calls.length, 1, state);
    }
  });

  t('read-failed, a failed CLI call, no state and unparseable output end RC=2', () => {
    for (const seq of ['read-failed', '__fail', '__nostate', '__garbage']) {
      const r = runWatch(shell, FENCE, seq);
      assert.equal(r.rc, 2, seq);
    }
  });

  t('met and not-applicable end RC=0 on the first pass', () => {
    for (const state of ['met', 'not-applicable']) {
      const r = runWatch(shell, FENCE, state);
      assert.equal(r.rc, 0, state);
      assert.equal(r.calls.length, 1, state);
    }
  });

  t('go-red controls: removing a loop line flips its observable outcome', () => {
    const awaitingLine = FENCE.split('\n').find((l) => l.includes('[ "$READY" = awaiting ] && PENDING_RUNS=1'));
    assert.ok(awaitingLine, 'the live fence carries the awaiting line');
    const noAwaiting = FENCE.replace(awaitingLine + '\n', '');
    assert.notEqual(noAwaiting, FENCE);
    const base = runWatch(shell, FENCE, 'awaiting,met');
    const mutated = runWatch(shell, noAwaiting, 'awaiting,met');
    assert.equal(base.calls.length, 2);
    assert.equal(mutated.calls.length, 1, 'without the awaiting line the 0) arm breaks green after one call');

    const redLine = FENCE.split('\n').find((l) => l.includes('= red ]'));
    assert.ok(redLine, 'the live fence carries the red line');
    const noRed = FENCE.replace(redLine + '\n', '');
    assert.notEqual(noRed, FENCE);
    assert.equal(runWatch(shell, FENCE, 'red').rc, 3);
    assert.equal(runWatch(shell, noRed, 'red').rc, 0, 'without the red line a red read breaks green');

    // A state-less read must be a failed read: the old extraction printed `undefined` with exit 0.
    const extractLine = FENCE.split('\n').find((l) => l.includes('READY=$(node -e'));
    assert.ok(extractLine && extractLine.includes('||process.exit(2)'), 'the extraction exits non-zero on a missing state');
    const lax = FENCE.replace(extractLine, extractLine.replace('||process.exit(2)', ''));
    assert.notEqual(lax, FENCE);
    assert.equal(runWatch(shell, FENCE, '__nostate').rc, 2);
    assert.notEqual(runWatch(shell, lax, '__nostate').rc, 2, 'a lax extraction reads `undefined` as a state');

    // The CLI-exit guard: __fail prints a valid `met` state and exits non-zero, so only this guard yields RC=2.
    const cliLine = FENCE.split('\n').find((l) => l.includes('bin/ready-run.js'));
    assert.ok(cliLine && cliLine.endsWith(' || { RC=2; break; }'), 'the CLI line carries its exit guard');
    const noCliGuard = FENCE.replace(cliLine, cliLine.slice(0, -' || { RC=2; break; }'.length));
    assert.notEqual(noCliGuard, FENCE);
    assert.equal(runWatch(shell, FENCE, '__fail').rc, 2);
    assert.notEqual(runWatch(shell, noCliGuard, '__fail').rc, 2, 'without the CLI-line guard a failed CLI call is read as met');
  });

  // #3467: gh buckets CANCELLED as `cancel` (exit 0) and ACTION_REQUIRED as `fail` (exit 1); both are held, not green/red.
  const watchEnv = (e) => ({ DATE_MODE: 'jump', ...e });
  const js = (obj) => JSON.stringify(obj);
  const T1 = '2026-11-26T10:00:00Z';
  const T2 = '2026-11-26T11:00:00Z';
  const headRun = (databaseId, conclusion, startedAt) => ({ databaseId, name: 'test', workflowName: 'test', status: 'completed', conclusion, url: 'u', startedAt });

  t('a lone cancelled check (gh exit 0) keeps watching until the bound', () => {
    const r = runWatch(shell, FENCE, 'met', watchEnv({ CHECKS_RC: '0', CHECKS_JSON: js([{ state: 'CANCELLED' }]) }));
    assert.equal(r.rc, 124);
  });

  t('ACTION_REQUIRED (gh exit 1) keeps watching, not red', () => {
    const r = runWatch(shell, FENCE, 'met', watchEnv({ CHECKS_RC: '1', CHECKS_JSON: js([{ state: 'ACTION_REQUIRED' }]) }));
    assert.equal(r.rc, 124);
  });

  t('a real failure beside a held check is still red on the first pass', () => {
    const r = runWatch(shell, FENCE, 'met', watchEnv({ CHECKS_RC: '1', CHECKS_JSON: js([{ name: 'a', state: 'ACTION_REQUIRED' }, { name: 'b', state: 'FAILURE' }]) }));
    assert.equal(r.rc, 1);
  });

  t('a held newest head run keeps watching', () => {
    const r = runWatch(shell, FENCE, 'met', watchEnv({ CHECKS_RC: '0', RUNS_JSON: js([headRun(1, 'cancelled', T1)]) }));
    assert.equal(r.rc, 124);
  });

  t('a cancelled head run superseded by a newer success breaks green', () => {
    const r = runWatch(shell, FENCE, 'met', watchEnv({ CHECKS_RC: '0', RUNS_JSON: js([headRun(1, 'cancelled', T1), headRun(2, 'success', T2)]) }));
    assert.equal(r.rc, 0);
  });

  // #3468: a push-only green head inside the PR-event settle window keeps watching; once the window closes it breaks green.
  t('an open settle window keeps watching until the bound; a closed one breaks green', () => {
    const pushRun = { ...headRun(1, 'success', T1), event: 'push', createdAt: T1 };
    const env = watchEnv({ CHECKS_RC: '0', RUNS_JSON: js([pushRun]) });
    assert.equal(runWatch(shell, FENCE, 'met', env, { prCreatedAt: new Date().toISOString() }).rc, 124);
    assert.equal(runWatch(shell, FENCE, 'met', env, { prCreatedAt: '' }).rc, 124, 'an unreadable PR created-at fails closed');
    assert.equal(runWatch(shell, FENCE, 'met', env).rc, 0);
  });

  t('a failed --json read stops the watch', () => {
    for (const rc of ['0', '1']) {
      const r = runWatch(shell, FENCE, 'met', { CHECKS_RC: rc, JSON_RC: '1' });
      assert.equal(r.rc, 2, `gh exit ${rc}`);
    }
  });

  t('go-red control: without the held-state re-read a cancelled check reads green and ACTION_REQUIRED red', () => {
    const lines = FENCE.split('\n');
    const recheck = lines.findIndex((l) => l.includes('--json name,state'));
    assert.ok(recheck !== -1, 'the live fence carries the --json re-read');
    const end = lines.findIndex((l, i) => i > recheck && l.includes('classify.js'));
    assert.ok(end !== -1, 'the re-read maps states through classify.js');
    const mutated = [...lines.slice(0, recheck), ':', ...lines.slice(end + 1)].join('\n');
    assert.notEqual(mutated, FENCE);
    assert.equal(runWatch(shell, FENCE, 'met', watchEnv({ CHECKS_RC: '0', CHECKS_JSON: js([{ state: 'CANCELLED' }]) })).rc, 124);
    assert.equal(runWatch(shell, mutated, 'met', watchEnv({ CHECKS_RC: '0', CHECKS_JSON: js([{ state: 'CANCELLED' }]) })).rc, 0);
    assert.equal(runWatch(shell, mutated, 'met', watchEnv({ CHECKS_RC: '1', CHECKS_JSON: js([{ state: 'ACTION_REQUIRED' }]) })).rc, 1);
  });

  t('AC7.2: the park-comment fence writes the {resume} sentence as a printf argument', () => {
    const park = parkFence(GATE);
    const RESUME = 'Resume once its workflow is fixed or a post-ready run lands.';
    const record = (fence) => {
      const { dir, paths } = sandbox();
      const gh = 'gh() { while [ $# -gt 0 ]; do if [ "$1" = --body-file ]; then cat "$2" > "$STUB_DIR/body.txt"; fi; shift; done; }';
      const script = `${gh}\nVALUE=wait REASON='check-failed:x' PR=7 ISSUE=9 RESUME='${RESUME}'\n${substitute(fence, paths)}`;
      const r = run(shell, script, dir, {});
      assert.equal(r.status, 0, r.stderr);
      return fs.readFileSync(path.join(dir, 'body.txt'), 'utf8');
    };
    const body = record(park);
    assert.ok(body.trimEnd().endsWith(RESUME), `body must end with the resume sentence: ${body}`);
    assert.doesNotMatch(body, /Resume once green/);
    assert.equal(body, `Parked by merge-verification (wait): check-failed:x on PR #7. ${RESUME}\n`);
    // Go-red: the pre-change fence hard-coded "Resume once green." and never took $RESUME.
    const old = park.replace(/printf '[^\n]*\n/, "printf 'Parked by merge-verification (%s): %s on PR #%s. Resume once green.\\n' \"$VALUE\" \"$REASON\" \"$PR\" > \"{park-comment-path}\"\n");
    assert.notEqual(old, park);
    assert.match(record(old), /Resume once green/);
  });
}

// AC6: the held re-read's template supersession, run as the extracted fence line against the shipped classify.js.
const heldReadLine = (fence) => {
  const hits = fence.split('\n').filter((l) => l.includes('HELD_CONCLUSIONS'));
  assert.equal(hits.length, 1, 'exactly one fence line reads HELD_CONCLUSIONS');
  return hits[0];
};
const TPL = 'Test (${{ matrix.package }}, shard ${{ matrix.shard }}/${{ matrix.total }})';
const EXPS = [1, 2, 3].map((n) => `Test (packages/core, shard ${n}/3)`);
const T1 = '2026-12-06T10:00:00Z';
const T2 = '2026-12-06T11:00:00Z';
function runHeldRead(shell, rows) {
  const { dir, paths } = sandbox();
  fs.writeFileSync(path.join(dir, 'pr-checks-json.json'), JSON.stringify(rows));
  const script = `RC=0\n${substitute(heldReadLine(FENCE), paths)}\necho "RC=$RC"`;
  const r = run(shell, script, dir, {});
  const m = /^RC=(\d+)$/m.exec(r.stdout);
  assert.ok(m, `${shell.name}: no RC line.\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
  return Number(m[1]);
}
const supersededRows = [
  { name: TPL, state: 'CANCELLED', startedAt: T1, workflow: 'ci' },
  ...EXPS.map((name) => ({ name, state: 'SUCCESS', startedAt: T2, workflow: 'ci' })),
];

for (const shell of SHELLS) {
  const t = (name, fn) => test(`${name} [${shell.name}]`, { skip: shell.present ? false : `${shell.name} not on PATH — loop not executed under it` }, fn);

  t('AC6.1: the held re-read keeps the incoming RC when a cancelled template row was superseded by newer expansions', () => {
    assert.equal(runHeldRead(shell, supersededRows), 0);
  });

  t('AC6.2: the held re-read prints 8 when the expansions are older than the cancelled template row', () => {
    assert.equal(runHeldRead(shell, supersededRows), 0, 'control: the superseded fixture keeps the incoming RC');
    const older = supersededRows.map((row, n) => ({ ...row, startedAt: n === 0 ? T2 : T1 }));
    assert.equal(runHeldRead(shell, older), 8);
  });

  t('AC6.3: a failing row still prints 1', () => {
    assert.equal(runHeldRead(shell, [...supersededRows, { name: EXPS[0], state: 'FAILURE', startedAt: T2, workflow: 'ci' }]), 1);
  });
}

test('the fence extractors survive CRLF input and find nothing in a fence-less text', () => {
  assert.equal(watchFence(GATE.replace(/\n/g, '\r\n')).includes('DEADLINE='), true);
  assert.ok(parkFence(GATE.replace(/\n/g, '\r\n')).includes('Parked by merge-verification'));
  assert.equal(WATCH_RE.exec('no fence here'), null);
});
