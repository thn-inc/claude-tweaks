#!/usr/bin/env node
'use strict';
// tools/lane-probes/judge.js — #6853: turns a lane-probe log (JSONL written by hook-log.js and
// shell-claim.js) into one answer line per question:
//
//   node tools/lane-probes/judge.js --log <file> [--question <name>]
//
// Questions: wait-outside-time-limit, parallel-call-held-up, identical-calls, bang-command-through-hook.
// By default a question's line is printed only when the log holds a line from that question's probe
// (hook questions: a cmd containing SLOWMARK or FAST-B; identical-calls: a shell-claim line; bang: a cmd
// containing BANG). --question prints that one question's line whatever the log holds, unknown (...)
// when its calls are missing.
//
// Exit codes: 0 printed; 1 log unreadable; 2 usage.
// Seam: run(argv, deps) returns the exit code; deps holds stdout, stderr and readFile.

const fs = require('node:fs');

const USAGE = 'usage: node tools/lane-probes/judge.js --log <file> [--question <name>]';
const QUESTIONS = ['wait-outside-time-limit', 'parallel-call-held-up', 'identical-calls', 'bang-command-through-hook'];

const realDeps = {
  stdout: (s) => process.stdout.write(`${s}\n`),
  stderr: (s) => process.stderr.write(`${s}\n`),
  readFile: (p) => fs.readFileSync(p, 'utf8'),
};

// stats.skipped, when given, counts the lines dropped as unparseable.
function parseLog(text, stats) {
  const out = [];
  for (const raw of String(text).split('\n')) {
    const s = raw.trim();
    if (!s) continue;
    try {
      const v = JSON.parse(s);
      if (v && typeof v === 'object' && !Array.isArray(v)) out.push(v);
      else if (stats) stats.skipped++;
    } catch (_) { if (stats) stats.skipped++; /* truncated or foreign line */ }
  }
  return out;
}

const has = (l, needle) => typeof l.cmd === 'string' && l.cmd.includes(needle);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const secs = (ms) => (ms / 1000).toFixed(1);
const pre = (lines, phase, id) => lines.find((l) => l.ev === 'PreToolUse' && l.phase === phase && l.id === id);
const startOf = (lines, mark) => lines.find((l) => l.ev === 'PreToolUse' && l.phase === 'start' && has(l, mark));

function waitOutsideTimeLimit(lines) {
  const name = 'wait-outside-time-limit';
  const start = startOf(lines, 'SLOWMARK-C');
  if (!start) return `${name}: unknown (no SLOWMARK-C call)`;
  const end = pre(lines, 'end', start.id);
  const post = lines.find((l) => l.ev === 'PostToolUse' && l.phase === 'start' && l.id === start.id);
  if (!post) return `${name}: no (SLOWMARK-C: no PostToolUse line)`;
  if (!isNum(start.timeout)) return `${name}: unknown (SLOWMARK-C: no timeout field)`;
  if (!isNum(post.duration)) return `${name}: unknown (SLOWMARK-C: no duration field)`;
  if (!end || !isNum(end.t) || !isNum(start.t)) return `${name}: unknown (SLOWMARK-C: no PreToolUse end line)`;
  const interrupted = post.interrupted === true;
  const figures = `hook waited ${secs(end.t - start.t)} s, command ${secs(post.duration)} s, time limit ${secs(start.timeout)} s, ${interrupted ? 'interrupted' : 'not interrupted'}`;
  return `${name}: ${interrupted ? 'no' : 'yes'} (SLOWMARK-C: ${figures})`;
}

function parallelCallHeldUp(lines) {
  const name = 'parallel-call-held-up';
  const a = startOf(lines, 'SLOWMARK-A');
  const b = startOf(lines, 'FAST-B');
  if (!b) return `${name}: unknown (no FAST-B call)`;
  if (!a) return `${name}: unknown (no SLOWMARK-A call)`;
  const aEnd = pre(lines, 'end', a.id);
  const bEnd = pre(lines, 'end', b.id);
  if (!aEnd) return `${name}: unknown (no SLOWMARK-A hook end line)`;
  if (!bEnd) return `${name}: unknown (no FAST-B hook end line)`;
  const d = aEnd.t - bEnd.t;
  return d > 0
    ? `${name}: no (FAST-B ended ${secs(d)} s before SLOWMARK-A's hook)`
    : `${name}: yes (FAST-B ended ${secs(-d)} s after SLOWMARK-A's hook)`;
}

function identicalCalls(lines) {
  const starts = lines.filter((l) => l.ev === 'PreToolUse' && l.phase === 'start' && typeof l.cmd === 'string' && isNum(l.t));
  let pair = null;
  for (let i = 0; i < starts.length && !pair; i++) {
    for (let j = i + 1; j < starts.length; j++) {
      if (starts[i].cmd === starts[j].cmd && starts[i].id !== starts[j].id && Math.abs(starts[i].t - starts[j].t) < 1000) { pair = [starts[i], starts[j]]; break; }
    }
  }
  if (!pair) return { answer: 'unknown', calls: 0, shells: 0, line: 'identical-calls: unknown (no two identical calls under 1 s apart)' };
  const ids = pair.map((p) => p.id);
  const claims = lines.filter((l) => l.ev === 'shell-claim' && ids.includes(l.callId));
  const shells = new Set(claims.map((c) => c.shellPid).filter((p) => p !== null && p !== undefined)).size;
  const per = ids.map((id) => claims.filter((c) => c.callId === id));
  const ok = per.every((c) => c.length === 1 && c[0].shellPid !== null && c[0].shellPid !== undefined) && shells === 2;
  const answer = ok ? 'yes' : 'no';
  return { answer, calls: 2, shells, line: `identical-calls: 2 calls, ${shells} shells, each shell claimed once: ${answer}` };
}

function bangCommandThroughHook(lines) {
  const name = 'bang-command-through-hook';
  const pres = lines.filter((l) => l.ev === 'PreToolUse');
  if (pres.some((l) => has(l, 'BANGMARK'))) return `${name}: yes`;
  if (pres.some((l) => has(l, 'BANGCONTROL'))) return `${name}: no`;
  return `${name}: unknown (no control call)`;
}

const PROBES = {
  hook: (lines) => lines.some((l) => has(l, 'SLOWMARK') || has(l, 'FAST-B')),
  claim: (lines) => lines.some((l) => l.ev === 'shell-claim'),
  bang: (lines) => lines.some((l) => has(l, 'BANG')),
};
const ANSWER = {
  'wait-outside-time-limit': { probe: 'hook', fn: waitOutsideTimeLimit },
  'parallel-call-held-up': { probe: 'hook', fn: parallelCallHeldUp },
  'identical-calls': { probe: 'claim', fn: (l) => identicalCalls(l).line },
  'bang-command-through-hook': { probe: 'bang', fn: bangCommandThroughHook },
};

function judgeLines(lines, { question } = {}) {
  if (question) return [ANSWER[question].fn(lines)];
  return QUESTIONS.filter((q) => PROBES[ANSWER[q].probe](lines)).map((q) => ANSWER[q].fn(lines));
}

function run(argv, deps = {}) {
  const d = { ...realDeps, ...deps };
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    if ((flag !== '--log' && flag !== '--question') || argv[i + 1] === undefined) { d.stderr(USAGE); return 2; }
    opts[flag.slice(2)] = argv[i + 1];
  }
  if (!opts.log || (opts.question !== undefined && !QUESTIONS.includes(opts.question))) { d.stderr(USAGE); return 2; }
  let text;
  try { text = d.readFile(opts.log); } catch (e) { d.stderr(`judge: cannot read ${opts.log}: ${e.code || e.message}`); return 1; }
  const stats = { skipped: 0 };
  const lines = parseLog(text, stats);
  if (stats.skipped > 0) d.stderr(`judge: skipped ${stats.skipped} unparseable line(s)`);
  for (const line of judgeLines(lines, { question: opts.question })) d.stdout(line);
  return 0;
}

module.exports = { parseLog, identicalCalls, judgeLines, run };

if (require.main === module) process.exitCode = run(process.argv.slice(2));
