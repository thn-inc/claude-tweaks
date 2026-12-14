'use strict';
// `engine check` and `engine check #N` (#6388): what a repository's backlog holds for the engine, from labels and one list
// call that never names an issue body, and what one named item would do. It claims nothing and writes no event; the only
// file the command writes is repositories.json, from the verb. `machine-id` is read as text and tested, never created.
//  - checkRepository: the card and `.claude-tweaks/policy.yml` are read from main; each open single issue lands in one count
//    row; the v6 driver's own eligibility and admission checks are run over the labels with its bounds and reviewer rule from
//    the policy text.
//  - checkItem: admit's verdict for one issue, `named`: its refusals and waits as lines.
//  - identityBlock and blockLines (#6458): the lines printed before checkRepository's, from GitHub reads only, and one
//    sandboxed try of a test command's read of the token (tokenReadDenied).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { lstatType, canonicalRealpath } = require('../path-guard');
const { TEST_ENV, pick } = require('./sandbox');
const paths = require('./paths');
const { collapse } = require('./files');
const claim = require('./claim');
const facts = require('./facts');
const issues = require('./issues');
const { grantStates, grantVerdict } = require('./admin-labels');
const pulls = require('./pulls');
const { CLAIMS_BRANCH } = require('../issues/claims');
const { CARD_PATH, POLICY_PATH, admit } = require('./admit');
const { matchesAny } = require('./paths');
const { parseProjectCard, validateProjectCard, loadProcess } = require('./shapes');
const door = require('./door');
const { loadRelease } = require('./release');
const { isPart } = require('./order');
const lock = require('./lock');
const { readItems } = require('./checkpoint');
const { evaluateAdmission } = require('../driver/admission');
const { laneBounds, eligibilityOptions } = require('../driver/lane-bounds');
const { reviewRequired } = require('../driver/review');
const { evaluateRecordEligibility, widenedByFor, REASONS: ELIGIBILITY } = require('../express/eligibility');
const { parseFlatLines, resolveValue } = require('../policy-schema');
const { LABELS, TIERS } = require('../issues/record-vocabulary');

const USAGE_CHECK = 'usage: engine check [#N]';
const SMALL = `size:${TIERS[0]}`;
const MEDIUM = `size:${TIERS[1]}`;
const LARGE = `size:${TIERS[2]}`;
// The policy keys the driver's eligibility and admission read (lane-bounds.js's eligibilityOptions and laneBounds, reviewRequired).
const LANE_KEYS = [
  'express-driver-max-size', 'express-driver-max-key-files', 'express-driver-review', 'express-driver-max-risk', 'express-driver-protected-paths',
  'merge-sensitive-paths', 'protected-paths', 'integration-model',
];
// The eligibility reasons an issue body gives (its Key Files, its shape, its surface, its risk flags): with no body read they
// fire for every issue, so they are left to the per-item check the line names; the label reasons (size, risk, ceremony, type,
// a pending merge grant, the integration model) refuse here.
const BODY_REASONS = new Set([ELIGIBILITY.noKeyFiles, ELIGIBILITY.notShaped, ELIGIBILITY.frontend, ELIGIBILITY.riskFlags]);
const ROWS = Object.freeze({
  granted: { label: 'small, ready and granted', note: '(each is checked in full when its turn comes)' },
  ungranted: { label: 'small and ready, not granted', note: '(grant them to add supply)' },
  unshaped: { label: 'not shaped', note: '' },
  larger: { label: 'medium or large', note: '(no route yet)' },
  claimed: { label: 'claimed by a session', note: '' },
});

const rowOf = (n, { label, note }) => `${String(n).padStart(5)} ${label.padEnd(41)}${note}`.trimEnd();
// A list value: an array as is, text split on commas, each entry trimmed.
const listOf = (v) => (Array.isArray(v) ? v : String(v).split(',')).map((s) => String(s).trim()).filter(Boolean);

// Which row one single issue is in, in the order of the partition: claimed by a session, medium or large, not shaped, then
// small and ready, which is `small` here: whether it is granted is the label's counted state (grantRows), not its presence.
function rowFor(labels, held) {
  if (labels.includes(claim.IN_PROGRESS_LABEL) && !held) return 'claimed';
  if (labels.includes(MEDIUM) || labels.includes(LARGE)) return 'larger';
  if (!labels.includes(LABELS.READY) || !labels.includes(SMALL)) return 'unshaped';
  return 'small';
}

// -> { rows: Map<number, row>, merges: Map<number, labelState> }: each issue's row, the small ready ones resolved by one
// grantStates read: granted when `auto:build` is counted on, ungranted when counted off, `unreadable` when the state of either
// label could not be read (the loop's test, loop.js candidatesOf). `merges` holds the `auto:merge` state of the granted ones.
function grantRows({ github, slug, list, isHeld }) {
  const rows = new Map();
  const merges = new Map();
  const small = [];
  for (const i of list) {
    const row = rowFor(i.labels, isHeld(i));
    if (row === 'small') small.push(i); else rows.set(i.number, row);
  }
  const states = small.length ? grantStates({ github, slug, numbers: small.map((i) => i.number), labels: [LABELS.AUTO_BUILD, LABELS.AUTO_MERGE] }) : new Map();
  for (const i of small) {
    const build = states.get(i.number).get(LABELS.AUTO_BUILD);
    const merge = states.get(i.number).get(LABELS.AUTO_MERGE);
    const verdict = grantVerdict(build, merge);
    rows.set(i.number, verdict);
    if (verdict === 'granted') merges.set(i.number, merge);
  }
  return { rows, merges };
}

// the v6 driver's own check, over the labels alone: its eligibility step, then its admission (plan-lane.js insideDriverBounds,
// steps.js), with its bounds and reviewer rule from the policy text on main. `source` says whether the policy sets a key
// (protectedPathGlobsOf keeps the shipped list for one it does not); a GitHub repository with no integration model set is pr-first.
function driverAdmitted(flat, singles) {
  const policy = Object.fromEntries(LANE_KEYS.map((k) => [k, { value: resolveValue(k, flat[k]), source: flat[k] === undefined ? 'default' : 'policy' }]));
  if (policy['integration-model'].value === undefined) policy['integration-model'].value = 'pr-first';
  const opts = eligibilityOptions(policy);
  const bounds = laneBounds(policy);
  const routing = resolveValue('express-driver', flat['express-driver']);
  const eligible = (i) => evaluateRecordEligibility({ number: i.number, labels: i.labels, body: '' }, { ...opts, escalated: false }).reasons.every((r) => BODY_REASONS.has(r));
  return singles.filter(eligible).filter((i) => {
    const widenedBy = widenedByFor(i.labels, [], opts);
    return evaluateAdmission({
      number: i.number, state: 'OPEN', labels: i.labels, openBlockerRefs: [], openLinkedPRs: [], routing, driverEscalated: false, keyFiles: [], bounds, widenedBy,
      reviewerOn: reviewRequired({ issue: { labels: i.labels }, keyFiles: [], policyValue: policy['express-driver-review'].value, widenedBy }).on,
    }).admitted;
  });
}

const isSettingsIssue = (i) => i.labels.includes(LABELS.ENGINE_SETTINGS);

// The policy text on main, one list call, and the open single issues: the one reader both checkRepository and compareAdmissions
// use. `isHeld(i)` says the engine holds a checkpoint for the issue (so a bot:in-progress label there is its own, not a
// session's claim); `dir` is the run directory the checkpoints are read from. Throws on a failed list call.
// Behind `engine-takes-wider` (#7026) a ready part of an order (a parent, no sub-issues) is counted with the singles unless the
// door's verdict for it is `waits`; a part the door could not read (a GithubError, or the repository's setup) is left out.
function readSingles({ github, slug, dir, machine = os.hostname(), machineId, now = () => new Date() }) {
  if (typeof dir !== 'string' || dir === '') throw new TypeError('readSingles: dir is required'); // readItems would read nothing and hide every held issue
  if (machineId === undefined) machineId = lock.readMachineId(dir); // read, never created
  const policyFile = github.fileAtMain(slug, POLICY_PATH);
  const flat = parseFlatLines(policyFile === null ? '' : policyFile.text);
  const limit = resolveValue('backlog-fetch-limit', flat['backlog-fetch-limit']);
  const all = issues.listOpenIssues(github, slug, { limit });
  const damaged = new Set();
  const held = new Set(readItems(dir, damaged).map((cp) => cp.item));
  const repoName = slug.slice(slug.indexOf('/') + 1);
  const wider = door.settingOf(flat, false).setting.wider;
  const asked = { github, slug, policy: flat, permissions: new Map(), host: machine, machine: machineId, now, process: undefined, release: undefined }; // one permissions cache, one process read, the policy already parsed: for every part
  const countedPart = (i) => wider && isPart(i) && (!i.labels.includes(LABELS.READY) || !partWaits(asked, i.number));
  const singles = all.issues.filter((i) => !isSettingsIssue(i)).slice(0, limit).filter((i) => (i.parent === null && i.subIssues === 0) || countedPart(i));
  const withParts = singles.some((i) => i.parent !== null); // parts are counted only behind the setting line
  const isHeld = (i) => held.has(`${slug}#${i.number}`) || damaged.has(`${repoName}-${i.number}`);
  return { flat, limit, all, singles, withParts, isHeld };
}

// Whether the door says a part of an order waits (a blocking part not merged); a read that fails is a wait here, so the part is not counted.
// A part that is not ready is outside the line before any wait: the caller does not ask. `asked` carries the reads every part shares.
function partWaits(asked, number) {
  asked.process ??= loadProcess();
  asked.release ??= loadRelease({ process: asked.process });
  try {
    const facts = door.readDoorFacts({ ...asked, number });
    return door.verdict(facts, asked.release).verdict === 'waits';
  } catch (err) {
    if (err && (err.name === 'GithubError' || err.name === 'DoorSetupError')) return true;
    throw err;
  }
}

// The project card on main, read and validated: the one reader both checkRepository and compareAdmissions use.
// -> { card } or, when there is no usable card, { refusal }: the line `engine check` prints for it.
function readCard({ github, slug }) {
  const found = github.fileAtMain(slug, CARD_PATH);
  if (found === null) return { refusal: `${slug}: there is no project card at ${CARD_PATH} on the default branch; the engine takes nothing here` };
  let card;
  try { card = parseProjectCard(found.text); } catch (err) {
    return { refusal: `${slug}: the project card does not parse (${collapse(err.message, 200)}); the engine takes nothing here` };
  }
  const verdict = validateProjectCard(card);
  if (!verdict.ok) return { refusal: `${slug}: the project card is not valid (${verdict.errors.map((e) => collapse(e, 120)).join('; ')}); the engine takes nothing here` };
  return { card };
}

// -> { repo, singles, driverAdmits, engineWouldNotTake }: the open single issue numbers, the ones the v6 driver's check admits,
// and those of them the engine would not take (not in the `granted` row): an admitted issue the engine's row leaves out, such as
// one claimed by a session, or one the driver's lane admits (a size ceiling raised in the policy) that is not small and ready.
// The card is read as `engine check` reads it: with no usable card the engine takes nothing here, and a card saying
// `engine: off` (`engine check`'s "switched off: nothing new is taken") takes nothing new, so in both every issue the driver
// admits is one the engine would not take. `dir` is the run directory; throws on a failed list call.
function compareAdmissions({ github, slug, dir, machine, machineId, now }) {
  const { card } = readCard({ github, slug });
  const { flat, singles, isHeld } = readSingles({ github, slug, dir, machine, machineId, now });
  const driverAdmits = driverAdmitted(flat, singles);
  const takes = card !== undefined && card.engine !== 'off';
  const { rows } = grantRows({ github, slug, list: driverAdmits, isHeld });
  const engineWouldNotTake = driverAdmits.filter((i) => !takes || rows.get(i.number) !== 'granted');
  return { repo: slug, singles: singles.map((i) => i.number), driverAdmits: driverAdmits.map((i) => i.number), engineWouldNotTake: engineWouldNotTake.map((i) => i.number) };
}

// -> { lines, code }: code 1 when the repository has no usable project card.
function checkRepository({ github, slug, dir, machine, machineId, now }) {
  const { card, refusal } = readCard({ github, slug });
  if (card === undefined) return { lines: [refusal], code: 1 };
  const { flat, limit, all, singles, withParts, isHeld } = readSingles({ github, slug, dir, machine, machineId, now });
  const total = Math.max(all.total, all.issues.length) - all.issues.filter(isSettingsIssue).length; // the settings issue is no single issue, so it is no part of the count either

  const rows = { granted: [], ungranted: [], unshaped: [], larger: [], claimed: [], unreadable: [] };
  const { rows: rowOfIssue, merges } = grantRows({ github, slug, list: singles, isHeld });
  for (const i of singles) rows[rowOfIssue.get(i.number)].push(i);

  const lines = [`${slug}: ${singles.length} open single issues${withParts ? ' and parts' : ''}${total > limit ? ` · ${limit} of at least ${total} counted` : ''}`];
  if (card.engine === 'off') lines.push(`switched off in ${slug}: nothing new is taken`);
  for (const key of Object.keys(ROWS)) {
    lines.push(rowOf(rows[key].length, ROWS[key]));
    if (key !== 'granted') continue;
    // the merge grants counted on from before the day the loop was switched on
    const from = card['merge-grants-from'];
    const asked = rows.granted.filter((i) => { const m = merges.get(i.number); return m.on && typeof m.at === 'string' && m.at.slice(0, 10) < from; });
    if (asked.length) {
      lines.push(`        ${asked.length} of them granted to merge before ${from}, so each will be asked at Merge:`);
      for (const i of asked) lines.push(`          #${i.number} ${collapse(i.title, 100)}`);
    }
  }

  if (rows.unreadable.length) lines.push(`${rows.unreadable.length} issues whose grant could not be read this time`);

  const admitted = driverAdmitted(flat, singles);
  const n = admitted.length;
  const m = admitted.filter((i) => rows.granted.includes(i)).length;
  lines.push(`the v6 driver's own check admits ${n} of these issues on their labels (blockers, open pull requests and key files are checked per item); the engine would take ${m === n && n > 0 ? `all ${n}` : m}`);

  // the card's guarded list against `merge-sensitive-paths`
  const onCard = listOf(card.guarded);
  const inPolicy = listOf(resolveValue('merge-sensitive-paths', flat['merge-sensitive-paths']));
  const cardOnly = onCard.filter((p) => !inPolicy.includes(p));
  const policyOnly = inPolicy.filter((p) => !onCard.includes(p));
  const parts = [];
  if (cardOnly.length) parts.push(`on the card only: ${cardOnly.map((p) => collapse(p, 100)).join(', ')}`);
  if (policyOnly.length) parts.push(`in \`merge-sensitive-paths\` only: ${policyOnly.map((p) => collapse(p, 100)).join(', ')}`);
  lines.push(`guarded paths: ${parts.length ? parts.join(' · ') : 'the card and `merge-sensitive-paths` hold the same list'}`);
  return { lines, code: 0 };
}

// -> { lines, code }: admit's verdict for one item, nothing claimed, no event written.
function checkItem({ github, slug, number, dir, now, account, machine, machineId, proc, checkAllowance = true }) {
  const where = `${slug} #${number}`;
  const r = admit({ github, slug, number, host: machine, machine: machineId, dir, process: proc, account, now, named: true, checkAllowance });
  if (r.ok) {
    const guarded = r.plan.keyFiles.some((f) => matchesAny(f, facts.guardedGlobs(r.plan.projectCard)));
    return { lines: [`${where}: would be taken${guarded ? ' · its key files include a guarded file, so you will be asked at Merge' : ''}`], code: 0 };
  }
  if (r.gone) return { lines: [`${where}: ${collapse(r.text, 300)}`], code: 1 };
  if (r.queued) return { lines: [`${where}: would be taken when its turn comes`], code: 0 };
  if (r.waiting === 'setup') return { lines: [`${where}: not taken until its repository's setup is mended · ${collapse(r.text, 300)}`], code: 1 };
  if (r.waiting === 'questions') return { lines: [`${where}: would be taken once a question is answered · ${collapse(r.text, 300)}`], code: 0 };
  if (r.waiting) return { lines: [`${where}: would be taken · it waits for room: ${collapse(r.text, 300)}`], code: 0 }; // tokens, no-allowance
  if (r.refused === 'not-small') {
    // admit's refusal carries only its text, not the issue's labels, so the size is read again (labels only, no body)
    let labels = [];
    try { labels = issues.issueLabels(github, slug, number); } catch (err) { if (!(err instanceof claim.GithubError)) throw err; }
    let size = null;
    if (labels.includes(MEDIUM)) size = 'medium';
    else if (labels.includes(LARGE)) size = 'large';
    if (size) return { lines: [`${where}: refused · ${size} (no route yet)`], code: 1 };
  }
  return { lines: [`${where}: refused · ${r.refused}: ${collapse(r.text, 300)}`], code: 1 };
}

// The keychainHolds wrapper and the real home tokenReadDenied and identityBlock take, built one way for every caller;
// claim.keychainHolds cleans the env it is handed, so callers pass their env whole.
function keychainWiring({ exec, env }) {
  return {
    keychainHolds: (keychain) => claim.keychainHolds({ exec, env, keychain }),
    home: canonicalRealpath(os.homedir()),
  };
}

// One sandboxed try of a test command's read of the engine's token: the same read a test command would make, under the
// profile `runTestCommand` writes, reading one byte to /dev/null so the token is never on a command line or in an output.
// Hub path (an identity file exists): `head -c 1` of the slug's token file, else of the identity file; the profile's denial
// prints `Operation not permitted`. Keychain path (no identity file, the keychain holds the item): `security
// find-generic-password` with the login keychain named by its absolute path. Probed 2026-12-03 under the profile: with that
// keychain named, an item that exists exits 0 outside the sandbox under the test env and 44 inside it; with no keychain named
// `security` exits 44 in both places, because the test env moves HOME, so that form proves nothing. A control outside the
// sandbox, naming the same keychain, therefore comes first: anything but `true` and the try could not be made.
// -> null (no identity: nothing is started), or { denied, ran }. A try that could not be completed is { denied: false,
// ran: false }, never null: a check that cannot be completed counts as failed. `keychainHolds(keychain?)` is the caller's
// wrapper of claim.keychainHolds; `home` is the account's real home. Both come from keychainWiring.
async function tokenReadDenied({ dir, slug = null, host, sandbox, keychainHolds, home, env = process.env }) {
  const COULD_NOT = { denied: false, ran: false };
  let root = null;
  try {
    const identityFile = paths.identityFile(dir);
    const hub = lstatType(identityFile).type !== 'missing';
    let command;
    if (hub) {
      let target = identityFile;
      if (slug !== null) {
        try {
          const file = paths.tokenFile(dir, host, slug);
          if (lstatType(file).type === 'file') target = file;
        } catch (err) { /* a slug or host no token file can be named for: the identity file is read */ }
      }
      if (/[\r\n]/.test(target)) return COULD_NOT;
      command = `/usr/bin/head -c 1 ${claim.shellQuote(target)} >/dev/null`;
    } else {
      const held = keychainHolds();
      if (held === false) return null;
      if (held !== true) return COULD_NOT;
      if (typeof home !== 'string' || home === '' || /[\r\n]/.test(home) || keychainHolds(claim.loginKeychain(home)) !== true) return COULD_NOT;
      command = claim.keychainTryLine(home);
    }
    const run = sandbox || require('./worker').runTestCommand;
    root = fs.mkdtempSync(path.join(canonicalRealpath(os.tmpdir()), 'engine-token-try-'));
    const workingCopy = path.join(root, 'work');
    fs.mkdirSync(workingCopy);
    const result = await run({
      command, workingCopy, outDir: path.join(root, 'out'), commandOutput: 2000, silence: 30,
      env: pick(env, TEST_ENV),
      engineDir: dir,
    });
    if (!result || typeof result !== 'object') return COULD_NOT;
    if (result.outcome === 'passed') return { denied: false, ran: true };
    if (result.outcome !== 'failed') return COULD_NOT;
    if (hub) return /Operation not permitted/.test(String(result.output)) ? { denied: true, ran: true } : COULD_NOT;
    return result.code === 44 ? { denied: true, ran: true } : COULD_NOT;
  } catch (err) {
    return COULD_NOT;
  } finally {
    if (root !== null) { try { fs.rmSync(root, { recursive: true, force: true }); } catch (err) { /* a temporary folder left is swept with the machine's own */ } }
  }
}

// ---- the identity block (#6458): who the engine is in the repository, and what may stop it. Every call is a read. ----
const LINE = Object.freeze({
  reaches: 'reaches', permission: 'reads a commenter\'s permission', main: 'may merge to main', claims: 'may write the claims branch', token: 'a test command cannot read the token',
});
const REMEDY = ' Add the Dispatch app to the rule\'s bypass list, or leave engine: off on the repository\'s card.';
const NOT_PROVEN_HERE = 'not proven here: run one named item through to its merge (engine once #N) before the card says engine: on.';
const ADMIN_WORDS = 'its own: admin (a fixed token of a login with admin rights: the loop does not run under it)';
const PROTECTED_WORDS = 'the branch is protected and its rules need administration to read';
const PLAN_WORDS = 'the plan allows no rulesets on this repository';
// The rule types that never refuse the engine on either branch.
const HARMLESS = new Set(['deletion', 'non_fast_forward', 'required_linear_history', 'required_signatures']);
// A rule this check cannot judge: the words of its `not proven` line.
const unproven = (text) => ({ unproven: text });
const unknownOf = (type, branch) => unproven(`${branch} holds a ${collapse(type, 60)} rule, which this check does not know`);
// A pull request rule's parameters that can hold a merge with no approval asked, and how a line names them.
const REVIEW_HOLDS = [['require_code_owner_review', 'code owner review'], ['required_review_thread_resolution', 'every review thread resolved']];

// By name, as loop.js tells them: a module loaded twice still matches.
const isGithubFault = (err) => err instanceof Error && (err.name === 'GithubError' || err.name === 'NoCredentialError');
const unreadText = (err) => (err.name === 'GithubError' && Number.isInteger(err.status) ? `GitHub answered HTTP ${err.status}` : collapse(err.message, 300));

// What one rule does to the engine's write of `branch`: null (nothing), { unproven } (a type or a parameter this check does
// not judge), or the refusal's words. On main the engine only merges a pull request, so status checks and creation refuse nothing there; on
// the claims branch it writes directly, and creates the branch when it is missing (`exists()` says whether it is there).
function refusalOf({ type, parameters }, branch, onMain, exists) {
  if (HARMLESS.has(type)) return null;
  if (type === 'update') return `only the accounts on the rule's bypass list may update ${branch}.`;
  if (onMain) {
    if (type === 'required_status_checks' || type === 'creation') return null;
    if (type !== 'pull_request') return unknownOf(type, branch);
    const n = parameters.required_approving_review_count;
    if (!Number.isInteger(n) || n < 0) return unknownOf(type, branch);
    if (n > 0) return `${branch} requires ${n} approval${n === 1 ? '' : 's'}; the engine cannot approve its own pull request.`;
    const held = REVIEW_HOLDS.find(([key]) => parameters[key] === true);
    return held ? unproven(`${branch}'s pull_request rule requires ${held[1]}, which this check does not judge`) : null;
  }
  if (type === 'pull_request') return `${branch} requires a pull request; the engine writes it directly.`;
  if (type === 'required_status_checks') return `${branch} requires status checks before a write; the engine writes it directly.`;
  if (type === 'creation') return exists() ? null : `${branch} may not be created, and the engine creates it when it is missing.`;
  return unknownOf(type, branch);
}

// One "may" line, first match wins: a refusing rule the engine cannot bypass (`always`, and on main `pull_requests_only`,
// since the engine changes main only by merging a pull request), a rule this check does not judge, a protected
// branch (its older-style protection cannot be read without administration), else ok. A ruleset read that fails is the
// line's fault only when no other refusing rule fails it. A rules read the plan refuses on a private repository (#6619) reads
// as no rules, and the ok line says so.
function mayLine(github, slug, branch, onMain) {
  let exists;
  const existsNow = () => {
    if (exists === undefined) {
      try { pulls.branchHead(github, slug, branch); exists = true; } catch (err) {
        if (!(err instanceof Error && err.name === 'GithubError' && err.status === 404)) throw err;
        exists = false;
      }
    }
    return exists;
  };
  let unknown = null;
  const refusing = [];
  let rules;
  try { rules = pulls.branchRules(github, slug, branch); } catch (err) {
    if (!pulls.planAllowsNoRules(github, slug, err)) throw err;
    rules = null;
  }
  for (const r of rules || []) {
    const verdict = refusalOf(r, branch, onMain, existsNow);
    if (verdict === null) continue;
    if (typeof verdict === 'object') {
      if (unknown === null) unknown = verdict.unproven;
    } else {
      refusing.push({ rule: r, text: verdict });
    }
  }
  const modes = new Map();
  let fault = null;
  for (const { rule, text } of refusing) {
    // with no ruleset id the bypass cannot be read, so the rule is one the engine can never bypass (fail closed), as
    // pulls.rulesetBypass's own default
    let mode = 'never';
    if (rule.rulesetId !== null) {
      try {
        if (!modes.has(rule.rulesetId)) modes.set(rule.rulesetId, pulls.rulesetBypass(github, slug, rule.rulesetId));
        mode = modes.get(rule.rulesetId);
      } catch (err) {
        if (!isGithubFault(err)) throw err;
        if (fault === null) fault = err;
        continue;
      }
    }
    if (mode === 'always' || (onMain && mode === 'pull_requests_only')) continue;
    return { state: 'failed', text: `${text}${REMEDY}` };
  }
  if (fault !== null) throw fault;
  if (unknown !== null) return { state: 'not-proven', text: unknown };
  if (pulls.branchProtected(github, slug, branch)) return { state: 'not-proven', text: PROTECTED_WORDS };
  return { state: 'ok', text: rules === null ? PLAN_WORDS : 'no rule refuses the engine' };
}

// -> [{ name, state: 'ok'|'failed'|'not-proven'|'unread', text }], in the order printed. `source` is the identity in use
// ('hub' or 'keychain'): only the hub's token says what it reaches. A GitHub read that fails or a credential GitHub refuses
// makes its own line `unread`, never the block's end. `sandbox`, `keychainHolds`, `home` and `env` are tokenReadDenied's.
async function identityBlock({ github, slug, dir, host, source, sandbox, keychainHolds, home, env = process.env }) {
  const entries = [];
  const probe = async (name, fn) => {
    try { entries.push({ name, ...(await fn()) }); } catch (err) {
      if (!isGithubFault(err)) throw err;
      entries.push({ name, state: 'unread', text: unreadText(err) });
    }
  };
  if (source === 'hub') {
    await probe(LINE.reaches, () => {
      const seen = pulls.visibleRepositories(github);
      if (seen.length === 1 && seen[0].toLowerCase() === slug.toLowerCase()) return { state: 'ok', text: `${slug} only` };
      const named = seen.slice(0, 5).map((n) => collapse(n, 100)).join(', ') + (seen.length > 5 ? ` and ${seen.length - 5} more` : '');
      return { state: 'failed', text: `the token sees ${seen.length ? named : 'no repository'}; it should see ${slug} only` };
    });
  }
  await probe(LINE.permission, () => {
    const permission = pulls.permissionOf(github, slug, pulls.viewerLogin(github, slug), { throwOnRefusal: true });
    if (permission === null) return { state: 'unread', text: 'the read returned nothing' };
    return { state: 'ok', text: permission === 'admin' && source !== 'hub' ? ADMIN_WORDS : `its own: ${permission}` };
  });
  await probe(LINE.main, () => mayLine(github, slug, github.defaultBranch(slug), true));
  await probe(LINE.claims, () => mayLine(github, slug, CLAIMS_BRANCH, false));
  const tried = await tokenReadDenied({ dir, slug, host, sandbox, keychainHolds, home, env });
  if (tried && tried.denied) entries.push({ name: LINE.token, state: 'ok', text: '' });
  else if (tried && tried.ran) {
    const what = source === 'hub' ? 'the engine\'s GitHub files' : 'the keychain item';
    entries.push({ name: LINE.token, state: 'failed', text: `a test command read ${what}; run the sandbox proof (docs/engine-setup.md)` });
  } else entries.push({ name: LINE.token, state: 'unread', text: '' });
  return entries;
}

// -> { lines, code }: the head line, one line per entry, and the not-proven-here line when an entry is not proven. code 1
// when an entry failed or could not be read.
function blockLines(head, entries) {
  const lines = [head];
  for (const e of entries) {
    let tail;
    if (e.state === 'ok') tail = `${e.text.padEnd(39)} ok`; // a text past the column still keeps a space before ok
    else if (e.state === 'failed') tail = `FAILED: ${e.text}`;
    else if (e.state === 'not-proven') tail = `not proven: ${e.text}`;
    else tail = e.name === LINE.token ? 'could not be tried' : `could not be read: ${e.text}`;
    lines.push(`  ${e.name.padEnd(38)}${tail}`);
  }
  if (entries.some((e) => e.state === 'not-proven')) lines.push(NOT_PROVEN_HERE);
  return { lines, code: entries.some((e) => e.state !== 'ok' && e.state !== 'not-proven') ? 1 : 0 };
}

module.exports = { checkRepository, checkItem, compareAdmissions, readCard, tokenReadDenied, keychainWiring, identityBlock, blockLines, listOf, USAGE_CHECK };