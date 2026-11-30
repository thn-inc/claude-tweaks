'use strict';
// The engine starts a process in one place (#6383): lib/engine/worker.js, where every start goes through the sandbox
// guard. Any other file under lib/engine/ that loads child_process or calls a spawn function is a way around it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('../../helpers/strip-comments');
const { readText } = require('../../helpers/read-skill');

const ENGINE_DIR = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const ALLOWED = 'worker.js';
const NAMES = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
const ANY = NAMES.join('|');
const REQUIRE_CP = /\brequire\(\s*(['"`])(?:node:)?child_process\1\s*\)/g;

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

// -> [{ line, what }]: each load of child_process and each call of a spawn function in `raw`. A regex's own
// `.exec(` is not a spawn, so `exec` counts only as a bare name or on an object the file bound to child_process.
function spawnSites(raw) {
  const kept = stripComments(raw);
  const blank = stripComments(raw, { literals: 'blank' });
  const sites = [];
  for (const m of kept.matchAll(REQUIRE_CP)) sites.push({ line: lineOf(kept, m.index), what: 'require of child_process' });
  const bound = [...kept.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*require\(\s*['"`](?:node:)?child_process['"`]\s*\)/g)].map((m) => m[1]);
  const calls = [
    [new RegExp(`(?<![.\\w$])(?:${ANY})\\s*\\(`, 'g'), 'a bare call'],
    [new RegExp(`\\.\\s*(?:${NAMES.filter((n) => n !== 'exec').join('|')})\\s*\\(`, 'g'), 'a member call'],
  ];
  if (bound.length > 0) calls.push([new RegExp(`\\b(?:${bound.join('|')})\\s*\\.\\s*(?:${ANY})\\s*\\(`, 'g'), 'a call on child_process']);
  for (const [re, what] of calls) {
    for (const m of blank.matchAll(re)) {
      if (/function\s*$/.test(blank.slice(Math.max(0, m.index - 9), m.index))) continue; // a declaration, not a call
      sites.push({ line: lineOf(blank, m.index), what: `${what}: ${m[0].replace(/\s+/g, '')}` });
    }
  }
  const verdict = stripperVerdict(raw, blank);
  if (verdict !== 'ok') sites.push({ line: 0, what: STRIPPER_VERDICT_MESSAGES[verdict] });
  return sites;
}

test('the scan finds each call shape and ignores a comment, and a mis-parse is an offender (go-red self-test)', () => {
  const what = (src) => spawnSites(src).map((s) => s.line);
  assert.deepEqual(what("const cp = require('child_process');"), [1]);
  assert.deepEqual(what('const cp = require("node:child_process");'), [1]);
  assert.deepEqual(what("const { spawn } = require('node:child_process');\nspawn('x', []);"), [1, 2]);
  assert.ok(what("const cp = require('child_process');\ncp.spawn('x', []);").includes(2));
  assert.ok(what('const f = deps.execFileSync(a, b);').includes(1));
  assert.ok(what('execFileSync(a, b);').includes(1));
  assert.ok(what('x = fork (a);').includes(1));
  assert.ok(what("const c = require('child_process');\nc.exec('ls');").includes(2));
  assert.deepEqual(what('// spawn(x) and require("child_process")\n/* execSync(y) */\nconst a = 1;'), []);
  assert.deepEqual(what("const s = 'spawn(x)';\nconst m = /a/.exec(s);\nfunction spawn(a) { return a; }"), []);
  const misparsed = spawnSites("if (a) /'/.test(a); const b = 'p//q'; const c = 1;");
  assert.deepEqual(misparsed, [{ line: 0, what: STRIPPER_VERDICT_MESSAGES.misparsed }]);
});

test('only worker.js loads child_process or calls a spawn function under lib/engine/', () => {
  const files = walk(ENGINE_DIR);
  assert.ok(files.length >= 4, `expected at least 4 engine files, walked ${files.length}`);
  const offenders = [];
  let allowedSites = 0;
  for (const file of files) {
    const rel = path.relative(ENGINE_DIR, file).split(path.sep).join('/');
    const sites = spawnSites(readText(file));
    if (rel === ALLOWED) {
      allowedSites += sites.filter((s) => s.line !== 0).length;
      offenders.push(...sites.filter((s) => s.line === 0).map((s) => `${rel}: ${s.what}`));
    } else {
      offenders.push(...sites.map((s) => `${rel}:${s.line}  ${s.what}`));
    }
  }
  assert.ok(allowedSites >= 1, 'worker.js holds no spawn site: the matcher has gone blind');
  assert.deepEqual(offenders, [], 'start a process only in worker.js, behind the sandbox guard');
});
