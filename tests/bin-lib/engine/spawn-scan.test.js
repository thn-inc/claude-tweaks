'use strict';
// The engine starts a process in one place (#6383): lib/engine/worker.js, where every start goes through the sandbox
// guard. Any other file under lib/engine/ that loads child_process or calls a spawn function is a way around it.
//
// What the scan does not see (recall limits): `process.getBuiltinModule('child_process')`, a computed key
// (`cp[name](...)`), and an engine file that requires another plugin/bin/lib module which spawns. A `.mjs` or `.cjs`
// file in the tree is an offender, because the CommonJS comment stripper cannot judge it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('../../helpers/strip-comments');
const { readText } = require('../../helpers/read-skill');

const ENGINE_DIR = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const ALLOWED = 'worker.js';
// The calls worker.js makes today: a drop here means the matcher has gone blind to a shape it used to see.
const ALLOWED_CALL_FLOOR = 3;
const NAMES = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
const ANY = NAMES.join('|');
const MODULE = "(?:node:)?child_process";
const REQUIRE_CP = new RegExp(`\\brequire\\(\\s*(['"\`])${MODULE}\\1\\s*\\)`, 'g');
const IMPORT_CP = [
  new RegExp(`\\bimport\\s*\\(\\s*(['"\`])${MODULE}\\1`, 'g'),
  new RegExp(`\\bimport\\b[^;()]*?\\bfrom\\s*(['"])${MODULE}\\1`, 'g'),
  new RegExp(`\\bimport\\s*(['"])${MODULE}\\1`, 'g'),
];

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && /\.[cm]?js$/.test(entry.name)) out.push(full);
  }
  return out;
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

// -> [{ line, kind, what }]: each load of child_process, each call of a spawn function, and each text a matcher read that
// the stripper mis-parsed (line 0). A regex's own `.exec(` is not a spawn, so `exec` counts only as a bare name or on an
// object the file bound to child_process.
function spawnSites(raw) {
  const kept = stripComments(raw);
  const blank = stripComments(raw, { literals: 'blank' });
  const sites = [];
  for (const [mode, text] of [['keep', kept], ['blank', blank]]) {
    const verdict = stripperVerdict(raw, text);
    if (verdict !== 'ok') sites.push({ line: 0, kind: 'verdict', what: `${STRIPPER_VERDICT_MESSAGES[verdict]} (${mode} mode)` });
  }
  for (const m of kept.matchAll(REQUIRE_CP)) sites.push({ line: lineOf(kept, m.index), kind: 'load', what: 'require of child_process' });
  for (const re of IMPORT_CP) {
    for (const m of kept.matchAll(re)) sites.push({ line: lineOf(kept, m.index), kind: 'load', what: 'import of child_process' });
  }
  const bound = [...kept.matchAll(new RegExp(`(?:const|let|var)\\s+(\\w+)\\s*=\\s*require\\(\\s*['"\`]${MODULE}['"\`]\\s*\\)`, 'g'))].map((m) => m[1]);
  const calls = [
    [new RegExp(`(?<![.\\w$])(?:${ANY})\\s*\\(`, 'g'), 'a bare call'],
    [new RegExp(`\\.\\s*(?:${NAMES.filter((n) => n !== 'exec').join('|')})\\s*\\(`, 'g'), 'a member call'],
  ];
  if (bound.length > 0) calls.push([new RegExp(`\\b(?:${bound.join('|')})\\s*\\.\\s*(?:${ANY})\\s*\\(`, 'g'), 'a call on child_process']);
  for (const [re, what] of calls) {
    for (const m of blank.matchAll(re)) {
      if (/function\s*$/.test(blank.slice(Math.max(0, m.index - 9), m.index))) continue; // a declaration, not a call
      sites.push({ line: lineOf(blank, m.index), kind: 'call', what: `${what}: ${m[0].replace(/\s+/g, '')}` });
    }
  }
  return sites;
}

// The offenders of one file, by name and text: a module the scan cannot judge is one itself.
function offendersOf(name, raw) {
  if (!name.endsWith('.js')) return [`${name}: an ES module or .cjs file in the engine, which the scan cannot judge`];
  const sites = spawnSites(raw);
  return (name === ALLOWED ? sites.filter((s) => s.kind === 'verdict') : sites).map((s) => `${name}:${s.line}  ${s.what}`);
}

// The matched sites; the verdicts are left out here, because an `import` line is not a CommonJS module body.
const shape = (src) => spawnSites(src).filter((s) => s.kind !== 'verdict').map((s) => `${s.line}:${s.kind}`);

test('the scan finds each call shape and ignores a comment (go-red self-test)', () => {
  assert.deepEqual(shape("const cp = require('child_process');"), ['1:load']);
  assert.deepEqual(shape('const cp = require("node:child_process");'), ['1:load']);
  assert.deepEqual(shape("const { spawn } = require('node:child_process');\nspawn('x', []);"), ['1:load', '2:call']);
  assert.deepEqual(shape("const cp = require('child_process');\ncp.spawn('x', []);"), ['1:load', '2:call', '2:call']);
  assert.deepEqual(shape('const f = deps.execFileSync(a, b);'), ['1:call']);
  assert.deepEqual(shape('execFileSync(a, b);'), ['1:call']);
  assert.deepEqual(shape('x = fork (a);'), ['1:call']);
  assert.deepEqual(shape("const c = require('child_process');\nc.exec('ls');"), ['1:load', '2:call']);
  assert.deepEqual(shape("const m = await import('node:child_process');"), ['1:load']);
  assert.deepEqual(shape("import { spawn } from 'node:child_process';"), ['1:load']);
  assert.deepEqual(shape("import cp from 'child_process';"), ['1:load']);
  assert.deepEqual(shape("import 'child_process';"), ['1:load']);
  assert.deepEqual(shape('// spawn(x) and require("child_process")\n/* execSync(y) */\nconst a = 1;'), []);
  assert.deepEqual(shape("const s = 'spawn(x)';\nconst m = /a/.exec(s);\nfunction spawn(a) { return a; }"), []);
});

test('a text the stripper mis-parses is an offender, in either mode (go-red self-test)', () => {
  const message = (mode) => `${STRIPPER_VERDICT_MESSAGES.misparsed} (${mode} mode)`;
  // Both texts blank the live code after a regex holding a quote.
  const both = "if (a) /'/.test(a); const b = 'p//q'; const c = 1;";
  assert.deepEqual(spawnSites(both), [{ line: 0, kind: 'verdict', what: message('keep') }, { line: 0, kind: 'verdict', what: message('blank') }]);
  // Only the blank text does: a template literal body is blanked around a quote the regex hid. No plant that only the
  // keep text mis-parses was found.
  const blankOnly = "if (a) /\"/.test(a); const b = `p//q`; const c = 1;";
  assert.deepEqual(spawnSites(blankOnly), [{ line: 0, kind: 'verdict', what: message('blank') }]);
  assert.deepEqual(offendersOf(ALLOWED, both), [`${ALLOWED}:0  ${message('keep')}`, `${ALLOWED}:0  ${message('blank')}`]);
  assert.deepEqual(offendersOf('x.mjs', "import 'a';"), ['x.mjs: an ES module or .cjs file in the engine, which the scan cannot judge']);
});

test('only worker.js loads child_process or calls a spawn function under lib/engine/', () => {
  const files = walk(ENGINE_DIR);
  assert.ok(files.filter((f) => f.endsWith('.js')).length >= 4, `expected at least 4 engine files, walked ${files.length}`);
  const offenders = [];
  let allowedCalls = 0;
  for (const file of files) {
    const rel = path.relative(ENGINE_DIR, file).split(path.sep).join('/');
    const raw = readText(file);
    if (rel === ALLOWED) allowedCalls += spawnSites(raw).filter((s) => s.kind === 'call').length;
    offenders.push(...offendersOf(rel, raw));
  }
  assert.ok(allowedCalls >= ALLOWED_CALL_FLOOR, `worker.js holds ${allowedCalls} spawn calls, fewer than ${ALLOWED_CALL_FLOOR}: the matcher has gone blind`);
  assert.deepEqual(offenders, [], 'start a process only in worker.js, behind the sandbox guard');
});
