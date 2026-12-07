const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');

const read = (p) => readText(path.join(__dirname, '..', p));
const step1 = read('plugin/skills/tidy/step-1-records.md');
const shape2 = step1.slice(step1.indexOf('### Shape 2'), step1.indexOf('### Shape 3'));

test('tidy Shape 2 keeps a trigger-less parked record at any age', () => {
  const row = shape2.split('\n').find((l) => l.startsWith('| No trigger at all (no milestone, no `**Watched paths:**` line, no `Trigger:` line) — a kept task'));
  assert.ok(row, 'kept-task row missing');
  assert.ok(row.includes('Keep, at every age'));
  assert.ok(shape2.includes('Neither staleness row applies'));
});

test('tidy Shape 2 still judges a triggered record by staleness', () => {
  assert.ok(shape2.includes('| Neither trigger met, `Stale`'));
});

test('tidy Shape 2 reads a trigger before calling a record kept', () => {
  assert.ok(shape2.includes('The no-trigger row applies only when none of the three trigger markers is present; a record carrying a `Trigger:` or `**Trigger:**` line, however vague, takes the prose-only row'));
});

test('sync keeps a trigger-less parked local record trigger-less', () => {
  assert.ok(read('plugin/skills/tidy/actions-github-issues.md').includes('A parked local record with no `**Trigger:**` or `**Watched paths:**` line is a kept task: sync it `parked` and add no milestone or trigger'));
});

const attention = read('plugin/skills/backlog/attention-mode.md');

test('attention leaves parked records out of the needs set', () => {
  assert.ok(attention.includes("const needsRecords = records.filter((r) => r.labels.some((l) => l.name.startsWith('needs:')) && !r.labels.some((l) => l.name === 'parked'));"));
});

test('attention prose says why', () => {
  assert.ok(attention.includes('A `parked` record, deferred or kept'), 'both parked forms named');
  assert.ok(attention.includes('a record carrying `parked` is left out of the `needs:*` set'));
});

test('backlog overview lists kept tasks by number', () => {
  const overview = read('plugin/skills/backlog/overview-mode.md');
  assert.ok(overview.includes('`kept: #{a} {title} · #{b} {title} → /claude-tweaks:specify #N to submit one`'));
});

test('tidy Defer on github-issues writes a Trigger line so a deferral never reads as a kept task', () => {
  const actions = read('plugin/skills/tidy/actions-github-issues.md');
  const defer = actions.slice(actions.indexOf('## Defer'), actions.indexOf('## Absorb'));
  assert.ok(defer.includes('appending the trigger to the body as a `**Trigger:** {condition}` line, plus a `**Watched paths:** {paths}` line when the trigger names files'));
});
