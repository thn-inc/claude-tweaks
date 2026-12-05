'use strict';
// #6656 AC3: every skill paragraph that sends a rule-driven local run — `/claude-tweaks:test full`,
// or a whole-token `--local` other than the local-files backend's — states why CI's verdict cannot stand in,
// with a `<!-- local-run: {reason} -->` marker whose reason is in test/ci-source.md's
// `## Why a run is local` table. Read live: a convention over every future addition to plugin/skills.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { readText } = require('./helpers/read-skill');
const { sectionOf } = require('./helpers/conformance-asserts');

const SKILLS = path.join(__dirname, '..', 'plugin', 'skills');
const CI_SOURCE = path.join(SKILLS, 'test', 'ci-source.md');

const EXPECTED_REASONS = ['unpushed', 'by-name', 'ci-no-answer', 'no-ci-source', 'targeted', 'platform', 'defines'];

const LOCAL_FLAG = /(?<![\w-])--local(?![\w-])/;
const MARKER = /<!-- local-run: ([a-z-]+) -->/g;

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.md')) out.push(p);
  }
  return out.sort();
}

// Blank-line separated paragraphs; a blank line inside a fenced block does not split it.
function paragraphsOf(text) {
  const paras = [];
  let current = [];
  let inFence = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (!inFence && line.trim() === '') {
      if (current.length) paras.push(current.join('\n'));
      current = [];
    } else {
      current.push(line);
    }
  }
  if (current.length) paras.push(current.join('\n'));
  return paras;
}

// The local-files work backend's `--local` (recheck-followups.js and its siblings, beside
// `--records-json`) selects where records live, not where checks run.
const BACKEND_FLAG = /--records-json|work-backend: local-files/;

function isFlagged(paragraph) {
  if (paragraph.includes('/claude-tweaks:test full')) return true;
  if (!LOCAL_FLAG.test(paragraph)) return false;
  if (paragraph.includes('verify.js') || paragraph.includes('/claude-tweaks:test')) return true;
  return !BACKEND_FLAG.test(paragraph);
}

// The offence for one flagged paragraph, or null when it carries a marker and every marker's reason is
// known. A paragraph that sends two different local runs (a list, a numbered step) tags each one.
function offenceOf(paragraph, vocabulary) {
  const reasons = [...paragraph.matchAll(MARKER)].map((m) => m[1]);
  if (reasons.length === 0) return 'no local-run marker';
  const unknown = reasons.filter((r) => !vocabulary.includes(r));
  if (unknown.length) return `unknown reason "${unknown.join('", "')}"`;
  return null;
}

function vocabularyOf(text) {
  const section = sectionOf(text, '## Why a run is local');
  return [...section.matchAll(/^\| `([a-z-]+)` \|/gm)].map((m) => m[1]);
}

function scan(vocabulary) {
  let flagged = 0;
  const offenders = [];
  for (const abs of walk(SKILLS)) {
    const file = path.relative(SKILLS, abs).split(path.sep).join('/');
    for (const paragraph of paragraphsOf(readText(abs))) {
      if (!isFlagged(paragraph)) continue;
      flagged += 1;
      const offence = offenceOf(paragraph, vocabulary);
      if (offence) offenders.push({ file, offence, paragraph: paragraph.slice(0, 80) });
    }
  }
  return { flagged, offenders };
}

test('the vocabulary parsed from ci-source.md is the seven reasons', () => {
  assert.deepEqual(vocabularyOf(readText(CI_SOURCE)), EXPECTED_REASONS);
});

test('AC3.1: every rule-driven --local or /test full paragraph carries a local-run reason from the vocabulary', () => {
  const { offenders } = scan(vocabularyOf(readText(CI_SOURCE)));
  assert.deepEqual(offenders, [], `paragraphs sending a local run without a known reason:\n${offenders.map((o) => `  ${o.file} (${o.offence}): ${o.paragraph}`).join('\n')}`);
});

test('floor: the live scan matches at least 30 paragraphs', () => {
  const { flagged } = scan(EXPECTED_REASONS);
  assert.ok(flagged >= 30, `only ${flagged} flagged paragraphs — the matcher has gone blind`);
});

test('AC3.2: the scanner flags a new unexplained one', () => {
  const unmarked = 'Run `node verify.js --scope s.json --local` before pushing.';
  const unknown = 'Run `node verify.js --local` here. <!-- local-run: whim -->';
  const marked = 'Run `node verify.js --local` before pushing: CI never saw this tree. <!-- local-run: unpushed -->';
  const backendFlag = 'Run `node recheck-followups.js --records-json r.json --local` for the local-files backend.';
  const otherFlag = 'Run `node verify.js --local-merged` after the merge.';
  const fenced = 'Before pushing:\n\n```bash\nnode verify.js\n\n--local\n```';
  assert.equal(isFlagged(unmarked), true);
  assert.equal(offenceOf(unmarked, EXPECTED_REASONS), 'no local-run marker');
  assert.equal(isFlagged(unknown), true);
  assert.equal(offenceOf(unknown, EXPECTED_REASONS), 'unknown reason "whim"');
  assert.equal(offenceOf(marked, EXPECTED_REASONS), null);
  assert.equal(offenceOf(`${marked} <!-- local-run: whim -->`, EXPECTED_REASONS), 'unknown reason "whim"', 'a known marker does not cover an unknown second one');
  assert.equal(isFlagged(backendFlag), false);
  assert.equal(isFlagged('Under `work-backend: local-files` pass `--local` in its place.'), false, 'the local-files backend flag sends no run');
  assert.equal(isFlagged('On a second exit 3, re-run with `--local` and log one entry.'), true, 'a rule-driven re-run that names no verify.js is still flagged');
  assert.equal(isFlagged(otherFlag), false);
  assert.equal(isFlagged('Run `/claude-tweaks:test full` before the release.'), true);
  const paras = paragraphsOf(fenced);
  assert.equal(paras.length, 2, 'a blank line inside a fence must not split the paragraph');
  assert.equal(isFlagged(paras[1]), true);
});
