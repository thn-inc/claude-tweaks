'use strict';
// #6811: the engine's settings issue (label engine-settings) is kept out of every place that keeps a record-handling
// list free of the digest container, and out of the places that list records with no digest exclusion. The roster is
// re-derived by a scan (AC25), so a new place that excludes digest without engine-settings turns it red. Each check is
// one assertion function that the live read and its go-red controls both call (skill-prose-conformance-tests).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readText } = require('./helpers/read-skill');

const PLUGIN = path.join(__dirname, '..', 'plugin');
const live = (p) => readText(path.join(PLUGIN, p));
const LABEL = 'engine-settings';

const NEXT_MODE = 'skills/specify/next-mode.md';
const SPECIFY = 'skills/specify/SKILL.md';
const TIDY_STEP1 = 'skills/tidy/step-1-records.md';
const RECHECK = 'bin/lib/console/recheck.js';
const QUEUE_PULL = 'bin/lib/dispatch/queue-pull.js';
const QUEUE_SCRIPT = 'skills/dispatch/queue-pull-script.md';
const ATTENTION = 'skills/backlog/attention-mode.md';
const DIGEST_ROSTER = [NEXT_MODE, SPECIFY, TIDY_STEP1, RECHECK];
const ROSTER = [...DIGEST_ROSTER, QUEUE_PULL, QUEUE_SCRIPT, ATTENTION];

// Files whose line naming digest with one of the words does not exclude the container today, each with its reason.
const ALLOWLIST = new Map([
  ['skills/_shared/materiality-floor.md', "the digest's own contract"],
  ['skills/_shared/work-record-permission-matrix.md', 'label-write permissions'],
  ['skills/specify/shaping-mode-readback.md', 'label-write permissions'],
  ['skills/tidy/SKILL.md', 'label-write permissions'],
  ['bin/recheck-followups.js', 'a comment on local records'],
]);

const DIGEST_QUOTED = /('digest'|`digest`)/;
const EXCLUDING = /EXCLUDE|parent-issue|bot:in-progress|exempt|guard/;

// -> Map<path relative to plugin/, text> over plugin/bin/**/*.js and plugin/skills/**/*.md
function readTree() {
  const files = new Map();
  const walk = (dir, ext) => {
    for (const e of fs.readdirSync(path.join(PLUGIN, dir), { withFileTypes: true })) {
      const p = dir + '/' + e.name;
      if (e.isDirectory()) walk(p, ext);
      else if (e.name.endsWith(ext)) files.set(p, readText(path.join(PLUGIN, p)));
    }
  };
  walk('bin', '.js');
  walk('skills', '.md');
  return files;
}

// The files with a line that names digest in quotes or backticks together with an excluding word.
const excludingFiles = (tree) => [...tree].filter(([, text]) => text.split('\n').some((l) => DIGEST_QUOTED.test(l) && EXCLUDING.test(l))).map(([p]) => p);

// The one assertion: throws on any problem, so the live check and its controls share it.
function assertRoster(tree) {
  const found = excludingFiles(tree);
  const problems = [];
  for (const p of found) if (!ALLOWLIST.has(p) && !(tree.get(p) || '').includes(LABEL)) problems.push(p + ' excludes digest and does not name ' + LABEL);
  const digestFound = DIGEST_ROSTER.filter((p) => found.includes(p));
  if (digestFound.length < DIGEST_ROSTER.length) problems.push('the scan found only ' + digestFound.length + ' of the ' + DIGEST_ROSTER.length + ' digest roster files');
  for (const p of ROSTER) if (!(tree.get(p) || '').includes(LABEL)) problems.push(p + ' lacks ' + LABEL);
  if (problems.length) throw new Error(problems.join('; '));
}

const without = (tree, p) => new Map(tree).set(p, tree.get(p).split(LABEL).join('engine_settings'));

// ---- AC17: the specify lane ----

function assertExcludeSet(text) {
  const m = /const EXCLUDE = new Set\(\[([^\]]*)\]\)/.exec(text);
  assert.ok(m, 'the EXCLUDE set is there');
  const names = m[1].split(',').map((s) => s.trim().replace(/'/g, ''));
  assert.ok(names.includes('digest'), 'digest is in the set');
  assert.strictEqual(names.indexOf(LABEL), names.indexOf('digest') + 1, LABEL + ' sits beside digest');
}
const REDIRECT = '**`needs:definition` redirect';
function assertGuard(text) {
  const start = text.indexOf('**Digest-container guard');
  const redirect = text.indexOf(REDIRECT);
  assert.ok(start >= 0 && redirect > start, 'the guard comes before the needs:definition redirect');
  const at = text.indexOf(LABEL, start);
  assert.ok(at > start && at < redirect, LABEL + ' is named in the guard, before the needs:definition check');
  const para = text.slice(start, text.indexOf('\n', start));
  assert.ok(para.includes(LABEL), LABEL + ' is named in the guard\'s own paragraph');
  assert.match(para.slice(para.indexOf(LABEL), para.indexOf(LABEL) + 200), /stop hard/, 'it is a hard stop');
}

test('AC17.1: next-mode.md\'s EXCLUDE set holds engine-settings beside digest', () => {
  const text = live(NEXT_MODE);
  assertExcludeSet(text);
  assert.throws(() => assertExcludeSet(text.replace("'digest', 'engine-settings'", "'digest'")), 'control: without the label the check fails');
  assert.throws(() => assertExcludeSet(text.replace("'digest', 'engine-settings'", "'engine-settings', 'x', 'digest'")), 'control: apart from digest the check fails');
  const both = '`digest`, `engine-settings`, `shaped:headless`';
  assert.strictEqual(text.split(both).length - 1, 2, 'both prose lists name it beside digest');
});

test('AC17.2: SKILL.md\'s guard names engine-settings as a hard stop before the needs:definition check', () => {
  const text = live(SPECIFY);
  assertGuard(text);
  assert.throws(() => assertGuard(text.split(LABEL).join('x')), 'control: without the label the check fails');
  const guard = text.indexOf('**Digest-container guard');
  const redirect = text.indexOf(REDIRECT);
  const swapped = text.slice(0, guard) + text.slice(redirect, text.indexOf('\n', redirect) + 1) + text.slice(guard, redirect) + text.slice(text.indexOf('\n', redirect) + 1);
  assert.throws(() => assertGuard(swapped), 'control: a guard after the needs:definition check fails');
});

// ---- AC19: tidy and the console recheck ----

function assertTidyKeep(text) {
  const m = /\*\*The engine's settings issue is exempt too — always `Keep`, at every age\.\*\* An issue carrying `engine-settings`[^\n]*/.exec(text);
  assert.ok(m, 'the exemption paragraph is there');
  assert.ok(m[0].includes("the engine's settings issue, rewritten by the engine, never a record"), 'it gives the reason');
}
test('AC19.1: step-1-records.md gives engine-settings Keep at every age with its reason', () => {
  const text = live(TIDY_STEP1);
  assertTidyKeep(text);
  assert.throws(() => assertTidyKeep(text.replace('rewritten by the engine, never a record', 'x')), 'control: another reason fails');
  assert.throws(() => assertTidyKeep(text.replace("settings issue is exempt too — always `Keep`, at every age.**", "settings issue is exempt too — always `Keep`.**")), 'control: not at every age fails');
});

test('AC19.2: recheck.js EXCLUDED_LABELS holds engine-settings', () => {
  const { EXCLUDED_LABELS } = require(path.join(PLUGIN, 'bin', 'lib', 'console', 'recheck'));
  assert.ok(EXCLUDED_LABELS.includes(LABEL));
  assert.ok(EXCLUDED_LABELS.includes('digest'), 'control: the list read is the real one');
});

// ---- AC20: /backlog attention ----

const scriptOf = (text) => {
  const start = text.indexOf('node -e "\n  const records = ');
  const end = text.indexOf('" > "$ST_BACKLOG_ATTENTION_SNAPSHOT_FILTERED"', start);
  assert.ok(start >= 0 && end > start, 'the filtering script is there');
  return text.slice(start + 'node -e "\n'.length, end);
};
function assertDropsFirst(script) {
  const drop = script.indexOf(LABEL);
  const sets = ['needsRecords', 'botBlockedRecords', 'botParkedRecords'].map((n) => script.indexOf('const ' + n));
  assert.ok(drop >= 0 && sets.every((i) => i > drop), 'engine-settings is dropped from records before the three sets');
  assert.ok(script.indexOf('const records') < drop, 'the drop is part of the records filter');
}
test('AC20.1: attention-mode.md\'s script drops an engine-settings issue from records before the three sets', () => {
  const script = scriptOf(live(ATTENTION));
  assertDropsFirst(script);
  assert.throws(() => assertDropsFirst(script.split(LABEL).join('x')), 'control: without the label the check fails');
  const late = script.replace(" && !r.labels.some((l) => l.name === '" + LABEL + "')", '').replace('const botParkedRecords', "const x = '" + LABEL + "'; const botParkedRecords");
  assert.throws(() => assertDropsFirst(late), 'control: the name only after the sets fails');
});

test('AC20.2: on a snapshot with one engine-settings issue carrying needs:decision and bot:blocked, the script lists it in none of the three', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'attention-6811-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const label = (name) => ({ name });
  const snap = path.join(dir, 'snapshot.json');
  fs.writeFileSync(snap, JSON.stringify([
    { number: 1, state: 'OPEN', labels: [label(LABEL), label('needs:decision'), label('bot:blocked'), label('bot:parked')] },
    { number: 2, state: 'OPEN', labels: [label('needs:decision')] },
    { number: 3, state: 'OPEN', labels: [label('bot:blocked')] },
    { number: 4, state: 'OPEN', labels: [label('bot:parked')] },
  ]));
  const run = (script) => {
    const r = spawnSync(process.execPath, ['-e', script.split('$ST_BACKLOG_ATTENTION_SNAPSHOT_RAW').join(snap.split('\\').join('/'))], { encoding: 'utf8', windowsHide: true });
    assert.strictEqual(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    return [out.needsRecords, out.botBlockedRecords, out.botParkedRecords].map((l) => l.map((x) => x.number));
  };
  const script = scriptOf(live(ATTENTION));
  assert.deepStrictEqual(run(script), [[2], [3], [4]]);
  const noDrop = script.replace(" && !r.labels.some((l) => l.name === '" + LABEL + "')", '');
  assert.notStrictEqual(noDrop, script, 'control setup: the drop was found and removed');
  assert.deepStrictEqual(run(noDrop), [[1, 2], [1, 3], [1, 4]], 'control: without the drop the issue is listed in all three');
});

// ---- AC25: the roster scan ----

test('AC25.1: every file the scan finds, but the five allowlisted, names engine-settings', () => {
  const tree = readTree();
  assertRoster(tree);
  const found = excludingFiles(tree);
  for (const [p, reason] of ALLOWLIST) {
    assert.ok(found.includes(p), p + ' matches the scan, or its allowlist entry is stale');
    assert.ok(reason.length > 0, p + ' carries its reason');
  }
  assert.strictEqual(ALLOWLIST.size, 5);
});

test('AC25.2: the scan fails with fewer than the four digest roster files, and when any of the seven roster files lacks engine-settings', () => {
  const tree = readTree();
  for (const p of DIGEST_ROSTER) {
    const hidden = new Map(tree).set(p, tree.get(p).split('\n').filter((l) => !DIGEST_QUOTED.test(l)).join('\n'));
    assert.throws(() => assertRoster(hidden), /roster files/, 'control: ' + p + ' no longer found');
  }
  for (const p of ROSTER) assert.throws(() => assertRoster(without(tree, p)), new RegExp(p.replace(/\W/g, '.')), 'control: ' + p + ' without the label');
});

test('AC25.3: a synthetic tree with a sixth excluding file lacking engine-settings makes the same assertion throw', () => {
  const tree = readTree();
  const extra = new Map(tree).set('skills/newthing/SKILL.md', "A guard: the 'digest' container is skipped here.\n");
  assert.throws(() => assertRoster(extra), /skills\/newthing\/SKILL\.md excludes digest and does not name engine-settings/);
  assertRoster(new Map(tree).set('skills/newthing/SKILL.md', "A guard: the 'digest' and 'engine-settings' containers are skipped here.\n"));
});
