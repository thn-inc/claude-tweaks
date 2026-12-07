'use strict';
// The world set-up the Accept station's suites share (accept.test.js, accept-take-out.test.js, accept-keep-streams.test.js): an item taken through
// Build, Test, Review and Merge for real and stopped where Accept begins. Not a `.test.js` name, so the runner does not run it.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const { makeState } = require(path.join(LIB, 'engine', 'item-state'));
const accept = require(path.join(LIB, 'engine', 'accept'));
const { world, runWith, cardText } = require('./engine-world');

const edit = () => ({
  act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// the change\n'); },
  card: cardText('done'),
});
const atAccept = (s, cp) => (checkpoint.phaseOf(cp) === 'accept' ? { end: 'at-accept' } : null);
const writeCp = (w, patch) => fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), ...patch }));
const run = (w, { ctx, deps } = {}) => accept.runAccept(makeState({ ctx: w.ctx(ctx), deps: w.deps(deps) }), w.cp(), {});
const answer = (w, body, { login = 'boss', type = 'User', ...rest } = {}) => {
  const c = { number: 7, id: ++w.commentIds, login, type, body, ...rest };
  w.comments.push(c);
  return c;
};

// An item taken through Build, Test, Review and Merge for real, stopped where Accept begins; the squash is planted as a
// real commit on trunk and recorded as the merge commit, and the issue is closed, as the merge leaves it.
async function toAccept(t, opts = {}) {
  const { reviewReply, ...worldOpts } = opts;
  const w = world(t, { labelsTrack: true, untilMerge: false, ghCap: 2000, ...worldOpts });
  w.queue.push(edit());
  if (reviewReply) w.reviewQueue.push({ reply: reviewReply });
  const r = await runWith(w, runItem, { deps: { beforeStep: atAccept } });
  assert.ok(['merged', 'at-accept'].includes(r.end), JSON.stringify(r));
  assert.strictEqual(w.overCap, false);
  const l = w.cp().last;
  assert.strictEqual(`${l.station} · ${l.step}`, 'merge · clean-up');
  fs.appendFileSync(path.join(w.seed, 'src', 'a.js'), '// the change\n');
  w.sh(w.seed, 'commit', '-am', 'Do a thing (#7)');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  const mergeCommit = w.sh(w.seed, 'rev-parse', 'HEAD');
  writeCp(w, { mergeCommit });
  w.issues.get(7).state = 'CLOSED';
  w.lines.length = 0;
  w.reads.length = 0; // Merge reads the issue's labels through github.issue; Accept never does
  return { w, mergeCommit, sha7: mergeCommit.slice(0, 7) };
}

async function asked(t, opts) {
  const got = await toAccept(t, opts);
  await run(got.w);
  assert.ok(got.w.cp().question, 'the question is asked');
  return got;
}


// Small readers and the take-out runners, shared by accept.test.js and accept-take-out.test.js.
const PR = 50;
const MARK = '<!-- engine-accept';
const helds = (w) => w.events().filter((e) => e.kind === 'held');
const decideds = (w) => w.events().filter((e) => e.kind === 'decided');
const replies = (w) => w.comments.filter((c) => c.login === 'engine-bot' && c.body.includes('<!-- engine-reply'));
const SUPERSEDED = 'A later /answer to this question replaced this one; this /answer was not carried out.';
// Through runItem, as the engine runs it: runMerge hands run-item's tripBack and materialOf to Accept. A run ends where Build
// would start, once no question is left (a question kept on Build's start is a decided event still to write).
const toBuild = (s, cp) => (checkpoint.phaseOf(cp) === 'implement' && !cp.question ? { end: 'at-build' } : null);
const runOn = (w, { ctx, deps } = {}) => runWith(w, runItem, { ctx, deps: { beforeStep: toBuild, ...deps } });
const isClaimWrite = (x) => x.method === 'PUT' && /\/contents\/claims\/issue-7\.json/.test(x.path);
const isReopen = (x) => x.method === 'PATCH' && x.path === 'repos/acme/widgets/issues/7' && x.fields.state === 'open';
const isRevertDelete = (x) => x.method === 'DELETE' && x.path === 'repos/acme/widgets/git/refs/heads/revert/7-1';
// Through runItem with no gate: a take-out goes on step by step to its end in one run.
const runOut = (w, { ctx, deps, signal } = {}) => runWith(w, runItem, { ctx, deps, signal });
const isMergeCall = (x) => x.method === 'PUT' && /^repos\/acme\/widgets\/pulls\/\d+\/merge$/.test(x.path);
const TAKEN_OUT = 'The engine has taken this item out at Accept:';
const closings = (w) => w.comments.filter((c) => c.login === 'engine-bot' && c.body.startsWith(TAKEN_OUT));
const stoppeds = (w) => w.events().filter((e) => e.kind === 'stopped');
// The question asked, and the writes and pushes so far forgotten.
async function askedTakeOut(t) {
  const got = await asked(t);
  got.w.writes.length = 0;
  got.w.pushes.length = 0;
  return got;
}
const againQuestions = (w) => w.comments.filter((c) => c.login === 'engine-bot' && c.body.includes(`${MARK} widgets#7 q2 -->`));
// A take-out run up to `step` (the gate stops the run there) -> the world, the revert pull request and the take-out record.
async function takeOutAt(t, step, opts = {}) {
  const { w } = await askedTakeOut(t);
  Object.assign(w, opts);
  answer(w, '/answer take-out it broke the empty list');
  const gate = (s, cp) => (cp.takeOut && cp.takeOut.step === step ? { end: 'stopped-here' } : null);
  assert.strictEqual((await runOut(w, { deps: { beforeStep: gate } })).end, 'stopped-here');
  return { w, pr: [...w.pulls.values()].find((p) => p.head === 'revert/7-1'), takeOut: w.cp().takeOut };
}

// The four notes the note limit (#6808) is pinned with, in UTF-16 code units (what `note.length` counts): the limit, one over, and
// the same two with astral characters (a smile is two units) so a count of characters instead of units would fail.
const { NOTE_MAX } = require(path.join(LIB, 'engine', 'answers'));
const LIMIT_NOTES = {
  atLimit: 'a'.repeat(NOTE_MAX),
  astralAtLimit: '\u{1F600}'.repeat(NOTE_MAX / 2),
  overLimit: 'a'.repeat(NOTE_MAX + 1),
  astralOverLimit: 'a'.repeat(NOTE_MAX - 1) + '\u{1F600}',
};
const NOTE_REFUSAL = `Your note is ${(NOTE_MAX + 1).toLocaleString('en-US')} characters; a worker is handed at most ${NOTE_MAX.toLocaleString('en-US')}. Put the detail in a comment of its own, which the worker is not handed, or on the issue's body, and answer again with a shorter note.`;

module.exports = {
  LIMIT_NOTES, NOTE_REFUSAL,
  edit, atAccept, writeCp, run, answer, toAccept, asked,
  PR, MARK, helds, decideds, replies, SUPERSEDED, toBuild, runOn, isClaimWrite, isReopen, isRevertDelete,
  runOut, isMergeCall, TAKEN_OUT, closings, stoppeds, askedTakeOut, againQuestions, takeOutAt,
};
