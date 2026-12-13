'use strict';
// The credential-fault rule at every step of process.json (#6457): a hub token that runs out at a step is one setup wait
// with cause `credential` and the agent's word, no try used, no trip back, and no worker or test run beyond the one the step
// itself had begun. With a new token the next run passes the step and starts nothing twice. Real git, the fake GitHub of
// engine-world.js with the hub chosen: every fake gh call picks the real client's token first.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const ENGINE = path.join(__dirname, '..', '..', '..', 'plugin', 'engine');
const { runItem } = require(path.join(LIB, 'engine', 'run-item'));
const shapes = require(path.join(LIB, 'engine', 'shapes'));
const paths = require(path.join(LIB, 'engine', 'paths'));
const claim = require(path.join(LIB, 'engine', 'claim'));
const { POLICY_PATH } = require(path.join(LIB, 'engine', 'admit'));
const { LABELS } = require(path.join(LIB, 'issues', 'record-vocabulary'));
const { phaseOf } = require(path.join(LIB, 'engine', 'checkpoint'));
const { world, runWith, cardText, SLUG, HOST, TOKEN } = require('./engine-world');

const SECOND_TOKEN = 'example-hub-token-not-real-0002';
const edit = () => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// the change\n'), card: cardText('done') });
const hubWorld = (t) => world(t, { hub: true, labelsTrack: true, untilMerge: false, ghCap: 2000 });
const go = async (w, { ctx, deps } = {}) => {
  const r = await runWith(w, runItem, { ctx, deps });
  assert.strictEqual(w.overCap, false, `the run looped: ${JSON.stringify(r)}`);
  return r;
};

// The item driven, with one Build worker queued, to where `phase` (checkpoint.phaseOf) is next; nothing of it runs.
async function to(w, phase) {
  w.queue.push(edit());
  if (phase === null) return;
  const r = await go(w, { deps: { beforeStep: (s, cp) => (phaseOf(cp) === phase ? { end: 'arranged' } : null) } });
  assert.strictEqual(r.end, 'arranged', JSON.stringify(r));
}

// The token runs out before the step `phase` names (the step machine's gate, as engine.js's own), then the world's gate.
const atGate = (phase) => (w) => {
  let done = false;
  const own = w.deps().beforeStep;
  return { deps: { beforeStep: (s, cp) => { if (!done && phaseOf(cp) === phase) { done = true; w.expireToken(); } return own ? own(s, cp) : null; } } };
};

// A fresh report of cc-router's agent that says the hub could not be reached for SLUG.
function hubUnreachable(w) {
  const at = new Date(w.now).toISOString();
  const report = { ...JSON.parse(readText(path.join(ENGINE, 'examples', 'github-token-report.json'))), writtenAt: at, repos: { [SLUG]: { state: 'hub-unreachable', since: at, at } } };
  fs.mkdirSync(paths.tokensDir(w.dir), { recursive: true });
  fs.writeFileSync(paths.reportFile(w.dir), JSON.stringify(report), { mode: 0o600 });
}

// Each step: `arrange(w)` takes the item to the step, `expire(w)` makes the token run out at it and gives the run's
// overrides, `own` is the one worker or test run the step itself starts (the worker ends; the next GitHub call faults).
const CASES = {
  'schedule.admit': { arrange: (w) => to(w, null), expire: (w) => { w.expireToken(); return {}; } },
  'schedule.claim': {
    arrange: (w) => to(w, null),
    expire: (w) => ({ deps: { claimIssue: (o) => { w.expireToken(); return claim.claimIssue(o); } } }),
  },
  'schedule.workspace': { arrange: (w) => to(w, 'workspace'), expire: atGate('workspace') },
  'build.implement': {
    own: true,
    arrange: async (w) => { await to(w, 'implement'); w.queue.length = 0; },
    expire: (w) => { w.queue.push({ ...edit(), act: (o) => { edit().act(o); w.expireToken(); } }); return {}; },
  },
  'build.commit': { arrange: (w) => to(w, 'checks'), expire: atGate('checks') },
  'test.affected': {
    own: true,
    arrange: (w) => to(w, 'test'),
    expire: (w) => { w.testQueue.push({ act: () => w.expireToken() }); return {}; },
  },
  'review.read': {
    own: true,
    arrange: (w) => to(w, 'review'),
    expire: (w) => { w.reviewQueue.push({ act: () => w.expireToken() }); return {}; },
  },
  'merge.open': { arrange: (w) => to(w, 'open'), expire: atGate('open') },
  'merge.ci': { agent: 'hub-unreachable', arrange: async (w) => { await to(w, 'ci'); hubUnreachable(w); }, expire: atGate('ci') },
  'merge.facts': { arrange: (w) => to(w, 'facts'), expire: atGate('facts') },
  'merge.land': { arrange: (w) => to(w, 'land'), expire: atGate('land') },
  'merge.clean-up': { arrange: (w) => to(w, 'clean-up'), expire: atGate('clean-up') },
  'accept.ask': { arrange: (w) => to(w, 'accept'), expire: atGate('accept') },
};

const everyStep = (cases) => assert.deepStrictEqual(Object.keys(cases).sort(), [...shapes.routeSteps(shapes.loadProcess(), 'small').keys()].sort()); // the engine runs the small route; the medium route's own steps get cases when it runs them

const counts = (w) => {
  const cp = fs.lstatSync(path.join(w.itemDir, 'checkpoint.json'), { throwIfNoEntry: false }) ? w.cp() : null; // none before the claim
  return { events: w.events().length, ends: cp ? cp.ends.length : 0, last: cp ? cp.last : null, runs: w.launchCount + w.reviewLaunches.length + w.testRuns.length };
};

// One credential setup wait since `before`, and nothing a try, a trip or a launch would leave; `workerSteps` (the step is
// a worker's or Test's) allows that one run and its end.
function assertCredentialWait(w, before, { agent, workerSteps }) {
  const added = w.events().slice(before.events);
  const waits = added.filter((e) => e.kind === 'waiting');
  assert.strictEqual(waits.length, 1, JSON.stringify(added));
  assert.deepStrictEqual([waits[0].reason, waits[0].cause, waits[0].agent], ['setup', 'credential', agent], JSON.stringify(waits[0]));
  assert.deepStrictEqual(added.filter((e) => e.kind === 'sent-back'), []);
  const own = workerSteps ? 1 : 0;
  const now = counts(w);
  assert.ok(now.ends - before.ends <= own, `ends grew from ${before.ends} to ${now.ends}`);
  assert.ok(now.runs - before.runs <= own, `workers and test runs grew from ${before.runs} to ${now.runs}`);
  // Merge and Accept count a try in last.try, not in ends: a step that is no worker's nor Test's leaves `last` as it was
  if (!workerSteps) assert.deepStrictEqual(now.last, before.last, 'no try: last is unchanged');
}

// The step passed once, in the run after the fault and the one before it together.
function assertPassedOnce(w, key) {
  const [station, step] = key.split('.');
  const kind = station === 'schedule' && step !== 'workspace' ? 'planned' : station === 'accept' ? 'held' : 'finished';
  const at = (e) => e.kind === kind && (kind === 'planned' || (e.station === station && e.step === step));
  assert.strictEqual(w.events().filter(at).length, 1, `${kind} at ${key}: ${JSON.stringify(w.events().map((e) => `${e.kind}:${e.station}.${e.step}`))}`);
}

test('AC8.2: every step of process.json has a credential-fault case', () => {
  everyStep(CASES);
});

test('AC8.2 control: a step missing from the cases fails the same assertion', () => {
  const { 'merge.land': gone, ...fewer } = CASES;
  assert.ok(gone);
  assert.throws(() => everyStep(fewer), assert.AssertionError);
});

for (const [key, c] of Object.entries(CASES)) {
  test(`AC8.1: a token that runs out at ${key} is one credential setup wait, no try, no sent-back, no worker`, async (t) => {
    const w = hubWorld(t);
    await c.arrange(w);
    const before = counts(w);
    const r = await go(w, c.expire(w));
    assert.deepStrictEqual([r.end, r.reason, r.cause], ['waiting', 'setup', 'credential'], JSON.stringify(r));
    assertCredentialWait(w, before, { agent: c.agent || 'silent', workerSteps: c.own === true });

    w.writeToken({ token: SECOND_TOKEN, expiresAt: new Date(w.now + 60 * 60 * 1000).toISOString() });
    const again = await go(w);
    assert.strictEqual(again.end, 'merged', JSON.stringify(again));
    assertPassedOnce(w, key);
    assert.deepStrictEqual([w.launchCount, w.reviewLaunches.length, w.testRuns.length], [1, 1, 1], 'no second worker or test run');
    assert.deepStrictEqual(w.events().filter((e) => e.kind === 'sent-back'), []);
  });
}

// ---- a station's own catch, reached by a later call of the step ----
// The integration 403 is per endpoint (AC16): a token that lacks a permission is used until GitHub refuses that one call, so
// an earlier call of the step succeeds and a later one, inside a station's try, throws NoCredentialError. Each case throws it
// from the call inside that try and asserts the credential wait, not the station's own fallback.

const refusal = (w) => new claim.NoCredentialError(null, { text: `GitHub refused a call the six permissions do not cover (403) for ${SLUG}`, agent: 'ok', failedExpiresAt: new Date(w.now + 60 * 60 * 1000).toISOString() });
// the world's client with `api` refusing the calls `refuses(args)` names
const refusingApi = (w, refuses) => ({ ...w.github, api: (args, call) => { if (refuses(args)) throw refusal(w); return w.github.api(args, call); } });
const isClaimRead = (args) => !args.includes('--method') && args.some((a) => /\/contents\/claims\//.test(a));
const isClaimWrite = (args) => args.includes('--method') && args.some((a) => /\/contents\/claims\//.test(a));
// a grant taken off before a Merge step: the step ends the item without a merge (end.js)
const grantRemoved = (w) => { const i = w.issues.get(7); i.labels = i.labels.filter((l) => l !== LABELS.AUTO_BUILD); };

async function assertDirect(w, github) {
  const before = counts(w);
  const r = await go(w, { ctx: { github } });
  assert.deepStrictEqual([r.end, r.reason, r.cause], ['waiting', 'setup', 'credential'], JSON.stringify(r));
  assertCredentialWait(w, before, { agent: 'ok', workerSteps: false });
}

test('admit: a refused policy read is the credential wait, not "the policy file is not usable"', async (t) => {
  const w = hubWorld(t);
  await to(w, null);
  await assertDirect(w, { ...w.github, fileAtMain: (slug, p) => { if (p === POLICY_PATH) throw refusal(w); return w.github.fileAtMain(slug, p); } });
});

test('a changed process version: a refused policy read is the credential wait, not "the policy file could not be used", and no worker starts', async (t) => {
  const w = hubWorld(t);
  await to(w, 'implement');
  // an item admitted under another process version: Build resolves the tiers again from the policy on main first
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...w.cp(), process: 'an-earlier-version' }));
  await assertDirect(w, { ...w.github, fileAtMain: (slug, p) => { if (p === POLICY_PATH) throw refusal(w); return w.github.fileAtMain(slug, p); } });
  assert.strictEqual(w.launchCount, 0);
});

test('facts: a refused read of the labeler\'s permission is the credential wait, not a failed grant', async (t) => {
  const w = hubWorld(t);
  await to(w, 'facts');
  await assertDirect(w, refusingApi(w, (args) => args.some((a) => /\/collaborators\/[^/]+\/permission$/.test(a))));
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'held'), []);
});

test('facts: a refused read of main\'s head is the credential wait, not a sha left out of the card row', async (t) => {
  const w = hubWorld(t);
  await to(w, 'facts');
  const mainHead = (args) => !args.includes('--method') && args.some((a) => /\/git\/ref\/heads\/trunk$/.test(a));
  let asked = false;
  // mutation: merge.js's bare catch around branchHead -> the facts go on and the item merges
  await assertDirect(w, refusingApi(w, (args) => { if (mainHead(args)) asked = true; return mainHead(args); }));
  assert.strictEqual(asked, true, 'main\'s head was read');
});

test('releaseClaim: a refused label removal at clean-up is the credential wait, not a claim that stays', async (t) => {
  const w = hubWorld(t);
  await to(w, 'clean-up');
  await assertDirect(w, refusingApi(w, (args) => args.includes('DELETE') && args.some((a) => /\/issues\/7\/labels\//.test(a))));
});

test('end: a refused read of the claim\'s run id (ownRunId) is the credential wait, not a claim left held', async (t) => {
  const w = hubWorld(t);
  await to(w, 'ci');
  grantRemoved(w);
  await assertDirect(w, refusingApi(w, isClaimRead));
});

test('end: a refused read of the claim after a failed release is the credential wait, not a claim left held', async (t) => {
  const w = hubWorld(t);
  await to(w, 'ci');
  grantRemoved(w);
  let wrote = false;
  const github = {
    ...w.github,
    api: (args, call) => {
      if (isClaimWrite(args)) { wrote = true; return { stdout: null, failure: 'http', status: 502, error: 'HTTP 502' }; }
      if (wrote && isClaimRead(args)) throw refusal(w);
      return w.github.api(args, call);
    },
  };
  await assertDirect(w, github);
  assert.strictEqual(wrote, true, 'the release was tried and failed first');
});

test('endUnheld: a refused label read of an own-claimed item with no checkpoint is the credential wait, not the refusal kept', async (t) => {
  const w = hubWorld(t);
  await to(w, 'workspace'); // admitted and claimed by this machine's engine
  fs.rmSync(w.itemDir, { recursive: true, force: true }); // no checkpoint here: naming it is asking
  const i = w.issues.get(7);
  i.labels = i.labels.filter((l) => !l.startsWith('size:')); // refused not-small, so the grant is read from the issue's label events
  const labelRead = (args) => args.some((a) => /\/issues\/7\/events$/.test(a)); // pulls.issueEvents, which admin-labels.buildGrant reads
  let asked = false;
  await assertDirect(w, refusingApi(w, (args) => { if (labelRead(args)) asked = true; return labelRead(args); }));
  assert.strictEqual(asked, true, 'the label events were read');
  assert.deepStrictEqual(w.events().filter((e) => e.kind === 'refused'), []);
});

test('proposeFileChange: a refused re-read of a branch that already exists is NoCredentialError, not the 422 refusal', () => {
  const pulls = require(path.join(LIB, 'engine', 'pulls'));
  let reads = 0;
  const github = {
    api: (args, call) => {
      const p = args.find((a) => a.startsWith('repos/'));
      if (/\/pulls\?state=open/.test(p)) return { stdout: '[]', failure: null, status: null };
      if (/\/git\/ref\/heads\//.test(p) && ++reads === 2) throw new claim.NoCredentialError(null, { text: 'GitHub refused the token for acme/widgets at 12:00 (401).' });
      if (/\/git\/ref\/heads\//.test(p)) return { stdout: JSON.stringify({ object: { sha: 'a'.repeat(40) } }), failure: null, status: null };
      if (/\/git\/refs$/.test(p)) return { stdout: null, failure: 'http', status: 422, error: 'HTTP 422 Reference already exists' };
      throw new Error(`unexpected ${args.join(' ')}`);
    },
  };
  const err = (() => { try { pulls.proposeFileChange(github, SLUG, { base: 'trunk', branch: 'engine/keep', path: 'a.md', edit: (x) => `${x}!`, message: 'm', title: 't', body: 'b' }); } catch (e) { return e; } return null; })();
  assert.strictEqual(reads, 2, 'the branch was read again after the 422');
  assert.strictEqual(err && err.name, 'NoCredentialError', String(err && err.message));
});

test('the world\'s CLI deps make clients as realDeps does: one per repository asked, with its slug and folder, refusing another', (t) => {
  for (const hub of [false, true]) {
    const w = world(t, { hub });
    const { deps } = require('./engine-world').cliDeps(w);
    const own = deps.createGithub({ host: HOST, slug: SLUG, dir: w.dir });
    const other = deps.createGithub({ host: HOST, slug: 'acme/gadgets', dir: w.dir });
    assert.deepStrictEqual([own.slug, other.slug, deps.createGithub({ host: HOST, dir: w.dir }).slug], [SLUG, 'acme/gadgets', null], `hub ${hub}`);
    for (const g of [own, other]) {
      const err = (() => { try { g.issue(g === own ? 'acme/gadgets' : SLUG, 1); } catch (e) { return e; } return null; })();
      assert.strictEqual(err && err.name, 'GithubError', `hub ${hub}: ${err && err.message}`);
    }
  }
});

// ---- a blocker in another repository (#6457 final review, critical 1) ----
// admit reads a `Blocked by acme/gadgets#9` blocker's state through a client for acme/gadgets: on the keychain path with the
// one keychain token (read once per process), on the hub path with acme/gadgets's own token file. A blocker that cannot be
// read blocks; it is never this item's credential wait nor a fault.

const OTHER = 'acme/gadgets';
const blockedBy = (w) => { w.issues.set(7, { ...w.issues.get(7), body: `Blocked by ${OTHER}#9\n\n### Key Files\n\n- \`src/a.js\`\n` }); };
const admitted = (w) => go(w, { deps: { beforeStep: () => ({ end: 'arranged' }) } });
const securityReads = (w) => w.calls.filter((c) => c.file === '/usr/bin/security').length;
const otherToken = (w, token) => {
  const file = paths.tokenFile(w.dir, HOST, OTHER);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(readText(paths.tokenFile(w.dir, HOST, SLUG))), repo: OTHER, token }), { mode: 0o600 });
  fs.chmodSync(file, 0o600); // root-safe: sets the token file's mode past the umask, not a denial simulation
};

test('keychain path: a closed blocker in another repository admits, an open one refuses as blocked; one gh read, one keychain read', async (t) => {
  for (const [state, end] of [['CLOSED', 'arranged'], ['OPEN', 'refused']]) {
    const w = world(t, { labelsTrack: true, untilMerge: false, ghCap: 2000, foreign: { [`${OTHER}#9`]: state } });
    w.queue.push(edit());
    blockedBy(w);
    const r = await admitted(w);
    assert.strictEqual(r.end, end, JSON.stringify(r));
    if (end === 'refused') {
      assert.strictEqual(r.reason, 'blocked');
      assert.match(r.text, /acme\/gadgets#9/);
    }
    assert.deepStrictEqual(w.foreignReads, [{ ref: `${OTHER}#9`, token: TOKEN }], state);
    assert.strictEqual(securityReads(w), 1, state);
    assert.deepStrictEqual(w.events().filter((e) => e.kind === 'waiting'), [], state);
  }
});

test('hub path: a blocker in another repository is read with that repository\'s token; with no token there it blocks as unreadable and this item does not wait', async (t) => {
  const w = world(t, { hub: true, labelsTrack: true, untilMerge: false, ghCap: 2000, foreign: { [`${OTHER}#9`]: 'CLOSED' } });
  w.queue.push(edit());
  blockedBy(w);
  otherToken(w, SECOND_TOKEN);
  const r = await admitted(w);
  assert.strictEqual(r.end, 'arranged', JSON.stringify(r));
  assert.deepStrictEqual(w.foreignReads, [{ ref: `${OTHER}#9`, token: SECOND_TOKEN }]);

  const n = hubWorld(t);
  n.foreign = { [`${OTHER}#9`]: 'CLOSED' };
  n.queue.push(edit());
  blockedBy(n);
  const refused = await admitted(n);
  assert.deepStrictEqual([refused.end, refused.reason], ['refused', 'blocked'], JSON.stringify(refused));
  assert.match(refused.text, /acme\/gadgets#9 \(state unreadable\)/);
  assert.strictEqual(n.foreignReads, undefined, 'no gh call without the other repository\'s token');
  assert.deepStrictEqual(n.events().filter((e) => e.kind === 'waiting'), []);
  for (const x of [w, n]) assert.strictEqual(securityReads(x), 0);
});
