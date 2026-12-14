'use strict';
// The one end without a merge (#6388's end.js), as the Merge part (#6386) uses it: a `stop` answer, a removed grant and a
// take-out, through `endFor` and an item state. The grant-removed path's own cases are in pause.test.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ENGINE = path.join(__dirname, '..', '..', '..', 'plugin', 'engine');
const { endFor, endUnheldClaim, WHY, SET_ASIDE_REPLY, SET_ASIDE_WHY, CARD_HEADING, cardMarker, cardComment, cardFailureLine } = require(path.join(LIB, 'engine', 'end'));
const { WITHHELD_TEXT } = require(path.join(LIB, 'walkthrough', 'redact'));
const { grantStep } = require(path.join(LIB, 'engine', 'run-item'));
const { makeState, pathScrubber } = require(path.join(LIB, 'engine', 'item-state'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const workspace = require(path.join(LIB, 'engine', 'workspace'));
const claim = require(path.join(LIB, 'engine', 'claim'));
const pulls = require(path.join(LIB, 'engine', 'pulls'));
const holds = require(path.join(LIB, 'engine', 'holds'));
const answers = require(path.join(LIB, 'engine', 'answers'));
const events = require(path.join(LIB, 'engine', 'events'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { run } = require(path.join(LIB, 'engine-exec', 'exec'));
const { world, SLUG, MACHINE, MACHINE_ID } = require('./engine-world');
const { cut } = require('./cut-text');

const COMMIT = '4f2c9d1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const WHERE = { station: 'merge', step: 'facts' };

function seeded(t, opts = {}) {
  const w = world(t);
  return { w, s: seedItem(w, opts) };
}
// An item's folder, checkpoint and claim in the world `w` (a second admission of the same issue: claimed under `runId`).
function seedItem(w, { pr = 52, claimed = true, extra = {}, runId = w.ctx().runId } = {}) {
  const example = JSON.parse(readText(path.join(ENGINE, 'examples', 'checkpoint.json')));
  fs.mkdirSync(path.join(w.itemDir, 'work'), { recursive: true });
  fs.writeFileSync(path.join(w.itemDir, 'work', 'x.txt'), 'x');
  const cp = {
    ...example, item: `${SLUG}#7`, branch: 'item/7-1', commit: COMMIT, pushed: true, pr, last: { station: 'merge', step: 'ci', try: 1 },
    question: { id: 3, kind: 'guarded-file', offers: ['merge', 'change', 'stop'], where: WHERE }, ...extra,
  };
  checkpoint.writeCheckpoint(w.itemDir, cp, new Date(w.now));
  if (pr !== null) w.pulls.set(pr, { state: 'open' });
  if (claimed) assert.strictEqual(claim.claimIssue({ github: w.github, slug: SLUG, number: 7, runId, now: new Date(w.now), host: MACHINE, machine: MACHINE_ID }).ok, true);
  return makeState({ ctx: w.ctx(), deps: w.deps() });
}
const closing = (w) => w.comments.filter((c) => c.body.startsWith('The engine has stopped this item: '));
const stoppedEvents = (w) => w.events().filter((e) => e.kind === 'stopped');
const readyRemovals = (w) => w.labels.filter((l) => l.method === 'DELETE' && l.label === LABELS.READY);

test('a given-back ending is finished by the give-back act (run-item.js\'s grantStep), never by endFor', (t) => {
  const { w, s } = seeded(t, { extra: { question: null, ending: { reason: 'given-back', commented: false, where: 'plan', need: 'tool', words: 'a linter', built: null, points: 0.5 } } });
  checkpoint.writeAdmit(w.itemDir, { wider: true });
  const r = grantStep(s, checkpoint.readCheckpoint(w.itemDir));
  assert.deepStrictEqual([r.end, r.need, r.text], ['given-back', 'tool', 'given back at Plan: needs a tool that is not there']);
  // not the stop path: no closing comment, one given-back comment, one given-back event, no stopped event
  assert.deepStrictEqual(closing(w), []);
  assert.strictEqual(w.comments.filter((c) => c.body.endsWith('<!-- engine-given-back widgets#7 tool -->')).length, 1);
  assert.strictEqual(stoppedEvents(w).length, 0);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('endFor refuses a reason it has no end for, a given-back ending included, and changes nothing', (t) => {
  const { w, s } = seeded(t, { extra: { question: null } });
  assert.throws(() => endFor(s, 'given-back'), /endFor has no end for 'given-back'/);
  assert.deepStrictEqual([closing(w), stoppedEvents(w).length, fs.existsSync(w.itemDir)], [[], 0, true]);
});

for (const reason of ['stop', 'grant-removed']) {
  test(`AC9: every end without a merge leaves the same things (${reason})`, (t) => {
    const { w, s } = seeded(t);
    const r = endFor(s, reason);
    assert.deepStrictEqual([r.end, r.reason], ['stopped', reason]);
    assert.strictEqual(r.text, `stopped: ${WHY[reason].replace(/`/g, '')}; nothing was merged`);
    assert.deepStrictEqual(closing(w).map((c) => c.body), [[
      `The engine has stopped this item: ${WHY[reason]}. Nothing was merged.`,
      'Its branch `item/7-1` is kept, at 4f2c9d1.',
      'Pull request #52 is closed.',
      'If it is admitted again, it starts on a fresh branch from main.',
    ].join('\n')]);
    assert.strictEqual(w.pulls.get(52).state, 'closed');
    assert.strictEqual(fs.existsSync(w.itemDir), false);
    assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true);
    // one stopped event, at the step the pending question was raised at
    assert.deepStrictEqual(stoppedEvents(w).map((e) => [e.reason, e.station, e.step]), [[reason, 'merge', 'facts']]);
    // `ready` goes only on a stop: the item returns to Shape
    assert.strictEqual(readyRemovals(w).length, reason === 'stop' ? 1 : 0);
  });
}

// Two Build streams of run 1, written into the item's folder.
function withStreams(w) {
  const files = { 'build-1-1.out.jsonl': '{"type":"result"}\n', 'build-1-1.tally.jsonl': '{"tokens":3}\n' };
  fs.mkdirSync(path.join(w.itemDir, 'workers'), { recursive: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(w.itemDir, 'workers', name), text);
  return files;
}
const keptStreams = (w) => path.join(w.dir, 'kept-streams', 'widgets-7-1');
const TAKE_OUT = { question: null, mergeCommit: '9c1e2b3aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', last: { station: 'merge', step: 'clean-up', try: 1 }, takeOut: { step: 'reopened', branch: 'revert/7-1', commit: 'c'.repeat(40), answer: 1001, note: 'not this', pr: 60, mergeCommit: '7d5a0e4bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' } };

for (const reason of ['stop', 'take-out']) {
  test(`AC2.1: an end without a merge keeps the Build streams (${reason})`, (t) => {
    const { w, s } = seeded(t, reason === 'take-out' ? { extra: TAKE_OUT } : {});
    if (reason === 'take-out') w.pulls.set(52, { state: 'closed', merged: true });
    const files = withStreams(w);
    assert.strictEqual(endFor(s, reason).end, 'stopped');
    assert.strictEqual(fs.existsSync(w.itemDir), false);
    assert.deepStrictEqual(fs.readdirSync(keptStreams(w)).sort(), Object.keys(files).sort());
    for (const [name, text] of Object.entries(files)) assert.strictEqual(fs.readFileSync(path.join(keptStreams(w), name), 'utf8'), text);
  });
}

test('AC3.1: a copy that fails prints one line, still removes the folder and returns today\'s result', (t) => {
  const { w, s } = seeded(t);
  withStreams(w);
  fs.writeFileSync(path.join(w.dir, 'kept-streams'), 'in the way');
  const r = endFor(s, 'stop');
  assert.deepStrictEqual(r, { end: 'stopped', reason: 'stop', text: `stopped: ${WHY.stop.replace(/`/g, '')}; nothing was merged` });
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(w.lines.filter((l) => l.includes('could not be kept')).length, 1, w.lines.join('\n'));
});

test('AC7.1: the events of an end are unchanged', (t) => {
  const bare = (w) => w.events().map(({ key, at, ...rest }) => rest);
  const ended = (stub) => {
    const { w, s } = seeded(t);
    withStreams(w);
    if (stub) t.mock.method(workspace, 'keepBuildStreams', () => ({ copied: 0, keptDir: null }));
    endFor(s, 'stop');
    if (stub) workspace.keepBuildStreams.mock.restore();
    return bare(w);
  };
  // the events a stop writes with the copy stubbed out (the engine before #6544): a new event at the call site fails both arms
  const recorded = [
    { kind: 'stopped', repo: 'acme/widgets', item: 7, station: 'merge', step: 'facts', reason: 'stop', v: 2, order: null, account: 'primary' },
  ];
  assert.deepStrictEqual(ended(false), recorded);
  assert.deepStrictEqual(ended(true), recorded);
});

test('a take-out end names the revert and its merge, closes no pull request and stops at accept · ask', (t) => {
  const MERGED = '9c1e2b3aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const REVERTED = '7d5a0e4bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const { w, s } = seeded(t, {
    extra: {
      question: null, mergeCommit: MERGED, last: { station: 'merge', step: 'clean-up', try: 1 },
      takeOut: { step: 'reopened', branch: 'revert/7-1', commit: 'c'.repeat(40), answer: 1001, note: 'not this', pr: 60, mergeCommit: REVERTED },
    },
  });
  w.pulls.set(52, { state: 'closed', merged: true });
  const r = endFor(s, 'take-out');
  assert.deepStrictEqual(r, { end: 'stopped', reason: 'take-out', text: 'taken out: the revert of 9c1e2b3 merged as 7d5a0e4' });
  assert.deepStrictEqual(w.comments.filter((c) => c.body.startsWith('The engine has')).map((c) => c.body), [[
    'The engine has taken this item out at Accept: pull request #60 reverted 9c1e2b3 and was merged as 7d5a0e4.',
    '`ready` is removed: the item returns to Shape.',
    'If it is admitted again, it starts on a fresh branch from main.',
  ].join('\n')]);
  assert.deepStrictEqual(w.pullPatches, [], 'the item\'s own merged pull request is not closed');
  assert.deepStrictEqual(stoppedEvents(w).map((e) => [e.reason, e.station, e.step]), [['take-out', 'accept', 'ask']]);
  assert.strictEqual(readyRemovals(w).length, 0, 'Accept took ready off before the end');
  assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.ok(w.lines.some((l) => l.endsWith(' taken out: the revert of 9c1e2b3 merged as 7d5a0e4')), w.lines.join('\n'));
});

test('an end with no question names the last step, and one never pushed names no branch', (t) => {
  const { w, s } = seeded(t, { pr: null, extra: { question: null, pushed: false } });
  endFor(s, 'stop');
  assert.deepStrictEqual(stoppedEvents(w).map((e) => [e.station, e.step]), [['merge', 'ci']]);
  assert.deepStrictEqual(closing(w).map((c) => c.body.split('\n')[1]), ['No commit of it was pushed.']);
  assert.deepStrictEqual(w.pullPatches, []);
});

test('a stop recorded with its decided event (eventDue), then a kill: the end writes the stopped event once', (t) => {
  const { w, s } = seeded(t);
  const cp = checkpoint.readCheckpoint(w.itemDir);
  checkpoint.writeCheckpoint(w.itemDir, { ...cp, held: null, ending: { reason: 'stop', commented: false, eventDue: true } }, new Date(w.now));
  // a kill before anything of the end: the next run's end writes the stopped event, clears the question, drops eventDue
  const failing = { ...w.github, api: (args, call) => (args.some((a) => /\/comments$/.test(a)) ? { stdout: null, failure: 'http', status: 502, error: 'HTTP 502' } : w.github.api(args, call)) };
  endFor(makeState({ ctx: w.ctx({ github: failing }), deps: w.deps() }), 'stop');
  assert.deepStrictEqual(stoppedEvents(w).map((e) => [e.reason, e.step]), [['stop', 'facts']]);
  const kept = w.cp();
  assert.deepStrictEqual([kept.ending.eventDue, kept.ending.commented, kept.question], [undefined, false, null], 'the post failed: the folder is kept');
  endFor(s, 'stop');
  assert.strictEqual(stoppedEvents(w).length, 1, 'the repeat writes no second stopped');
  assert.strictEqual(closing(w).length, 1);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('an ending without eventDue writes no stopped event on the repeat', (t) => {
  const { w, s } = seeded(t);
  const cp = checkpoint.readCheckpoint(w.itemDir);
  checkpoint.writeCheckpoint(w.itemDir, { ...cp, ending: { reason: 'stop', commented: true } }, new Date(w.now));
  endFor(s, 'stop');
  assert.strictEqual(stoppedEvents(w).length, 0);
  assert.strictEqual(closing(w).length, 0, 'commented: the comment is not posted again');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('a ready label that cannot be removed keeps the claim and the folder; the repeat finishes with one comment', (t) => {
  const { w } = seeded(t);
  const failing = { ...w.github, api: (args, call) => (args.some((a) => /\/labels\/ready$/.test(a)) ? { stdout: null, failure: 'http', status: 502, error: 'HTTP 502' } : w.github.api(args, call)) };
  const r = endFor(makeState({ ctx: w.ctx({ github: failing }), deps: w.deps() }), 'stop');
  assert.strictEqual(r.end, 'stopped');
  assert.ok(fs.existsSync(w.itemDir), 'the folder stays');
  assert.notStrictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true, 'the claim stays');
  assert.ok(w.lines.some((l) => /the next run removes `?ready`? again/.test(l)), w.lines.join('\n'));
  endFor(makeState({ ctx: w.ctx(), deps: w.deps() }), 'stop');
  assert.strictEqual(readyRemovals(w).length, 1);
  assert.strictEqual(closing(w).length, 1);
  assert.strictEqual(stoppedEvents(w).length, 1);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('a pull request that cannot be closed keeps the claim and the folder and posts nothing; the repeat closes it, then comments once', (t) => {
  const { w } = seeded(t);
  w.pullsDown = true;
  const r = endFor(makeState({ ctx: w.ctx(), deps: w.deps() }), 'stop');
  assert.strictEqual(r.end, 'stopped');
  assert.strictEqual(w.pulls.get(52).state, 'open');
  assert.ok(fs.existsSync(w.itemDir), 'the folder stays');
  assert.notStrictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true, 'the claim stays');
  assert.strictEqual(closing(w).length, 0, 'no comment says the pull request is closed while it is open');
  assert.strictEqual(w.cp().ending.reason, 'stop');
  w.pullsDown = false;
  endFor(makeState({ ctx: w.ctx(), deps: w.deps() }), 'stop');
  assert.strictEqual(w.pulls.get(52).state, 'closed');
  assert.strictEqual(closing(w).length, 1);
  assert.strictEqual(stoppedEvents(w).length, 1);
  assert.strictEqual(JSON.parse(w.blobs.get('claims/issue-7.json').content).released, true);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('an issue claimed again since a failed post, with the close failing: nothing of the new claim is touched, and the repeat retries only the close', (t) => {
  const { w } = seeded(t);
  w.commentsDown = true; // the post fails after the close: the claim is released and its run id kept as claimRunId
  endFor(makeState({ ctx: w.ctx(), deps: w.deps() }), 'stop');
  w.commentsDown = false;
  assert.strictEqual(typeof w.cp().ending.claimRunId, 'string');
  assert.strictEqual(readyRemovals(w).length, 1);
  // this machine's engine claims the issue again, under another run id: the claim reads as its own, so a release would take it
  assert.strictEqual(claim.claimIssue({ github: w.github, slug: SLUG, number: 7, runId: claim.mintRunId(7, new Date(w.now + 3600e3)), now: new Date(w.now), host: MACHINE, machine: MACHINE_ID }).ok, true);
  const claimed = w.blobs.get('claims/issue-7.json').content;
  const comments = w.comments.length;
  w.pullsDown = true;
  endFor(makeState({ ctx: w.ctx(), deps: w.deps() }), 'stop');
  assert.strictEqual(w.cp().ending.commented, false, 'a failed close leaves commented false, so the next run finds the new claim again');
  assert.strictEqual(readyRemovals(w).length, 1, 'ready is not taken from the issue claimed again');
  assert.strictEqual(w.blobs.get('claims/issue-7.json').content, claimed, 'the new claim is untouched');
  assert.ok(fs.existsSync(w.itemDir));
  w.pullsDown = false;
  const patches = w.pullPatches.length;
  endFor(makeState({ ctx: w.ctx(), deps: w.deps() }), 'stop');
  assert.strictEqual(fs.existsSync(w.itemDir), false, 'the repeat finished the end');
  // a call that finds no checkpoint has nothing tying the new claim to this end: it touches no claim, label or pull request
  endFor(makeState({ ctx: w.ctx(), deps: w.deps() }), 'stop');
  assert.strictEqual(w.pullPatches.length, patches + 1, 'the repeat closes the pull request once');
  assert.strictEqual(w.pulls.get(52).state, 'closed');
  assert.strictEqual(w.comments.length, comments, 'no comment is posted');
  assert.strictEqual(readyRemovals(w).length, 1, 'no ready is removed');
  assert.strictEqual(w.blobs.get('claims/issue-7.json').content, claimed, 'the new claim is not released');
  assert.strictEqual(fs.existsSync(w.itemDir), false, 'the end finished');
});

test('an end that found the issue claimed again records it: a repeat after a kill past that point neither removes ready nor releases the new claim', (t) => {
  const { w } = seeded(t);
  const again = () => endFor(makeState({ ctx: w.ctx(), deps: w.deps() }), 'stop');
  w.commentsDown = true; // the post fails after the close: the claim is released and its run id kept as claimRunId
  again();
  w.commentsDown = false;
  assert.strictEqual(readyRemovals(w).length, 1);
  // this machine's engine claims the issue again, under another run id
  assert.strictEqual(claim.claimIssue({ github: w.github, slug: SLUG, number: 7, runId: claim.mintRunId(7, new Date(w.now + 3600e3)), now: new Date(w.now), host: MACHINE, machine: MACHINE_ID }).ok, true);
  const claimed = w.blobs.get('claims/issue-7.json').content;
  // a kill after the end found the new claim, closed the pull request and wrote that down, before the folder was removed
  const real = events.endWait;
  t.after(() => { events.endWait = real; });
  events.endWait = () => { throw new Error('killed'); };
  assert.throws(again, /killed/);
  events.endWait = real;
  assert.deepStrictEqual([w.cp().ending.commented, w.cp().ending.superseded], [true, true]);
  again();
  assert.strictEqual(readyRemovals(w).length, 1, 'ready is not taken from the issue claimed again');
  assert.strictEqual(w.blobs.get('claims/issue-7.json').content, claimed, 'the new claim is neither released nor tombstoned');
  assert.strictEqual(closing(w).length, 0);
  assert.strictEqual(fs.existsSync(w.itemDir), false, 'the repeat finished the end');
});

// A real working copy in the item's folder (hermetic git, an identity, no host configuration): a committed x.txt, then x.txt
// edited and y.txt added. -> the commit's sha, which the checkpoint then names as the base.
function realWork(w) {
  const home = path.join(w.root, 'git-home');
  fs.mkdirSync(home, { recursive: true });
  const git = (...args) => {
    const r = run('git', ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.invalid', '-c', 'init.defaultBranch=trunk', '-c', 'commit.gpgsign=false', ...args], {
      cwd: path.join(w.itemDir, 'work'), env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    });
    assert.strictEqual(r.code, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  fs.rmSync(path.join(w.itemDir, 'work'), { recursive: true, force: true });
  fs.mkdirSync(path.join(w.itemDir, 'work'), { recursive: true });
  git('init');
  fs.writeFileSync(path.join(w.itemDir, 'work', 'x.txt'), 'x');
  git('add', 'x.txt');
  git('commit', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(w.itemDir, 'work', 'x.txt'), 'edited');
  fs.writeFileSync(path.join(w.itemDir, 'work', 'y.txt'), 'new file');
  const cp = checkpoint.readCheckpoint(w.itemDir);
  checkpoint.writeCheckpoint(w.itemDir, { ...cp, pushed: false, commit: base, base }, new Date(w.now));
  return base;
}

test('AC1.1: a stop keeps the unpushed working copy as work.patch before the folder goes', (t) => {
  const { w, s } = seeded(t);
  realWork(w);
  assert.strictEqual(endFor(s, 'stop').end, 'stopped');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  const patch = path.join(keptStreams(w), 'work.patch');
  const text = fs.readFileSync(patch, 'utf8');
  assert.ok(text.includes('y.txt') && text.includes('new file') && text.includes('edited'), text);
  assert.ok(w.lines.some((l) => l.startsWith('#7 kept the unpushed work (work.patch) in ')), w.lines.join('\n'));
});

test('AC5.1: a keep that fails keeps the item folder, says so, and the next end finishes', (t) => {
  const { w, s } = seeded(t);
  fs.writeFileSync(path.join(w.itemDir, 'handoff-card.txt'), 'CARD 1\n');
  t.mock.method(workspace, 'keepEndedWork', () => ({ failed: 'boom' }));
  const r = endFor(s, 'stop');
  assert.strictEqual(r.end, 'stopped');
  assert.ok(fs.existsSync(w.itemDir), 'the folder stays');
  assert.strictEqual(w.lines.filter((l) => l.includes("the item's folder is kept")).length, 1, w.lines.join('\n'));
  assert.ok(w.lines.some((l) => l.includes('the unpushed work could not be kept (boom)')), w.lines.join('\n'));
  workspace.keepEndedWork.mock.restore();
  endFor(makeState({ ctx: w.ctx(), deps: w.deps() }), 'stop');
  assert.strictEqual(fs.existsSync(w.itemDir), false, 'the next end finished');
  assert.strictEqual(closing(w).length, 1);
  assert.strictEqual(fs.readFileSync(path.join(keptStreams(w), 'handoff-card.txt'), 'utf8'), 'CARD 1\n');
});

test('a failed work keep returns before the Build streams are kept: no "removed all the same" line, the folder stays', (t) => {
  const { w, s } = seeded(t);
  t.mock.method(workspace, 'keepEndedWork', () => ({ failed: 'boom' }));
  const streams = t.mock.method(workspace, 'keepBuildStreams', () => ({ copied: 0, keptDir: null }));
  endFor(s, 'stop');
  assert.strictEqual(streams.mock.callCount(), 0, 'the streams are kept only on the end that removes the folder');
  assert.ok(!w.lines.some((l) => l.includes('removed all the same')), w.lines.join('\n'));
  assert.ok(fs.existsSync(w.itemDir));
});

test('AC6.1: the kept line names the folder through sayScrub', (t) => {
  const { w, s } = seeded(t);
  const keptDir = path.join(os.homedir(), 'x', 'kept-streams', 'widgets-7-1');
  t.mock.method(workspace, 'keepEndedWork', () => ({ kept: ['work.patch', 'handoff-card.txt'], keptDir }));
  endFor(s, 'stop');
  const line = `#7 kept the unpushed work (work.patch) and the handoff card in ${path.join('~', 'x', 'kept-streams', 'widgets-7-1')}`;
  assert.ok(w.lines.includes(line), w.lines.join('\n'));
  assert.ok(!w.lines.some((l) => l.includes(os.homedir())), w.lines.join('\n'));
});

test('an end whose working copy has no .git keeps no patch and removes the folder as before', (t) => {
  const { w, s } = seeded(t);
  endFor(s, 'stop');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(fs.existsSync(path.join(keptStreams(w), 'work.patch')), false);
  assert.ok(!w.lines.some((l) => l.includes(' kept the ')), w.lines.join('\n'));
});

test('a take-out end keeps the card only', (t) => {
  const { w, s } = seeded(t, { extra: TAKE_OUT });
  w.pulls.set(52, { state: 'closed', merged: true });
  realWork(w);
  fs.writeFileSync(path.join(w.itemDir, 'handoff-card.txt'), 'CARD 1\n');
  endFor(s, 'take-out');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.deepStrictEqual(fs.readdirSync(keptStreams(w)), ['handoff-card.txt']);
});

test('removeCopy removes only the working copy', (t) => {
  const { w } = seeded(t, { claimed: false });
  workspace.removeCopy(w.itemDir);
  assert.strictEqual(fs.existsSync(path.join(w.itemDir, 'work')), false);
  assert.ok(fs.existsSync(path.join(w.itemDir, 'checkpoint.json')));
  workspace.removeCopy(w.itemDir); // absent is fine
  assert.throws(() => workspace.removeCopy(path.join(w.root, 'elsewhere')), /items\/\{name\}/);
});

const DRAFTED_Q = { asked: 2, held: { reason: 'ceiling', text: '' }, question: { id: 3, kind: 'ceiling', offers: ['change', 'stop'], where: WHERE }, deputyDrafted: { ask: 2, hold: 'ceiling', answer: 'change' } };

test('#6956 AC14.1: a drafted question whose grant is removed before he answers writes draftUse not-used on the stopped event', (t) => {
  const { w, s } = seeded(t, { extra: DRAFTED_Q });
  endFor(s, 'grant-removed');
  assert.deepStrictEqual(stoppedEvents(w).map((e) => [e.reason, e.draftUse, 'draftOutcome' in e]), [['grant-removed', 'not-used', false]]);
});

test('#6956 AC15.1 AC15.5: a sent draft owed its outcome is stopped on the stopped event, once', (t) => {
  const { w, s } = seeded(t, { extra: { draftSent: true } });
  endFor(s, 'grant-removed');
  assert.deepStrictEqual(stoppedEvents(w).map((e) => [e.draftOutcome, 'draftUse' in e]), [['stopped', false]]);
});

test('#6956 AC15.2: an end with no draft, or after his stop answered the drafted question, carries neither field', (t) => {
  const plain = seeded(t);
  endFor(plain.s, 'stop');
  const answered = seeded(t, { extra: { ...DRAFTED_Q, held: null, ending: { reason: 'stop', commented: false, eventDue: true } } });
  endFor(answered.s, 'stop');
  for (const w of [plain.w, answered.w]) assert.ok(stoppedEvents(w).every((e) => !('draftUse' in e) && !('draftOutcome' in e)));
});

// The card comment's text (#6955): a worker's words, posted under the engine's identity.
const CARD_ARGS = { repoName: 'widgets', number: 7 };
const bodyOf = (card, extra = {}) => cardComment(card, { ...CARD_ARGS, ...extra });
const withoutMarker = (body) => body.split('\n').slice(0, -1).join('\n');

test('AC1.2 + AC1.3: the heading comes first, then each non-blank card line in order, and a line with nothing left to read is left out', () => {
  assert.strictEqual(bodyOf('CARD 7\n\nDid: fixed x\n#12\nOpen: y\n'),
    [CARD_HEADING, 'CARD 7', 'Did: fixed x', 'Open: y', '<!-- engine-card widgets#7 -->'].join('\n'));
});

test('AC4.1: no reference, closing keyword, mention, comment opener, link or image survives; the path is named as the scrub names it', () => {
  const home = path.join(os.homedir(), 'x', 'y.txt');
  const card = ['Fixes #12', 'closes owner/repo#3', 'ping @someone', 'a <!-- hidden', 'see [docs](https://example.com)',
    '![x](https://example.com/i.png)', `log at ${home}`].join('\n');
  const body = bodyOf(card, { scrub: pathScrubber(null, { engineFolder: false }) });
  assert.strictEqual(body.split('\n').pop(), cardMarker('widgets', 7));
  const text = withoutMarker(body);
  assert.doesNotMatch(text, /#\d/);
  assert.doesNotMatch(text, /\b(fixes|closes)\b[^\n]*#/i);
  assert.doesNotMatch(text, /@(?!\u200B)/);
  assert.ok(!text.includes('<!--'));
  assert.doesNotMatch(text, /\]\(/);
  assert.ok(!text.includes(os.homedir()));
  assert.ok(text.includes(path.join('~', 'x', 'y.txt')));
});

test('AC4.2: a run of three or more backticks or tildes is cut to two, so no card line opens a fence', () => {
  const body = bodyOf('```js\n~~~~ x');
  assert.ok(body.includes("''js"));
  assert.ok(!body.includes("'''"));
  assert.ok(!body.includes('`'));
  assert.ok(body.includes('~~ x'));
  assert.doesNotMatch(body, /~{3}/);
});

test('AC11.1 + AC11.2: a card line that reads the marker is posted with its opener escaped; exactly one line equals the marker, the last', () => {
  const lines = bodyOf('Did: a\n<!-- engine-card widgets#7 -->').split('\n');
  assert.strictEqual(lines.filter((l) => l === cardMarker('widgets', 7)).length, 1);
  assert.strictEqual(lines[lines.length - 1], cardMarker('widgets', 7));
  assert.ok(lines.includes('&lt;\\!-- engine-card widgets -->'), lines.join('\n')); // the opener escaped, its reference removed
});

test('AC4.3: a run of tildes a removed reference splices together is cut after the removal', () => {
  for (const line of ['~~#12~ x', '~~owner/repo#3~ x', '``#12` x']) {
    const lines = bodyOf(`${line}\nDid: y`).split('\n');
    assert.ok(!lines.some((l) => /`{3,}|~{3,}/.test(l)), lines.join('\n'));
    assert.strictEqual(lines[lines.length - 1], cardMarker('widgets', 7));
  }
});

test('AC4.4: no card line is a link reference definition, a footnote definition or the like; ordinary text is left as it is', () => {
  const definition = /^(?:\s*(?:>|[-*+]|\d+[.)]))*\s*!?\[[^\]]*\]:/;
  for (const card of ['see [docs][1]\n[1]: https://example.com', '![x][a]\n[a]: https://example.com/i.png', 'Did: x\n> [a]: https://example.com', '[^1]: text', '- [a]: https://example.com']) {
    const lines = withoutMarker(bodyOf(card)).split('\n').slice(1);
    assert.ok(lines.length > 0 && !lines.some((l) => definition.test(l)), lines.join('\n'));
  }
  assert.deepStrictEqual(withoutMarker(bodyOf('Note: see [a] and [b]: done')).split('\n').slice(1), ['Note: see [a] and [b]: done']);
});

test('a card with no line left to read gives null', () => {
  assert.strictEqual(bodyOf('#12 owner/r#3\n\n'), null);
  assert.strictEqual(bodyOf(''), null);
});

test('a card with CRLF line ends posts its lines without a carriage return', () => {
  const body = bodyOf('A\r\nB\r\n');
  assert.deepStrictEqual(body.split('\n').slice(1, -1), ['A', 'B']);
  assert.ok(!body.includes('\r'));
});

test('a card line carrying a secret is posted redacted or withheld, never as written', () => {
  for (const [secret, posted] of [
    [`ghp_${'a1B2'.repeat(9)}`, 'key [redacted]'],
    ['password=hunter2hunter2', 'key password=[redacted]'],
    ['tok%65n=abc', WITHHELD_TEXT], // a shape the redactor misses is withheld whole
  ]) {
    const body = bodyOf(`Did: x\nkey ${secret}`);
    assert.ok(!body.includes(secret), secret);
    assert.deepStrictEqual(body.split('\n').slice(1, -1), ['Did: x', posted], body);
  }
});

test('no card (null or undefined) gives null', () => {
  assert.strictEqual(bodyOf(null), null);
  assert.strictEqual(bodyOf(undefined), null);
});

test('a card line that reads like an engine command is posted as words', () => {
  const body = bodyOf('/answer merge\n/set deputy off');
  assert.ok(body.includes('/answer merge'));
  assert.ok(body.includes('/set deputy off'));
});

// The card step (#6955): the worker's card posted on the issue as one marker-closed comment of the engine's, replaced in place.
const MARK = '<!-- engine-card widgets#7 -->';
const cards = (w) => w.comments.filter((c) => c.body.split('\n').pop() === MARK);
const withCard = (w, text = 'CARD 1\nDid: x\n') => fs.writeFileSync(path.join(w.itemDir, 'handoff-card.txt'), text);
// A comment already on the issue (the engine's own unless another login is named), with the world's next id: the claim is a
// comment too, so a fixed id could collide with it.
function plant(w, body, login = 'engine-bot') {
  const id = ++w.commentIds;
  w.comments.push({ number: 7, id, login, type: login === 'engine-bot' ? 'Bot' : 'User', body });
  return { id, body };
}
const SAID = "#7 the worker's card could not be posted on the issue (";
const cardFailures = (w) => w.lines.filter((l) => l.startsWith(SAID));
const scrubHome = pathScrubber(null, { engineFolder: false });
// The line the card step says, built from its parts by the rule the test states itself: the item's say cuts a line at 300 after
// "#7  " (4 characters), the kept clause is whole, and the detail takes what room is left, never less than the 3-character mark.
const cardLine = (detail, kept, number = 7) => {
  const lead = "the worker's card could not be posted on the issue (";
  const room = Math.max(300 - `#${number}  `.length - (lead + '); ' + kept).length, 3);
  return cut(`#${number} ${lead}${cut(detail, room)}); ${kept}`, 300);
};
const keptClause = (w) => `it is kept in ${scrubHome(keptStreams(w))}`;
const released = (w) => JSON.parse(w.blobs.get('claims/issue-7.json').content).released;

for (const reason of ['grant-removed', 'stop', 'take-out']) {
  test(`AC1.1 + AC5.1: an end with a card leaves exactly one card comment, posted before the folder is removed (${reason})`, (t) => {
    const { w, s } = seeded(t, reason === 'take-out' ? { extra: TAKE_OUT } : {});
    if (reason === 'take-out') w.pulls.set(52, { state: 'closed', merged: true });
    withCard(w);
    const remove = workspace.remove;
    let atRemove = null;
    t.mock.method(workspace, 'remove', (dir) => { atRemove = cards(w).length; return remove(dir); });
    assert.strictEqual(endFor(s, reason).end, 'stopped');
    assert.strictEqual(atRemove, 1, 'the card was posted before the folder was removed');
    assert.strictEqual(cards(w).length, 1);
    assert.strictEqual(cards(w)[0].login, 'engine-bot');
    assert.strictEqual(cards(w)[0].body, [CARD_HEADING, 'CARD 1', 'Did: x', MARK].join('\n'));
    assert.strictEqual(fs.existsSync(w.itemDir), false);
    assert.deepStrictEqual(cardFailures(w), []);
  });
}

test('AC2.1 + AC2.2: a second end of the same issue with another card edits the same comment by id', (t) => {
  const { w, s } = seeded(t);
  withCard(w, 'CARD 1\nDid: x\n');
  endFor(s, 'stop');
  const [first] = cards(w);
  assert.ok(first);
  // the issue admitted again on this machine: a new run's checkpoint and claim
  const again = seedItem(w, { extra: { branch: 'item/7-2' }, runId: claim.mintRunId(7, new Date(w.now + 3600e3)) });
  withCard(w, 'CARD 2\nDid: y\n');
  endFor(again, 'stop');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.deepStrictEqual(cards(w).map((c) => c.id), [first.id]);
  assert.ok(cards(w)[0].body.includes('CARD 2') && !cards(w)[0].body.includes('CARD 1'), cards(w)[0].body);
  assert.deepStrictEqual(w.commentEdits.map((e) => e.id), [first.id]);
});

test('AC2.3: several engine comments with the marker: the highest id is replaced, the others left', (t) => {
  const { w, s } = seeded(t);
  const low = plant(w, `old A\n${MARK}`);
  const high = plant(w, `old B\n${MARK}`);
  withCard(w);
  endFor(s, 'stop');
  assert.strictEqual(w.comments.find((c) => c.id === low.id).body, low.body);
  assert.strictEqual(w.comments.find((c) => c.id === high.id).body, [CARD_HEADING, 'CARD 1', 'Did: x', MARK].join('\n'));
  assert.deepStrictEqual(w.commentEdits.map((e) => e.id), [high.id]);
  assert.strictEqual(cards(w).length, 2, 'no new card comment was posted');
});

for (const [name, card] of [['no card', null], ['a card of only references', '#12 owner/r#3\n']]) {
  test(`AC3.1 + AC3.2: ${name} posts no card comment and leaves an earlier one as it is`, (t) => {
    const { w, s } = seeded(t);
    const earlier = plant(w, `old\n${MARK}`);
    if (card !== null) withCard(w, card);
    endFor(s, 'stop');
    assert.deepStrictEqual(cards(w).map((c) => [c.id, c.body]), [[earlier.id, earlier.body]]);
    assert.deepStrictEqual(w.commentEdits, []);
    assert.deepStrictEqual(cardFailures(w), []);
    assert.strictEqual(fs.existsSync(w.itemDir), false);
  });
}

test('AC5.2: endUnheldClaim posts no card comment', (t) => {
  const { w } = seeded(t);
  withCard(w);
  const r = endUnheldClaim({
    github: w.github, slug: SLUG, number: 7, dir: w.dir, account: 'primary', now: () => new Date(w.now), host: MACHINE, machine: MACHINE_ID,
    claimRunId: w.ctx().runId, print: (l) => w.lines.push(l),
  });
  assert.strictEqual(r.end, 'stopped');
  assert.deepStrictEqual(cards(w), []);
});

test('AC6.1 + AC6.2: a kill after the card was posted, before the folder was removed: the repeat replaces it with the same text', (t) => {
  const { w, s } = seeded(t);
  withCard(w);
  t.mock.method(workspace, 'remove', () => { throw new Error('killed'); });
  endFor(s, 'stop');
  workspace.remove.mock.restore();
  assert.ok(fs.existsSync(w.itemDir), 'the folder was not removed');
  const [posted] = cards(w);
  assert.ok(posted);
  endFor(makeState({ ctx: w.ctx(), deps: w.deps() }), 'stop');
  assert.deepStrictEqual(cards(w).map((c) => c.id), [posted.id]);
  assert.deepStrictEqual(w.commentEdits, [{ id: posted.id, body: posted.body }]);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('AC7.1: a superseded end posts and replaces no card comment', (t) => {
  const { w } = seeded(t);
  withCard(w);
  const again = () => endFor(makeState({ ctx: w.ctx(), deps: w.deps() }), 'stop');
  w.commentsDown = true; // the closing post fails after the close: the claim is released and its run id kept
  again();
  w.commentsDown = false;
  assert.strictEqual(claim.claimIssue({ github: w.github, slug: SLUG, number: 7, runId: claim.mintRunId(7, new Date(w.now + 3600e3)), now: new Date(w.now), host: MACHINE, machine: MACHINE_ID }).ok, true);
  again();
  assert.strictEqual(fs.existsSync(w.itemDir), false, 'the superseded end finished');
  assert.deepStrictEqual(cards(w), []);
  assert.deepStrictEqual(w.commentEdits, []);
  assert.deepStrictEqual(cardFailures(w), []);
});

test('AC8.1: a comment read that fails is said in one line naming the kept folder, and the end finishes', (t) => {
  const { w, s } = seeded(t);
  withCard(w);
  w.commentReadsDown = true;
  assert.strictEqual(endFor(s, 'stop').end, 'stopped');
  assert.deepStrictEqual(cardFailures(w), [cardLine('comments of acme/widgets#7: exited with 1 gh: Server Error (HTTP 502)', keptClause(w))], w.lines.join('\n'));
  assert.strictEqual(released(w), true);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(closing(w).length, 1);
});

test('AC1.4: the card comment on the issue is scrubbed as published text: the engine folder is named, not shown', (t) => {
  const { w, s } = seeded(t);
  withCard(w, `CARD 1\nlog at ${path.join(w.dir, 'work', 'x.txt')}\n`);
  endFor(s, 'stop');
  assert.strictEqual(cards(w).length, 1);
  assert.ok(!cards(w)[0].body.includes(w.dir), cards(w)[0].body);
  assert.ok(cards(w)[0].body.includes('engine folder'), cards(w)[0].body);
});

test('AC8.2: a post GitHub refuses is said the same way', (t) => {
  const { w, s } = seeded(t);
  withCard(w);
  t.mock.method(pulls, 'postComment', () => ({ ok: false, detail: 'comment: HTTP 502' }));
  endFor(s, 'stop');
  assert.strictEqual(closing(w).length, 1, 'the closing comment does not go through pulls.postComment');
  assert.deepStrictEqual(cardFailures(w), [cardLine('comment: HTTP 502', keptClause(w))], w.lines.join('\n'));
  assert.deepStrictEqual(cards(w), []);
  assert.strictEqual(released(w), true);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('AC8.3: an edit refused falls back to a new card comment; refused too, it is said', (t) => {
  const { w, s } = seeded(t);
  const earlier = plant(w, `old\n${MARK}`);
  withCard(w);
  w.commentEditsDown = true;
  endFor(s, 'stop');
  assert.deepStrictEqual(cards(w).map((c) => c.id), [earlier.id, cards(w)[1].id]);
  assert.ok(cards(w)[1].id > earlier.id);
  assert.strictEqual(cards(w)[0].body, earlier.body);
  assert.deepStrictEqual(cardFailures(w), []);

  const other = seeded(t);
  plant(other.w, `old\n${MARK}`);
  withCard(other.w);
  other.w.commentEditsDown = true;
  t.mock.method(pulls, 'postComment', () => ({ ok: false, detail: 'comment: HTTP 502' }));
  endFor(other.s, 'stop');
  assert.deepStrictEqual(cardFailures(other.w), [cardLine('edit comment: exited with 1 gh: Server Error (HTTP 502); comment: HTTP 502', keptClause(other.w))], other.w.lines.join('\n'));
  assert.strictEqual(fs.existsSync(other.w.itemDir), false);
});

test('AC8.3d: an integration 403 on the edit is a refused edit: a new card comment is posted and the end finishes', (t) => {
  const { w, s } = seeded(t);
  const earlier = plant(w, `old\n${MARK}`);
  withCard(w);
  w.refuse = { call: { test: (p, req) => req.method === 'PATCH' && /issues\/comments\/\d+$/.test(p) }, needs: null };
  assert.strictEqual(endFor(s, 'stop').end, 'stopped');
  assert.deepStrictEqual(cards(w).map((c) => c.id).slice(0, 1), [earlier.id]);
  assert.strictEqual(cards(w).length, 2, 'a new card comment was posted');
  assert.strictEqual(cards(w)[0].body, earlier.body);
  assert.strictEqual(w.lines.filter((l) => l.startsWith("#7 the worker's card could not be edited in place")).length, 1, w.lines.join('\n'));
  assert.deepStrictEqual(cardFailures(w), []);
  assert.strictEqual(released(w), true);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('AC8.3e: a 401 on the edit goes on up', (t) => {
  const { w, s } = seeded(t);
  plant(w, `old\n${MARK}`);
  withCard(w);
  t.mock.method(pulls, 'editComment', () => { throw new claim.NoCredentialError(null, { text: 'GitHub refused the token for acme/widgets at 10:00 (401).', refused: true }); });
  assert.throws(() => endFor(s, 'stop'), { name: 'NoCredentialError' });
});

test('AC8.2b: a long refusal detail never pushes the kept folder past the printed cut', (t) => {
  const { w, s } = seeded(t);
  withCard(w);
  t.mock.method(pulls, 'postComment', () => ({ ok: false, detail: `comment: HTTP 502 ${'x'.repeat(250)}` }));
  endFor(s, 'stop');
  const lines = cardFailures(w);
  assert.strictEqual(lines.length, 1, w.lines.join('\n'));
  assert.deepStrictEqual(lines, [cardLine(`comment: HTTP 502 ${'x'.repeat(250)}`, keptClause(w))], w.lines.join('\n'));
});

test('AC8.3b: a refused edit is said in one line, and a refused post then names both details', (t) => {
  const { w, s } = seeded(t);
  plant(w, `old\n${MARK}`);
  withCard(w);
  w.commentEditsDown = true;
  endFor(s, 'stop');
  assert.strictEqual(w.lines.filter((l) => l.startsWith("#7 the worker's card could not be edited in place")).length, 1, w.lines.join('\n'));
  const other = seeded(t);
  plant(other.w, `old\n${MARK}`);
  withCard(other.w);
  other.w.commentEditsDown = true;
  t.mock.method(pulls, 'postComment', () => ({ ok: false, detail: 'comment: HTTP 502' }));
  endFor(other.s, 'stop');
  assert.deepStrictEqual(cardFailures(other.w), [cardLine('edit comment: exited with 1 gh: Server Error (HTTP 502); comment: HTTP 502', keptClause(other.w))], other.w.lines.join('\n'));
});

test('AC8.5: the kept folder wins the card-failure line: the detail gives up room first, down to the mark', () => {
  const detail = 'edit comment: exited with 1 gh: Server Error (HTTP 502); comment: HTTP 502';
  const clauseOf = (folder) => `it is kept in ${folder}`;
  const built = (folder) => `#7  ${cardFailureLine(7, detail, clauseOf(folder))}`;
  // a short folder: both details whole
  assert.strictEqual(cardFailureLine(7, detail, clauseOf('~/e/w')), `the worker's card could not be posted on the issue (${detail}); it is kept in ~/e/w`);
  // a long folder: the whole clause ends the line, the detail is cut to the room left, and the line fits the 300 cut
  const long = '/' + 'p'.repeat(190);
  const line = built(long);
  assert.ok(line.endsWith(clauseOf(long)), line);
  assert.ok(line.length <= 300, String(line.length));
  assert.ok(line.includes('(edit comment: exited'), line);
  assert.ok(line.includes('...); it is kept'), line);
  assert.strictEqual(line.length, 300, 'the detail took all the room');
  // a four-digit item: the longer "#1007  " prefix takes its room from the detail, so the line still ends whole at 300
  const fourDigit = `#1007  ${cardFailureLine(1007, detail, clauseOf(long))}`;
  assert.ok(fourDigit.endsWith(clauseOf(long)), fourDigit);
  assert.strictEqual(fourDigit.length, 300, 'the prefix length counts');
  // a folder with room for the mark only: the detail is the mark, and only the say's 300 cut touches the folder
  const huge = '/' + 'p'.repeat(260);
  const hugeLine = built(huge);
  assert.ok(hugeLine.includes(`(...); ${clauseOf(huge)}`), 'the builder keeps the whole folder behind the mark');
  assert.ok(hugeLine.length > 300, 'the folder alone passes the cut');
  const said = cut(hugeLine, 300);
  assert.strictEqual(said.length, 300);
  assert.ok(said.startsWith("#7  the worker's card could not be posted on the issue (...); it is kept in /ppp"), said);
});

test('AC8.3c: the edit-refused line ends whole under the 300 cut for a four-digit item number', (t) => {
  const { w, s } = seeded(t);
  withCard(w);
  const mark = '<!-- engine-card widgets#1007 -->';
  t.mock.method(pulls, 'comments', () => [{ id: 5, login: 'engine-bot', type: 'Bot', body: `old\n${mark}` }]);
  t.mock.method(pulls, 'editComment', () => ({ ok: false, detail: 'edit comment: ' + 'x'.repeat(400) }));
  const lines = [];
  const print = (text) => lines.push(`#1007  ${text}`.slice(0, 300));
  endFor({ ...s, number: 1007, say: print }, 'stop');
  const line = lines.find((l) => l.includes('could not be edited in place'));
  assert.ok(line, lines.join('\n'));
  assert.ok(line.endsWith('a new comment is posted instead'), line);
});

test('AC8.4: a card failure never keeps the claim or the folder', (t) => {
  const outcome = (fail) => {
    const { w, s } = seeded(t);
    if (fail) { withCard(w); fail(w); }
    const r = endFor(s, 'stop');
    t.mock.restoreAll();
    return { r, released: released(w), folder: fs.existsSync(w.itemDir), closing: closing(w).map((c) => c.body), said: cardFailures(w).length };
  };
  const bare = outcome(null);
  const failures = [
    () => t.mock.method(pulls, 'comments', () => { throw new claim.GithubError('comments of acme/widgets#7', 'HTTP 502'); }),
    (w) => {
      plant(w, `old\n${MARK}`);
      t.mock.method(pulls, 'editComment', () => ({ ok: false, detail: 'edit comment: HTTP 502' }));
      t.mock.method(pulls, 'postComment', () => ({ ok: false, detail: 'comment: HTTP 502' }));
    },
  ];
  for (const fail of failures) assert.deepStrictEqual(outcome(fail), { ...bare, said: 1 });
});

test('a card the step cannot read, or an engine matcher that throws, is said in one line and the end finishes', (t) => {
  const { w, s } = seeded(t);
  fs.mkdirSync(path.join(w.itemDir, 'handoff-card.txt'));
  endFor(s, 'stop');
  assert.deepStrictEqual(cardFailures(w), [cardLine('handoff-card.txt is not a regular file', 'it was not kept')], w.lines.join('\n'));
  assert.strictEqual(fs.existsSync(w.itemDir), false);

  const other = seeded(t);
  withCard(other.w);
  t.mock.method(pulls, 'engineMatcher', () => { throw new TypeError('github.engineMatcher is not a function'); });
  endFor(other.s, 'stop');
  assert.deepStrictEqual(cardFailures(other.w), [cardLine('github.engineMatcher is not a function', keptClause(other.w))], other.w.lines.join('\n'));
  assert.strictEqual(fs.existsSync(other.w.itemDir), false);
});

test('a NoCredentialError in the card step goes on up', (t) => {
  const { w, s } = seeded(t);
  withCard(w);
  t.mock.method(pulls, 'comments', () => { throw new claim.NoCredentialError('none'); });
  assert.throws(() => endFor(s, 'stop'), { name: 'NoCredentialError' });
  assert.deepStrictEqual(cardFailures(w), []);
});

test('a card comment gone between the read and the edit: a new one is posted', (t) => {
  const { w, s } = seeded(t);
  const earlier = plant(w, `old\n${MARK}`);
  withCard(w);
  const read = pulls.comments;
  t.mock.method(pulls, 'comments', (...args) => {
    const all = read(...args);
    w.comments = w.comments.filter((c) => c.id !== earlier.id);
    return all;
  });
  endFor(s, 'stop');
  assert.deepStrictEqual(w.commentEdits, []);
  assert.strictEqual(cards(w).length, 1);
  assert.ok(cards(w)[0].id > earlier.id);
  assert.deepStrictEqual(cardFailures(w), []);
});

test('AC9.1: the closing comment and the stopped event are byte-equal with and without a card', (t) => {
  const bare = (w) => w.events().map(({ key, at, ...rest }) => rest);
  const ended = (card) => {
    const { w, s } = seeded(t);
    if (card) withCard(w);
    endFor(s, 'stop');
    return { closing: closing(w).map((c) => c.body), events: bare(w), cards: cards(w).length };
  };
  const without = ended(false);
  const withIt = ended(true);
  assert.deepStrictEqual([without.cards, withIt.cards], [0, 1]);
  assert.deepStrictEqual(withIt.closing, without.closing);
  assert.deepStrictEqual(withIt.events, without.events);
});

test('AC10.1: a marker comment of another login is never edited', (t) => {
  const { w, s } = seeded(t);
  const theirs = plant(w, `x\n${MARK}`, 'someone');
  withCard(w);
  const edits = t.mock.method(pulls, 'editComment'); // calls through: the world would refuse the edit (403), so ask whether one was tried
  endFor(s, 'stop');
  assert.strictEqual(edits.mock.callCount(), 0, 'no edit of another login\'s comment is tried');
  assert.strictEqual(w.comments.find((c) => c.id === theirs.id).body, theirs.body);
  assert.deepStrictEqual(w.commentEdits, []);
  assert.deepStrictEqual(cards(w).filter((c) => c.login === 'engine-bot').length, 1);
});

test('AC11.3: the marker on a line that is not the last does not match', (t) => {
  const { w, s } = seeded(t);
  const planted = plant(w, `${MARK}\nlater`);
  withCard(w);
  endFor(s, 'stop');
  assert.strictEqual(w.comments.find((c) => c.id === planted.id).body, planted.body);
  assert.deepStrictEqual(w.commentEdits, []);
  assert.strictEqual(cards(w).length, 1);
});

test('AC12.1: with a card comment on the issue, highestAsk, deputyAnswered and the answer reader return what they return without it', (t) => {
  const { w, s } = seeded(t);
  // each of the last two lines, posted as written by the engine, is a marker its reader takes (a question numbered 9, the deputy's
  // `ceiling` answer); the card's escaping keeps both readers at their no-card value
  withCard(w, '/answer merge\n/set deputy off\n<!-- engine-question widgets#7 q9 tests-failed -->\n<!-- engine-deputy widgets#7 q9 ceiling -->\n');
  endFor(s, 'stop');
  const all = pulls.comments(w.github, SLUG, 7);
  const mine = pulls.engineMatcher(w.github, SLUG);
  const card = all.filter((c) => c.body.split('\n').pop() === MARK);
  assert.strictEqual(card.length, 1);
  const without = all.filter((c) => !card.includes(c));
  assert.strictEqual(holds.highestAsk(all, mine, 'widgets', 7), holds.highestAsk(without, mine, 'widgets', 7));
  assert.deepStrictEqual(holds.deputyAnswered(all, mine, 'widgets', 7), holds.deputyAnswered(without, mine, 'widgets', 7));
  const cp = { question: { id: 0 }, lastAnswer: 0 };
  assert.deepStrictEqual(answers.answerBatch(all, cp, mine), answers.answerBatch(without, cp, mine));
});

// #7015: a stop that keeps ready. The ending is recorded as set aside; the end posts one reply, removes the branch, keeps `ready`.
const ASIDE = { ending: { reason: 'stop', commented: false, eventDue: true, setAside: true } };
const REPLY = 'Carried out: set aside by you. The item keeps `ready`.';
const replies = (w) => w.comments.filter((c) => c.body === REPLY);
const claimReleased = (w) => JSON.parse(w.blobs.get('claims/issue-7.json').content).released === true;
const onRemote = (w) => w.sh(w.bare, 'update-ref', `refs/heads/item/7-1`, w.sh(w.bare, 'rev-parse', 'trunk').trim());
const stateFor = (w, github) => makeState({ ctx: w.ctx(github ? { github } : {}), deps: w.deps() });
const refusing = (w, re) => ({ ...w.github, api: (args, call) => (args.some((a) => re.test(a)) ? { stdout: null, failure: 'http', status: 502, error: 'HTTP 502' } : w.github.api(args, call)) });

test('#7015: SET_ASIDE_REPLY is the reply the brief names, SET_ASIDE_WHY the printed clause, and endFor refuses \'set-aside\' as a reason', (t) => {
  assert.strictEqual(SET_ASIDE_REPLY, REPLY);
  assert.strictEqual(SET_ASIDE_WHY, 'it was set aside by you, so it keeps `ready`');
  assert.strictEqual(Object.hasOwn(WHY, 'set-aside'), false);
  const { w, s } = seeded(t);
  assert.throws(() => endFor(s, 'set-aside'), /endFor has no end for 'set-aside'/);
  assert.deepStrictEqual([closing(w), stoppedEvents(w).length, fs.existsSync(w.itemDir)], [[], 0, true]);
});

test('#7015 AC11: a set-aside stop keeps ready, deletes the branch, releases the claim and posts the reply as its one closing comment', (t) => {
  const { w, s } = seeded(t, { extra: ASIDE });
  onRemote(w);
  const r = endFor(s, 'stop');
  assert.deepStrictEqual([r.end, r.reason, r.text], ['stopped', 'stop', 'stopped: it was set aside by you, so it keeps ready; nothing was merged']);
  assert.deepStrictEqual(readyRemovals(w), []);
  assert.strictEqual(w.remoteBranch('item/7-1'), null);
  assert.strictEqual(claimReleased(w), true);
  assert.strictEqual(replies(w).length, 1);
  assert.deepStrictEqual(closing(w), []);
  assert.strictEqual(w.pulls.get(52).state, 'closed');
  assert.deepStrictEqual(stoppedEvents(w).map((e) => [e.reason, e.station, e.step]), [['stop', 'merge', 'facts']]);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('#7015 AC12.1: a kill after each step of the set-aside stop, then a rerun, leaves one reply, one stopped event, the branch gone, the claim released and ready on', (t) => {
  // each case kills the call of the step that follows the one named, so the first run stops short after that step
  const throwing = (re) => (w) => ({ ...w.github, api: (args, call) => { if (args.some((a) => re.test(a))) throw new Error('killed'); return w.github.api(args, call); } });
  const cases = [
    ['the stopped move', { github: throwing(/\/pulls\/52$/) }],
    ['the pull request close', { github: throwing(/\/comments$/) }],
    ['the closing comment', { github: throwing(/git\/refs\/heads/) }],
    ['the branch delete', { mock: [claim, 'releaseClaim'] }],
    ['the claim release', { mock: [events, 'endWait'] }],
  ];
  for (const [after, how] of cases) {
    const { w } = seeded(t, { extra: ASIDE });
    onRemote(w);
    if (how.mock) t.mock.method(how.mock[0], how.mock[1], () => { throw new Error('killed'); });
    assert.throws(() => endFor(stateFor(w, how.github ? how.github(w) : undefined), 'stop'), /killed/, `the first run is interrupted after ${after}`);
    if (how.mock) how.mock[0][how.mock[1]].mock.restore();
    assert.ok(fs.existsSync(w.itemDir), `the folder stays after a kill after ${after}`);
    endFor(stateFor(w), 'stop');
    assert.strictEqual(replies(w).length, 1, `one reply after a kill after ${after}`);
    assert.strictEqual(stoppedEvents(w).length, 1, `one stopped event after a kill after ${after}`);
    assert.strictEqual(w.remoteBranch('item/7-1'), null, `branch gone after ${after}`);
    assert.strictEqual(claimReleased(w), true, `released after ${after}`);
    assert.deepStrictEqual(readyRemovals(w), [], `ready kept after ${after}`);
    assert.strictEqual(fs.existsSync(w.itemDir), false, `folder gone after ${after}`);
  }
});

test('#7015: a branch delete that fails keeps the claim and the folder; the rerun finishes with one reply', (t) => {
  const { w } = seeded(t, { extra: ASIDE });
  onRemote(w);
  const r = endFor(stateFor(w, refusing(w, /git\/refs\/heads/)), 'stop');
  assert.strictEqual(r.end, 'stopped');
  assert.ok(fs.existsSync(w.itemDir), 'the folder stays');
  assert.strictEqual(claimReleased(w), false, 'the claim stays');
  assert.ok(w.lines.some((l) => /the claim is kept, and the next run removes the branch again/.test(l)), w.lines.join('\n'));
  assert.strictEqual(w.cp().branchRemoved, undefined);
  assert.notStrictEqual(w.remoteBranch('item/7-1'), null);
  endFor(stateFor(w), 'stop');
  assert.strictEqual(w.remoteBranch('item/7-1'), null);
  assert.strictEqual(replies(w).length, 1);
  assert.strictEqual(stoppedEvents(w).length, 1);
  assert.strictEqual(claimReleased(w), true);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('#7015: the set-aside stop of an item never pushed completes: a branch absent on GitHub counts as deleted', (t) => {
  const { w, s } = seeded(t, { pr: null, extra: { ...ASIDE, pushed: false } });
  assert.strictEqual(w.remoteBranch('item/7-1'), null);
  assert.strictEqual(endFor(s, 'stop').end, 'stopped');
  assert.strictEqual(replies(w).length, 1);
  assert.strictEqual(claimReleased(w), true);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('#7015: a set-aside stop whose issue was claimed again deletes no branch, posts no reply and releases nothing', (t) => {
  const { w } = seeded(t, { extra: { ending: { reason: 'stop', commented: false, setAside: true, claimRunId: 'run-gone' } } });
  onRemote(w);
  endFor(stateFor(w), 'stop');
  assert.notStrictEqual(w.remoteBranch('item/7-1'), null, 'the new claim\'s branch is not deleted');
  assert.strictEqual(replies(w).length, 0);
  assert.strictEqual(claimReleased(w), false);
  assert.deepStrictEqual(readyRemovals(w), []);
});

test('#7015: an ordinary stop is unchanged: ready removed, the branch kept, the usual closing comment', (t) => {
  const { w, s } = seeded(t);
  onRemote(w);
  endFor(s, 'stop');
  assert.strictEqual(readyRemovals(w).length, 1);
  assert.notStrictEqual(w.remoteBranch('item/7-1'), null);
  assert.strictEqual(closing(w).length, 1);
  assert.strictEqual(replies(w).length, 0);
});

// #7023: a stop on a medium item removes its branch (a session starts from main); a small item's stop keeps it.
test('#7023 AC13.1: a held medium item answered stop deletes the engine\'s branch on GitHub and in the working copy, and removes ready', (t) => {
  const { w, s } = seeded(t, { extra: { route: 'medium' } });
  onRemote(w);
  assert.ok(fs.existsSync(w.workDir), 'the working copy is there before the end');
  endFor(s, 'stop');
  assert.strictEqual(w.remoteBranch('item/7-1'), null);
  assert.strictEqual(readyRemovals(w).length, 1);
  assert.strictEqual(fs.existsSync(w.workDir), false, 'the working copy goes with the folder');
  assert.strictEqual(fs.existsSync(w.itemDir), false);
  assert.strictEqual(closing(w).length, 1);
  assert.ok(closing(w)[0].body.includes('Its branch `item/7-1` was removed.'), closing(w)[0].body);
  assert.ok(!closing(w)[0].body.includes('is kept'));
  assert.strictEqual(w.pulls.get(52).state, 'closed');
  assert.strictEqual(claimReleased(w), true);
});

test('#7023 AC13.2: with the branch already gone the medium stop completes with no error', (t) => {
  const { w, s } = seeded(t, { extra: { route: 'medium' } });
  assert.strictEqual(w.remoteBranch('item/7-1'), null);
  assert.strictEqual(endFor(s, 'stop').end, 'stopped');
  assert.strictEqual(closing(w).length, 1);
  assert.deepStrictEqual(w.lines.filter((l) => /branch|could not|next run/.test(l)), []);
  assert.strictEqual(readyRemovals(w).length, 1);
  assert.strictEqual(claimReleased(w), true);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});

test('#7023: a medium item ended by a removed grant keeps its branch and says it is kept', (t) => {
  const { w, s } = seeded(t, { extra: { route: 'medium' } });
  onRemote(w);
  endFor(s, 'grant-removed');
  assert.notStrictEqual(w.remoteBranch('item/7-1'), null);
  assert.ok(closing(w)[0].body.includes('Its branch `item/7-1` is kept, at 4f2c9d1.'), closing(w)[0].body);
  assert.ok(!closing(w)[0].body.includes('item/7-1` was removed'));
});

test('#7023 AC13.3: a small item answered stop keeps its branch', (t) => {
  const { w, s } = seeded(t, { extra: { route: 'small' } });
  onRemote(w);
  endFor(s, 'stop');
  assert.notStrictEqual(w.remoteBranch('item/7-1'), null);
  assert.ok(closing(w)[0].body.includes('Its branch `item/7-1` is kept, at 4f2c9d1.'));
});

test('#7023: a medium stop whose branch delete fails keeps the claim and the folder; the rerun finishes', (t) => {
  const { w } = seeded(t, { extra: { route: 'medium' } });
  onRemote(w);
  endFor(stateFor(w, refusing(w, /git\/refs\/heads/)), 'stop');
  assert.ok(fs.existsSync(w.itemDir));
  assert.strictEqual(claimReleased(w), false);
  assert.ok(w.lines.some((l) => /the claim is kept, and the next run removes the branch again/.test(l)), w.lines.join('\n'));
  endFor(stateFor(w), 'stop');
  assert.strictEqual(w.remoteBranch('item/7-1'), null);
  assert.strictEqual(claimReleased(w), true);
  assert.strictEqual(fs.existsSync(w.itemDir), false);
});
