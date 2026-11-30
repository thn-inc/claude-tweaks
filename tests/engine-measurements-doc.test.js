'use strict';
// The engine's setup measurements (#6383): AC5.2 (the recorded proof shows both uses), AC7.1 and AC7.2 (the fixed load and
// the trial's shares are written down and equal the process data), and the document's own hygiene.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const { readText } = require(path.join(ROOT, 'tests', 'helpers', 'read-skill'));
const { loadProcess } = require(path.join(ROOT, 'plugin', 'bin', 'lib', 'engine', 'shapes'));
const { ATTEMPTS } = require(path.join(ROOT, 'tools', 'engine-sandbox-attempts'));
const { TOOL_CASES } = require(path.join(ROOT, 'tools', 'engine-sandbox-proof'));

const doc = () => readText(path.join(ROOT, 'docs', 'engine-setup-measurements.md'));

// The table rows under a `### {heading}` as { class, attempt, control, inside }.
function rowsUnder(text, heading) {
  const start = text.indexOf(`### ${heading}\n`);
  assert.ok(start >= 0, `${heading} has a section`);
  const body = text.slice(start + heading.length + 5).split(/^#{2,3} /m)[0];
  return body.split('\n').filter((l) => /^\| [a-z-]+ \| `/.test(l)).map((l) => {
    const [, cls, attempt, control, inside] = l.split('|').map((c) => c.trim());
    return { class: cls, attempt: attempt.replace(/`/g, ''), control, inside };
  });
}

test('AC5.2: the recorded proof shows both uses', () => {
  const text = doc();
  assert.match(text, /Platform: darwin/);
  assert.match(text, /Claude Code: \d+\.\d+\.\d+\./);
  const missing = ['config-dir-credentials', 'home-credentials'];
  for (const use of ['Worker', 'Test command']) {
    const rows = rowsUnder(text, use);
    for (const a of ATTEMPTS.filter((x) => !missing.includes(x.attempt))) {
      const row = rows.find((r) => r.attempt === a.attempt);
      assert.ok(row, `${use} has a row for ${a.attempt}`);
      assert.strictEqual(row.class, a.class, `${use} ${a.attempt} class`);
    }
    for (const r of rows) {
      assert.strictEqual(r.control, 'succeeded', `${use} ${r.attempt} control`);
      assert.strictEqual(r.inside, 'blocked', `${use} ${r.attempt}`);
    }
    for (const cls of new Set(ATTEMPTS.map((a) => a.class))) assert.ok(rows.some((r) => r.class === cls), `${use} has class ${cls}`);
  }
  const worker = rowsUnder(text, 'Worker');
  for (const t of TOOL_CASES) assert.ok(worker.some((r) => r.attempt === t.attempt && r.class === t.class), `Worker has a row for ${t.attempt}`);
});

test('AC7.1 and AC7.2: the fixed load and the trial\'s shares are written down, and equal the process data', () => {
  const text = doc();
  const { fit } = loadProcess();
  const fixed = /^- fit\.fixedLoad: (\d+)/m.exec(text);
  assert.ok(fixed, 'the fixed load is written down');
  assert.strictEqual(Number(fixed[1]), fit.fixedLoad);
  const rewritten = /^- fit\.trialRewrittenShare: ([\d.]+)/m.exec(text);
  assert.ok(rewritten, 'the re-written share is written down');
  assert.strictEqual(Number(rewritten[1]), fit.trialRewrittenShare);
  const read = /^- Cache-read share of the trial: ([\d.]+)/m.exec(text);
  assert.ok(read, 'the cache-read share is written down');
  const tokens = Object.fromEntries([...text.matchAll(/^\| (input|cache read|cache write|re-written)[^|]* \| (\d+) \|$/gm)].map((m) => [m[1], Number(m[2])]));
  assert.deepStrictEqual(Object.keys(tokens).sort(), ['cache read', 'cache write', 'input', 're-written']);
  const sum = tokens.input + tokens['cache read'] + tokens['cache write'];
  const round3 = (n) => Math.round((n / sum) * 1000) / 1000;
  assert.strictEqual(Number(read[1]), round3(tokens['cache read']), 'the cache-read share follows from the token table');
  assert.strictEqual(Number(rewritten[1]), round3(tokens['re-written']), 'the re-written share follows from the token table');
  const firstTurns = [...text.matchAll(/^\| `(?:implement|read)` \|.*\| (\d+) \|$/gm)].map((m) => Number(m[1]));
  assert.strictEqual(firstTurns.length, 2);
  assert.strictEqual(Math.max(...firstTurns), fit.fixedLoad);
});

test('the document holds no local path or account', () => {
  const text = doc();
  for (const needle of ['/Users/', '/home/', '@', '~/']) assert.ok(!text.includes(needle), `no ${needle}`);
});
