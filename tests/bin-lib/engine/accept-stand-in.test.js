'use strict';
// The stand-in "Clean accepts" answering at Accept (#6813): the decision, the comment, the order of the writes under faults,
// and the half-minute read, over the engine world (real git, fake GitHub). The settings are what a test says they are.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const engine = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'engine.js'));
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const { makeState } = require(path.join(LIB, 'engine', 'item-state'));
const accept = require(path.join(LIB, 'engine', 'accept'));
const settings = require(path.join(LIB, 'engine', 'settings'));
const standInMod = require(path.join(LIB, 'engine', 'stand-in'));
const questionMod = require(path.join(LIB, 'engine', 'question'));
const files = require(path.join(LIB, 'engine', 'files'));
const events = require(path.join(LIB, 'engine', 'events'));
const findings = require(path.join(LIB, 'engine', 'findings'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { world, runWith, cliDeps, cardText, goodIssue, SLUG, MACHINE_ID } = require('./engine-world');
const {
  toAccept, asked, run, writeCp, answer, helds, decideds, replies, killedAfter, isReplyPost, ACCEPTED_END, atAccept, edit, sentBacks, runOn, runOut, closings, toAcceptWithEdit, EDIT_WORDS,
} = require('./accept-fixture');

const MARKER = '<!-- engine-accept widgets#7 q1 clean-accepts -->';
const FIRST_LINE = 'Accepted for you · widgets #7 · by the stand-in "Clean accepts"';

// What readSettings gives: on rule 1 with a limit of 20 unless a test says otherwise. \`box.read\` may be replaced at any time.
function useSettings(t, over = {}) {
  const box = { on: true, rule: 1, limit: 20, ...over, reads: 0, read: null };
  t.mock.method(settings, 'readSettings', () => {
    box.reads += 1;
    if (box.read) return typeof box.read === 'function' ? box.read() : box.read;
    return { ok: true, issue: 11, values: { 'clean-accepts': { on: box.on, rule: box.on ? box.rule : null }, 'clean-accepts-limit': box.limit }, from: {} };
  });
  return box;
}
const mine = (w) => w.comments.filter((c) => c.login === 'engine-bot');
const standIns = (w) => mine(w).filter((c) => c.body.endsWith('clean-accepts -->'));
const todayOf = (w) => new Date(w.now).toISOString();
// n decided events by the stand-in, today, for other items of the repository
function used(w, n) {
  const lines = Array.from({ length: n }, (_, i) => JSON.stringify({ kind: 'decided', repo: SLUG, item: 900 + i, station: 'accept', step: 'ask', decision: 'accept', by: 'clean-accepts', rule: 1, count: i + 1, comment: 5, at: todayOf(w) }));
  fs.appendFileSync(path.join(w.dir, 'events.jsonl'), lines.map((l) => l + '\n').join(''));
}
const usedFor = (w) => standInMod.usedToday({ dir: w.dir, slug: SLUG, number: 99, now: () => new Date(w.now) });
const isLabelPost = (label) => (x) => x.method === 'POST' && x.fields['labels[]'] === label;
const labelWrites = (w, label) => w.writes.filter(isLabelPost(label));
const onLabels = (w) => w.issues.get(7).labels.filter((l) => l.startsWith('accept:'));

test('AC3: a clean mark on rule 1 is accepted with one comment, one decided event and the approved label', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  const comments = w.comments.length;
  const events = w.events().length;
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  const posted = w.comments.slice(comments);
  assert.strictEqual(posted.length, 1);
  const lines = posted[0].body.split('\n');
  assert.strictEqual(lines[0], FIRST_LINE);
  assert.strictEqual(lines[lines.length - 1], MARKER);
  const added = w.events().slice(events);
  assert.strictEqual(added.filter((e) => e.kind === 'held').length, 0);
  const d = added.filter((e) => e.kind === 'decided');
  assert.strictEqual(d.length, 1);
  assert.deepStrictEqual({ station: d[0].station, decision: d[0].decision, by: d[0].by, rule: d[0].rule, count: d[0].count, comment: d[0].comment },
    { station: 'accept', decision: 'accept', by: 'clean-accepts', rule: 1, count: 1, comment: posted[0].id });
  assert.deepStrictEqual(onLabels(w), [LABELS.ACCEPT_APPROVED]);
  assert.strictEqual(labelWrites(w, LABELS.ACCEPT_PENDING).length, 0);
  assert.strictEqual(w.cp().verdict, 'accept');
  assert.strictEqual(replies(w).length, 0);
  assert.ok(!w.comments.some((c) => c.body.startsWith('Accepted. #7 is done.')));
});

test('AC3: the stand-in comment holds the fact lines of the question and the way to overrule, and none of its answer rows', async (t) => {
  useSettings(t);
  const { w, sha7 } = await toAccept(t);
  await run(w);
  const lines = standIns(w)[0].body.split('\n');
  assert.ok(lines.includes('  Already on main: pull request #50, merged as ' + sha7), lines.join('\n'));
  assert.ok(lines.some((l) => l.startsWith('  Needs reading: no (')));
  assert.ok(lines.some((l) => l.startsWith('What changed:')));
  assert.ok(lines.some((l) => l.startsWith('Review: ')));
  assert.ok(lines.some((l) => l.startsWith('Guarded files:')));
  assert.ok(lines.includes('To overrule within 7 days, as the first line of a comment on this issue:'));
  assert.ok(!lines.some((l) => l.startsWith('Your verdict')));
});

test('AC3 (window floor): an /answer change posted before the stand-in comment is not carried out by the window the acceptance opens', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  answer(w, '/answer change do it differently');
  await run(w);
  const id = standIns(w)[0].id;
  assert.ok(w.cp().lastAnswer >= id, 'lastAnswer is at least the stand-in comment');
  assert.strictEqual(w.cp().verdict, 'accept');
  const events = w.events().length;
  await run(w);
  assert.strictEqual(w.cp().verdict, 'accept');
  assert.deepStrictEqual(w.events().slice(events).filter((e) => e.kind === 'decided' || e.kind === 'sent-back'), []);
});

// ---- the order of the writes under faults ----

test('AC4.1: postComment failing is a setup fault with the decision written, then it accepts once with the settings off', async (t) => {
  const box = useSettings(t);
  const { w } = await toAccept(t);
  const events = w.events().length;
  w.commentsDown = true;
  await assert.rejects(run(w), (err) => err.where && err.where.station === 'accept' && err.where.step === 'ask');
  const si = w.cp().standIn;
  assert.deepStrictEqual([si.answer, si.count, typeof si.day], [true, 1, 'string']);
  assert.strictEqual(labelWrites(w, LABELS.ACCEPT_APPROVED).length, 0);
  assert.strictEqual(w.events().length, events, 'no event');
  w.commentsDown = false;
  box.on = false;
  assert.strictEqual((await run(w)).end, 'accepted');
  assert.strictEqual(standIns(w).length, 1);
  assert.strictEqual(w.cp().standIn.answer, true, 'it did not decide again');
  assert.strictEqual(decideds(w).length, 1);
});

test('AC4.2: a kill after the post and before the label finds the comment by its marker, posts none, labels, and appends one event', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  const k = killedAfter(w, isReplyPost('Accepted for you'));
  await run(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1);
  assert.strictEqual(standIns(w).length, 1);
  assert.strictEqual(usedFor(w), 1, 'counted once at the crash');
  assert.strictEqual(labelWrites(w, LABELS.ACCEPT_APPROVED).length, 0);
  assert.strictEqual(decideds(w).length, 0);
  assert.strictEqual((await run(w)).end, 'accepted');
  assert.strictEqual(standIns(w).length, 1);
  assert.deepStrictEqual(onLabels(w), [LABELS.ACCEPT_APPROVED]);
  assert.strictEqual(decideds(w).length, 1);
  assert.strictEqual(decideds(w)[0].comment, standIns(w)[0].id);
  assert.strictEqual(usedFor(w), 1);
});

test('AC4.3: a kill after the label and before the move posts no comment, labels again, and appends one event with the recorded count', async (t) => {
  const box = useSettings(t);
  const { w } = await toAccept(t);
  used(w, 3);
  const k = killedAfter(w, isLabelPost(LABELS.ACCEPT_APPROVED));
  await run(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1);
  assert.strictEqual(w.cp().standIn.count, 4);
  assert.strictEqual(usedFor(w), 4);
  assert.strictEqual(decideds(w).length, 3);
  box.limit = 1;
  assert.strictEqual((await run(w)).end, 'accepted');
  assert.strictEqual(standIns(w).length, 1);
  assert.deepStrictEqual(onLabels(w), [LABELS.ACCEPT_APPROVED]);
  const d = decideds(w).filter((e) => e.item === 7);
  assert.strictEqual(d.length, 1);
  assert.strictEqual(d[0].count, 4);
  assert.strictEqual(usedFor(w), 4);
});

test('AC4.4: a kill inside the move, after the checkpoint with pending is written, is completed by replayPending once; the next pass writes nothing', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  const real = fs.appendFileSync;
  let kills = 0;
  const m = t.mock.method(fs, 'appendFileSync', (...a) => {
    if (kills === 0 && String(a[0]).endsWith('events.jsonl') && String(a[1]).includes('"by":"clean-accepts"')) { kills += 1; throw new Error('killed here'); }
    return real(...a);
  });
  await assert.rejects(run(w), /killed here/);
  m.mock.restore();
  assert.strictEqual(kills, 1);
  assert.strictEqual(w.cp().pending.by, 'clean-accepts');
  assert.strictEqual(decideds(w).length, 0);
  assert.strictEqual(usedFor(w), 1, 'counted once, by its checkpoint');
  const r = checkpoint.replayPending({ dir: w.dir, itemDir: w.itemDir, now: () => new Date(w.now), account: { name: 'primary', source: 'default' } });
  assert.strictEqual(r.written, true);
  assert.strictEqual(decideds(w).length, 1);
  assert.strictEqual(usedFor(w), 1, 'counted once, by its event');
  const comments = w.comments.length;
  const events = w.events().length;
  await run(w);
  assert.strictEqual(w.comments.length, comments);
  assert.strictEqual(w.events().length, events);
});

test('AC4.5: a kill after the event was appended and before pending was cleared counts the answer once', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  await run(w);
  const ev = decideds(w).filter((e) => e.by === 'clean-accepts')[0];
  writeCp(w, { pending: ev });
  assert.strictEqual(usedFor(w), 1);
  const comments = w.comments.length;
  const events = w.events().length;
  await run(w);
  assert.strictEqual(usedFor(w), 1);
  assert.strictEqual(decideds(w).filter((e) => e.by === 'clean-accepts').length, 1);
  assert.strictEqual(w.events().length, events, 'the event is not appended a second time');
  assert.strictEqual(w.comments.length, comments, 'no second comment');
});

// ---- the stand-in does not answer ----

test('AC5: with the stand-in off the question is asked as today, and switching it on later never accepts that item', async (t) => {
  const box = useSettings(t, { on: false });
  const { w } = await toAccept(t);
  const events = w.events().length;
  await run(w);
  const h = w.events().slice(events).filter((e) => e.kind === 'held');
  assert.strictEqual(h.length, 1);
  assert.strictEqual(h[0].question.standIn, 'off');
  assert.deepStrictEqual(onLabels(w), [LABELS.ACCEPT_PENDING]);
  assert.deepStrictEqual(w.cp().standIn, { by: 'clean-accepts', answer: false, why: 'off' });
  box.on = true;
  const comments = w.comments.length;
  await run(w);
  await run(w);
  assert.strictEqual(w.cp().verdict, undefined);
  assert.strictEqual(w.comments.length, comments);
  assert.strictEqual(standIns(w).length, 0);
  assert.strictEqual(decideds(w).length, 0);
});

test('AC5: an item asked before the stand-in existed (no standIn on its checkpoint) is never accepted by it after switch-on', async (t) => {
  const { w } = await asked(t);
  writeCp(w, { standIn: undefined });
  const box = useSettings(t);
  assert.ok(w.cp().question);
  const comments = w.comments.length;
  await run(w);
  await run(w);
  assert.strictEqual(box.reads, 0, 'the decision is never made again');
  assert.strictEqual(w.comments.length, comments);
  assert.strictEqual(standIns(w).length, 0);
  assert.strictEqual(w.cp().verdict, undefined);
  assert.strictEqual(w.cp().standIn, undefined);
});

test('AC6: 20 used of a limit of 20 is asked over-limit; the reason and the limit are the checkpoint\'s', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  used(w, 20);
  const events = w.events().length;
  await run(w);
  const h = w.events().slice(events).filter((e) => e.kind === 'held');
  assert.strictEqual(h.length, 1);
  assert.strictEqual(h[0].question.standIn, 'over-limit');
  assert.deepStrictEqual(w.cp().standIn, { by: 'clean-accepts', answer: false, why: 'over-limit', limit: 20 });
  assert.strictEqual(standIns(w).length, 0);
});

test('AC6: with 19 used, the first marked item is accepted with count 20 and the next one is asked over-limit', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  used(w, 19);
  await run(w);
  assert.strictEqual(decideds(w).filter((e) => e.item === 7)[0].count, 20);
  writeCp(w, { standIn: undefined, verdict: undefined, afterAccept: undefined, question: null, lastAnswer: undefined, pending: undefined });
  w.issues.get(7).labels = [];
  const events = w.events().length;
  await run(w);
  assert.strictEqual(w.cp().standIn.why, 'over-limit');
  assert.strictEqual(w.events().slice(events).filter((e) => e.kind === 'held')[0].question.standIn, 'over-limit');
});

test('AC6.3: a kill after the decision and before the question\'s move: the limit changing meanwhile does not change the question', async (t) => {
  const box = useSettings(t);
  const { w } = await toAccept(t);
  used(w, 20);
  w.commentsDown = true;
  await assert.rejects(run(w), (err) => err.where && err.where.station === 'accept');
  assert.strictEqual(w.cp().standIn.limit, 20);
  w.commentsDown = false;
  box.limit = 30;
  await run(w);
  assert.strictEqual(w.cp().standIn.limit, 20);
  const body = w.comments.filter((c) => c.body.includes('<!-- engine-accept widgets#7 q1 -->'))[0].body;
  assert.ok(body.includes('used its 20 answers for today'), body);
  assert.ok(!body.includes('30 answers'), body); // not '30': a commit sha in the body can hold it
});

test('AC7: a mark that cannot be worked out is asked as needs-reading, never accepted (a throw on the first read only, a throw on every read, no mark, a non-boolean needsReading)', async (t) => {
  const cases = [
    ['gather\'s reads throw on every call', (tt) => tt.mock.method(findings, 'readFindings', () => { throw new Error('unreadable'); })],
    ['readCard throws on every call', (tt) => tt.mock.method(checkpoint, 'readCard', () => { throw new Error('unreadable'); }), ['not-read']],
    ['gather\'s findings read throws on its first call only', (tt) => {
      const real = findings.readFindings;
      let calls = 0;
      tt.mock.method(findings, 'readFindings', (...a) => { calls += 1; if (calls === 1) throw new Error('unreadable'); return real(...a); });
    }, ['not-read']],
    ['the events read right after the settings read throws once (the question then reads them again)', (tt) => {
      // the settings are read first, then gather reads the item's events: that one read throws, usedToday's after it does not
      const real = files.readText;
      const readSettings = settings.readSettings;
      let armed = false;
      tt.mock.method(settings, 'readSettings', (...a) => { armed = true; return readSettings(...a); });
      tt.mock.method(files, 'readText', (p, ...rest) => {
        if (armed && String(p).endsWith('events.jsonl')) { armed = false; throw new Error('unreadable'); }
        return real(p, ...rest);
      });
    }, ['not-read']],
    ['markOf throws on every call', (tt) => tt.mock.method(questionMod, 'markOf', () => { throw new Error('no'); })],
    ['markOf gives no mark', (tt) => tt.mock.method(questionMod, 'markOf', () => undefined)],
    ['markOf gives a non-boolean needsReading', (tt) => tt.mock.method(questionMod, 'markOf', () => ({ needsReading: 'no', why: [] }))],
  ];
  for (const [name, stub, why] of cases) {
    await t.test(name, async (tt) => {
      useSettings(tt);
      const { w } = await toAccept(tt);
      stub(tt);
      const events = w.events().length;
      await run(w);
      assert.strictEqual(w.cp().standIn.why, 'needs-reading');
      assert.strictEqual(w.cp().standIn.answer, false);
      const h = w.events().slice(events).filter((e) => e.kind === 'held');
      assert.strictEqual(h.length, 1);
      assert.strictEqual(h[0].question.standIn, 'needs-reading');
      if (why) assert.deepStrictEqual(h[0].question.why, why);
      // the posted question agrees with the decision: no usual answer, and it says the stand-in left it to be read
      const body = w.comments.filter((c) => c.body.includes('<!-- engine-accept widgets#7 q1 -->'))[0].body;
      assert.ok(!body.includes('The usual answer: accept.'), body);
      assert.strictEqual(h[0].question.usual, null);
      assert.ok(body.includes('needs reading'), body);
      assert.strictEqual(standIns(w).length, 0);
      assert.strictEqual(decideds(w).length, 0);
    });
  }
});

test('AC7: a findings read that throws is said in the question, not shown as a review with no note', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  t.mock.method(findings, 'readFindings', () => { throw new Error('unreadable'); });
  await run(w);
  const body = w.comments.filter((c) => c.body.includes('<!-- engine-accept widgets#7 q1 -->'))[0].body;
  assert.ok(body.includes('Review: the review\'s findings could not be read.'), body);
  assert.ok(!body.includes('no note left'), body);
});

test('AC7: a route that could not be read is said so in the question, not shown as a route of no stations', () => {
  const text = accept.questionText({ repoName: 'widgets', number: 7, ask: 1, host: 'github.com', slug: SLUG, pr: 50, mergeCommit: 'abcdef0123456789', routeLine: null, guarded: { touched: [], allowed: false } });
  assert.ok(text.includes('The route could not be read.'), text);
  assert.ok(!text.includes('stations'), text);
});

test('AC7: a count that cannot be made is asked as error, never accepted, and said once', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  t.mock.method(standInMod, 'usedToday', () => { throw new Error('no count'); });
  const said = [];
  await run(w, { deps: { print: (l) => said.push(l) } });
  assert.strictEqual(w.cp().standIn.why, 'error');
  assert.strictEqual(w.cp().standIn.answer, false);
  assert.strictEqual(standIns(w).length, 0);
  assert.strictEqual(decideds(w).length, 0);
  assert.strictEqual(said.filter((l) => /count of the stand-in's answers could not be read, so the question is asked: no count/.test(l)).length, 1);
});

test('AC7: settings that are not ok, or that throw, are asked as error with no notice comment', async (t) => {
  for (const [name, read] of [['not ok', () => ({ ok: false, why: 'GitHub is down' })], ['a throw', () => { throw new Error('boom'); }]]) {
    await t.test(name, async (tt) => {
      const box = useSettings(tt);
      box.read = read;
      const { w } = await toAccept(tt);
      const comments = w.comments.length;
      const events = w.events().length;
      await run(w);
      assert.strictEqual(w.cp().standIn.why, 'error');
      assert.strictEqual(w.events().slice(events).filter((e) => e.kind === 'held')[0].question.standIn, 'error');
      assert.strictEqual(w.comments.length - comments, 1, 'only the question');
      assert.ok(!w.comments.some((c) => c.body.includes('engine-notice')));
      assert.strictEqual(decideds(w).length, 0);
    });
  }
});

// ---- who wrote the comment, and what a resume finds ----

test('AC10: the marker line in a comment by another login is never the stand-in\'s: the engine posts its own and records its id', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  writeCp(w, { standIn: { by: 'clean-accepts', answer: true, rule: 1, day: todayOf(w).slice(0, 10), count: 1 } });
  const imposter = answer(w, 'looks fine\n' + MARKER);
  await run(w);
  assert.strictEqual(standIns(w).length, 1);
  assert.notStrictEqual(standIns(w)[0].id, imposter.id);
  assert.strictEqual(decideds(w)[0].comment, standIns(w)[0].id);
});

test('AC4: a comment found by its marker gives the decided event its own body as text', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  const k = killedAfter(w, isReplyPost('Accepted for you'));
  await run(w, { ctx: { github: k.github } }).catch(() => null);
  await run(w);
  assert.strictEqual(decideds(w)[0].text, standIns(w)[0].body);
});

test('AC4: with no comment found and its composition throwing, the pass is a setup fault with the decision kept; the next pass accepts without deciding again', async (t) => {
  const box = useSettings(t);
  const { w } = await toAccept(t);
  const standIn = { by: 'clean-accepts', answer: true, rule: 1, day: todayOf(w).slice(0, 10), count: 1 };
  writeCp(w, { standIn });
  t.mock.method(questionMod, 'block', () => { throw new Error('unreadable'); }, { times: 1 });
  await assert.rejects(run(w), (err) => err.where && err.where.station === 'accept' && err.where.step === 'ask');
  assert.deepStrictEqual(w.cp().standIn, standIn);
  assert.strictEqual(standIns(w).length, 0);
  box.on = false;
  assert.strictEqual((await run(w)).end, 'accepted');
  assert.strictEqual(box.reads, 0, 'the settings were not read again');
  assert.strictEqual(decideds(w).length, 1);
  assert.strictEqual(decideds(w)[0].by, 'clean-accepts');
});

test('AC4: a decision recorded, then the mark reads "needs reading" on the resume: the comment is still composed, showing the mark as it was decided on', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  writeCp(w, { standIn: { by: 'clean-accepts', answer: true, rule: 1, day: todayOf(w).slice(0, 10), count: 1, markText: 'the mark as the decision read it' } });
  t.mock.method(questionMod, 'markOf', () => { throw new Error('no'); });
  assert.strictEqual((await run(w)).end, 'accepted');
  const lines = standIns(w)[0].body.split('\n');
  assert.ok(lines.includes('  Needs reading: no (the mark as the decision read it)'), lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes(questionMod.MARK_TEXT['not-read'])), lines.join('\n'));
});

test('a decision records the mark line it was made on, and the comment shows it', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  assert.strictEqual((await run(w)).end, 'accepted');
  const recorded = w.cp().standIn;
  assert.strictEqual(typeof recorded.markText, 'string');
  assert.ok(standIns(w)[0].body.split('\n').includes(`  Needs reading: no (${recorded.markText})`));
});

test('a rule copy with another number is the one the decision and the event run (s.standInRule)', async (t) => {
  useSettings(t, { rule: 2 });
  const { w } = await toAccept(t);
  const s = makeState({ ctx: w.ctx(), deps: w.deps() });
  s.standInRule = { ...standInMod.RULE, number: 2 };
  assert.strictEqual((await accept.runAccept(s, w.cp(), {})).end, 'accepted');
  assert.strictEqual(decideds(w)[0].rule, 2);
  assert.strictEqual(standInMod.RULE.number, 1);
});

// ---- the half-minute read ----

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 6000) {
  const began = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - began > ms) assert.fail('timed out waiting for: ' + what);
    await sleep(5);
  }
}
const within = (p, ms = 20000) => Promise.race([p, sleep(ms).then(() => { throw new Error('timed out: the engine did not get there'); })]);
const B = 7;
const A = 8;
const eventsOf = (w, item, kind) => w.events().filter((e) => e.item === item && (!kind || e.kind === kind));

test('AC16: B, carried out by the half-minute read while A\'s worker runs, is decided, answered and counted once', async (t) => {
  useSettings(t);
  const w = world(t, { ghCap: 4000, autoCi: true, granted: false, untilMerge: false, labelsTrack: true });
  w.queue.push({ act: ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// the change\n'); }, card: cardText('done') });
  const first = await runWith(w, runItem);
  assert.deepStrictEqual([first.end, first.reason], ['held', 'no-merge-grant'], JSON.stringify(first));
  w.permissions.boss = 'admin';
  w.issues.set(A, goodIssue({ number: A, title: 'Another thing' }));
  let release;
  let started;
  const gate = new Promise((r) => { release = r; });
  const begun = new Promise((r) => { started = r; });
  w.queue.push({ act: async ({ workDir }) => { fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// A\n'); started(); await gate; }, card: cardText('done') });
  // machine-id: without B's claim machine id the engine is not the claim's holder and B's clean-up waits, so B never reaches Accept
  // the engine is this machine: B's claim, made by the first run, is its own
  fs.writeFileSync(path.join(w.dir, 'machine-id'), MACHINE_ID + '\n');
  const c = cliDeps(w, { answerReadMs: 20 });
  const ran = engine.run(['once', '#' + A], c.deps);
  await within(begun);
  w.comments.push({ number: B, id: ++w.commentIds, login: 'boss', type: 'User', body: '/answer merge', createdAt: '2026-12-16T10:00:00Z' });
  await until("B's stand-in decided event", () => eventsOf(w, B, 'decided').some((e) => e.by === 'clean-accepts'), 12000);
  assert.strictEqual(usedFor(w), 1, 'counted once during the read');
  release();
  await within(ran);
  const stand = w.comments.filter((x) => x.number === B && x.body.endsWith('clean-accepts -->'));
  assert.strictEqual(stand.length, 1);
  assert.strictEqual(eventsOf(w, B, 'decided').filter((e) => e.by === 'clean-accepts').length, 1);
  assert.strictEqual(w.cp().standIn.answer, true);
  assert.strictEqual(usedFor(w), 1, 'and once after it');
  // B is picked later: nothing is decided or posted again
  const comments = w.comments.length;
  const events = w.events().length;
  await run(w);
  assert.strictEqual(w.comments.length, comments);
  assert.strictEqual(w.events().length, events);
});

// ---- a change at Accept clears the stand-in's decision (#6813) ----

// The stand-in accepted, an admin answered /answer change inside the window, and the item was built again and merged to where Accept begins.
async function rebuiltAfterChange(t, word = 'change fix the empty list') {
  useSettings(t);
  const got = await toAccept(t);
  const { w } = got;
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(w.cp().standIn.answer, true);
  const snaps = [];
  for (const name of ['move', 'writeCheckpoint']) {
    const real = checkpoint[name];
    t.mock.method(checkpoint, name, (...args) => { const out = real(...args); snaps.push(w.cp()); return out; });
  }
  answer(w, '/answer ' + word);
  assert.strictEqual((await runOn(w)).end, 'at-build');
  return { ...got, snaps };
}

test('AC13: a change at Accept after a stand-in acceptance clears standIn in the trip back, and the rebuilt item is asked as needs-reading', async (t) => {
  const { w, snaps } = await rebuiltAfterChange(t);
  const trip = snaps.find((cp) => cp.changedAfterMerge === 1);
  assert.ok(trip, 'the trip back was written');
  assert.strictEqual(trip.standIn, null);
  assert.strictEqual(w.cp().standIn, null);
  w.queue.push(edit());
  const r = await runWith(w, runItem, { deps: { beforeStep: atAccept } });
  assert.ok(['merged', 'at-accept'].includes(r.end), JSON.stringify(r));
  fs.appendFileSync(path.join(w.seed, 'src', 'a.js'), '// the change again\n');
  w.sh(w.seed, 'commit', '-am', 'Do a thing again (#7)');
  w.sh(w.seed, 'push', 'origin', 'trunk');
  writeCp(w, { mergeCommit: w.sh(w.seed, 'rev-parse', 'HEAD') });
  w.issues.get(7).state = 'CLOSED';
  const standInComments = standIns(w).length;
  const decidedsBefore = decideds(w).length;
  const heldsBefore = helds(w).length;
  await run(w);
  assert.strictEqual(standIns(w).length, standInComments, 'no second stand-in comment');
  assert.strictEqual(decideds(w).length, decidedsBefore, 'no second decided event');
  const held = helds(w).slice(heldsBefore);
  assert.strictEqual(held.length, 1);
  assert.strictEqual(held[0].question.standIn, 'needs-reading');
  assert.ok(w.cp().standIn && typeof w.cp().standIn === 'object', 'the rebuilt item has a fresh decision');
  assert.notStrictEqual(w.cp().standIn.answer, true);
});

test('AC14.1: an admin\'s /answer change inside the window after a stand-in acceptance is carried out: decided by the stand-in, then once by the maintainer', async (t) => {
  const { w } = await rebuiltAfterChange(t);
  assert.deepStrictEqual(decideds(w).map((e) => [e.by, e.decision]), [['clean-accepts', 'accept'], ['maintainer', 'change']]);
  assert.deepStrictEqual(sentBacks(w).map((e) => e.reason), ['change']);
});

test('AC14.2: an admin\'s /answer take-out inside the window after a stand-in acceptance is carried out: decided by the stand-in, then once by the maintainer', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  answer(w, '/answer take-out it broke the empty list');
  await runOut(w);
  assert.deepStrictEqual(decideds(w).map((e) => [e.by, e.decision]), [['clean-accepts', 'accept'], ['maintainer', 'take-out']]);
  assert.strictEqual(closings(w).length, 1, 'the take-out was carried out: the item is closed out with the taken-out comment');
});

test('a take-out overrule inside the window leaves the stand-in answer counted once, and the take-out checkpoint carries no standIn', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.strictEqual(usedFor(w), 1);
  answer(w, '/answer take-out it broke the empty list');
  // the revert push is refused, so the take-out stands at 'pushing' with its checkpoint in place
  const exec = (file, args, o) => (file === 'git' && args.includes('push') ? { code: 1, signal: null, stdout: '', stderr: 'remote: refused', error: 'exited with 1' } : w.exec(file, args, o));
  assert.strictEqual((await runOut(w, { deps: { exec } })).end, 'waiting');
  assert.strictEqual(w.cp().takeOut.step, 'pushing');
  assert.strictEqual(w.cp().standIn, null);
  assert.strictEqual(usedFor(w), 1, 'the stand-in answer is counted once, not again as an open decision');
  await runOut(w);
  assert.deepStrictEqual(decideds(w).map((e) => [e.by, e.decision]), [['clean-accepts', 'accept'], ['maintainer', 'take-out']]);
  assert.strictEqual(usedFor(w), 1);
});

// ---- the notice on the settings issue (#6813) ----

const NOTICE_MARKER = '<!-- engine-notice clean-accepts rule 1 to 2 -->';
const noticesOf = (w) => w.comments.filter((c) => c.number === 11 && c.body.endsWith(NOTICE_MARKER));
async function olderRuleRun(w, over = {}) {
  const s = makeState({ ctx: w.ctx(over.ctx), deps: w.deps(over.deps) });
  s.standInRule = { ...standInMod.RULE, number: 2, text: 'the second rule\'s text' };
  return accept.runAccept(s, over.cp || w.cp(), {});
}
// The same item's folder as another item, 8, with its issue closed and bare: a second marked item of the repository.
function secondItem(w) {
  const dir8 = path.join(w.dir, 'items', 'widgets-8');
  fs.cpSync(w.itemDir, dir8, { recursive: true });
  const cp = { ...w.cp(), item: SLUG + '#8' };
  for (const k of ['standIn', 'verdict', 'afterAccept', 'question', 'lastAnswer', 'pending']) delete cp[k];
  fs.writeFileSync(path.join(dir8, 'checkpoint.json'), JSON.stringify(cp));
  w.issues.set(8, { ...w.issues.get(7), number: 8, labels: [] });
  return { cp, dir8 };
}

test('AC9: settings on rule 1 under a rule 2 engine: one notice on the settings issue, carried by the first held; the next item posts none and carries none', async (t) => {
  useSettings(t, { rule: 1 });
  const { w } = await toAccept(t);
  const events = w.events().length;
  await olderRuleRun(w);
  const posted = noticesOf(w);
  assert.strictEqual(posted.length, 1);
  assert.strictEqual(posted[0].login, 'engine-bot');
  assert.deepStrictEqual(posted[0].body.split('\n'), [
    '"Clean accepts" is off in widgets: you handed over rule 1; this engine runs rule 2.',
    "Rule 2: the second rule's text",
    'To switch it on: /set clean-accepts on rule 2',
    NOTICE_MARKER,
  ]);
  const h = w.events().slice(events).filter((e) => e.kind === 'held');
  assert.strictEqual(h.length, 1);
  assert.strictEqual(h[0].question.standIn, 'older-rule');
  assert.deepStrictEqual(h[0].notice, { standIn: 'clean-accepts', handed: 1, runs: 2, comment: posted[0].id });
  const second = secondItem(w);
  const before = w.events().length;
  await olderRuleRun(w, { ctx: { number: 8 }, cp: second.cp });
  assert.strictEqual(noticesOf(w).length, 1);
  const h2 = w.events().slice(before).filter((e) => e.kind === 'held');
  assert.strictEqual(h2.length, 1);
  assert.strictEqual(h2[0].item, 8);
  assert.strictEqual(h2[0].question.standIn, 'older-rule');
  assert.strictEqual(h2[0].notice, undefined);
});

test('AC9: a kill after the notice post and before any event: the next pass finds the notice by its marker, posts none, and its held names it once', async (t) => {
  useSettings(t, { rule: 1 });
  const { w } = await toAccept(t);
  const k = killedAfter(w, (x) => x.method === 'POST' && /\/issues\/11\/comments$/.test(x.path));
  await olderRuleRun(w, { ctx: { ...w.ctx(), github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1);
  assert.strictEqual(noticesOf(w).length, 1);
  assert.strictEqual(helds(w).filter((e) => e.notice).length, 0);
  await olderRuleRun(w);
  assert.strictEqual(noticesOf(w).length, 1);
  assert.strictEqual(helds(w).filter((e) => e.notice).length, 1);
  assert.strictEqual(helds(w).filter((e) => e.notice)[0].notice.comment, noticesOf(w)[0].id);
});

test('AC9: a kill after the decision is recorded and before the question\'s move: the resumed pass looks for the notice again and its held names it once', async (t) => {
  useSettings(t, { rule: 1 });
  const { w } = await toAccept(t);
  const k = killedAfter(w, (x) => x.method === 'POST' && /\/issues\/7\/comments$/.test(x.path));
  await olderRuleRun(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1);
  assert.strictEqual(w.cp().standIn.why, 'older-rule');
  assert.strictEqual(noticesOf(w).length, 1);
  assert.strictEqual(helds(w).filter((e) => e.notice).length, 0);
  await olderRuleRun(w);
  assert.strictEqual(noticesOf(w).length, 1);
  const named = helds(w).filter((e) => e.notice);
  assert.strictEqual(named.length, 1);
  assert.strictEqual(named[0].notice.comment, noticesOf(w)[0].id);
  // a third pass on the moved question posts nothing and names no notice again
  const comments = w.comments.length;
  const events = w.events().length;
  await olderRuleRun(w);
  assert.strictEqual(w.comments.length, comments);
  assert.strictEqual(w.events().slice(events).filter((e) => e.notice).length, 0);
  assert.strictEqual(helds(w).filter((e) => e.notice).length, 1);
});

test('AC9: settings that throw on the resumed pass are said once, and the question is still asked with no notice', async (t) => {
  const box = useSettings(t, { rule: 1 });
  const { w } = await toAccept(t);
  const k = killedAfter(w, (x) => x.method === 'POST' && /\/issues\/7\/comments$/.test(x.path));
  await olderRuleRun(w, { ctx: { github: k.github } }).catch(() => null);
  assert.strictEqual(k.state.kills, 1);
  box.read = () => { throw new Error('boom'); };
  const said = [];
  await olderRuleRun(w, { deps: { print: (l) => said.push(l) } });
  assert.strictEqual(said.filter((l) => /notice on the settings issue could not be looked for: boom/.test(l)).length, 1);
  assert.ok(w.cp().question, 'the question is asked');
  assert.strictEqual(helds(w).filter((e) => e.notice).length, 0);
});

test('AC9: a failed notice post is said once and the question is still asked, with no notice on its held', async (t) => {
  useSettings(t, { rule: 1 });
  const { w } = await toAccept(t);
  const said = [];
  const api = (args, call) => (args.some((a) => /\/issues\/11\/comments$/.test(a)) && args.includes('POST') ? { status: 1, stdout: '', stderr: 'gh: Server Error (HTTP 502)' } : w.github.api(args, call));
  await olderRuleRun(w, { ctx: { ...w.ctx(), github: { ...w.github, api } }, deps: { ...w.deps(), print: (l) => said.push(l) } });
  assert.strictEqual(w.cp().standIn.why, 'older-rule');
  assert.strictEqual(noticesOf(w).length, 0);
  assert.strictEqual(helds(w).at(-1).question.standIn, 'older-rule');
  assert.strictEqual(helds(w).at(-1).notice, undefined);
  assert.strictEqual(said.filter((l) => /notice on the settings issue could not be posted: /.test(l)).length, 1);
});

test('AC4.6: the stand-in\'s comment post faulting once leaves a setup wait, and the pass that accepts ends it', async (t) => {
  useSettings(t);
  const { w } = await toAccept(t);
  const setupWaits = () => Object.keys(events.readWaiting(w.dir)).filter((k) => k.startsWith('setup:'));
  w.commentsDown = true;
  const first = await runOn(w);
  assert.strictEqual(first.end, 'waiting', JSON.stringify(first));
  assert.strictEqual(setupWaits().length, 1);
  w.commentsDown = false;
  const second = await runOn(w);
  assert.strictEqual(second.end, 'accepted', JSON.stringify(second));
  assert.deepStrictEqual(setupWaits(), []);
});

test('AC9: no notice when the settings have no issue', async (t) => {
  const box = useSettings(t, { rule: 1 });
  box.read = { ok: true, issue: null, values: { 'clean-accepts': { on: true, rule: 1 }, 'clean-accepts-limit': 20 }, from: {} };
  const { w } = await toAccept(t);
  await olderRuleRun(w);
  assert.strictEqual(w.cp().standIn.why, 'older-rule');
  assert.ok(!w.comments.some((c) => c.body.includes('engine-notice')));
  assert.strictEqual(helds(w).at(-1).notice, undefined);
});

test('AC7.2: when "Clean accepts" gives the accept, its own comment is unchanged and the engine\'s label, reopen, release and reply follow', async (t) => {
  useSettings(t);
  const plain = await toAccept(t);
  await run(plain.w);
  const { w, sha7 } = await toAcceptWithEdit(t);
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  const body = (world, s7) => standIns(world)[0].body.split(s7).join('<sha>');
  assert.strictEqual(body(w, sha7), body(plain.w, plain.sha7), 'the stand-in comment is today\'s');
  assert.strictEqual(standIns(w)[0].body.split('\n')[0], FIRST_LINE);
  const issue = w.issues.get(7);
  assert.strictEqual(issue.state, 'OPEN');
  assert.ok(issue.labels.includes('edit-left') && issue.labels.includes('ready'), issue.labels.join(', '));
  assert.deepStrictEqual(replies(w).map((c) => c.body.split('\n')[0]), ['Carried out: /answer accept. One edit is left for you; this issue stays open until you close it.']);
  assert.strictEqual(decideds(w).filter((e) => e.by === 'clean-accepts')[0].editsLeft, 1);
  assert.deepStrictEqual(w.cp().askedEdits, [EDIT_WORDS], 'recorded before the comment');
});

test('#7019: an edits read that throws on a resumed stand-in pass is a fault at accept · ask: no comment, no askedEdits, and the recorded decision is not made again', async (t) => {
  useSettings(t);
  const { w } = await toAcceptWithEdit(t);
  // a kill between the decision's write and the askedEdits write: the decision is recorded, the edits are not
  const real = checkpoint.writeCheckpoint;
  const kill = t.mock.method(checkpoint, 'writeCheckpoint', (...args) => {
    if (args[1] && Array.isArray(args[1].askedEdits)) throw new Error('killed here');
    return real(...args);
  });
  await run(w).catch(() => null);
  kill.mock.restore();
  const decided = w.cp().standIn;
  assert.strictEqual(decided.answer, true, 'the decision is recorded');
  assert.ok(!Array.isArray(w.cp().askedEdits), 'the edits are not');
  const m = t.mock.method(checkpoint, 'readAdmit', () => { throw new Error('unreadable'); });
  await assert.rejects(run(w), (err) => err.where && err.where.station === 'accept' && err.where.step === 'ask' && err.message.includes('the edits left for you could not be read: unreadable'));
  m.mock.restore();
  assert.strictEqual(standIns(w).length, 0, 'no stand-in comment is posted');
  assert.ok(!Array.isArray(w.cp().askedEdits), 'no askedEdits is recorded');
  assert.deepStrictEqual(w.cp().standIn, decided, 'the decision stands');
  assert.deepStrictEqual(await run(w), ACCEPTED_END);
  assert.deepStrictEqual(w.cp().askedEdits, [EDIT_WORDS]);
  assert.strictEqual(decideds(w).filter((e) => e.by === 'clean-accepts')[0].editsLeft, 1);
});
