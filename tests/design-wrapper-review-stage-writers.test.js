// tests/design-wrapper-review-stage-writers.test.js — pins #4004: design-wrapper review mode
// stages and logs through the sanctioned CLIs, not direct run-dir writes.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');

const MODES = path.join(__dirname, '..', 'plugin', 'skills', 'design-wrapper', 'modes');
const review = readText(path.join(MODES, 'review.md'));
const seed = readText(path.join(MODES, 'review-seed-capture.md'));

function slice(text, start, end) {
  const s = text.indexOf(start);
  assert.notEqual(s, -1, `missing "${start}"`);
  const e = text.indexOf(end, s);
  return text.slice(s, e === -1 ? text.length : e);
}

const step55 = slice(review, '### Step 5.5', '## Output to caller');
const step38a = slice(review, '**(a) Lever.**', '**(b) Design-surface gate');

test('AC1: Step 5.5 names stage-item.js and log-decision.js, no direct run-dir write', () => {
  assert.match(step55, /bin\/stage-item\.js/);
  assert.match(step55, /bin\/log-decision\.js/);
  assert.doesNotMatch(step55, /write one file to `\{run-dir\}\/staged\/`/);
  assert.doesNotMatch(step55, /Log one line per file written to `decisions\.md`/);
});

test('AC2: --allocate only on the no-match branch, never nudge or dedupe match', () => {
  assert.match(step55, /--id design-decision-nudge`\s+and \*\*never\*\* `--allocate`/);
  assert.match(step55, /On a match, stage with that file's id and \*\*no\*\* `--allocate`/);
  assert.match(step55, /--id design-decision-1 --allocate/);
  assert.equal(step55.split('--id design-decision-1 --allocate').length - 1, 1);
});

test('each log-decision.js command passes --reversibility and its text has no Reversibility clause', () => {
  const cases = [
    [step55, '--reversibility "high (staged only)"'],
    [step38a, '--reversibility "n/a (a policy read)"'],
    [seed, '--reversibility high'],
  ];
  for (const [text, flag] of cases) {
    const cmd = /node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/log-decision\.js"[^`]*`/.exec(text);
    assert.ok(cmd, 'log-decision command present');
    assert.ok(cmd[0].includes(flag), `missing ${flag}`);
    assert.ok(cmd[0].includes('--text-file'));
  }
  assert.doesNotMatch(step55, /\{filename\}\. Remedy[^`]*Reversibility:/);
  assert.doesNotMatch(step38a, /\(source: \{source\}\)\. Reversibility:/);
  assert.doesNotMatch(seed, /Reversibility:\s/);
});

test('AC3: Step 3.8(a) and seed capture log through log-decision.js', () => {
  assert.match(step38a, /bin\/log-decision\.js/);
  assert.match(seed, /bin\/log-decision\.js/);
});

// #6749 Task 5 — the remedy names its file and the project's route; the return reports the layer's size.
const DESIGN_WRAPPER = path.join(__dirname, '..', 'plugin', 'skills', 'design-wrapper');
const REVIEW_SKILL = path.join(__dirname, '..', 'plugin', 'skills', 'review');
const decisionsLayer = readText(path.join(DESIGN_WRAPPER, 'decisions-layer.md'));
const summaryTemplate = readText(path.join(REVIEW_SKILL, 'review-summary-template.md'));
const codeModeSteps = readText(path.join(REVIEW_SKILL, 'code-mode-steps.md'));
const remedySection = slice(decisionsLayer, '## Remedy line', '\n## ');
const step4 = slice(review, '### Step 4: Normalize findings', '### Step 4.5');
const outputToCaller = review.slice(review.indexOf('## Output to caller'));

// The rule's pieces, read from the shipped prose: the template capture and the two neutral-route table cells.
const templateMatch = /`record it in (\{file\}) — (\{route\})`/.exec(remedySection);
const designCell = /`design` \(`DESIGN\.md`\) or `sidecar` \| `([^`]+)`/.exec(remedySection);
const scopedCell = /`scoped` \| `([^`]+)`/.exec(remedySection);
function composeRemedy(file, role, remedyRoute) {
  assert.ok(templateMatch && designCell && scopedCell, 'the Remedy line template and table cells are present');
  const neutral = role === 'scoped' ? scopedCell[1] : designCell[1];
  const route = typeof remedyRoute === 'string' && remedyRoute !== '' ? remedyRoute : neutral;
  const template = templateMatch[0].slice(1, -1);
  return `Remedy: ${template.replace('{file}', () => file).replace('{route}', () => route)}`;
}

test('AC7.1: with design-decision-remedy unset the critic remedy names its file and the neutral default by role', () => {
  assert.match(remedySection, /record it in \{file\} — \{route\}/);
  assert.match(remedySection, /`design` \(`DESIGN\.md`\) or `sidecar` \| `edit it by hand, or run \/impeccable:impeccable document`/);
  assert.match(remedySection, /`scoped` \| `edit it by hand`/);
  assert.equal(composeRemedy('DESIGN.md', 'design', ''), 'Remedy: record it in DESIGN.md — edit it by hand, or run /impeccable:impeccable document');
  assert.equal(composeRemedy('design/checkout.md', 'scoped', ''), 'Remedy: record it in design/checkout.md — edit it by hand');
  assert.match(step55, /\| any critic \| `Remedy: record it in \{file\} — \{route\}`, composed per `\.\.\/decisions-layer\.md`'s \*\*Remedy line\*\* \|/);
});

test('AC7.2: a set design-decision-remedy replaces the route for every file', () => {
  assert.match(remedySection, /`remedyRoute\.value` \(policy key `design-decision-remedy`\) when it is a non-empty string/);
  assert.match(remedySection, /`remedyRoute\.invalid: true` reads as unset and logs the failure table's `SCANNED` line/);
  assert.match(decisionsLayer, /\| resolver \| `remedyRoute\.invalid: true` \| read as unset \| `SCANNED … design-decision-remedy invalid — neutral route` \|/);
  assert.match(decisionsLayer, /\| fallback \| needs the remedy route \| read it once: `node "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/resolve-policy\.js" design-decision-remedy`/);
  assert.match(decisionsLayer, /match the row's `Path` to a part by its absolute `path` or its repo-relative `rel` to take its `rel` and `role` \(in the fallback, `DESIGN\.md` is `design` and the sidecar is `sidecar`\)/);
  assert.equal(composeRemedy('design/checkout.md', 'scoped', '/team:fix'), 'Remedy: record it in design/checkout.md — /team:fix');
});

test('AC7.3: the wrapper nudge keeps its explore remedy', () => {
  assert.match(step55, /\| `wrapper` \| `Remedy: \/claude-tweaks:design-wrapper explore`/);
  assert.match(step4, /"target": "decisions", "file": "DESIGN\.md", "remedy": "\/claude-tweaks:design-wrapper explore"/);
  assert.match(remedySection, /The absence-nudge keeps `\/claude-tweaks:design-wrapper explore`\. No route makes the wrapper write a decision file\./);
});

test('#6749: the critic row no longer names /impeccable:impeccable document unconditionally', () => {
  const frozen = '| any critic | `Remedy: /impeccable:impeccable document` — upstream\'s own `DESIGN.md` editor';
  assert.doesNotMatch(step55, /\| any critic \| `Remedy: \/impeccable:impeccable document`/);
  assert.match(frozen, /\| any critic \| `Remedy: \/impeccable:impeccable document`/, 'the control pattern matches the pre-change row');
  assert.match(step55, /this mode never runs it, and it writes no decision file — no `DESIGN\.md`, no sidecar, no scoped file, nothing under `\.impeccable\/` — under every route, the policy one included/);
  assert.match(step4, /a `decisions` row keeps its decision file's repo-relative path as `file` and gains `remedy`, composed per `\.\.\/decisions-layer\.md`'s \*\*Remedy line\*\*/);
});

test('AC10.1: decisions_layer is in the return with its five fields and omitted otherwise', () => {
  assert.match(outputToCaller, /"decisions_layer": \{ "files": \d+, "bytes": \d+, "delivery": "full", "excerpted": \[\], "uncovered": \[\] \}/);
  assert.match(outputToCaller, /`decisions_layer` is built from Step 3\.8 \(d\)'s resolver output and is \*\*omitted entirely\*\* when Step 3\.8 did not dispatch, or \(d\) found no decisions layer/);
  assert.match(outputToCaller, /"unresolved": "<reason>"/);
  assert.match(outputToCaller, /After a resolver failure the same five fields come from the hand-resolved two-file fallback/);
});

// Final review M4: an unreadable DESIGN.md is not absence, and a part-less layer still reports its stragglers.
test('#6749: absence is no part and no unreadable entry; a part-less layer with stragglers still returns files: 0', () => {
  const step38d = slice(review, '**(d) Decisions layer.**', '**(e) Dispatch.**').replace(/\s+/g, ' ');
  assert.match(step38d, /When the resolver reports no part \(no `DESIGN\.md`, no sidecar, no scoped part\) and no `unreadable` entry, note it: \(e\) sends the literal absence sentence instead/);
  assert.match(step38d, /No part but an `unreadable` entry is not absence: \(e\) sends its unreadable sentence, never the absence sentence, and no nudge fires\./);
  assert.match(step4.replace(/\s+/g, ' '), /decisions are absent \(Step 3\.8 \(b\)\/\(d\): no part and no `unreadable` entry\)/);
  assert.match(outputToCaller, /or \(d\) found no decisions layer — no part, no `uncovered` and no `unreadable` entry\. With no part but an `uncovered` or `unreadable` entry it is still emitted, with `files: 0`, so the summary names those files\./);
  assert.equal((summaryTemplate.match(/excerpts of \{excerpted paths\} \| nothing, when `files` is 0\}/g) || []).length, 2, 'both line forms cover files: 0');
});

test('AC10.2: the review summary renders one Decisions layer line in both forms', () => {
  const line = /\*\*Decisions layer:\*\* \{bytes\} across \{files\} file\(s\) — critics received \{all of it \| excerpts of \{excerpted paths\} \| nothing, when `files` is 0\}/g;
  assert.equal((summaryTemplate.match(line) || []).length, 2, 'compact block and Design Quality section');
  assert.match(summaryTemplate, /resolver unavailable \(\{reason\}\) — critics received an instructed read of \{the files found\}/);
  // Final review M2: keyed on rendered rows, not an empty array, and naming both lines the section keeps.
  assert.match(summaryTemplate, /Omit this table, the `critic:\{provider\}` note, and the "Findings are advisory" note below it when no finding renders in this table — the wrapper's `findings` is empty, or every entry is a `target: "decisions"` finding \(the section then shows only the Decisions layer line, and the Design\/Audit Health line when present\)/);
  assert.doesNotMatch(summaryTemplate, /note below it when the wrapper's `findings` is empty \(/);
  assert.match(summaryTemplate, /the wrapper never edits a decision file/);
  assert.match(summaryTemplate, /\{the finding's remedy, verbatim\}/);
  assert.match(codeModeSteps, /A `decisions_layer` field .* renders the section's one `Decisions layer:` line/);
});
