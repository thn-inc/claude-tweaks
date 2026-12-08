'use strict';
// What merge.test.js and merge-run-again.test.js share: the bounded world, the runner that stops where Test has passed, the
// worker's edit, the Merge station's constants and the event shorthands.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const { world, runWith, cardText } = require('./engine-world');
const { afterTest } = require('./run-item-harness');

// Every world here caps its fake gh calls (engine-world's `ghCap`): a run that loops ends at the cap and fails here, cleanly,
// instead of hanging the suite. The largest test makes well under a tenth of the cap.
const GH_CAP = 2000;
// The world's repository merges by default (autoCi, granted); these tests set the runs and the grant themselves.
const bounded = (t, opts) => world(t, { ghCap: GH_CAP, autoCi: false, granted: false, untilMerge: false, ...opts });
// Since #6385 a passed Test goes on into Review, and Review into Merge, in the same run. A run here ends where Test has
// passed (the step machine's gate before each step, where the pause is asked), so a trip back reads as Build and Test
// again; an item forged at a routed Review pass (`reviewed`) goes on into Merge.
async function go(w, extra = {}) {
  const r = await runWith(w, runItem, { ...extra, deps: { beforeStep: afterTest, ...(extra.deps || {}) } });
  assert.strictEqual(w.overCap, false, `the run made more than ${GH_CAP} gh calls: it looped (${JSON.stringify(r)})`);
  return r;
}
const edit = (file = 'src/a.js', text = 'the change') => ({
  act: ({ workDir }) => { fs.mkdirSync(path.dirname(path.join(workDir, file)), { recursive: true }); fs.appendFileSync(path.join(workDir, file), `// ${text}\n`); },
  card: cardText('done'),
});
const FINDINGS = { v: 1, readings: { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'The diff changes only what the issue asks.' }, findings: [] };
const RUN = 4411;
const JOB = 9001;
const PR = 50;

const opens = (w) => w.writes.filter((x) => x.method === 'POST' && /\/pulls$/.test(x.path));
const kinds = (w, kind) => w.events().filter((e) => e.kind === kind);
const last = (w) => { const l = w.cp().last; return `${l.station} · ${l.step}`; };

module.exports = { GH_CAP, bounded, go, edit, FINDINGS, RUN, JOB, PR, opens, kinds, last };
