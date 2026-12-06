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

function composeRemedy(file, role, remedyRoute) {
  const neutral = role === 'scoped' ? 'edit it by hand' : 'edit it by hand, or run /impeccable:impeccable document';
  const route = typeof remedyRoute === 'string' && remedyRoute !== '' ? remedyRoute : neutral;
  return `Remedy: record it in ${file} — ${route}`;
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
  assert.match(remedySection, /`remedyRoute\.invalid: true` reads as unset and logs one `SCANNED` line naming it/);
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

test('AC10.2: the review summary renders one Decisions layer line in both forms', () => {
  const line = /\*\*Decisions layer:\*\* \{bytes\} across \{files\} file\(s\) — critics received \{all of it \| excerpts of \{excerpted paths\}\}/g;
  assert.equal((summaryTemplate.match(line) || []).length, 2, 'compact block and Design Quality section');
  assert.match(summaryTemplate, /resolver unavailable \(\{reason\}\) — critics received an instructed read of DESIGN\.md and the sidecar/);
  assert.match(summaryTemplate, /the wrapper never edits a decision file/);
  assert.match(summaryTemplate, /\{the finding's remedy, verbatim\}/);
  assert.match(codeModeSteps, /A `decisions_layer` field .* renders the section's one `Decisions layer:` line/);
});
