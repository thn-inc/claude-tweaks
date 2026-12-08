'use strict';
// Tripwire for #6816: nothing under plugin/ removes the set-aside label.
// AC18.1: the session lane leaves the label where it is; only an admin takes it off.
// AC18.2: this is a tripwire for NEW code, not a proof about every path at run time.
// Its recall is limited on purpose, and it cannot see: a label name reached through
// another variable, a path computed from parts, or a model following prose at run time.
// Matcher limits too: a remove: list is cut at its first ']', so the label after a nested index
// (remove: [list[0], 'set-aside']) is missed; a call's arguments end at the paren that balances,
// counting parens inside string literals, so an unbalanced one in a string can end them early.
// It reads call shapes in each plugin/bin .js file (through the shared comment stripper,
// so a comment cannot hide or fake a site) and prose lines in each plugin/skills .md file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('../../helpers/strip-comments');
const { readText } = require('../../helpers/read-skill');
const { mergeLabelNames } = require('../../../plugin/bin/lib/issues/label-write');
const { LABELS } = require('../../../plugin/bin/lib/issues/record-vocabulary');

const REPO = path.join(__dirname, '..', '..', '..');
const BIN_DIR = path.join(REPO, 'plugin', 'bin');
const SKILLS_DIR = path.join(REPO, 'plugin', 'skills');

// The label, as code spells it: the literal or the vocabulary constant.
// A label that merely starts with the name (set-aside-x) is another label.
const SET_ASIDE_ARG = '(?:set-aside(?![\\w-])|LABELS\\.SET_ASIDE\\b|\\bSET_ASIDE\\b)';

function lineOf(code, index) {
  return code.slice(0, index).split('\n').length;
}
function site(code, index, length = 80) {
  return { line: lineOf(code, index), text: code.slice(index, index + length).split('\n')[0] };
}

// The statement around an index: from the previous ';' to the next one.
function statementAround(code, index) {
  const start = code.lastIndexOf(';', index) + 1;
  const end = code.indexOf(';', index);
  return { start, text: code.slice(start, end < 0 ? code.length : end) };
}

// Every --remove-label in code (compliant ones included): the floor counts these.
function removeLabelUses(code) {
  return [...code.matchAll(/--remove-label/g)].map((m) => site(code, m.index));
}
// A --remove-label argument followed by set-aside: an argv element or a command string.
function removeLabelSites(code) {
  const re = new RegExp('--remove-label[`\'" ]*[\\s,=]*[`\'"]?\\s*' + SET_ASIDE_ARG, 'g');
  return [...code.matchAll(re)].map((m) => site(code, m.index));
}

// Every DELETE statement that touches a /labels/ path (compliant ones included).
function deleteUses(code) {
  const out = [];
  for (const m of code.matchAll(/\bDELETE\b/g)) {
    const st = statementAround(code, m.index);
    if (/\/labels\//.test(st.text)) out.push(site(code, m.index));
  }
  return out;
}
// A DELETE on /labels/set-aside, or on a /labels/ path built with the constant (its
// encodeURIComponent form included).
function deleteSites(code) {
  const out = [];
  const re = new RegExp('/labels/(?:set-aside(?![\\w-])|[^;]*?' + SET_ASIDE_ARG + ')');
  for (const m of code.matchAll(/\bDELETE\b/g)) {
    const st = statementAround(code, m.index);
    if (re.test(st.text)) out.push(site(code, m.index));
  }
  return out;
}

// The text between the parentheses of the call opening at code[open] === '('.
function callArgs(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '(') depth++;
    else if (code[i] === ')' && --depth === 0) return code.slice(open + 1, i);
  }
  return code.slice(open + 1);
}
// A remove: list passed to mergeLabelNames that holds the label.
function mergeRemoveSites(code) {
  const out = [];
  const re = new RegExp('\\bremove\\s*:\\s*\\[[^\\]]*' + SET_ASIDE_ARG);
  for (const m of code.matchAll(/\bmergeLabelNames\s*\(/g)) {
    const args = callArgs(code, m.index + m[0].length - 1);
    if (re.test(args)) out.push(site(code, m.index));
  }
  return out;
}

// Every removeLabel( call or definition in code (compliant ones included): the floor counts these.
function removeLabelCallUses(code) {
  return [...code.matchAll(/\bremoveLabel\s*\(/g)].map((m) => site(code, m.index));
}
// The engine's own removal shape, pulls.removeLabel(github, slug, n, label): a call whose last argument is the label.
// A label reached through a variable (take-out.js's `label`) is not seen: the limit this file states above.
function removeLabelCallSites(code) {
  const out = [];
  const re = new RegExp(',\\s*[`\'"]?' + SET_ASIDE_ARG + '[`\'"]?\\s*,?\\s*$');
  for (const m of code.matchAll(/\bremoveLabel\s*\(/g)) {
    const args = callArgs(code, m.index + m[0].length - 1);
    if (re.test(args)) out.push(site(code, m.index));
  }
  return out;
}

// A PUT on an issues/{n}/labels path replaces every label on the issue.
function putLabelsSites(code) {
  const out = [];
  const method = /(?:--method|-X)\b[`'" ]*[\s,=]*[`'"]?PUT\b/;
  const labelsPath = /issues\/(?:\$\{[^}]*\}|[^/`'"\s$])+\/labels\b/;
  for (const m of code.matchAll(/\bPUT\b/g)) {
    const st = statementAround(code, m.index);
    if (method.test(st.text) && labelsPath.test(st.text)) out.push(site(code, m.index));
  }
  return out;
}

// A skill prose line (CRLF-safe) holding set-aside beside a removal verb or a labels: write.
function proseSites(text) {
  const out = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (/set-aside/.test(line) && /--remove-label|remove_label|DELETE|labels:/.test(line)) {
      out.push({ line: i + 1, text: line.slice(0, 80) });
    }
  });
  return out;
}

function walk(dir, ext) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules') continue;
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(abs, ext));
    else if (ent.isFile() && ent.name.endsWith(ext)) out.push(abs);
  }
  return out;
}
const rel = (abs) => path.relative(REPO, abs).split(path.sep).join('/');

// One file through the stripper: either a verdict that is not ok (an offender) or its sites.
function scanSource(raw, matcher) {
  const code = stripComments(raw);
  const verdict = stripperVerdict(raw, code);
  if (verdict !== 'ok') return { verdict, message: STRIPPER_VERDICT_MESSAGES[verdict], sites: [] };
  return { verdict, sites: matcher(code) };
}

const JS_FILES = walk(BIN_DIR, '.js').map((abs) => ({ rel: rel(abs), raw: readText(abs) }));
const MD_FILES = walk(SKILLS_DIR, '.md').map((abs) => ({ rel: rel(abs), text: readText(abs) }));

function offendersIn(matcher, files = JS_FILES) {
  const out = [];
  for (const f of files) {
    const r = scanSource(f.raw, matcher);
    if (r.verdict !== 'ok') out.push(f.rel + ': ' + r.message);
    for (const s of r.sites) out.push(f.rel + ':' + s.line + ': ' + s.text);
  }
  return out;
}
function useCount(matcher) {
  let n = 0;
  for (const f of JS_FILES) n += scanSource(f.raw, matcher).sites.length;
  return n;
}

// Counts on today's tree, compliant sites included. A lower count means the matchers stopped matching.
const FLOOR_REMOVE_LABEL_USES = 8;
const FLOOR_DELETE_LABEL_USES = 4;
const FLOOR_REMOVE_LABEL_CALL_USES = 9;

test('AC18.3: every .js file under plugin/bin is read through the shared comment stripper', () => {
  const bad = [];
  for (const f of JS_FILES) {
    const v = stripperVerdict(f.raw);
    if (v !== 'ok') bad.push(f.rel + ': ' + STRIPPER_VERDICT_MESSAGES[v]);
  }
  assert.deepStrictEqual(bad, []);
});

test('AC18.4: no --remove-label argument followed by set-aside or LABELS.SET_ASIDE', () => {
  assert.deepStrictEqual(offendersIn(removeLabelSites), []);
});

test('AC18.4b: no removeLabel( call takes set-aside or LABELS.SET_ASIDE as its label', () => {
  assert.deepStrictEqual(offendersIn(removeLabelCallSites), []);
});

test('AC18.5: no DELETE on a path ending /labels/set-aside or built with LABELS.SET_ASIDE', () => {
  assert.deepStrictEqual(offendersIn(deleteSites), []);
});

test('AC18.6: no remove: list passed to mergeLabelNames holds either', () => {
  assert.deepStrictEqual(offendersIn(mergeRemoveSites), []);
});

test('AC18.7: no --method PUT on an issues/{n}/labels path', () => {
  assert.deepStrictEqual(offendersIn(putLabelsSites), []);
});

test('AC18.8: no line of a plugin/skills .md file holds set-aside beside --remove-label, remove_label, DELETE or labels:', () => {
  const bad = [];
  for (const f of MD_FILES) for (const s of proseSites(f.text)) bad.push(f.rel + ':' + s.line + ': ' + s.text);
  assert.deepStrictEqual(bad, []);
});

test('AC18.9: the walk matches files, and each matcher goes red on a planted shape', (t) => {
  assert.ok(JS_FILES.length > 0, 'no .js file was walked under plugin/bin');
  assert.ok(MD_FILES.length > 0, 'no .md file was walked under plugin/skills');
  const removes = useCount(removeLabelUses);
  const deletes = useCount(deleteUses);
  const calls = useCount(removeLabelCallUses);
  t.diagnostic('remove-label uses ' + removes + ', label DELETE uses ' + deletes + ', removeLabel( uses ' + calls);
  assert.ok(calls >= FLOOR_REMOVE_LABEL_CALL_USES, 'found ' + calls + ' removeLabel( sites, below ' + FLOOR_REMOVE_LABEL_CALL_USES + ': a lower count means the matcher stopped matching');
  assert.ok(removes >= FLOOR_REMOVE_LABEL_USES, 'found ' + removes + ' --remove-label sites, below ' + FLOOR_REMOVE_LABEL_USES + ': a lower count means the matchers stopped matching');
  assert.ok(deletes >= FLOOR_DELETE_LABEL_USES, 'found ' + deletes + ' label DELETE sites, below ' + FLOOR_DELETE_LABEL_USES + ': a lower count means the matchers stopped matching');

  const one = (matcher, fixture) => assert.equal(scanSource(fixture, matcher).sites.length, 1, fixture);
  const zero = (matcher, fixture) => assert.equal(scanSource(fixture, matcher).sites.length, 0, fixture);
  const slug = 'repos/o/r/issues/';
  // --remove-label: argv element (literal and constant) and command string
  one(removeLabelSites, "gh(['issue', 'edit', '1', '--remove-label', 'set-aside']);");
  one(removeLabelSites, "gh(['issue', 'edit', '1', '--remove-label', LABELS.SET_ASIDE]);");
  one(removeLabelSites, 'run("gh issue edit 1 --remove-label set-aside");');
  zero(removeLabelSites, "gh(['issue', 'edit', '1', '--remove-label', 'bot:in-progress']);");
  zero(removeLabelSites, "gh(['issue', 'edit', '1', '--remove-label', 'set-aside-x']);"); // another label with the name as a prefix
  zero(removeLabelSites, "// gh(['issue', 'edit', '1', '--remove-label', 'set-aside']);\nconst x = 1;"); // a commented-out site: the stripper hides it
  zero(removeLabelSites, "/* gh(['issue', 'edit', '1', '--remove-label', 'set-aside']); */");
  assert.equal(scanSource("gh(['--remove-label', 'bot:blocked']);", removeLabelUses).sites.length, 1);
  // pulls.removeLabel(github, slug, n, label): the engine's own removal call
  one(removeLabelCallSites, "pulls.removeLabel(github, slug, number, LABELS.SET_ASIDE);");
  one(removeLabelCallSites, "const off = pulls.removeLabel(s.github, s.slug, s.number, 'set-aside');");
  zero(removeLabelCallSites, "pulls.removeLabel(github, slug, number, LABELS.READY);");
  zero(removeLabelCallSites, "pulls.removeLabel(github, slug, number, 'set-aside-x');");
  zero(removeLabelCallSites, "// pulls.removeLabel(github, slug, number, LABELS.SET_ASIDE);\nconst x = 1;");
  assert.equal(scanSource("pulls.removeLabel(github, slug, number, LABELS.READY);", removeLabelCallUses).sites.length, 1);
  // DELETE: literal path, constant, encodeURIComponent form, path before the method
  one(deleteSites, "api(['--method', 'DELETE', '" + slug + "1/labels/set-aside']);");
  one(deleteSites, "api(['--method', 'DELETE', `" + slug + "${n}/labels/${LABELS.SET_ASIDE}`]);");
  one(deleteSites, "api(['-X', 'DELETE', `" + slug + "${n}/labels/${encodeURIComponent(LABELS.SET_ASIDE)}`]);");
  one(deleteSites, "api(['" + slug + "1/labels/set-aside', '--method', 'DELETE']);");
  zero(deleteSites, "api(['--method', 'DELETE', '" + slug + "1/labels/bot:in-progress']);");
  zero(deleteSites, "api(['--method', 'DELETE', '" + slug + "1/labels/set-aside-x']);");
  assert.equal(scanSource("api(['--method', 'DELETE', '" + slug + "1/labels/ready']);", deleteUses).sites.length, 1);
  // mergeLabelNames remove: list
  one(mergeRemoveSites, "mergeLabelNames(cur, { remove: ['ready', 'set-aside'] });");
  one(mergeRemoveSites, 'mergeLabelNames(cur, { add: [], remove: [LABELS.SET_ASIDE] });');
  zero(mergeRemoveSites, "mergeLabelNames(cur, { add: ['set-aside'], remove: ['ready'] });");
  // PUT on the labels collection
  one(putLabelsSites, "api(['--method', 'PUT', `" + slug + "${n}/labels`, '-f', 'labels[]=x']);");
  one(putLabelsSites, "api(['-X', 'PUT', '" + slug + "1/labels']);");
  zero(putLabelsSites, "api(['--method', 'PUT', `repos/o/r/pulls/${n}/merge`]);");
  // prose, LF and CRLF
  const line = 'Run gh issue edit 4 --remove-label set-aside to clear it.';
  assert.equal(proseSites('intro\n' + line + '\nouter').length, 1);
  assert.equal(proseSites('intro\r\n' + line + '\r\nouter').length, 1);
  assert.equal(proseSites('A set-aside item stays in line.').length, 0);
  // a mis-parse of the stripper is an offender, not a silent pass
  const misparse = "if (x) /[/*]/.test(x); const c = '--remove-label', d = 'set-aside'; /* c */";
  const r = scanSource(misparse, removeLabelSites);
  assert.equal(r.verdict, 'misparsed');
  assert.equal(r.message, STRIPPER_VERDICT_MESSAGES[r.verdict]);
  // and it reaches the report: the file is named with the verdict's message
  assert.deepStrictEqual(offendersIn(removeLabelSites, [{ rel: 'planted.js', raw: misparse }]), ['planted.js: ' + STRIPPER_VERDICT_MESSAGES[r.verdict]]);
});

test('AC18.10: mergeLabelNames keeps set-aside when it removes another label', () => {
  const out = mergeLabelNames(['ready', 'set-aside', 'size:low'], { add: ['auto:build'], remove: ['ready'] });
  assert.ok(out.includes(LABELS.SET_ASIDE), JSON.stringify(out));
  assert.deepStrictEqual(out, ['set-aside', 'size:low', 'auto:build']);
});

test('the label catalog carries set-aside, and LABEL_BOOTSTRAP_VERSION was bumped past 13 with it, so a repository stamped at 13 creates the label', () => {
  const bootstrap = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'plugin', 'skills', '_shared', 'label-bootstrap.md'), 'utf8');
  assert.match(bootstrap, /\["set-aside",\s*"[^"]+",\s*"C5DEF5"\]/);
  const m = bootstrap.match(/current value: `(\d+)`/);
  assert.ok(m, 'LABEL_BOOTSTRAP_VERSION current-value literal not found');
  assert.ok(Number(m[1]) >= 14, `expected LABEL_BOOTSTRAP_VERSION >= 14, got ${m[1]}`);
});
