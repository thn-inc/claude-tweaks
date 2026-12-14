'use strict';
// tools/engine-identity-proof.js (#6459) over the engine's fake world in hub mode: the hub's token file, the repository on the
// list, a scratch marker, an `engine: off` or absent card, the scratch workflow's runs, and the engine's own acts spelled the three
// ways GitHub spells them. Nothing here reaches GitHub or sleeps: the proof's sleep moves the world's clock.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scratchDir } = require('./helpers/tmp-dir');
const { readText } = require('./helpers/read-skill');
const { world, SLUG, HOST, HUB_TOKEN } = require('./bin-lib/engine/engine-world');
const claimModule = require('../plugin/bin/lib/engine/claim');
const pullsModule = require('../plugin/bin/lib/engine/pulls');
const paths = require('../plugin/bin/lib/engine/paths');
const proof = require('../tools/engine-identity-proof');
const { pathScrubber } = require('../plugin/bin/lib/engine/item-state');
const { cut } = require('./bin-lib/engine/cut-text');

const MARKER = '.engine-scratch';
const CARD = '.claude-tweaks/project-card.yml';
const ROSTER = Object.entries(claimModule.CALL_PERMISSIONS).filter(([, e]) => !e.keychainOnly).map(([name]) => name);
const PUSH_FAILS = (code) => ({ code, signal: null, stdout: '', stderr: `fatal: unable to access the remote with ${HUB_TOKEN}`, error: `exited with ${code}` });

// A hub-mode world for the proof: the scratch marker on, the card absent (or `card`: 'on' keeps the world's, 'off' switches it off).
function setup(t, { card = 'absent', marker = true, ...opts } = {}) {
  const w = world(t, { hub: true, realReads: true, botSpellings: true, scratchCi: true, labelsTrack: true, granted: false, ...opts });
  paths.addRepository(w.dir, SLUG);
  if (marker) w.files.set(MARKER, { text: 'scratch\n', sha7: 'abc1234' });
  if (card === 'absent') w.files.delete(CARD);
  if (card === 'off') w.files.set(CARD, { text: w.files.get(CARD).text.replace('engine: on', 'engine: off'), sha7: 'abc1234' });
  return w;
}

// The proof's deps over the world: output collected, a sleep that moves the clock, every call the client reports kept in `seen`.
function depsOf(w, extra = {}) {
  const out = [];
  const err = [];
  const seen = [];
  const deps = {
    stdout: (s) => out.push(s), stderr: (s) => err.push(s), env: { PATH: process.env.PATH, HOME: w.home }, now: () => new Date(w.now),
    sleep: async (ms) => { w.tick(ms); }, exec: w.exec, dir: w.dir, host: HOST, workspaceRoot: scratchDir('engine-identity-proof-'), ciTimeoutMs: 60000,
    createGithub: ({ slug, onCall }) => w.makeGithub(claimModule, slug, (call, outcome) => { seen.push(call); onCall(call, outcome); }),
    ...extra,
  };
  return { deps, out, err, seen };
}

async function proofRun(w, { argv = [SLUG], ...extra } = {}) {
  const d = depsOf(w, extra);
  const code = await proof.run(argv, d.deps);
  return { code, ...d, all: [...d.out, ...d.err].join('\n') };
}

const lineOf = (r, text) => r.out.find((l) => l.includes(text));

// What the proof made is gone: no open issue, pull request, branch or label of its own, a claim that is a tombstone. The one
// squash-merged file stays.
function assertNothingLeft(w) {
  const proofs = [...w.issues.values()].filter((i) => i.number >= 900);
  assert.ok(proofs.length >= 1, 'the proof filed an issue');
  assert.deepEqual(proofs.filter((i) => i.state !== 'CLOSED').map((i) => i.number), [], 'an issue the proof filed is open');
  assert.deepEqual(proofs.flatMap((i) => i.labels.filter((l) => l === 'engine-identity-proof' || l === 'bot:in-progress')), [], 'a label the proof added is still on an issue');
  assert.ok(w.pulls.size >= 1, 'the proof opened a pull request');
  assert.deepEqual([...w.pulls.values()].filter((pr) => pr.state === 'open').map((pr) => pr.number), [], 'a pull request of the proof is open');
  assert.equal(w.sh(w.bare, 'for-each-ref', '--format=%(refname)', 'refs/heads/engine-identity-proof/', 'refs/heads/item/'), '', 'a branch of the proof is on the remote');
  for (const [file, blob] of w.blobs) assert.equal(JSON.parse(blob.content).released, true, `${file} is not a tombstone`);
}

test('the storyboard\'s groups, in order, and the scratch names', () => {
  assert.deepEqual(proof.GROUPS.map((g) => g.title), [
    'read the card, an issue and its history', 'label, comment and ask a question', 'write and release a claim',
    'clone, push a branch and open a pull request', 'find its CI run, read a named job and a failing job\'s output',
    'read a commenter\'s permission, for the bot and for a person', 'read the rules on the default branch', 'close a pull request',
    'squash merge one and close its issue', 'the remaining calls of the client',
  ]);
  assert.deepEqual([proof.SCRATCH_MARKER, proof.SCRATCH_WORKFLOW, proof.SCRATCH_JOB, proof.SCRATCH_FAIL_FILE], [MARKER, 'engine-scratch.yml', 'scratch', 'engine-scratch-fail']);
});

// pulls.js exports that call GitHub, each through its call name; the exempt ones make no call of their own.
const PULLS_CALLS = {
  visibleRepositories: 'list the repositories a token sees', branchRules: 'read the rules of a branch', branchProtected: 'read a branch', rulesetBypass: 'read a ruleset',
  findOpenPull: 'find an open pull request', openPull: 'open a pull request', pull: 'read a pull request', openPulls: 'list open pull requests', fileAtCommit: 'read a file at a commit', commitParent: 'read a commit', pullFiles: 'list the files of a pull request',
  closePull: 'close a pull request', squashMerge: 'squash merge a pull request', runsFor: 'find the CI runs of a commit', jobsOf: 'read the result of a named job',
  jobLog: 'read the output of a failing job', branchHead: 'read a branch head', deleteBranch: 'delete a branch', issueEvents: 'read the history of an issue',
  closingPull: 'find the pull request of a commit', closingPulls: 'find the pull requests that close an issue', lastCloseMerge: 'find the pull request of a commit', pullDiff: 'read the diff of a pull request', proposeFileChange: 'write a file on a branch',
  comments: 'read the comments of an issue', postComment: 'comment on an issue', editComment: 'edit a comment', removeLabel: 'remove a label', reopenIssue: 'reopen an issue',
  addLabel: 'add a label', permissionOf: 'read a commenter\'s permission', planAllowsNoRules: 'read the repository',
};
// must and json only shape what a caller's call returned, lastClosed reads rows, isEngine and engineMatcher ask the client, and viewerLogin answers from the token file on the hub path.
const PULLS_EXEMPT = ['must', 'json', 'lastClosed', 'isEngine', 'engineMatcher', 'viewerLogin'];

test('against the fake world it makes every call of the client once at least', async (t) => {
  const w = setup(t);
  const r = await proofRun(w);
  assert.equal(r.code, 0, r.out.join('\n'));
  const seen = new Set(r.seen);
  assert.deepEqual(ROSTER.filter((name) => !seen.has(name)), [], 'a call of the table the proof did not make');
  // every pulls.js export that calls GitHub is named here, and each name was made
  assert.deepEqual(Object.keys(pullsModule).filter((k) => !PULLS_EXEMPT.includes(k)).sort(), Object.keys(PULLS_CALLS).sort());
  for (const [fn, call] of Object.entries(PULLS_CALLS)) {
    assert.ok(Object.hasOwn(claimModule.CALL_PERMISSIONS, call), `${fn}: ${call} is not in the table`);
    assert.ok(seen.has(call), `${fn}: ${call} was not made`);
  }
  assert.ok(!seen.has('read the engine\'s own account'), 'the keychain-only call is not made on the hub path');
});

test('with every call answered it exits 0 and its last line is identity proof: green', async (t) => {
  const w = setup(t);
  const r = await proofRun(w);
  assert.equal(r.code, 0, r.out.join('\n'));
  assert.equal(r.out[r.out.length - 1], 'identity proof: green');
  assert.equal(r.out[0], 'github: example-app[bot] · token from the hub · good for 60 min');
  for (const group of proof.GROUPS) assert.ok(r.out.some((l) => l.startsWith(`  ${group.title}`) && /\d+\/\d+ ok(, \d+ answered 404.*)?$/.test(l)), `no ok line for ${group.title}`);
  // no ruleset on the world's default branch: that read is answered 404, printed as such, and not counted ok
  assert.ok(r.out.some((l) => l === '  ' + 'read the rules on the default branch'.padEnd(44) + '2/3 ok, 1 answered 404 (no ruleset on the default branch)'), 'the group line pads the title to 44');
  assert.ok(!r.out.some((l) => l.includes('FAILED')));
  assert.deepEqual(r.err, []);
  const merged = [...w.pulls.values()].filter((pr) => pr.merged);
  assert.equal(merged.length, 1, 'one pull request is squash merged, its file the one lasting change');
  assert.equal(merged[0].mergeMethod, 'squash');
});

test('it creates the engine-settings label twice (the second a 422 already_exists) and edits the proof\'s issue body', async (t) => {
  const w = setup(t);
  const r = await proofRun(w);
  assert.equal(r.code, 0, r.out.join('\n'));
  assert.ok(w.repoLabels && w.repoLabels.has('engine-settings'), 'the label was created');
  assert.equal(r.seen.filter((name) => name === 'create a label').length, 2);
  assert.ok(r.seen.includes('edit the body of an issue'));
  assert.ok([...w.issues.values()].some((i) => i.number >= 900 && /Edited by the proof/.test(i.body)), 'the proof issue body was edited');
});

test('a refused call is named with what GitHub says it needs', async (t) => {
  const w = setup(t);
  w.refuse = { call: /actions\/runs\/\d+\/jobs/, needs: 'statuses=read' };
  const r = await proofRun(w);
  assert.equal(r.code, 1);
  const line = lineOf(r, 'read the result of a named job');
  assert.ok(line && line.includes('GitHub says the call needs statuses: read'), r.out.join('\n'));
  assert.equal(r.out[r.out.length - 1], 'identity proof: 1 call(s) failed: read the result of a named job');
  // a refusal GitHub gave no header for says so
  const w2 = setup(t);
  w2.refuse = { call: /actions\/runs\/\d+\/jobs/, needs: null };
  const r2 = await proofRun(w2);
  assert.equal(r2.code, 1);
  assert.ok(lineOf(r2, 'did not say which permission it needs'), r2.out.join('\n'));
});

test('it leaves nothing behind: after a green run, a refused one and one that timed out waiting for CI', async (t) => {
  const green = setup(t);
  assert.equal((await proofRun(green)).code, 0);
  assertNothingLeft(green);
  assert.equal([...green.pulls.values()].filter((pr) => pr.merged).length, 1);

  const refused = setup(t);
  refused.refuse = { call: /actions\/runs\/\d+\/jobs/, needs: 'statuses=read' };
  assert.equal((await proofRun(refused)).code, 1);
  assertNothingLeft(refused);

  // no run of the scratch workflow ever appears: the CI group fails at its timeout, the sleeps moved the clock, and the rest still runs and cleans
  const stuck = setup(t, { scratchCi: false });
  const before = stuck.now;
  const r = await proofRun(stuck);
  assert.equal(r.code, 1);
  assert.ok(lineOf(r, 'none finished within 1 min'), r.out.join('\n'));
  assert.ok(stuck.now - before >= 60000, 'the poll slept through the injected sleep');
  assertNothingLeft(stuck);
});

test('a failure partway through still cleans up, and a cleanup that fails is printed and makes the exit 1', async (t) => {
  const w = setup(t);
  // the push of the green branch fails: its group fails, the claim, branches and issues are still taken down
  let pushes = 0;
  const exec = (file, args, o) => (file === 'git' && args.includes('push') && ++pushes === 2 ? PUSH_FAILS(1) : w.exec(file, args, o));
  const r = await proofRun(w, { exec });
  assert.equal(r.code, 1);
  assert.ok(lineOf(r, 'squash merge one and close its issue') && lineOf(r, 'FAILED: git push'), r.out.join('\n'));
  assertNothingLeft(w);

  // the first read of the claim after it was written is refused (once): the release in its group fails, the claim is still held, and cleanup releases it
  const held = setup(t);
  let fired = false;
  held.refuse = { call: { test: (p) => { if (/contents\/claims\//.test(p) && held.claimWrites >= 1 && !fired) { fired = true; return true; } return false; } }, needs: null };
  const r3 = await proofRun(held);
  assert.equal(r3.code, 1);
  assert.ok(fired && lineOf(r3, 'write and release a claim') && lineOf(r3, 'FAILED: read the claim'), r3.out.join('\n'));
  assertNothingLeft(held);

  // the close of a pull request (a PATCH setting state=closed on its own path, and the --include replay of it) is refused: it is still open when its group ends
  const open = setup(t);
  let closes = 0; // the first close and its replay are refused; cleanup's own close then goes through
  open.refuse = { call: { test: (p, req) => /\/pulls\/\d+$/.test(p) && req.method === 'PATCH' && req.fields.state === 'closed' && ++closes <= 2 }, needs: null };
  const r4 = await proofRun(open);
  assert.equal(r4.code, 1);
  assert.ok(lineOf(r4, 'FAILED: close a pull request'), r4.out.join('\n'));
  assertNothingLeft(open);

  const stuck = setup(t);
  // every delete of a branch is refused: the proof says which cleanup step failed
  stuck.refuse = { call: /git\/refs\/heads\/engine-identity-proof/, needs: null };
  const r2 = await proofRun(stuck);
  assert.equal(r2.code, 1);
  assert.ok(r2.out.some((l) => /^ {2}cleanup: deleting branch engine-identity-proof\/.* failed: /.test(l)), r2.out.join('\n'));
  assert.match(r2.out[r2.out.length - 1], /^identity proof: \d+ call\(s\) failed: .*cleanup: deleting branch/);
});

test('it refuses to start and writes nothing', async (t) => {
  const cases = {
    'the marker is missing': { opts: { marker: false } },
    'the marker read fails': { opts: {}, then: (w) => { w.refuse = { call: /contents\/\.engine-scratch/, needs: null }; } },
    'there is no token file for the slug': { opts: {}, then: (w) => fs.rmSync(paths.tokenFile(w.dir, HOST, SLUG)) },
    'the card says engine: on': { opts: { card: 'on' } },
    'the card read fails': { opts: {}, then: (w) => { w.refuse = { call: /contents\/\.claude-tweaks\/project-card/, needs: null }; } },
    'the slug is not on the list': { opts: {}, then: (w) => fs.writeFileSync(path.join(w.dir, 'repositories.json'), '[]') },
    'the hub is not chosen': { opts: {}, then: (w) => fs.rmSync(paths.identityFile(w.dir)) },
  };
  for (const [name, c] of Object.entries(cases)) {
    const w = setup(t, c.opts);
    if (c.then) c.then(w);
    const r = await proofRun(w);
    assert.equal(r.code, 2, `${name}: ${r.out.join('\n')}`);
    assert.deepEqual(w.writes, [], `${name}: wrote`);
    assert.equal(w.cloneCount, 0, `${name}: cloned`);
    assert.equal(r.out.length, 1, `${name}: ${r.out.join('\n')}`);
    assert.match(r.out[0], /^identity proof: cannot start: \S/, name);
    assert.ok(!r.all.includes(HUB_TOKEN), `${name}: the token is in the output`);
  }
});

test('with the marker and no card, or a card that says engine: off, the proof starts, and its first write comes after the start checks', async (t) => {
  for (const card of ['absent', 'off']) {
    const w = setup(t, { card });
    const r = await proofRun(w);
    assert.equal(r.code, 0, `${card}: ${r.out.join('\n')}`);
    assert.equal(w.writes[0].method, 'POST');
    assert.match(w.writes[0].path, /\/issues$/);
    // the marker and the card were read before that write
    assert.deepEqual(r.seen.slice(0, 3), ['read the repository', 'read a file on a branch', 'read a file on a branch']);
  }
});

test('the engine knows its own acts in every spelling', async (t) => {
  const w = setup(t);
  const r = await proofRun(w);
  const line = lineOf(r, 'the engine knows its own acts');
  assert.equal(line, '  the engine knows its own acts            a comment, a close and a label it made, in every spelling GitHub gave (example-app[bot], example-app, app/example-app)');
  // a token whose account is another app does not know them
  const other = setup(t);
  other.writeToken({ login: 'other-app[bot]' });
  const r2 = await proofRun(other);
  assert.equal(r2.code, 1);
  assert.ok(lineOf(r2, 'FAILED: example-app[bot] is not taken for the engine'), r2.out.join('\n'));
  assert.match(r2.out[r2.out.length - 1], /example-app\[bot\] is not taken for the engine/);
  assertNothingLeft(other);
});

test('an isEngine that throws is a counted failure of the own-acts check, not a rejection', async (t) => {
  const w = setup(t);
  const r = await proofRun(w, {
    createGithub: ({ slug, onCall }) => {
      const g = w.makeGithub(claimModule, slug, onCall);
      g.isEngine = () => { throw new claimModule.NoCredentialError('the token file ran out'); };
      return g;
    },
  });
  assert.equal(r.code, 1, r.out.join('\n'));
  assert.ok(lineOf(r, 'the engine knows its own acts') && lineOf(r, 'FAILED: the engine knows its own acts: '), r.out.join('\n'));
  assert.match(r.out[r.out.length - 1], /^identity proof: 1 call\(s\) failed: the engine knows its own acts$/);
  assertNothingLeft(w);
});

test('a refusal whose error message holds the home directory prints ~ in its place', async (t) => {
  const w = setup(t);
  const home = os.homedir();
  const r = await proofRun(w, {
    createGithub: ({ slug, onCall }) => {
      const g = w.makeGithub(claimModule, slug, onCall);
      g.fileAtMain = () => { throw new Error(`cannot read ${path.join(home, 'engine', 'scratch.txt')}`); };
      return g;
    },
  });
  assert.equal(r.code, 2);
  assert.equal(r.out.length, 1);
  assert.ok(!r.all.includes(home), `the home directory is in the output: ${r.all}`);
  // the refusal's reason wraps the message and is cut at 240 characters before it is scrubbed
  const whole = `${proof.SCRATCH_MARKER} cannot be read on the default branch (cannot read ${path.join(home, 'engine', 'scratch.txt')})`;
  if (whole.length <= 240) {
    assert.ok(r.out[0].includes(`cannot read ~${path.sep}engine${path.sep}scratch.txt`), r.out[0]);
  } else {
    // a long home folder: the 240 cut, then the home scrub the tool applies to the printed line
    assert.strictEqual(r.out[0], pathScrubber(null, { engineFolder: false })(`identity proof: cannot start: ${cut(whole, 240)}`));
  }
  const fatal = proof.fatalLine(new Error(`failed at ${home}`));
  if (`failed at ${home}`.length <= 240) assert.ok(fatal.endsWith('failed at ~'));
  else assert.strictEqual(fatal, `identity proof: failed: ${pathScrubber(null, { engineFolder: false })(cut(`failed at ${home}`, 240))}`);
});

test('the first signal sets the flag, the second exits 130 at once and says cleanup was skipped', () => {
  const handlers = {};
  const signal = { interrupted: false };
  const exits = [];
  const printed = [];
  proof.watchSignals(signal, { on: (name, fn) => { handlers[name] = fn; }, exit: (code) => exits.push(code), print: (s) => printed.push(s) });
  assert.deepEqual(Object.keys(handlers).sort(), ['SIGINT', 'SIGTERM']);
  handlers.SIGINT();
  assert.equal(signal.interrupted, true);
  assert.deepEqual([exits, printed], [[], []], 'the first signal only sets the flag');
  handlers.SIGTERM();
  assert.deepEqual(exits, [130]);
  assert.equal(printed.length, 1);
  assert.match(printed[0], /cleanup was skipped/);
});

test('the permission of a person is read for --person, else for the repository\'s owner', async (t) => {
  const w = setup(t);
  w.permissions.someone = 'write';
  assert.equal((await proofRun(w, { argv: [SLUG, '--person', 'someone'] })).code, 0);
  const asked = (x) => x.calls.filter((c) => c.file === 'gh' && c.args.some((a) => /collaborators\/.*\/permission/.test(a))).map((c) => c.args.find((a) => /collaborators\//.test(a)));
  assert.ok(asked(w).includes('repos/acme/widgets/collaborators/someone/permission'));
  const w2 = setup(t);
  assert.equal((await proofRun(w2)).code, 0, 'a 404 for a person who is no collaborator is an answer');
  assert.ok(asked(w2).includes('repos/acme/widgets/collaborators/acme/permission'));
});

test('no output holds the token, green, refused, halfway failed, or when a tool\'s own text carries it', async (t) => {
  const runs = [];
  const green = setup(t);
  runs.push(await proofRun(green));
  const refused = setup(t);
  refused.refuse = { call: /actions\/runs\/\d+\/jobs/, needs: 'statuses=read' };
  runs.push(await proofRun(refused));
  const noToken = setup(t);
  fs.rmSync(paths.tokenFile(noToken.dir, HOST, SLUG));
  runs.push(await proofRun(noToken));
  // a push that fails with the token in git's own text
  const leaky = setup(t);
  let pushes = 0;
  const exec = (file, args, o) => (file === 'git' && args.includes('push') && ++pushes === 1 ? PUSH_FAILS(1) : leaky.exec(file, args, o));
  const leak = await proofRun(leaky, { exec });
  runs.push(leak);
  assert.equal(leak.code, 1);
  assert.ok(lineOf(leak, 'FAILED: git push'), leak.out.join('\n'));
  assert.ok(leak.all.includes('***'), 'the token was replaced where it was said');
  for (const r of runs) assert.ok(!r.all.includes(HUB_TOKEN), `a token is in the output: ${r.out.slice(0, 3).join(' | ')}`);
});

test('a bad command line exits 2 with the usage on stderr', async (t) => {
  const w = setup(t);
  for (const argv of [[], ['--nope'], ['not-a-slug']]) {
    const r = await proofRun(w, { argv });
    assert.equal(r.code, 2, JSON.stringify(argv));
    assert.match(r.err.join('\n'), /usage: node tools\/engine-identity-proof\.js/);
    assert.deepEqual(r.out, []);
  }
  assert.deepEqual(w.writes, []);
});

// A read-back that finds nothing: the proof's client is handed what GitHub would give if the act were not there.
function blind(w, matches, edit) {
  const inner = w.exec;
  w.exec = (file, args, o) => {
    const r = inner(file, args, o);
    return file === 'gh' && matches(args.map(String)) ? { ...r, stdout: edit(r.stdout) } : r;
  };
}
const without = (word) => (text) => text.split('\n').filter((l) => !l.includes(word)).join('\n');

test('an own act GitHub gave nothing to read back is a failure, not a skipped check', async (t) => {
  const sources = {
    comment: [(a) => a.some((x) => /issues\/\d+\/comments$/.test(x)) && !a.includes('POST'), () => ''],
    'labeled event': [(a) => a.some((x) => /issues\/\d+\/events$/.test(x)), without('"event":"labeled"')],
    grant: [(a) => a.some((x) => /timelineItems/.test(x) && !/search\(query/.test(x)), () => JSON.stringify({ data: { repository: {} } })],
    close: [(a) => a.some((x) => /issues\/\d+\/events$/.test(x)), without('"event":"closed"')],
  };
  for (const [act, [matches, edit]] of Object.entries(sources)) {
    const w = setup(t);
    blind(w, matches, edit);
    const r = await proofRun(w);
    assert.equal(r.code, 1, `${act}: ${r.out.join('\n')}`);
    assert.ok(lineOf(r, `FAILED: GitHub gave no ${act} to read back`), `${act}: ${r.out.join('\n')}`);
    assert.ok(!lineOf(r, 'a comment, a close and a label it made'), `${act}: the green line was printed`);
    assert.match(r.out[r.out.length - 1], new RegExp(`GitHub gave no ${act} to read back`));
    assertNothingLeft(w);
  }
});

test('an interrupt during the CI poll stops the proof, cleans up and exits 1', async (t) => {
  const w = setup(t, { scratchCi: false });
  const signal = { interrupted: false };
  let sleeps = 0;
  const r = await proofRun(w, { signal, sleep: async (ms) => { sleeps++; w.tick(ms); signal.interrupted = true; } });
  assert.equal(r.code, 1);
  assert.equal(sleeps, 1, 'the poll stopped at the first check after the interrupt');
  assert.equal(r.out[r.out.length - 1], 'identity proof: interrupted; cleaned up');
  assert.ok(!lineOf(r, 'the engine knows its own acts'), 'no later group ran');
  assertNothingLeft(w);
});

test('an interrupt whose cleanup fails says which cleanup step failed', async (t) => {
  const w = setup(t, { scratchCi: false });
  w.refuse = { call: /git\/refs\/heads\/engine-identity-proof/, needs: null }; // every delete of a branch is refused
  const signal = { interrupted: false };
  const r = await proofRun(w, { signal, sleep: async (ms) => { w.tick(ms); signal.interrupted = true; } });
  assert.equal(r.code, 1);
  const last = r.out[r.out.length - 1];
  assert.match(last, /^identity proof: interrupted; cleanup failed: cleanup: deleting branch engine-identity-proof\/\S+(, cleanup: deleting branch \S+)*$/);
  assert.ok(r.out.some((l) => /^ {2}cleanup: deleting branch /.test(l)));
});

test('the proof\'s own commits run no hooks', async (t) => {
  const w = setup(t);
  await proofRun(w);
  const commits = w.calls.filter((c) => c.file === 'git' && c.args.includes('commit'));
  assert.ok(commits.length >= 2);
  for (const c of commits) assert.ok(c.args.some((a) => /^core\.hooksPath=/.test(a)), 'a commit without core.hooksPath');
});

test('every push and commit the proof makes carries workspace.js\'s hardening: empty global and system config, a hook-neutral head', async (t) => {
  const w = setup(t);
  assert.equal((await proofRun(w)).code, 0);
  const made = w.calls.filter((c) => c.file === 'git' && (c.args.includes('push') || c.args.includes('commit')));
  assert.ok(made.some((c) => c.args.includes('push')) && made.some((c) => c.args.includes('commit')));
  for (const c of made) {
    const what = c.args.includes('push') ? 'push' : 'commit';
    assert.equal(c.env.GIT_CONFIG_GLOBAL, '/dev/null', `${what}: GIT_CONFIG_GLOBAL`);
    assert.equal(c.env.GIT_CONFIG_SYSTEM, '/dev/null', `${what}: GIT_CONFIG_SYSTEM`);
    assert.ok(c.args.some((a) => /^core\.hooksPath=/.test(a)), `${what}: core.hooksPath`);
    assert.ok(c.args.includes('core.askPass='), `${what}: core.askPass`);
  }
});

test('a claims-registry branch the proof\'s claim made is deleted; one the repository had is kept', async (t) => {
  const made = setup(t, { claimsBranch: 'created' });
  assert.equal((await proofRun(made)).code, 0);
  assert.equal(made.sh(made.bare, 'for-each-ref', '--format=%(refname)', 'refs/heads/claims-registry'), '', 'the proof left the branch its claim made');
  const had = setup(t, { claimsBranch: 'present' });
  assert.equal((await proofRun(had)).code, 0);
  assert.equal(had.sh(had.bare, 'for-each-ref', '--format=%(refname)', 'refs/heads/claims-registry'), 'refs/heads/claims-registry', 'the proof deleted a branch that was there before it');
  const none = setup(t);
  assert.equal((await proofRun(none)).code, 0);
  assert.equal(none.sh(none.bare, 'for-each-ref', '--format=%(refname)', 'refs/heads/claims-registry'), '');
});

test('a ruleset read uses a ruleset of the branch\'s rules; a 404 answer proves nothing and is not counted ok', async (t) => {
  const with_ = setup(t);
  with_.branchRules = { trunk: [{ type: 'pull_request', parameters: {}, ruleset_id: 5 }] };
  with_.bypass = { 5: true };
  const r = await proofRun(with_);
  assert.equal(r.code, 0, r.out.join('\n'));
  assert.ok(r.out.some((l) => l === '  ' + 'read the rules on the default branch'.padEnd(44) + '3/3 ok'), r.out.join('\n'));
  assert.ok(with_.calls.some((c) => c.args.some((a) => a === 'repos/acme/widgets/rulesets/5')), 'the ruleset of the rules was read');
  assert.ok(!with_.calls.some((c) => c.args.some((a) => a === 'repos/acme/widgets/rulesets/1')), 'no stand-in id');

  // no ruleset: the call is still made, answered 404, shown, green still reachable
  const none = setup(t);
  const r2 = await proofRun(none);
  assert.equal(r2.code, 0);
  assert.ok(none.calls.some((c) => c.args.some((a) => a === 'repos/acme/widgets/rulesets/1')), 'the call is still made');
  assert.ok(r2.out.some((l) => l.endsWith('2/3 ok, 1 answered 404 (no ruleset on the default branch)')));
  assert.equal(r2.out[r2.out.length - 1], 'identity proof: green');

  // a ruleset of the rules that answers 404 is a failure, not an answer
  const gone = setup(t);
  gone.branchRules = { trunk: [{ type: 'pull_request', parameters: {}, ruleset_id: 5 }] };
  const r3 = await proofRun(gone);
  assert.equal(r3.code, 1);
  assert.ok(lineOf(r3, 'FAILED: read a ruleset'), r3.out.join('\n'));
});

test('#6619 on a private repository whose plan has no rulesets the rules reads are answered 403, counted apart, and the proof is green; on a public one they fail', async (t) => {
  const w = setup(t); w.planRules = true; w.private = true;
  const r = await proofRun(w);
  assert.equal(r.code, 0, r.out.join('\n'));
  assert.ok(r.out.some((l) => l === '  ' + 'read the rules on the default branch'.padEnd(44) + '1/3 ok, 2 answered 403 (the plan allows no rulesets on this repository)'), r.out.join('\n'));
  assert.equal(r.out[r.out.length - 1], 'identity proof: green');
  const pub = setup(t); pub.planRules = true; pub.private = false;
  const r2 = await proofRun(pub);
  assert.equal(r2.code, 1);
  assert.ok(lineOf(r2, 'FAILED: read the rules of a branch'), r2.out.join('\n'));
});

test('#6619 a visibility read that fails inside the plan-403 check is the step\'s failure, not a green answer', async (t) => {
  const w = setup(t); w.planRules = true; w.private = true; w.privateFails = true;
  const r = await proofRun(w);
  assert.equal(r.code, 1, r.out.join('\n'));
  const line = lineOf(r, 'FAILED: read the repository');
  assert.ok(line && line.includes('HTTP 502'), r.out.join('\n'));
});

test('the sandbox workflow\'s runs answered 404, as on a scratch repository with no engine-test-step.yml, are counted apart and the proof is green', async (t) => {
  const w = setup(t);
  const r = await proofRun(w, {
    createGithub: ({ slug, onCall }) => {
      const g = w.makeGithub(claimModule, slug, onCall);
      const missing = Object.create(g);
      // the real client reports every call it makes, a 404 included: so does this one
      missing.api = (args, call) => {
        if (call !== 'list the runs of a workflow') return g.api(args, call);
        if (onCall) onCall(call, 'failed');
        return { stdout: null, failure: 'gh: Not Found (HTTP 404)', status: 404, error: 'gh: Not Found (HTTP 404)' };
      };
      return missing;
    },
  });
  assert.equal(r.code, 0, r.out.join('\n'));
  assert.ok(r.out.some((l) => l.startsWith('  the remaining calls of the client') && l.endsWith('1 answered 404 (no engine-test-step.yml in the scratch repository)')), r.out.join('\n'));
  assert.equal(r.out[r.out.length - 1], 'identity proof: green');
});

test('the bot\'s own permission read answered 404 is shown as answered 404 and not counted ok', async (t) => {
  const none = setup(t);
  const r = await proofRun(none);
  assert.ok(r.out.some((l) => l.startsWith('  read a commenter') && l.endsWith('1/2 ok, 1 answered 404 (nothing rests on the bot\'s own role)')), r.out.join('\n'));
  const known = setup(t);
  known.permissions['example-app[bot]'] = 'write';
  const r2 = await proofRun(known);
  assert.ok(r2.out.some((l) => l.startsWith('  read a commenter') && l.endsWith('2/2 ok')), r2.out.join('\n'));
});

test('docs/engine-setup.md shows the lines a green run against the fake world prints', async (t) => {
  const w = setup(t);
  const r = await proofRun(w);
  assert.equal(r.code, 0, r.out.join('\n'));
  const doc = readText(path.join(__dirname, '..', 'docs', 'engine-setup.md')).split('\n');
  for (const line of r.out) assert.ok(doc.includes(line), `the setup document does not show: ${line}`);
});
