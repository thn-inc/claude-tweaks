'use strict';
// Guard for #7014 (AC7.1): a workerSteps( call outside plugin/bin/lib/engine/shapes.js is allowed only as a read of one
// named step, workerSteps(proc).get('build.implement'). A read that depends on a route (every step, a list, a count) goes
// through routeWorkerSteps(proc, route), so the small route's reads cannot quietly widen to the medium route's stations.
// Scope: every .js file under plugin/bin and tools. A call matches at an identifier boundary on the left, so
// routeWorkerSteps( does not match and shapes.workerSteps( does; its balanced argument list must be followed by .get(.
// Recall limits: it reads literal-blanked text through the shared comment stripper, so a call written under another
// name (a destructured alias such as const ws = workerSteps; ws(proc), or a computed property such as
// shapes['workerSteps']) is not seen, and a ?.get( read does not count as a .get( read.
// A stripper mis-parse is an offender, never a clean file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('../../helpers/strip-comments');
const { readText } = require('../../helpers/read-skill');

const REPO = path.join(__dirname, '..', '..', '..');
const ROOTS = ['plugin/bin', 'tools'];
const SHAPES = 'plugin/bin/lib/engine/shapes.js';
// A file that is not CommonJS cannot be judged by the stripper's compile oracle; it is scanned as raw text instead
// (comments and literals included, so the scan only over-reports). Removal condition: the file stops being an ES module.
const RAW_SCANNED = new Set(['tools/review-replay/replay.workflow.js']);
const FILE_FLOOR = 400;
const ALLOWED_FLOOR = 3;

// { offenders: [{ rel, line, text }], allowed, verdict } for one file's raw text.
function checkWorkerStepsCalls(rel, raw) {
  let code = stripComments(raw, { literals: 'blank' });
  const verdict = stripperVerdict(raw, code);
  const offenders = [];
  if (verdict === 'unparseable' && RAW_SCANNED.has(rel)) code = raw;
  else if (verdict !== 'ok') {
    offenders.push({ rel, line: 1, text: STRIPPER_VERDICT_MESSAGES[verdict] });
    return { offenders, allowed: 0, verdict };
  }
  const lines = raw.split('\n');
  let allowed = 0;
  const re = /(?<![A-Za-z0-9_$])workerSteps\s*\(/g;
  let m;
  while ((m = re.exec(code))) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < code.length && depth > 0; i++) {
      if (code[i] === '(') depth++;
      else if (code[i] === ')') depth--;
    }
    if (depth === 0 && /^\s*\.get\(/.test(code.slice(i, i + 40))) {
      allowed++;
      continue;
    }
    const line = code.slice(0, m.index).split('\n').length;
    offenders.push({ rel, line, text: lines[line - 1].trim() });
  }
  return { offenders, allowed, verdict };
}

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules') continue;
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(abs, out);
    else if (ent.isFile() && /\.[cm]?js$/.test(ent.name)) out.push(abs);
  }
  return out;
}

test('AC7.1: no workerSteps( call outside shapes.js but a .get( read', () => {
  const files = ROOTS.flatMap((r) => walk(path.join(REPO, r)));
  assert.ok(files.length >= FILE_FLOOR, 'walked only ' + files.length + ' files, expected at least ' + FILE_FLOOR);
  const offenders = [];
  let allowed = 0;
  const texts = new Map();
  for (const abs of files) {
    const rel = path.relative(REPO, abs).split(path.sep).join('/');
    const raw = readText(abs);
    texts.set(rel, raw);
    if (rel === SHAPES) continue;
    const r = checkWorkerStepsCalls(rel, raw);
    offenders.push(...r.offenders);
    allowed += r.allowed;
  }
  assert.deepStrictEqual(offenders, []);
  for (const rel of RAW_SCANNED) {
    assert.ok(texts.has(rel), rel + ' is raw-scanned but the walk did not read it');
    const raw = texts.get(rel);
    assert.equal(stripperVerdict(raw, stripComments(raw, { literals: 'blank' })), 'unparseable', rel + ' no longer needs the raw-scan carve-out');
  }
  assert.ok(allowed >= ALLOWED_FLOOR, 'matched only ' + allowed + ' .get( reads, expected at least ' + ALLOWED_FLOOR);
});

test('AC7.1 go-red: a planted workerSteps(proc).values() is an offender', () => {
  const real = readText(path.join(REPO, 'plugin/bin/lib/engine/conventions.js'));
  assert.ok(real.includes("routeWorkerSteps(proc, 'small')"), 'conventions.js no longer holds the call this case plants over');
  assert.deepStrictEqual(checkWorkerStepsCalls('conventions.js', real).offenders, []);
  const planted = real.replace("routeWorkerSteps(proc, 'small')", 'workerSteps(proc)');
  const r = checkWorkerStepsCalls('conventions.js', planted);
  const line = planted.split('\n').findIndex((l) => l.includes('workerSteps(proc).values()')) + 1;
  assert.equal(r.offenders.length, 1);
  assert.equal(r.offenders[0].line, line);
  assert.match(r.offenders[0].text, /workerSteps\(proc\)\.values\(\)/);
});

test('go-red: shapes.workerSteps(ctx.process).values(), a call split over lines, and a call after a template literal holding "//" are offenders', () => {
  assert.equal(checkWorkerStepsCalls('a.js', 'const v = shapes.workerSteps(ctx.process).values();\n').offenders.length, 1);
  const split = 'const v = workerSteps(\n  proc,\n).values();\n';
  const r = checkWorkerStepsCalls('a.js', split);
  assert.equal(r.offenders.length, 1);
  assert.equal(r.offenders[0].line, 1);
  const afterTemplate = 'const t = `a // b`;\nconst v = workerSteps(proc).size;\n';
  const r2 = checkWorkerStepsCalls('a.js', afterTemplate);
  assert.equal(r2.offenders.length, 1);
  assert.equal(r2.offenders[0].line, 2);
});

test('a .get( read is allowed; routeWorkerSteps( is not matched; a workerSteps( inside a string or comment is not a call', () => {
  const ok = checkWorkerStepsCalls('a.js', "const s = workerSteps(proc).get('build.implement');\nconst t = shapes.workerSteps(a(b)).get(\n  'x');\n");
  assert.deepStrictEqual(ok.offenders, []);
  assert.equal(ok.allowed, 2);
  const notCalls = "const a = routeWorkerSteps(proc, 'small').values();\n// workerSteps(proc).values()\nconst b = 'workerSteps(proc).values()';\nconst c = `workerSteps(proc).values()`;\n/* workerSteps(x) */\n";
  const r = checkWorkerStepsCalls('a.js', notCalls);
  assert.deepStrictEqual(r.offenders, []);
  assert.equal(r.allowed, 0);
});

test('an unparseable file is an offender unless listed in RAW_SCANNED, where it is read raw', () => {
  const esm = 'export const x = workerSteps(p).get("a");\n';
  const unlisted = checkWorkerStepsCalls('plugin/bin/lib/engine/status.js', esm);
  assert.equal(unlisted.verdict, 'unparseable');
  assert.equal(unlisted.offenders.length, 1);
  assert.equal(unlisted.offenders[0].text, STRIPPER_VERDICT_MESSAGES.unparseable);
  const listed = checkWorkerStepsCalls('tools/review-replay/replay.workflow.js', esm);
  assert.equal(listed.verdict, 'unparseable');
  assert.deepStrictEqual(listed.offenders, []);
  assert.equal(listed.allowed, 1);
  assert.equal(checkWorkerStepsCalls('tools/review-replay/replay.workflow.js', 'export const x = workerSteps(p).values();\n').offenders.length, 1);
});

test('a stripper mis-parse is an offender (planted: a regex right after ")" that blanks a workerSteps( call)', () => {
  const planted = 'if (a) /`/.test(b);\nconst v = workerSteps(proc).values();\nconst z = `x`;\n';
  const r = checkWorkerStepsCalls('a.js', planted);
  assert.equal(r.verdict, 'misparsed');
  assert.equal(r.offenders.length, 1);
  assert.equal(r.offenders[0].text, STRIPPER_VERDICT_MESSAGES.misparsed);
});
