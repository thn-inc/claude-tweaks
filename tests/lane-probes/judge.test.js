'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseLog, identicalCalls, judgeLines, run } = require('../../tools/lane-probes/judge');
const { build } = require('../../tools/lane-probes/hook-log');

const A = 'toolu_A';
const B = 'toolu_B';
const C = 'toolu_C';
const row = (o) => JSON.stringify(o);

function hookRows({ interrupted, timeout = 10000, bEnd = 1796714390052 } = {}) {
  const cTimeout = timeout === null ? {} : { timeout };
  return [
    { t: 1796714389871, phase: 'start', ev: 'PreToolUse', id: A, cmd: 'echo SLOWMARK-A; date +%s' },
    { t: 1796714390050, phase: 'start', ev: 'PreToolUse', id: B, cmd: 'echo FAST-B; date +%s' },
    { t: bEnd, phase: 'end', ev: 'PreToolUse', id: B },
    { t: 1796714390321, phase: 'start', ev: 'PostToolUse', id: B, cmd: 'echo FAST-B; date +%s', duration: 194 },
    { t: 1796714409872, phase: 'end', ev: 'PreToolUse', id: A },
    { t: 1796714411366, phase: 'start', ev: 'PreToolUse', id: C, cmd: 'echo SLOWMARK-C; sleep 8; date +%s', ...cTimeout },
    { t: 1796714431368, phase: 'end', ev: 'PreToolUse', id: C },
    { t: 1796714439432, phase: 'start', ev: 'PostToolUse', id: C, cmd: 'echo SLOWMARK-C; sleep 8; date +%s', ...cTimeout, duration: 8016, ...(interrupted ? { interrupted: true } : {}) },
  ];
}
const text = (rows, extra = '') => rows.map(row).join('\n') + '\n' + extra;

function judge(fixture, args = []) {
  const out = [];
  const err = [];
  const code = run(['--log', 'x.jsonl', ...args], { stdout: (s) => out.push(s), stderr: (s) => err.push(s), readFile: () => fixture });
  return { out, err, code };
}

const LINE1 = 'wait-outside-time-limit: yes (SLOWMARK-C: hook waited 20.0 s, command 8.0 s, time limit 10.0 s, not interrupted)';
const LINE2 = "parallel-call-held-up: no (FAST-B ended 19.8 s before SLOWMARK-A's hook)";

const identical = (p1, p2) => [
  { t: 1000, phase: 'start', ev: 'PreToolUse', id: 'i1', cmd: 'sleep 3; echo IDENTICAL' },
  { t: 1300, phase: 'start', ev: 'PreToolUse', id: 'i2', cmd: 'sleep 3; echo IDENTICAL' },
  { t: 1400, ev: 'shell-claim', callId: 'i1', shellPid: p1 },
  { t: 1410, ev: 'shell-claim', callId: 'i2', shellPid: p2 },
];

test('AC5.1: subagent fixture prints exactly the two hook lines', () => {
  const r = judge(text(hookRows()));
  assert.deepEqual(r.out, [LINE1, LINE2]);
  assert.equal(r.code, 0);
});

test('AC5.2: interrupted SLOWMARK-C prints no', () => {
  const r = judge(text(hookRows({ interrupted: true })));
  assert.equal(r.out[0], 'wait-outside-time-limit: no (SLOWMARK-C: hook waited 20.0 s, command 8.0 s, time limit 10.0 s, interrupted)');
});

test('AC5.3: FAST-B ending after SLOWMARK-A prints held up', () => {
  const r = judge(text(hookRows({ bEnd: 1796714410372 })));
  assert.equal(r.out[1], "parallel-call-held-up: yes (FAST-B ended 0.5 s after SLOWMARK-A's hook)");
});

test('AC6.1: identical calls with distinct claims print yes', () => {
  const r = judge(text(identical(501, 502)));
  assert.deepEqual(r.out, ['identical-calls: 2 calls, 2 shells, each shell claimed once: yes']);
});

test('AC6.2: same shellPid twice prints no', () => {
  assert.ok(judge(text(identical(501, 501))).out[0].endsWith(': no'));
});

test('AC6.3: a null claim prints no', () => {
  assert.ok(judge(text(identical(501, null))).out[0].endsWith(': no'));
});

test('AC6.4: BANGMARK through the hook prints yes', () => {
  const r = judge(text([{ t: 1, phase: 'start', ev: 'PreToolUse', id: 'x', cmd: 'echo BANGMARK' }]));
  assert.deepEqual(r.out, ['bang-command-through-hook: yes']);
});

test('AC6.5: only BANGCONTROL prints no', () => {
  const r = judge(text([{ t: 1, phase: 'start', ev: 'PreToolUse', id: 'x', cmd: 'echo BANGCONTROL' }]));
  assert.deepEqual(r.out, ['bang-command-through-hook: no']);
});

test('AC6.6: neither prints unknown (no control call)', () => {
  const r = judge(text(hookRows()), ['--question', 'bang-command-through-hook']);
  assert.deepEqual(r.out, ['bang-command-through-hook: unknown (no control call)']);
});

test('identicalCalls is exported and judges the same as the CLI', () => {
  const r = identicalCalls(parseLog(text(identical(501, 502))));
  assert.equal(r.answer, 'yes');
  assert.equal(r.calls, 2);
  assert.equal(r.shells, 2);
});

test('a SLOWMARK-C with no timeout prints unknown', () => {
  const r = judge(text(hookRows({ timeout: null })));
  assert.equal(r.out[0], 'wait-outside-time-limit: unknown (SLOWMARK-C: no timeout field)');
});

test('default output is empty when the log holds no probe lines', () => {
  const r = judge(text([{ t: 1, phase: 'start', ev: 'PreToolUse', id: 'x', cmd: 'ls' }]));
  assert.deepEqual(r.out, []);
  assert.equal(r.code, 0);
});

test('--question identical-calls with no identical pair prints unknown', () => {
  const r = judge(text(hookRows()), ['--question', 'identical-calls']);
  assert.deepEqual(r.out, ['identical-calls: unknown (no two identical calls under 1 s apart)']);
});

test('--log with no value exits 2', () => {
  const err = [];
  assert.equal(run(['--log'], { stdout() {}, stderr: (s) => err.push(s), readFile: () => '' }), 2);
  assert.match(err[0], /^usage:/);
});

test('a truncated JSON line is skipped', () => {
  const r = judge(text(hookRows(), '{"t":17967'));
  assert.deepEqual(r.out, [LINE1, LINE2]);
  assert.equal(r.code, 0);
});

test('an unreadable log exits 1', () => {
  const err = [];
  const code = run(['--log', 'nope'], { stdout() {}, stderr: (s) => err.push(s), readFile: () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); } });
  assert.equal(code, 1);
});

test('a missing --log, unknown flag or unknown question exits 2', () => {
  for (const argv of [[], ['--bogus', 'x'], ['--log', 'f', '--question', 'nope']]) {
    const err = [];
    assert.equal(run(argv, { stdout() {}, stderr: (s) => err.push(s), readFile: () => '' }), 2);
    assert.match(err[0], /^usage:/);
  }
});

const pairAt = (gap) => [
  { t: 1000, phase: 'start', ev: 'PreToolUse', id: 'i1', cmd: 'echo IDENTICAL' },
  { t: 1000 + gap, phase: 'start', ev: 'PreToolUse', id: 'i2', cmd: 'echo IDENTICAL' },
  { t: 1400, ev: 'shell-claim', callId: 'i1', shellPid: 501 },
  { t: 1410, ev: 'shell-claim', callId: 'i2', shellPid: 502 },
];

test('identical calls 999 ms apart pair', () => {
  assert.deepEqual(judge(text(pairAt(999))).out, ['identical-calls: 2 calls, 2 shells, each shell claimed once: yes']);
});

test('identical calls exactly 1000 ms apart do not pair', () => {
  assert.deepEqual(judge(text(pairAt(1000))).out, ['identical-calls: unknown (no two identical calls under 1 s apart)']);
});

test('hook-log build() output round-trips through judgeLines', () => {
  const pre = (id, cmd, timeout) => build({ hook_event_name: 'PreToolUse', tool_use_id: id, tool_input: { command: cmd, timeout } });
  const post = (id, cmd, timeout, interrupted) => build({ hook_event_name: 'PostToolUse', tool_use_id: id, tool_input: { command: cmd, timeout }, tool_response: { duration_ms: 8016, interrupted } });
  const cmd = 'echo SLOWMARK-C; sleep 8';
  const lines = (interrupted) => {
    const start = { ...pre(C, cmd, 10000), t: 1000 };
    return [start, { ...start, t: 21000, phase: 'end' }, { ...post(C, cmd, 10000, interrupted), t: 29000 }];
  };
  assert.deepEqual(judgeLines(lines(false)).slice(0, 1), ['wait-outside-time-limit: yes (SLOWMARK-C: hook waited 20.0 s, command 8.0 s, time limit 10.0 s, not interrupted)']);
  assert.deepEqual(judgeLines(lines(true)).slice(0, 1), ['wait-outside-time-limit: no (SLOWMARK-C: hook waited 20.0 s, command 8.0 s, time limit 10.0 s, interrupted)']);
});

test('parallel-call-held-up unknown branches', () => {
  const q = (rows) => judgeLines(rows, { question: 'parallel-call-held-up' })[0];
  const a = { t: 1, phase: 'start', ev: 'PreToolUse', id: A, cmd: 'echo SLOWMARK-A' };
  const b = { t: 2, phase: 'start', ev: 'PreToolUse', id: B, cmd: 'echo FAST-B' };
  assert.equal(q([a]), 'parallel-call-held-up: unknown (no FAST-B call)');
  assert.equal(q([b]), 'parallel-call-held-up: unknown (no SLOWMARK-A call)');
  assert.equal(q([a, b, { t: 3, phase: 'end', ev: 'PreToolUse', id: B }]), 'parallel-call-held-up: unknown (no SLOWMARK-A hook end line)');
  assert.equal(q([a, b, { t: 3, phase: 'end', ev: 'PreToolUse', id: A }]), 'parallel-call-held-up: unknown (no FAST-B hook end line)');
});

test('wait-outside-time-limit unknown branches', () => {
  const q = (rows) => judgeLines(rows, { question: 'wait-outside-time-limit' })[0];
  const start = { t: 1, phase: 'start', ev: 'PreToolUse', id: C, cmd: 'echo SLOWMARK-C', timeout: 10000 };
  const post = { t: 9, phase: 'start', ev: 'PostToolUse', id: C, cmd: 'echo SLOWMARK-C', timeout: 10000, duration: 5 };
  assert.equal(q([]), 'wait-outside-time-limit: unknown (no SLOWMARK-C call)');
  assert.equal(q([start, { ...post, duration: undefined }]), 'wait-outside-time-limit: unknown (SLOWMARK-C: no duration field)');
  assert.equal(q([start, post]), 'wait-outside-time-limit: unknown (SLOWMARK-C: no PreToolUse end line)');
});

test('skipped unparseable lines are counted on stderr and verdicts are unchanged', () => {
  const r = judge(text(hookRows(), '{"t":17967\nnot json\n[1]\n'));
  assert.deepEqual(r.out, [LINE1, LINE2]);
  assert.deepEqual(r.err, ['judge: skipped 3 unparseable line(s)']);
  assert.deepEqual(judge(text(hookRows())).err, []);
});
