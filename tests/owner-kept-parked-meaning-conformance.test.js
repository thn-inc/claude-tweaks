'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('./helpers/strip-comments');

const ROOT = path.join(__dirname, '..');
const readFlat = (rel) => readText(path.join(ROOT, rel)).replace(/\s+/g, ' ');

// plugin/bin source, comments stripped, so a commented-out line cannot satisfy a pin.
function readCode(rel) {
  const raw = readText(path.join(ROOT, rel));
  const stripped = stripComments(raw);
  const verdict = stripperVerdict(raw, stripped);
  assert.strictEqual(verdict, 'ok', rel + ': ' + (STRIPPER_VERDICT_MESSAGES[verdict] || verdict));
  return stripped;
}

test('work-record parked definition names both forms', () => {
  const flat = readFlat('plugin/skills/_shared/work-record.md');
  const start = flat.indexOf('- **parked** —');
  assert.ok(start !== -1, 'parked bullet missing');
  const end = flat.indexOf('- **ready**', start);
  assert.ok(end !== -1, 'ready bullet (end of parked bullet) missing');
  const bullet = flat.slice(start, end).toLowerCase();
  assert.ok(bullet.includes('with a trigger'), 'trigger form missing');
  assert.ok(bullet.includes('with none it is a kept task'), 'kept-task form missing');
  assert.ok(bullet.includes('capture/skill.md'), 'capture citation missing');
});

test('help context-flow names kept tasks', () => {
  assert.ok(
    readFlat('plugin/skills/help/context-flow.md').includes('a kept task (no trigger) waits for /claude-tweaks:specify #N'),
    'kept task line missing'
  );
});

test('submit path and headless refusal are unchanged (Proof(auth))', () => {
  assert.ok(readFlat('plugin/skills/specify/shaping-mode-stamping.md').includes('`parked` present** — remove it'));
  assert.ok(readFlat('plugin/skills/specify/next-mode.md').includes("const EXCLUDE = new Set(['ready', 'parked',"));
  assert.ok(readCode('plugin/bin/lib/issues/build-authority.js').includes('names.includes(LABELS.PARKED)'), 'build authority refuses parked');
  assert.ok(readCode('plugin/bin/lib/driver/admission.js').includes('if (names.includes(LABELS.PARKED) || facets.bot.parked) reasons.push(R.parked);'), 'dispatch admission refuses parked');
});

test('the needs:definition 1-unit collapse removes parked on submit', () => {
  const flat = readFlat('plugin/skills/specify/record-creation-subissues.md');
  const start = flat.indexOf('**Origin-set carve-out (1-unit collapse).**');
  assert.ok(start !== -1, 'carve-out paragraph missing');
  const para = flat.slice(start, flat.indexOf('**This write replaces the origin', start));
  assert.ok(para.includes('`--remove-label "needs:definition"` and `--remove-label parked` in the same edit'), 'github-issues edit removes parked');
  assert.ok(para.includes("`stage: 'ready'` replaces a `parked` stage"), 'local-files write clears parked');
});

test('no kept label exists', () => {
  const names = [...readText(path.join(ROOT, 'plugin/skills/_shared/label-bootstrap.md')).matchAll(/^\s*\[\s*"([^"]+)"/gm)].map((m) => m[1]);
  assert.ok(names.length > 10, 'LABELS_JSON triples not parsed: ' + names.length);
  assert.deepStrictEqual(names.filter((n) => n.startsWith('kept')), []);
});
