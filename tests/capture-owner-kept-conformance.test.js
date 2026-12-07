// tests/capture-owner-kept-conformance.test.js
//
// Pins #6797: a person's stub /capture is born `parked` (an "owner capture");
// any producer signal leaves the filing unstaged. Reads live prose deliberately.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');

const ROOT = path.join(__dirname, '..');
const read = (rel) => readText(path.join(ROOT, rel));
const collapse = (s) => s.replace(/\s+/g, ' ');
const HEADING = '**Owner capture (born `parked`).**';

test('owner capture predicate is stated once in capture/SKILL.md with every producer signal', () => {
  const raw = read('plugin/skills/capture/SKILL.md');
  assert.strictEqual(collapse(raw).split(HEADING).length - 1, 1, 'heading appears exactly once');
  const para = collapse(raw.slice(raw.indexOf(HEADING)).split(/\n\s*\n/)[0]);
  for (const needle of ['`--source` other than `intake`', '`--origin=`', '`Origin:`', '`--defer-reason=`', '`Defer-reason:`', 'stub', '/claude-tweaks:specify #N']) {
    assert.ok(para.includes(needle), 'paragraph names ' + needle);
  }
  assert.ok(para.includes('Any signal leaves it unstaged'), 'paragraph keeps a producer filing unstaged');
});

test('github-issues filing appends --label parked and bootstraps it for an owner capture', () => {
  const c = collapse(read('plugin/skills/capture/SKILL.md'));
  assert.ok(c.includes('Append `--label parked` for an owner capture'), 'label append, owner capture only');
  const bootstrap = read('plugin/skills/_shared/label-bootstrap.md');
  const m = bootstrap.match(/\["parked",\s+"[^"]+",\s+"[0-9A-F]{6}"\]/);
  assert.ok(m, 'parked triple in label-bootstrap');
  assert.ok(c.includes('bootstrap `parked` — its triple lives in `_shared/label-bootstrap.md`'), 'SKILL.md points at the shared triple');
});

test('local-files filing sets stage parked for an owner capture', () => {
  const c = collapse(read('plugin/skills/capture/SKILL.md'));
  const key = 'Add `needsDefinition: true` to the `facets` object literal';
  const at = c.indexOf(key);
  assert.ok(at >= 0, 'local-files facets paragraph present');
  assert.ok(c.slice(at, at + key.length + 400).includes("Add `stage: 'parked'` there for an owner capture"), "stage: 'parked' for an owner capture within 400 chars");
});

test('the born-ready chain never fires on an owner capture', () => {
  assert.ok(collapse(read('plugin/skills/capture/SKILL.md')).includes('**Skip entirely for an owner capture**'));
});

test('the never-stamp sentence no longer forbids parked on every stub', () => {
  assert.ok(!collapse(read('plugin/skills/capture/SKILL.md')).includes('Never stamp a scoring, `parked`, `auto:*`, or `bot:*` label on a fresh **stub** capture'));
});

test('batch mode cites the owner-capture predicate per entry', () => {
  const c = collapse(read('plugin/skills/capture/batch-mode.md'));
  assert.ok(c.includes('The Owner capture predicate (`SKILL.md`) applies per entry, so a `--source intake` batch files every stub entry `parked`'));
});

test('permission matrix /capture row adds parked on an owner capture only', () => {
  const line = read('plugin/skills/_shared/work-record-permission-matrix.md')
    .split('\n').find((l) => l.startsWith('| **`/capture`** |'));
  assert.ok(line, '/capture row');
  const cells = collapse(line).split(' | ');
  assert.ok(cells[1].includes('`parked` (**only** on an owner capture'), 'Adds names parked on an owner capture');
  assert.ok(!cells[3].startsWith('`parked`, `auto:*`, `bot:*` — always'), 'Never no longer bans parked always');
  assert.ok(collapse(line).includes('scoring, `ceremony:*` and `ready` on the **new record** of any **stub** filing'));
});

test('agent call sites into /capture carry a producer signal so they are never owner captures', () => {
  const build = collapse(read('plugin/skills/build/SKILL.md'));
  assert.ok(build.includes('/claude-tweaks:capture --source build --defer-reason=blocked-dependency'), 'build design-mode blocked items');
  assert.ok(build.includes('/claude-tweaks:capture --source build --defer-reason=tangential'), 'build follow-up ideas');
  const dispatch = collapse(read('plugin/skills/build/dispatch.md'));
  assert.ok(dispatch.includes('/claude-tweaks:capture --source build --defer-reason=pre-existing-outside-diff'), 'build/dispatch.md AC-forwarding fix record');
});

test('routing.md no longer says every capture is unstaged', () => {
  const r = collapse(read('plugin/skills/capture/routing.md'));
  const lower = r.toLowerCase();
  assert.ok(!r.includes('That **is** the backlog state'));
  assert.ok(!lower.includes('record stays in backlog state'), 'keep row no longer says backlog state, any case');
  assert.ok(!lower.includes('no label asserts this'));
  assert.ok(r.includes("Record stays as filed (`parked` for an owner capture, unstaged for a producer's)"));
  assert.ok(r.includes('On an owner capture, first `gh issue edit {n} --remove-label parked`'), 'brainstorm route unparks on github-issues');
  assert.ok(r.includes('On an owner capture, first clears the `parked` stage'), 'brainstorm route unparks on local-files');
  assert.ok(!r.includes('Keep as backlog record'));
  assert.ok(r.includes('Owner capture paragraph'));
});
