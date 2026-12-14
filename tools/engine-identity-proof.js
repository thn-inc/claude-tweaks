#!/usr/bin/env node
'use strict';
// tools/engine-identity-proof.js: shows, by making them, that every call the engine's GitHub client makes is answered with the
// six permissions the hub's token carries, and that the engine takes its own acts for its own in each spelling GitHub gives (#6459).
// Run it after a change to the call table (claim.js's CALL_PERMISSIONS), to a module that makes a call, or to the hub's six:
//
//   node tools/engine-identity-proof.js {owner/name} [--person {login}]
//
// It writes to GitHub for real, so it starts only in a repository that says it is a scratch one: the default branch holds
// `.engine-scratch`, the repository is on repositories.json, the hub is the chosen identity with a token file for it, and the
// project card is absent or says `engine: off` (an engine that is on would take the proof's issue). Every check is a read. A
// refusal prints one line, `identity proof: cannot start: {reason}`, and exits 2 with nothing written.
//
// What it makes, in order (GROUPS): an issue of its own, a label, a comment, a claim and its release, a clone, two pushed
// branches (`engine-identity-proof/{stamp}-red`, with the fail file the scratch workflow fails on, and `-green`) with a pull request
// each, the scratch workflow's run and job and the failing job's output, the permission of the engine's own account and of a
// person, the rules of the default branch, and a squash merge whose pull request closes the proof's issue; the last group makes
// every other call of the table. The `engine-settings` label the proof creates stays on the repository (creation is
// idempotent and no call deletes a label). Each group prints `{ok}/{made} ok`, or the call that failed and what GitHub
// said it needs.
// The calls are observed through the client's `onCall`, so a call of the table the proof did not make is a failure of the proof.
// The scratch repository carries one workflow, `.github/workflows/engine-scratch.yml`: a job `scratch` that fails when the file
// `engine-scratch-fail` exists, so the red branch's run gives the failing job whose output the proof reads.
//
// Cleanup runs in `finally`, whatever failed: its open pull requests are closed, its branches deleted, its labels removed, its claim
// released and its issues closed, and a `claims-registry` branch the proof's claim made is deleted (one the repository already had
// stays, with the released claim file on it). The lasting changes are the squash merge of `engine-identity-proof/{stamp}.txt`, the
// closed issues and pull requests, and that released claim file on a pre-existing `claims-registry`. A cleanup
// step that fails is printed and makes the exit 1. Nothing printed holds a token: every text from a tool goes through the
// client's own scrub first.
//
// Exit codes: 0 green; 1 a call failed (or a cleanup step); 2 could not start; 130 a second SIGINT or SIGTERM, which skips
// cleanup (the first one stops the proof and cleans up). Seam: run(argv, deps).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const claim = require('../plugin/bin/lib/engine/claim');
const identity = require('../plugin/bin/lib/engine/identity');
const paths = require('../plugin/bin/lib/engine/paths');
const shapes = require('../plugin/bin/lib/engine/shapes');
const pulls = require('../plugin/bin/lib/engine/pulls');
const routeReads = require('../plugin/bin/lib/engine/report-route');
const issues = require('../plugin/bin/lib/engine/issues');
const order = require('../plugin/bin/lib/engine/order');
const { grantStates } = require('../plugin/bin/lib/engine/admin-labels');
const workspace = require('../plugin/bin/lib/engine/workspace');
const { collapse } = require('../plugin/bin/lib/engine/files');
const { claimsBranchExists } = require('../plugin/bin/lib/issues/claim-store');
const { CLAIMS_BRANCH } = require('../plugin/bin/lib/issues/claims');
const { run: execRun } = require('../plugin/bin/lib/engine-exec/exec');
const { engineDir: engineDirOf } = require('../plugin/bin/lib/engine/lock');
const { pathScrubber } = require('../plugin/bin/lib/engine/item-state');

const SCRATCH_MARKER = '.engine-scratch';
const SCRATCH_WORKFLOW = 'engine-scratch.yml';
const SCRATCH_JOB = 'scratch';
const SCRATCH_FAIL_FILE = 'engine-scratch-fail';
const CARD_PATH = '.claude-tweaks/project-card.yml';
const BRANCH_PREFIX = 'engine-identity-proof/';
const LABEL = 'engine-identity-proof';
const MACHINE = 'engine-identity-proof';
const POLL_MS = 15000;
const CI_TIMEOUT_MS = 15 * 60 * 1000;
const CLOSE_POLLS = 5;
const CLOSE_POLL_MS = 2000;
const PAD = 44;
const USAGE = 'usage: node tools/engine-identity-proof.js {owner/name} [--person {login}]';
const HUB_HOST = 'github.com';
const STATE_QUERY = 'query($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ issue(number:$number){ state } } }';
const OWN_ACTS = 'the engine knows its own acts';
const PLAN_NOTE = 'the plan allows no rulesets on this repository';
const ownLine = (rest) => `  ${OWN_ACTS}            ${rest}`; // the storyboard's own line: its words start at a fixed column

const enc = encodeURIComponent;
// The user's home directory as `~` (engine-output-path-scrubbing: a maintainer tool scrubs at its own edge). Built per use, so
// a home that changes between runs of a test is read again.
const scrubHome = (text) => pathScrubber(null, { engineFolder: false })(text);
const failedOf = (r) => r.failure !== null || r.status !== null;

// ---- the start checks ----

// Whether the proof may write: -> { ok: true, login, expiresAt } | { ok: false, reason }. Every check is a read.
// deps: { dir, host, slug, now, github } (github: a client for the slug, made with the engine's folder).
function startCheck(deps) {
  const { dir, host, slug, github } = deps;
  const refuse = (reason) => ({ ok: false, reason: collapse(reason, 240) });
  const id = identity.read(dir); // never throws: an unreadable or invalid file comes back as `invalid`
  if (id.source !== 'hub') return refuse('the hub is not the chosen identity on this machine (engine identity hub chooses it)');
  if (id.invalid) return refuse(`github-identity.json does not validate (${id.invalid})`);
  let listed;
  try { listed = paths.readRepositories(dir); } catch (err) { return refuse(`repositories.json cannot be read (${err.message})`); }
  if (!listed.includes(slug)) return refuse(`${slug} is not on repositories.json`);
  let token;
  try { token = identity.tokenFor(dir, { host, slug, now: deps.now() }); } catch (err) { return refuse(`the token file cannot be read (${err.message})`); }
  if (token.none) return refuse(token.none.text);
  let marker;
  try { marker = github.fileAtMain(slug, SCRATCH_MARKER); } catch (err) { return refuse(`${SCRATCH_MARKER} cannot be read on the default branch (${github.scrub(err.message)})`); }
  if (marker === null) return refuse(`the default branch of ${slug} has no ${SCRATCH_MARKER}: it is not marked as a scratch repository`);
  let card;
  try { card = github.fileAtMain(slug, CARD_PATH); } catch (err) { return refuse(`the project card cannot be read (${github.scrub(err.message)})`); }
  if (card !== null) {
    let engine;
    try { engine = shapes.parseProjectCard(card.text).engine; } catch (err) { return refuse(`the project card does not parse (${err.message})`); }
    if (engine !== 'off') return refuse(`the project card of ${slug} does not say engine: off, and an engine that is on would take the proof's issue`);
  }
  return { ok: true, login: token.login, expiresAt: token.expiresAt };
}

// ---- the proof's steps ----

class Stop extends Error {} // a group ends at its first failed step
class Skip extends Error {} // a group that needs what an earlier failure did not make
class Interrupted extends Error {} // SIGINT or SIGTERM (deps.signal.interrupted): the proof stops and cleans up

// What a refusal says: the table's defect line when GitHub refused a call the six do not cover.
function refusalText(err) {
  if (err && err.name === 'NoCredentialError' && typeof err.call === 'string') {
    return err.needs ? `403. GitHub says the call needs ${err.needs}, which is not one of the six.` : '403. GitHub refused it and did not say which permission it needs.';
  }
  return null;
}

const gotOrThrow = (what, r) => {
  if (!r.ok) throw new claim.GithubError(what, r.detail);
  return r;
};

function newCtx(deps, github, slug, dir) {
  const stamp = `${deps.now().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${crypto.randomBytes(2).toString('hex')}`;
  const c = {
    deps, github, slug, dir, owner: slug.split('/')[0], stamp, person: deps.person || slug.split('/')[0],
    made: { pulls: [], branches: [], labels: [], issues: [], claim: null },
    v: {}, failures: [], group: null, seen: new Set(),
  };
  c.fail = (call, err) => {
    const text = refusalText(err) || collapse(github.scrub(err && err.message), 200);
    const name = err && typeof err.call === 'string' ? err.call : call;
    c.failures.push(name);
    return { call: name, text };
  };
  // One step of a group: counted, and a failure ends the group. `answered`: a 404 is GitHub's answer, not a refusal, and counts ok.
  // `answered404`: a 404 is likewise an answer, but proves nothing, so it is counted apart (never ok) and printed as such; a string
  // is the reason printed beside it.
  // `answeredPlan` (#6619): the plan's refusal of the rules reads on a private repository is counted apart the same way.
  c.step = async (call, fn, { answered = false, answered404 = null, answeredPlan = null } = {}) => {
    const g = c.group;
    g.made++;
    try {
      const value = await fn();
      g.ok++;
      return value;
    } catch (err) {
      if (err instanceof Interrupted) throw err;
      if (answered && err && err.name === 'GithubError' && err.status === 404) { g.ok++; return null; }
      if (answered404 !== null && err && err.name === 'GithubError' && err.status === 404) {
        g.n404++;
        if (typeof answered404 === 'string') g.notes.push(answered404);
        return null;
      }
      if (answeredPlan !== null) {
        let allowed = false;
        // a failed visibility read is the step's failure, reported under its own call name rather than the rules read's 403
        try { allowed = pulls.planAllowsNoRules(c.github, c.slug, err); } catch (readErr) { err = readErr; call = 'read the repository'; }
        if (allowed) {
          g.nPlan++;
          if (!g.notes.includes(answeredPlan)) g.notes.push(answeredPlan);
          return null;
        }
      }
      g.failure = c.fail(call, err);
      throw new Stop();
    }
  };
  c.need = (what, value) => {
    if (value === undefined || value === null) throw new Skip(what);
    return value;
  };
  return c;
}

const stepLine = (title, rest) => `  ${title.length >= PAD ? `${title}  ` : title.padEnd(PAD)}${rest}`;
// The counts of a group that did not fail: `ok/made ok`, then the answers that proved nothing, then their notes.
function groupCounts(g) {
  let text = `${g.ok}/${g.made} ok`;
  if (g.n404) text += `, ${g.n404} answered 404`;
  if (g.nPlan) text += `, ${g.nPlan} answered 403`;
  if ((g.n404 || g.nPlan) && g.notes.length) text += ` (${g.notes.join('; ')})`;
  return text;
}

// A git call of the clone with no remote, and one that reaches it (its pick of the token, and the client told how it went).
function localGit(c, workDir, args) {
  const { exec } = c.deps;
  const identityArgs = ['-c', `user.name=${workspace.ENGINE_IDENTITY.name}`, '-c', `user.email=${workspace.ENGINE_IDENTITY.email}`, '-c', 'commit.gpgsign=false'];
  // workspace.js's own hardening (empty global and system config, an empty hooks folder, no ask-pass): the maintainer's global
  // config and hooks never touch the proof's git calls
  const { env, argv } = workspace.hardenedGit({ github: c.github, cwd: workDir, hooksDir: path.join(c.root, 'empty-hooks'), args: [...identityArgs, ...args], remote: false });
  const r = exec('git', argv, { cwd: workDir, env });
  if (r.code !== 0 || r.error) throw new claim.GithubError(`git ${args[0]}`, collapse(c.github.scrub(r.stderr || r.error || `exit ${r.code}`), 160));
  return r.stdout;
}

function pushBranch(c, workDir, branch, files) {
  localGit(c, workDir, ['checkout', '--quiet', '-b', branch, workspace.BASE_REF]);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(workDir, name)), { recursive: true });
    fs.writeFileSync(path.join(workDir, name), text);
    localGit(c, workDir, ['add', '--', name]);
  }
  localGit(c, workDir, ['commit', '--quiet', '-m', `Engine identity proof ${c.stamp}`]);
  c.made.branches.push(branch);
  const { base, env, argv } = workspace.hardenedGit({ github: c.github, cwd: workDir, hooksDir: path.join(c.root, 'empty-hooks'), args: ['push', '--end-of-options', 'origin', `HEAD:refs/heads/${branch}`], remote: true, call: 'git push' });
  const r = c.deps.exec('git', argv, { cwd: workDir, env });
  c.github.checkGit(r, base);
  if (r.code !== 0 || r.error) throw new claim.GithubError(`push of ${branch}`, collapse(c.github.scrub(r.stderr || r.error || `exit ${r.code}`), 160));
}

const issueBody = (c) => `Filed by tools/engine-identity-proof.js (${c.stamp}). It is closed when the proof ends.\n\nengine-identity-proof ${c.stamp}`;

// Files one issue of the proof's and records it for cleanup -> its number.
function fileProofIssue(c, title) {
  const out = pulls.must(c.github, 'a new issue', ['--method', 'POST', `repos/${c.slug}/issues`, '-f', `title=${title}`, '-f', `body=${issueBody(c)}`], 'file an issue');
  const n = pulls.json('a new issue', out).number;
  if (!Number.isInteger(n)) throw new claim.GithubError('a new issue', 'GitHub answered without a number');
  c.made.issues.push(n);
  return n;
}

function closeProofIssue(github, slug, number) {
  return pulls.must(github, `closing #${number}`, ['--method', 'PATCH', `repos/${slug}/issues/${number}`, '-f', 'state=closed', '-f', 'state_reason=not_planned'], 'close an issue');
}

// Releases the proof's claim on issue `number`; throws when the release did not fully succeed.
function releaseProofClaim(c, number, runId, what) {
  const r = claim.releaseClaim({ github: c.github, slug: c.slug, number, runId, reason: 'the identity proof ended', now: c.deps.now(), host: MACHINE, machine: MACHINE });
  if (!r.ok) throw new claim.GithubError(what, r.detail);
  if (r.labelFailed) throw new claim.GithubError(what, r.labelFailed);
}

// ---- the groups ----

const GROUPS = [
  {
    title: 'read the card, an issue and its history',
    async run(c) {
      const { github, slug } = c;
      c.v.base = await c.step('read the repository', () => github.defaultBranch(slug));
      c.v.issue = await c.step('file an issue', () => fileProofIssue(c, `Engine identity proof ${c.stamp}`));
      await c.step('read a file on a branch', () => github.fileAtMain(slug, CARD_PATH));
      await c.step('read an issue', () => {
        const i = github.issue(slug, c.v.issue);
        if (i.number !== c.v.issue) throw new claim.GithubError('the issue', `GitHub read #${i.number}, not #${c.v.issue}`);
        return i;
      });
      await c.step('read the state of an issue', () => {
        const [owner, name] = slug.split('/');
        const r = github.for(slug).api(['graphql', '-f', `query=${STATE_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${c.v.issue}`], 'read the state of an issue');
        if (failedOf(r)) throw new claim.GithubError('the state of the issue', r.error || r.failure || `HTTP ${r.status}`);
        return r;
      });
      await c.step('read the history of an issue', () => pulls.issueEvents(github, slug, c.v.issue));
    },
  },
  {
    title: 'label, comment and ask a question',
    async run(c) {
      const { github, slug } = c;
      const n = c.need('the proof\'s issue', c.v.issue);
      await c.step('add a label', () => {
        c.made.labels.push({ number: n, label: LABEL });
        return gotOrThrow('label', pulls.addLabel(github, slug, n, LABEL));
      });
      c.v.comment = await c.step('comment on an issue', () => {
        const r = gotOrThrow('comment', pulls.postComment(github, slug, n, `Engine identity proof ${c.stamp}: can the engine read this comment back?`));
        return r.id;
      });
      await c.step('read the comments of an issue', () => {
        const list = pulls.comments(github, slug, n);
        if (c.v.comment !== null && !list.some((x) => x.id === c.v.comment)) throw new claim.GithubError('comments', 'the comment just posted was not read back');
        return list;
      });
      await c.step('edit a comment', () => gotOrThrow('comment', pulls.editComment(github, slug, c.need('the proof\'s comment', c.v.comment), `Engine identity proof ${c.stamp}: can the engine edit its own comment?`)));
      // The repository's `engine-settings` label is left in place: no call deletes a label, and creating it twice is the proof (the second answer is GitHub's 422 `already_exists`).
      for (let k = 0; k < 2; k++) await c.step('create a label', () => gotOrThrow('label', issues.createLabel(github, slug, 'engine-settings')));
      await c.step('edit the body of an issue', () => gotOrThrow('body', issues.editIssueBody(github, slug, n, `${issueBody(c)}\nEdited by the proof.`)));
      await c.step('read the labels of an issue', () => {
        if (!issues.issueLabels(github, slug, n).includes(LABEL)) throw new claim.GithubError('labels', `${LABEL} was not read back`);
      });
    },
  },
  {
    title: 'write and release a claim',
    async run(c) {
      const { github, slug } = c;
      const n = c.need('the proof\'s issue', c.v.issue);
      await c.step('read the claims branch', () => {
        const exists = claimsBranchExists(claim.claimStoreApi(github), slug);
        if (exists === null) throw new claim.GithubError('the claims branch', 'GitHub could not say whether it exists');
        c.v.claimsExisted = exists; // cleanup deletes the branch only when the proof's own claim made it
      });
      const runId = claim.mintRunId(n, c.deps.now());
      await c.step('write the claim', () => {
        c.made.claim = { number: n, runId };
        const r = claim.claimIssue({ github, slug, number: n, runId, now: c.deps.now(), host: MACHINE, machine: MACHINE });
        if (!r.ok) throw new claim.GithubError('the claim', r.detail);
        if (r.labelFailed) throw new claim.GithubError('the claim', r.labelFailed);
      });
      await c.step('release the claim', () => {
        releaseProofClaim(c, n, runId, 'the release');
        c.made.claim = null;
      });
    },
  },
  {
    title: 'clone, push a branch and open a pull request',
    async run(c) {
      const { github, slug, deps } = c;
      const n = c.need('the proof\'s issue', c.v.issue);
      const base = c.need('the default branch', c.v.base);
      const red = `${BRANCH_PREFIX}${c.stamp}-red`;
      const clone = await c.step('git clone', () => {
        c.made.branches.push(workspace.branchName(n, 1)); // never pushed unless a later call does it; cleanup tries it
        return workspace.create({ exec: deps.exec, github, slug, itemDir: path.join(c.root, 'items', `proof-${n}`), number: n, run: 1, baseRef: base });
      });
      c.v.workDir = clone.workDir;
      await c.step('git ls-remote', () => {
        // HEAD's own tree is what makes commitAndPush find nothing to commit and skip it, so it reaches `git ls-remote`
        // (workspace.js): the tree argument must stay HEAD's
        const r = workspace.commitAndPush({ exec: deps.exec, github, workDir: clone.workDir, branch: clone.branch, message: 'no change', tree: workspace.headTree({ exec: deps.exec, github, workDir: clone.workDir }) });
        if (r.detail) throw new claim.GithubError('the remote', r.detail);
      });
      await c.step('git fetch', () => {
        const r = workspace.updateFromBase({ exec: deps.exec, github, workDir: clone.workDir, branch: clone.branch, baseRef: base });
        if (r.state !== 'current') throw new claim.GithubError('the base', `the default branch moved during the proof (${r.state})`);
      });
      await c.step('git push', () => pushBranch(c, clone.workDir, red, { [SCRATCH_FAIL_FILE]: `${c.stamp}\n` }));
      c.v.red = await c.step('open a pull request', () => {
        const r = gotOrThrow('pull request', pulls.openPull(github, slug, { branch: red, base, title: `Engine identity proof ${c.stamp} (fails on purpose)`, body: `Closed by the proof. ${c.stamp}` }));
        c.made.pulls.push(r.number);
        return { number: r.number, headSha: r.headSha, branch: red };
      });
      await c.step('find an open pull request', () => {
        const found = pulls.findOpenPull(github, slug, red);
        if (found === null || found.number !== c.v.red.number) throw new claim.GithubError('pull request', 'GitHub did not list the pull request just opened');
      });
    },
  },
  {
    title: 'find its CI run, read a named job and a failing job\'s output',
    async run(c) {
      const { github, slug, deps } = c;
      const red = c.need('the pull request', c.v.red);
      const run = await c.step('find the CI runs of a commit', async () => {
        const start = deps.now().getTime();
        for (;;) {
          const done = pulls.runsFor(github, slug, { workflow: SCRATCH_WORKFLOW, headSha: red.headSha }).find((r) => r.status === 'completed');
          if (done) return done;
          if (deps.now().getTime() - start >= deps.ciTimeoutMs) throw new claim.GithubError(`runs of ${SCRATCH_WORKFLOW}`, `none finished within ${+(deps.ciTimeoutMs / 60000).toFixed(1)} min`);
          if (deps.signal.interrupted) throw new Interrupted();
          await deps.sleep(POLL_MS);
          if (deps.signal.interrupted) throw new Interrupted();
        }
      });
      await c.step('read a pull request', () => pulls.pull(github, slug, red.number));
      const job = await c.step('read the result of a named job', () => {
        const found = pulls.jobsOf(github, slug, run.id).find((j) => j.name === SCRATCH_JOB);
        if (!found) throw new claim.GithubError('the CI run', `it has no job named ${SCRATCH_JOB}`);
        if (found.conclusion !== 'failure') throw new claim.GithubError('the CI run', `the ${SCRATCH_JOB} job ended ${found.conclusion || found.status}, not failure, with ${SCRATCH_FAIL_FILE} on the branch`);
        return found;
      });
      await c.step('read the output of a failing job', () => {
        if (pulls.jobLog(github, slug, job.id, 4000) === '') throw new claim.GithubError('the failing job', 'GitHub gave no output for it');
      });
    },
  },
  {
    title: 'read a commenter\'s permission, for the bot and for a person',
    async run(c) {
      const { github, slug } = c;
      // The bot's reported permission may be admin because the app holds administration, so nothing rests on it and a 404
      // there proves nothing: it is counted apart (`answered404`), not ok. A person's 404 means no collaborator role, which
      // is an answer (`answered`).
      await c.step('read a commenter\'s permission', () => pulls.permissionOf(github, slug, github.login(), { throwOnRefusal: true }), { answered404: 'nothing rests on the bot\'s own role' });
      await c.step('read a commenter\'s permission', () => pulls.permissionOf(github, slug, c.person, { throwOnRefusal: true }), { answered: true });
    },
  },
  {
    title: 'read the rules on the default branch',
    async run(c) {
      const { github, slug } = c;
      const base = c.need('the default branch', c.v.base);
      await c.step('read a branch', () => pulls.branchProtected(github, slug, base));
      const rules = await c.step('read the rules of a branch', () => pulls.branchRules(github, slug, base), { answeredPlan: PLAN_NOTE });
      const set = (rules || []).find((r) => r.rulesetId !== null);
      // with no ruleset on the branch the call is still made, on a stand-in id; its 404 is an answer that proves nothing,
      // and on a private repository whose plan has no rulesets the same read gets the plan's 403, counted apart as well
      await c.step('read a ruleset', () => pulls.rulesetBypass(github, slug, set ? set.rulesetId : 1), set ? {} : { answered404: 'no ruleset on the default branch', answeredPlan: PLAN_NOTE });
    },
  },
  {
    title: 'close a pull request',
    async run(c) {
      const { github, slug } = c;
      const red = c.need('the pull request', c.v.red);
      await c.step('close a pull request', () => gotOrThrow('pull request', pulls.closePull(github, slug, red.number)));
      await c.step('read a pull request', () => {
        if (pulls.pull(github, slug, red.number).state !== 'closed') throw new claim.GithubError('pull request', 'it is still open after the close');
      });
    },
  },
  {
    title: 'squash merge one and close its issue',
    async run(c) {
      const { github, slug, deps } = c;
      const n = c.need('the proof\'s issue', c.v.issue);
      const base = c.need('the default branch', c.v.base);
      const workDir = c.need('the clone', c.v.workDir);
      const green = `${BRANCH_PREFIX}${c.stamp}-green`;
      const file = `${BRANCH_PREFIX}${c.stamp}.txt`;
      await c.step('git push', () => pushBranch(c, workDir, green, { [file]: `engine identity proof ${c.stamp}\n` }));
      const pr = await c.step('open a pull request', () => {
        const r = gotOrThrow('pull request', pulls.openPull(github, slug, { branch: green, base, title: `Engine identity proof ${c.stamp}`, body: `Closes #${n}\n\nAdds one file. ${c.stamp}` }));
        c.made.pulls.push(r.number);
        return { number: r.number, headSha: r.headSha, branch: green };
      });
      c.v.green = pr;
      await c.step('squash merge a pull request', () => gotOrThrow('merge', pulls.squashMerge(github, slug, pr.number, { sha: pr.headSha, title: `Engine identity proof ${c.stamp}` })));
      await c.step('read an issue', async () => {
        for (let i = 0; i < CLOSE_POLLS; i++) {
          if (github.issue(slug, n).state === 'CLOSED') return;
          await deps.sleep(CLOSE_POLL_MS);
        }
        throw new claim.GithubError(`issue #${n}`, 'GitHub did not close it when the pull request merged');
      });
    },
  },
  {
    title: 'the remaining calls of the client',
    async run(c) {
      const { github, slug } = c;
      const n = c.need('the proof\'s issue', c.v.issue);
      const base = c.need('the default branch', c.v.base);
      const red = c.need('the pull request', c.v.red);
      const green = c.need('the merged pull request', c.v.green);
      await c.step('list the repositories a token sees', () => {
        if (!pulls.visibleRepositories(github).includes(slug)) throw new claim.GithubError('the token', `it does not see ${slug}`);
      });
      await c.step('list branches', () => {
        if (!github.listBranches(slug, `${BRANCH_PREFIX}${c.stamp}`).includes(red.branch)) throw new claim.GithubError('branches', `${red.branch} was not listed`);
      });
      await c.step('read a branch head', () => pulls.branchHead(github, slug, base));
      await c.step('list the files of a pull request', () => {
        if (!pulls.pullFiles(github, slug, red.number).some((f) => f.path === SCRATCH_FAIL_FILE)) throw new claim.GithubError('pull request', `${SCRATCH_FAIL_FILE} was not listed`);
      });
      await c.step('list open pull requests', () => pulls.openPulls(github, slug)); // the scratch repository may hold none: the call is the proof
      await c.step('read a file at a commit', () => {
        if (pulls.fileAtCommit(github, slug, SCRATCH_FAIL_FILE, pulls.branchHead(github, slug, red.branch)) === null) throw new claim.GithubError('file at a commit', `${SCRATCH_FAIL_FILE} was not found at the head of ${red.branch}`);
      });
      await c.step('read a commit', () => pulls.commitParent(github, slug, pulls.branchHead(github, slug, base)));
      await c.step('read the diff of a pull request', () => {
        if (pulls.pullDiff(github, slug, red.number, 20000).text === '') throw new claim.GithubError('pull request', 'its diff is empty');
      });
      await c.step('list issues', () => pulls.must(github, 'issues', [`repos/${slug}/issues?state=all&sort=created&direction=desc&per_page=100`], 'list issues'));
      // the report's own reads of the route window (#7029): a file's history on main, the closed issues with their closing pull requests, the sandbox workflow's runs
      await c.step('read the history of a file on main', () => routeReads.fileHistory({ github, slug, path: routeReads.POLICY_PATH }));
      await c.step('search closed issues and their closing pull requests', () => routeReads.closedIssues({ github, slug, since: '2000-01-01' }));
      // the scratch repository carries no engine-test-step.yml, so GitHub answers 404: an answer that proves the read is allowed, counted apart
      await c.step('list the runs of a workflow', () => routeReads.workflowRuns({ github, slug, date: '2000-01-01' }), { answered404: 'no engine-test-step.yml in the scratch repository' });
      await c.step('search issues', () => pulls.must(github, 'issues', [`search/issues?q=${enc(`repo:${slug} in:body "engine-identity-proof ${c.stamp}"`)}`], 'search issues'));
      c.v.issueB = await c.step('file an issue', () => fileProofIssue(c, `Engine identity proof ${c.stamp} (second)`));
      await c.step('close an issue', () => closeProofIssue(github, slug, c.v.issueB));
      await c.step('reopen an issue', () => gotOrThrow('issue', pulls.reopenIssue(github, slug, c.v.issueB)));
      await c.step('close an issue', () => closeProofIssue(github, slug, c.v.issueB));
      await c.step('list open issues', () => issues.listOpenIssues(github, slug, { limit: 1 }));
      // every change on the proof's label is the engine's own: read as such here, so ownActs alone judges the spellings
      const asEngine = Object.create(github);
      asEngine.isEngine = () => true;
      asEngine.engineMatcher = () => () => true; // the grant readers compare through engineMatcher
      c.v.grant = await c.step('read the grant history', () => grantStates({ github: asEngine, slug, numbers: [n], labels: [LABEL] }).get(n).get(LABEL));
      await c.step('find the pull request of a commit', () => pulls.closingPull(github, slug, n));
      await c.step('find the pull requests that close an issue', () => pulls.closingPulls(github, slug, c.v.issue)); // an empty list is an answer
      await c.step('read whether a blocking part is merged', () => {
        if (order.mergedState({ github, ref: { repo: slug, number: n } }) === 'unreadable') throw new claim.GithubError('the proof\'s issue', 'whether it is merged could not be read');
      });
      await c.step('list the parts of an order', () => {
        if (order.listParts({ github, slug, number: n }).missing) throw new claim.GithubError('the proof\'s issue', 'it was not found');
      });
      await c.step('find a merged pull request', () => {
        const list = pulls.json('pull requests', pulls.must(github, 'pull requests', [`repos/${slug}/pulls?state=closed&head=${enc(`${c.owner}:${green.branch}`)}&per_page=100`], 'find a merged pull request'));
        if (!Array.isArray(list) || !list.some((p) => p && typeof p.merged_at === 'string')) throw new claim.GithubError('pull requests', 'the merged pull request was not listed');
      });
      await c.step('list releases', () => pulls.must(github, 'releases', [`repos/${slug}/releases?per_page=100`], 'list releases'));
      await c.step('compare two commits', () => pulls.must(github, 'comparison', [`repos/${slug}/compare/${enc(base)}...${enc(base)}`], 'compare two commits'));
      const edit = `${BRANCH_PREFIX}${c.stamp}-edit`;
      const proposed = await c.step('write a file on a branch', () => {
        c.made.branches.push(edit);
        const r = pulls.proposeFileChange(github, slug, {
          base, branch: edit, path: SCRATCH_MARKER,
          edit: (text) => `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}# engine-identity-proof ${c.stamp}\n`,
          message: `Engine identity proof ${c.stamp}`, title: `Engine identity proof ${c.stamp} (edit)`, body: `Closed by the proof. ${c.stamp}`,
        });
        c.made.pulls.push(r.pr);
        return r;
      });
      await c.step('close a pull request', () => gotOrThrow('pull request', pulls.closePull(github, slug, proposed.pr)));
      await c.step('delete a branch', () => gotOrThrow('branch', pulls.deleteBranch(github, slug, edit)));
    },
  },
];

// ---- the engine knows its own acts ----

// A comment, a close and a label the proof made, read back; each spelling GitHub gave must be taken for the engine.
async function ownActs(c) {
  const { github, slug } = c;
  const say = c.say;
  if (c.v.issue === undefined || c.v.issueB === undefined) return say(ownLine('skipped: the proof\'s issues were not both made'));
  // Each of the four reads names its act; a read that found nothing is a failure, never a skipped act.
  const found = { comment: null, 'labeled event': null, grant: null, close: null };
  const spellings = [];
  const note = (act, login) => {
    if (typeof login !== 'string' || login === '') return;
    found[act] = login;
    if (!spellings.includes(login)) spellings.push(login);
  };
  try {
    for (const x of pulls.comments(github, slug, c.v.issue)) if (x.id === c.v.comment) note('comment', x.login);
    for (const e of pulls.issueEvents(github, slug, c.v.issue)) if (e.event === 'labeled' && e.label === LABEL && e.actor) note('labeled event', e.actor.login);
    // the engine's own change is never counted, so it is the newest change that was not counted
    if (c.v.grant && c.v.grant.notCounted.length) note('grant', c.v.grant.notCounted[c.v.grant.notCounted.length - 1].by);
    const closed = pulls.issueEvents(github, slug, c.v.issueB).filter((e) => e.event === 'closed' && e.actor);
    if (closed.length) note('close', closed[closed.length - 1].actor.login);
  } catch (err) {
    const f = c.fail(OWN_ACTS, err);
    return say(ownLine(`FAILED: ${f.call}: ${f.text}`));
  }
  const missing = Object.keys(found).filter((act) => found[act] === null);
  if (missing.length) {
    const text = missing.map((act) => `GitHub gave no ${act} to read back`).join('; ');
    for (const act of missing) c.failures.push(`GitHub gave no ${act} to read back`);
    return say(ownLine(`FAILED: ${text}`));
  }
  let wrong;
  try { wrong = spellings.filter((s) => !pulls.isEngine(github, slug, s)); } catch (err) { // a token file that ran out mid-run throws here
    const f = c.fail(OWN_ACTS, err);
    return say(ownLine(`FAILED: ${f.call}: ${f.text}`));
  }
  if (wrong.length) {
    const text = `${wrong[0]} is not taken for the engine`;
    c.failures.push(text);
    return say(ownLine(`FAILED: ${text}`));
  }
  return say(ownLine(`a comment, a close and a label it made, in every spelling GitHub gave (${spellings.join(', ')})`));
}

// ---- cleanup ----

async function cleanup(c) {
  const { github, slug } = c;
  const bad = (what, err) => {
    const text = collapse(github.scrub(err && err.message ? err.message : String(err)), 200);
    c.say(`  cleanup: ${what} failed: ${text}`);
    c.failures.push(`cleanup: ${what}`);
  };
  const attempt = (what, fn) => { try { fn(); } catch (err) { bad(what, err); } };
  for (const number of c.made.pulls) {
    attempt(`closing pull request #${number}`, () => {
      if (pulls.pull(github, slug, number).state === 'open') gotOrThrow('pull request', pulls.closePull(github, slug, number));
    });
  }
  const branches = new Set(c.made.branches);
  attempt('listing its branches', () => { for (const b of github.listBranches(slug, `${BRANCH_PREFIX}${c.stamp}`)) branches.add(b); });
  for (const branch of branches) attempt(`deleting branch ${branch}`, () => gotOrThrow('branch', pulls.deleteBranch(github, slug, branch)));
  for (const { number, label } of c.made.labels) attempt(`removing label ${label} from #${number}`, () => gotOrThrow('label', pulls.removeLabel(github, slug, number, label)));
  if (c.made.claim) {
    const { number, runId } = c.made.claim;
    attempt('releasing its claim', () => releaseProofClaim(c, number, runId, 'the claim'));
  }
  if (c.v.claimsExisted === false) {
    attempt(`deleting the ${CLAIMS_BRANCH} branch its claim made`, () => gotOrThrow('branch', pulls.deleteBranch(github, slug, CLAIMS_BRANCH)));
  }
  for (const number of c.made.issues) {
    attempt(`closing issue #${number}`, () => {
      if (github.issue(slug, number).state === 'OPEN') closeProofIssue(github, slug, number);
    });
  }
}

// ---- the run ----

function parseArgs(argv) {
  const out = { slug: null, person: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--person' && i + 1 < argv.length && !argv[i + 1].startsWith('-')) out.person = argv[++i];
    else if (!a.startsWith('-') && out.slug === null) out.slug = a;
    else return null;
  }
  return out;
}

const realDeps = () => ({
  stdout: (s) => process.stdout.write(`${s}\n`),
  stderr: (s) => process.stderr.write(`${s}\n`),
  env: process.env,
  now: () => new Date(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  exec: execRun,
  dir: null, // the engine's folder, resolved as engine.js does (lock.engineDir) when not given
  host: HUB_HOST,
  createGithub: ({ host, slug, dir, onCall }) => claim.createGithub({ host, slug, dir, onCall }),
  workspaceRoot: null,
  ciTimeoutMs: CI_TIMEOUT_MS,
  signal: { interrupted: false }, // set by SIGINT and SIGTERM when run from the command line
});

async function run(argv, given = {}) {
  const deps = { ...realDeps(), ...given };
  const flags = parseArgs(argv);
  if (flags === null || (!flags.help && flags.slug === null)) {
    deps.stderr(USAGE);
    return 2;
  }
  if (flags.help) {
    deps.stdout(USAGE);
    return 0;
  }
  const { slug } = flags;
  try { claim.checkSlug(slug); } catch (err) {
    deps.stderr(`${USAGE}\n${err.message}`);
    return 2;
  }
  let dir = deps.dir;
  if (dir === null || dir === undefined) {
    try { dir = engineDirOf(deps.env); } catch (err) {
      deps.stdout(scrubHome(`identity proof: cannot start: ${collapse(err.message, 240)}`));
      return 2;
    }
  }
  const seen = new Set();
  const github = deps.createGithub({ host: deps.host, slug, dir, onCall: (call) => { seen.add(call); } });
  // every printed line is scrubbed twice at the edge: tokens by the client, the home directory to `~` (an error's message can
  // name the engine's folder, which lies under it)
  const say = (s) => deps.stdout(scrubHome(github.scrub(s)));
  const start = startCheck({ dir, host: deps.host, slug, now: deps.now, github });
  if (!start.ok) {
    say(`identity proof: cannot start: ${start.reason}`);
    return 2;
  }
  const minutes = Math.floor((Date.parse(start.expiresAt) - deps.now().getTime()) / 60000);
  say(`github: ${start.login} · token from the hub · good for ${Number.isFinite(minutes) ? `${minutes} min` : 'an unknown time'}`);
  const c = newCtx({ ...deps, person: flags.person }, github, slug, dir);
  c.say = say;
  c.seen = seen;
  const ownRoot = !deps.workspaceRoot;
  c.root = ownRoot ? fs.mkdtempSync(path.join(os.tmpdir(), 'engine-identity-proof-')) : deps.workspaceRoot;
  try {
    for (const group of GROUPS) {
      c.group = { made: 0, ok: 0, n404: 0, nPlan: 0, notes: [], failure: null };
      let skipped = null;
      if (deps.signal.interrupted) { c.interrupted = true; break; }
      try { await group.run(c); } catch (err) {
        if (err instanceof Interrupted) { c.interrupted = true; break; }
        if (err instanceof Skip) skipped = err.message;
        else if (!(err instanceof Stop)) c.group.failure = c.fail(group.title, err);
      }
      const g = c.group;
      say(stepLine(group.title, g.failure ? `FAILED: ${g.failure.call}: ${g.failure.text}` : skipped ? `skipped: it needs ${skipped}` : groupCounts(g)));
    }
    if (!c.interrupted) await ownActs(c);
    if (!c.interrupted && c.failures.length === 0) {
      const roster = Object.entries(claim.CALL_PERMISSIONS).filter(([, e]) => !e.keychainOnly).map(([name]) => name);
      const missing = roster.filter((name) => !seen.has(name));
      if (missing.length) {
        for (const name of missing) c.failures.push(name);
        say(stepLine('every call of the client', `FAILED: ${missing.join(', ')}: the proof made no such call`));
      } else say(stepLine('every call of the client', `${roster.length}/${roster.length} made`));
    }
  } finally {
    try { await cleanup(c); } finally {
      if (ownRoot) { try { fs.rmSync(c.root, { recursive: true, force: true }); } catch { /* a temp folder */ } }
    }
  }
  if (c.interrupted) {
    const failedSteps = c.failures.filter((f) => f.startsWith('cleanup: '));
    say(failedSteps.length ? `identity proof: interrupted; cleanup failed: ${failedSteps.join(', ')}` : 'identity proof: interrupted; cleaned up');
    return 1;
  }
  if (c.failures.length === 0) {
    say('identity proof: green');
    return 0;
  }
  say(`identity proof: ${c.failures.length} call(s) failed: ${c.failures.join(', ')}`);
  return 1;
}

// The first SIGINT or SIGTERM sets the flag, and the proof stops and cleans up when it next reads it. A second one exits at once
// with 130 and says cleanup was skipped. `on`, `exit` and `print` are the seam for a test.
function watchSignals(signal, { on = (name, fn) => process.on(name, fn), exit = (code) => process.exit(code), print = (s) => fs.writeSync(2, `${s}\n`) } = {}) {
  let count = 0;
  for (const name of ['SIGINT', 'SIGTERM']) {
    on(name, () => {
      if (++count === 1) { signal.interrupted = true; return; }
      print('identity proof: interrupted again; cleanup was skipped');
      exit(130);
    });
  }
}

// The line for an error that escaped run(): one scrubbed line, never a stack.
function fatalLine(err) {
  let text = collapse(err && err.message ? err.message : String(err), 240);
  try { text = claim.createGithub({ host: HUB_HOST }).scrub(text); } catch { /* the text stays as it is */ }
  return `identity proof: failed: ${scrubHome(text)}`;
}

module.exports = { run, startCheck, watchSignals, fatalLine, GROUPS, SCRATCH_MARKER, SCRATCH_WORKFLOW, SCRATCH_JOB, SCRATCH_FAIL_FILE };

if (require.main === module) {
  const signal = { interrupted: false };
  watchSignals(signal);
  run(process.argv.slice(2), { signal }).then((code) => { process.exitCode = code; }, (err) => {
    process.stderr.write(`${fatalLine(err)}\n`);
    process.exitCode = 1;
  });
}
