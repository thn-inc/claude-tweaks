'use strict';
// Who reads a grant label, and who reads the card's guarded list (#6812). A grant label counts only as the last change an
// admin made to it (lib/engine/admin-labels.js), so no other engine file asks a label list whether it holds
// auto:build or auto:merge, and the engine's own guarded globs are added in one place (facts.guardedGlobs), so no other
// file reads the card's list directly.
//
// Offenders, over every lib/engine/*.js with comments stripped (the shared stripper):
//   - an .includes( call whose arguments name AUTO_BUILD, AUTO_MERGE, LABELS.AUTO_BUILD, LABELS.AUTO_MERGE, 'auto:build',
//     'auto:merge' (and, #6816, SET_ASIDE, 'set-aside' and 'priority:high|medium|low'; and, #7019, EDIT_LEFT and 'edit-left'), in a file but admin-labels.js, facts.js and small-route.js (small-route.js is shared with v6's queue pull)
//   - a .guarded member read in a file but facts.js, and in check.js but on the one line that lists the card's globs
//     against merge-sensitive-paths
//   - a hasLabel( call whose arguments name one of those tokens, in the same files (admit.js's hasLabel wraps .includes( over
//     an issue's labels, so it would read the presence again)
//   - a text the stripper mis-parses, in either mode
// Recall limits: a label name reached through another local (const want = LABELS.AUTO_BUILD; x.includes(want)), a
// computed member (card['guarded']), an .includes( on a line another name wraps, a grant label handed to a wrapper other than
// hasLabel(, and a hasLabel( whose label arrives through a local. The floor below keeps the matcher from going blind without a red.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('../../helpers/strip-comments');

const ENGINE_DIR = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine');
const INCLUDES_ALLOWED = ['admin-labels.js', 'facts.js', 'small-route.js'];
const GUARDED_ALLOWED = ['facts.js', 'check.js'];
const CHECK_GUARDED_LINE = /listOf\(card\.guarded\)/;
const FILES_FLOOR = 40;

const GRANT_TOKEN = /\b(?:LABELS\s*\.\s*)?(?:AUTO_(?:BUILD|MERGE)|SET_ASIDE|EDIT_LEFT)\b|(['"`])auto:(?:build|merge)\1|(['"`])set-aside\2|(['"`])priority:(?:high|medium|low)\3|(['"`])edit-left\4/;
const lineOf = (text, offset) => text.slice(0, offset).split('\n').length;

// The text between the parens opened at text[open], balanced; keep-mode text and blank-mode text have the same offsets.
function argsAt(blank, keep, open) {
  let depth = 0;
  for (let i = open; i < blank.length; i++) {
    if (blank[i] === '(') depth++;
    else if (blank[i] === ')' && --depth === 0) return keep.slice(open + 1, i);
  }
  return keep.slice(open + 1);
}

// -> { verdicts, includes, wrapped, guarded }: the sites of one file's text, each { line, text }
function sitesOf(raw) {
  const keep = stripComments(raw);
  const blank = stripComments(raw, { literals: 'blank' });
  const verdicts = [['keep', keep], ['blank', blank]]
    .map(([mode, text]) => ({ mode, verdict: stripperVerdict(raw, text) }))
    .filter((v) => v.verdict !== 'ok')
    .map((v) => ({ line: 0, text: `${STRIPPER_VERDICT_MESSAGES[v.verdict]} (${v.mode} mode)` }));
  const lineText = (offset) => keep.split('\n')[lineOf(keep, offset) - 1];
  const includes = [];
  for (const m of blank.matchAll(/\.\s*includes\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    if (GRANT_TOKEN.test(argsAt(blank, keep, open))) includes.push({ line: lineOf(keep, m.index), text: lineText(m.index) });
  }
  const wrapped = [];
  for (const m of blank.matchAll(/\bhasLabel\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    if (GRANT_TOKEN.test(argsAt(blank, keep, open))) wrapped.push({ line: lineOf(keep, m.index), text: lineText(m.index) });
  }
  const guarded = [];
  for (const m of blank.matchAll(/\.\s*guarded\b/g)) guarded.push({ line: lineOf(keep, m.index), text: lineText(m.index) });
  return { verdicts, includes, wrapped, guarded };
}

// The offenders of one file, by name and text. One function for the tree and for every self-test.
function offendersOf(name, raw) {
  const { verdicts, includes, wrapped, guarded } = sitesOf(raw);
  const out = verdicts.map((v) => `${name}:${v.line}  ${v.text}`);
  if (!INCLUDES_ALLOWED.includes(name)) for (const s of includes) out.push(`${name}:${s.line}  .includes( takes a grant label: read it through admin-labels`);
  if (!INCLUDES_ALLOWED.includes(name)) for (const s of wrapped) out.push(`${name}:${s.line}  hasLabel( takes a grant label: read it through admin-labels`);
  for (const s of guarded) {
    const ok = name === 'facts.js' || (name === 'check.js' && CHECK_GUARDED_LINE.test(s.text));
    if (!ok) out.push(`${name}:${s.line}  a .guarded member is read: use facts.guardedGlobs(card)`);
  }
  return out;
}

const engineFiles = () => fs.readdirSync(ENGINE_DIR).filter((f) => f.endsWith('.js')).sort();
const read = (f) => readText(path.join(ENGINE_DIR, f));

test('no engine file but the three reads a grant label from a list, or reads a .guarded member', () => {
  const files = engineFiles();
  assert.ok(files.length >= FILES_FLOOR, `the walk saw ${files.length} files, floor ${FILES_FLOOR}`);
  assert.deepEqual(files.flatMap((f) => offendersOf(f, read(f))), []);
});

test('each allowed file yields at least one site', () => {
  // admin-labels.js and facts.js name the labels in a constant, not an .includes( call: their floor is the token.
  for (const f of ['admin-labels.js', 'facts.js']) assert.match(stripComments(read(f)), GRANT_TOKEN, f);
  assert.ok(sitesOf(read('small-route.js')).includes.length >= 1, 'small-route.js .includes( site');
  assert.ok(sitesOf(read('facts.js')).guarded.length >= 1, 'facts.js .guarded site');
  const check = sitesOf(read('check.js')).guarded;
  assert.equal(check.length, 1, 'check.js reads .guarded on exactly one line');
  assert.match(check[0].text, CHECK_GUARDED_LINE);
});

test('the scan goes red for a planted grant read and a planted .guarded read (go-red self-test)', () => {
  assert.deepEqual(offendersOf('run-item.js', 'const on = labels.includes(LABELS.AUTO_BUILD);'), ['run-item.js:1  .includes( takes a grant label: read it through admin-labels']);
  assert.deepEqual(offendersOf('merge.js', 'const g = card.guarded;'), ['merge.js:1  a .guarded member is read: use facts.guardedGlobs(card)']);
  for (const arg of ['AUTO_BUILD', 'AUTO_MERGE', 'LABELS.AUTO_MERGE', "'auto:build'", '"auto:merge"', '`auto:build`']) {
    assert.equal(offendersOf('x.js', `const a = labels.includes(${arg});`).length, 1, arg);
  }
  // set-aside and the priorities are counted states too (#6816)
  for (const arg of ['LABELS.SET_ASIDE', 'SET_ASIDE', "'set-aside'", "'priority:high'", '"priority:medium"', '`priority:low`']) {
    assert.equal(offendersOf('x.js', `const a = labels.includes(${arg});`).length, 1, arg);
  }
  assert.equal(offendersOf('x.js', "hasLabel(issue, 'priority:high')").length, 1);
  assert.deepEqual(offendersOf('admin-labels.js', 'labels.includes(LABELS.SET_ASIDE)'), []);
  // the engine's own edit-left counts as its last change (#7019): a presence read of it is an offender too
  for (const arg of ['LABELS.EDIT_LEFT', 'EDIT_LEFT', "'edit-left'", '"edit-left"', '`edit-left`']) {
    assert.equal(offendersOf('x.js', `const a = labels.includes(${arg});`).length, 1, arg);
  }
  assert.equal(offendersOf('status.js', "hasLabel(issue, 'edit-left')").length, 1);
  assert.deepEqual(offendersOf('admin-labels.js', 'labels.includes(LABELS.EDIT_LEFT)'), []);
  // a call split across lines, and a nested call inside the argument
  assert.equal(offendersOf('x.js', 'labels\n  .includes(\n    LABELS.AUTO_BUILD,\n  );').length, 1);
  assert.equal(offendersOf('x.js', 'a.includes(names(labels, LABELS.AUTO_MERGE));').length, 1);
  // the hasLabel( wrapper over .includes( (admit.js), in every call shape the .includes( rule reads
  assert.deepEqual(offendersOf('admit.js', 'const on = hasLabel(issue, LABELS.AUTO_BUILD);'), ['admit.js:1  hasLabel( takes a grant label: read it through admin-labels']);
  for (const arg of ['AUTO_MERGE', 'LABELS.AUTO_BUILD', "'auto:merge'", '"auto:build"', '`auto:merge`']) {
    assert.equal(offendersOf('x.js', `const a = hasLabel(issue, ${arg});`).length, 1, `hasLabel( ${arg}`);
  }
  assert.equal(offendersOf('x.js', 'issue\n  .hasLabel(\n    issue,\n    LABELS.AUTO_BUILD,\n  );').length, 1);
  assert.deepEqual(offendersOf('small-route.js', 'hasLabel(issue, LABELS.AUTO_BUILD)'), []);
  assert.deepEqual(offendersOf('admit.js', "const hasLabel = (issue, name) => issue.labels.includes(name); hasLabel(issue, LABELS.READY); // hasLabel(i, 'auto:build')"), []);
  // a second .guarded in check.js is an offender, the allowed line is not
  assert.deepEqual(offendersOf('check.js', 'const a = listOf(card.guarded);'), []);
  assert.equal(offendersOf('check.js', 'const a = listOf(card.guarded);\nconst b = card.guarded;').length, 1);
  // allowed files and unrelated reads stay green
  assert.deepEqual(offendersOf('small-route.js', 'labels.includes(LABELS.AUTO_BUILD)'), []);
  assert.deepEqual(offendersOf('x.js', "labels.includes(LABELS.READY); card.screens; const guarded = 1; // card.guarded .includes('auto:build')"), []);
});

test('a text the stripper mis-parses is an offender, in either mode (go-red self-test)', () => {
  const message = (mode) => `${STRIPPER_VERDICT_MESSAGES.misparsed} (${mode} mode)`;
  const both = "if (a) /'/.test(a); const b = 'p//q'; const c = labels.includes(LABELS.AUTO_BUILD);";
  assert.deepEqual(offendersOf('x.js', both).slice(0, 2), ['x.js:0  ' + message('keep'), 'x.js:0  ' + message('blank')]);
});
