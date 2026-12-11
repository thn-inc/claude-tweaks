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
const { endFor, WHY, CARD_HEADING, cardMarker, cardComment } = require(path.join(LIB, 'engine', 'end'));
const { pathScrubber } = require(path.join(LIB, 'engine', 'item-state'));
const { WITHHELD_TEXT } = require(path.join(LIB, 'wrap-up', 'packet-contract'));
const { makeState } = require(path.join(LIB, 'engine', 'item-state'));
const checkpoint = require(path.join(LIB, 'engine', 'checkpoint'));
const workspace = require(path.join(LIB, 'engine', 'workspace'));
const claim = require(path.join(LIB, 'engine', 'claim'));
const events = require(path.join(LIB, 'engine', 'events'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { run } = require(path.join(LIB, 'engine-exec', 'exec'));
const { world, SLUG, MACHINE, MACHINE_ID } = require('./engine-world');

const COMMIT = '4f2c9d1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const WHERE = { station: 'merge', step: 'facts' };

function seeded(t, { pr = 52, claimed = true, extra = {} } = {}) {
  const w = world(t);
  const example = JSON.parse(readText(path.join(ENGINE, 'examples', 'checkpoint.json')));
  fs.mkdirSync(path.join(w.itemDir, 'work'), { recursive: true });
  fs.writeFileSync(path.join(w.itemDir, 'work', 'x.txt'), 'x');
  const cp = {
    ...example, item: `${SLUG}#7`, branch: 'item/7-1', commit: COMMIT, pushed: true, pr, last: { station: 'merge', step: 'ci', try: 1 },
    question: { id: 3, kind: 'guarded-file', offers: ['merge', 'change', 'stop'], where: WHERE }, ...extra,
  };
  checkpoint.writeCheckpoint(w.itemDir, cp, new Date(w.now));
  if (pr !== null) w.pulls.set(pr, { state: 'open' });
  if (claimed) assert.strictEqual(claim.claimIssue({ github: w.github, slug: SLUG, number: 7, runId: w.ctx().runId, now: new Date(w.now), host: MACHINE, machine: MACHINE_ID }).ok, true);
  const s = makeState({ ctx: w.ctx(), deps: w.deps() });
  return { w, s };
}
const closing = (w) => w.comments.filter((c) => c.body.startsWith('The engine has stopped this item: '));
const stoppedEvents = (w) => w.events().filter((e) => e.kind === 'stopped');
const readyRemovals = (w) => w.labels.filter((l) => l.method === 'DELETE' && l.label === LABELS.READY);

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
  for (const secret of [`ghp_${'a1B2'.repeat(9)}`, 'password=hunter2hunter2']) {
    const body = bodyOf(`Did: x\nkey ${secret}`);
    assert.ok(!body.includes(secret), secret);
    assert.ok(body.includes('[redacted]') || body.includes(WITHHELD_TEXT), body);
  }
});

test('a card line that reads like an engine command is posted as words', () => {
  const body = bodyOf('/answer merge\n/set deputy off');
  assert.ok(body.includes('/answer merge'));
  assert.ok(body.includes('/set deputy off'));
});
