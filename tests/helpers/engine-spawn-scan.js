'use strict';
// The matcher and the walk behind the engine's process-start scan (#6383): spawn-scan.test.js enforces it over lib/engine/,
// and test-step.test.js asserts its own module through the same functions, so the two cannot drift.
//
// What the scan does not see (recall limits): `process.getBuiltinModule('child_process')`, a computed key
// (`cp[name](...)`), and an engine file that requires another plugin/bin/lib module which spawns. A `.mjs` or `.cjs`
// file in the tree is an offender, because the CommonJS comment stripper cannot judge it.
//
// The stripper functions are handed in (`spawnScan({ stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES })`), so
// each suite that scans is itself the caller of the shared stripper that tests/strip-comments-callers-twin.test.js counts.
const fs = require('node:fs');
const path = require('node:path');

const ENGINE_DIR = path.join(__dirname, '..', '..', 'plugin', 'bin', 'lib', 'engine');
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
function spawnSitesWith({ stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES }, raw) {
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

const spawnScan = (stripper) => ({ ENGINE_DIR, walk, spawnSites: (raw) => spawnSitesWith(stripper, raw) });

module.exports = { spawnScan };
