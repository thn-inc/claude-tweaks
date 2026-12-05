// tests/local-run-counts.test.js
//
// #6656: tools/local-run-counts.js classifies verify events into local static runs and local
// whole-suite runs. The real-archive probe is machine-local state and is not an automated test.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { countLocalRuns, collectEvents, run } = require(path.join(ROOT, 'tools', 'local-run-counts.js'));

const ev = (o) => ({ type: 'verify', ts: '2026-12-04T10:00:00.000Z', _run: 'r1', ...o });

test('#6656: a CI-answered suite is not local; types and lint still are', () => {
  const r = countLocalRuns([ev({
    suitesRun: ['types', 'lint', 'core'], ci: [{ suite: 'core', used: true, fallback: null }], local: false,
  })], {});
  assert.strictEqual(r.localStatic, 2);
  assert.strictEqual(r.localWholeSuite, 0);
});

test('#6656: types/lint answered by CI are not local static runs', () => {
  const r = countLocalRuns([ev({
    suitesRun: ['types', 'lint', 'core'],
    ci: [{ suite: 'types', used: true }, { suite: 'lint', used: true }, { suite: 'core', used: true }],
  })], {});
  assert.deepStrictEqual([r.localStatic, r.localWholeSuite], [0, 0]);
});

test('#6656: a local-requested full run is one whole-suite run, with its cause and fallback counted', () => {
  const r = countLocalRuns([ev({
    mode: 'full', suitesRun: ['core'], ci: [{ suite: 'core', used: false, fallback: 'local-requested' }], local: true,
  })], {});
  assert.strictEqual(r.localWholeSuite, 1);
  assert.deepStrictEqual(r.wholeSuiteByCause, { 'local-requested': 1 });
  assert.deepStrictEqual(r.byFallback, { 'local-requested': 1 });
});

test('#6656: an impact subset run is not a whole-suite run; a superseded or fallback one is', () => {
  const impact = (o) => ({ suite: 'tests', fallback: null, superseded: false, selected: 12, supersedingPaths: [], ...o });
  const mk = (i) => ev({ suitesRun: ['tests'], impact: i });
  assert.strictEqual(countLocalRuns([mk(impact({}))], {}).localWholeSuite, 0);
  assert.strictEqual(countLocalRuns([mk(impact({ superseded: true }))], {}).localWholeSuite, 1);
  assert.strictEqual(countLocalRuns([mk(impact({ fallback: 'no-map' }))], {}).localWholeSuite, 1);
  assert.strictEqual(countLocalRuns([mk(impact({ suite: 'other' }))], {}).localWholeSuite, 1);
});

test('#6656: no ci entry at all is a whole-suite run with cause no-ci-recorded', () => {
  const r = countLocalRuns([ev({ suitesRun: ['tests'] })], {});
  assert.deepStrictEqual(r.wholeSuiteByCause, { 'no-ci-recorded': 1 });
});

test('#6656: static runs are grouped by the first unanswered ci fallback on the event', () => {
  const r = countLocalRuns([
    ev({ suitesRun: ['types', 'lint', 'core'], ci: [{ suite: 'core', used: true, fallback: null }] }),
    ev({ suitesRun: ['types', 'lint', 'core'], ci: [{ suite: 'core', used: false, fallback: 'ci-job-not-found' }] }),
    ev({ suitesRun: ['types'] }),
  ], {});
  assert.deepStrictEqual(r.staticByFallback, { none: 3, 'ci-job-not-found': 2 });
});

test('#6656: a declared subset-lane suite is not a whole-suite run', () => {
  const e = ev({ suitesRun: ['tests', 'journeys'], ci: [{ suite: 'tests', used: true }] });
  assert.strictEqual(countLocalRuns([e], {}).localWholeSuite, 1);
  assert.strictEqual(countLocalRuns([e], { laneSuites: ['journeys'] }).localWholeSuite, 0);
});

test('#6656: gh-error free text folds to rate-limit / timeout / gh-error keys', () => {
  const mk = (f) => ev({ suitesRun: ['core'], ci: [{ suite: 'core', used: false, fallback: f }] });
  const r = countLocalRuns([
    mk('gh-error: gh: API rate limit exceeded for user ID 1 (HTTP 403)'),
    mk('gh-error after 3 attempts: spawnSync gh ETIMEDOUT'),
    mk('gh-error: boom'),
    mk('no-ci-run-within-wait'),
  ], {});
  assert.deepStrictEqual(r.byFallback, {
    'gh-error:rate-limit': 1, 'gh-error:timeout': 1, 'gh-error': 1, 'no-ci-run-within-wait': 1,
  });
});

test('#6656: events before --since and non-verify events are ignored; runs and per-run means follow', () => {
  const r = countLocalRuns([
    ev({ ts: '2026-12-01T00:00:00Z', suitesRun: ['types'] }),
    { type: 'phase', ts: '2026-12-04T00:00:00Z' },
    ev({ suitesRun: ['types', 'lint'], _run: 'a' }),
    ev({ suitesRun: ['types'], _run: 'b' }),
  ], { since: '2026-12-02' });
  assert.strictEqual(r.verifyEvents, 2);
  assert.strictEqual(r.runs, 2);
  assert.strictEqual(r.localStatic, 3);
  assert.strictEqual(r.perRun.localStatic, 1.5);
});

test('#6656: the per-run median is the middle run, or the mean of the two middle runs on an even count', () => {
  const a = ev({ suitesRun: ['types', 'lint'], _run: 'a' });
  const b = ev({ suitesRun: ['types'], _run: 'b' });
  const c = ev({ suitesRun: ['core'], ci: [{ suite: 'core', used: true }], _run: 'c' });
  const d = ev({ suitesRun: ['types', 'lint', 'core'], _run: 'd' });
  // Static per run: a 2, b 1, c 0, d 4 (two events). Whole suite: d 2, the rest 0.
  const even = countLocalRuns([a, b, c, d, d], {});
  assert.deepStrictEqual(even.perRunMedian, { localWholeSuite: 0, localStatic: 1.5 });
  const odd = countLocalRuns([a, b, c], {});
  assert.deepStrictEqual(odd.perRunMedian, { localWholeSuite: 0, localStatic: 1 });
  assert.deepStrictEqual(countLocalRuns([], {}).perRunMedian, { localWholeSuite: 0, localStatic: 0 });
});

test('#6656: collectEvents reads runs, archive runs and spec-* children, skips malformed lines and deeper scratch', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lrc-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const p = path.join(root, '.claude-tweaks', 'pipelines');
  const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(p, rel)), { recursive: true }); fs.writeFileSync(path.join(p, rel), text); };
  const line = JSON.stringify(ev({ suitesRun: ['types'] }));
  w('r1/events.jsonl', `${line}\nnot json\n`);
  w('r1/spec-2/events.jsonl', `${line}\n`);
  w('archive/r0/events.jsonl', `${line}\n`);
  w('r1/scratch/deep/events.jsonl', `${line}\n`);
  const { events, malformed } = collectEvents(root);
  assert.strictEqual(events.length, 3);
  assert.strictEqual(malformed, 1);
  assert.deepStrictEqual([...new Set(events.map((e) => e._run))].sort(), ['archive/r0', 'r1']);
  const out = [];
  assert.strictEqual(run({ argv: ['--root', root, '--since', '2026-12-02'], deps: { log: (s) => out.push(s) } }), 0);
  const j = JSON.parse(out.join('\n'));
  assert.strictEqual(j.roots[0].runs, 2);
  assert.strictEqual(j.roots[0].localStatic, 3);
  assert.strictEqual(j.roots[0].malformedLines, 1);
});

test('#6656: the CLI rejects a missing --since or --root', () => {
  const errs = [];
  assert.strictEqual(run({ argv: ['--root', '/x'], deps: { err: (s) => errs.push(s) } }), 2);
  assert.strictEqual(run({ argv: ['--since', '2026-12-02'], deps: { err: (s) => errs.push(s) } }), 2);
});
