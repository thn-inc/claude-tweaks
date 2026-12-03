'use strict';
// `engine check` and `engine check #N` (#6388): what a repository's backlog holds for the engine, from labels and one list
// call that never names an issue body, and what one named item would do. It claims nothing and writes no event; the only
// file the command writes is repositories.json, from the verb. `machine-id` is read as text and tested, never created.
//  - checkRepository: the card and `.claude-tweaks/policy.yml` are read from main; each open single issue lands in one count
//    row; the v6 driver's own eligibility and admission checks are run over the labels with its bounds and reviewer rule from
//    the policy text.
//  - checkItem: admit's verdict for one issue, `named`: its refusals and waits as lines.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { lstatType, canonicalRealpath } = require('../path-guard');
const { TEST_ENV } = require('./sandbox');
const paths = require('./paths');
const { collapse } = require('./files');
const claim = require('./claim');
const issues = require('./issues');
const { CARD_PATH, POLICY_PATH, admit } = require('./admit');
const { matchesAny } = require('./paths');
const { parseProjectCard, validateProjectCard } = require('./shapes');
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
// small and ready, granted or not.
function rowFor(labels, held) {
  if (labels.includes(claim.IN_PROGRESS_LABEL) && !held) return 'claimed';
  if (labels.includes(MEDIUM) || labels.includes(LARGE)) return 'larger';
  if (!labels.includes(LABELS.READY) || !labels.includes(SMALL)) return 'unshaped';
  return labels.includes(LABELS.AUTO_BUILD) ? 'granted' : 'ungranted';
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

// The policy text on main, one list call, and the open single issues: the one reader both checkRepository and compareAdmissions
// use. `isHeld(i)` says the engine holds a checkpoint for the issue (so a bot:in-progress label there is its own, not a
// session's claim); `dir` is the run directory the checkpoints are read from. Throws on a failed list call.
function readSingles({ github, slug, dir }) {
  if (typeof dir !== 'string' || dir === '') throw new TypeError('readSingles: dir is required'); // readItems would read nothing and hide every held issue
  const policyFile = github.fileAtMain(slug, POLICY_PATH);
  const flat = parseFlatLines(policyFile === null ? '' : policyFile.text);
  const limit = resolveValue('backlog-fetch-limit', flat['backlog-fetch-limit']);
  const all = issues.listOpenIssues(github, slug, { limit });
  const damaged = new Set();
  const held = new Set(readItems(dir, damaged).map((cp) => cp.item));
  const repoName = slug.slice(slug.indexOf('/') + 1);
  const singles = all.issues.slice(0, limit).filter((i) => i.parent === null && i.subIssues === 0);
  const isHeld = (i) => held.has(`${slug}#${i.number}`) || damaged.has(`${repoName}-${i.number}`);
  return { flat, limit, all, singles, isHeld };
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
function compareAdmissions({ github, slug, dir }) {
  const { card } = readCard({ github, slug });
  const { flat, singles, isHeld } = readSingles({ github, slug, dir });
  const driverAdmits = driverAdmitted(flat, singles);
  const takes = card !== undefined && card.engine !== 'off';
  const engineWouldNotTake = driverAdmits.filter((i) => !takes || rowFor(i.labels, isHeld(i)) !== 'granted');
  return { repo: slug, singles: singles.map((i) => i.number), driverAdmits: driverAdmits.map((i) => i.number), engineWouldNotTake: engineWouldNotTake.map((i) => i.number) };
}

// -> { lines, code }: code 1 when the repository has no usable project card.
function checkRepository({ github, slug, dir }) {
  const { card, refusal } = readCard({ github, slug });
  if (card === undefined) return { lines: [refusal], code: 1 };
  const { flat, limit, all, singles, isHeld } = readSingles({ github, slug, dir });
  const total = Math.max(all.total, all.issues.length);

  const rows = { granted: [], ungranted: [], unshaped: [], larger: [], claimed: [] };
  for (const i of singles) rows[rowFor(i.labels, isHeld(i))].push(i);

  const lines = [`${slug}: ${singles.length} open single issues${total > limit ? ` · ${limit} of at least ${total} counted` : ''}`];
  if (card.engine === 'off') lines.push(`switched off in ${slug}: nothing new is taken`);
  for (const key of Object.keys(ROWS)) {
    lines.push(rowOf(rows[key].length, ROWS[key]));
    if (key !== 'granted') continue;
    // the merge grants given before the day the loop was switched on, or whose history cannot be read
    const from = card['merge-grants-from'];
    const merging = rows.granted.filter((i) => i.labels.includes(LABELS.AUTO_MERGE));
    const history = merging.length ? issues.grantHistory(github, slug, merging.map((i) => i.number), LABELS.AUTO_MERGE) : new Map();
    const asked = merging.filter((i) => { const h = history.get(i.number); return !h || typeof h.at !== 'string' || h.at.slice(0, 10) < from; });
    if (asked.length) {
      lines.push(`        ${asked.length} of them granted to merge before ${from}, so each will be asked at Merge:`);
      for (const i of asked) lines.push(`          #${i.number} ${collapse(i.title, 100)}`);
    }
  }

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
function checkItem({ github, slug, number, dir, now, account, machine, machineId, proc }) {
  const where = `${slug} #${number}`;
  const r = admit({ github, slug, number, host: machine, machine: machineId, dir, process: proc, account, now, named: true });
  if (r.ok) {
    const guarded = r.plan.keyFiles.some((f) => matchesAny(f, r.plan.projectCard.guarded));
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
// wrapper of claim.keychainHolds; `home` is the account's real home.
async function tokenReadDenied({ dir, slug = null, host, sandbox, keychainHolds, home, env = process.env }) {
  const COULD_NOT = { denied: false, ran: false };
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
    if (/[\r\n]/.test(home) || keychainHolds(claim.loginKeychain(home)) !== true) return COULD_NOT;
    command = claim.keychainTryLine(home);
  }
  const run = sandbox || require('./worker').runTestCommand;
  let root = null;
  try {
    root = fs.mkdtempSync(path.join(canonicalRealpath(os.tmpdir()), 'engine-token-try-'));
    const workingCopy = path.join(root, 'work');
    fs.mkdirSync(workingCopy);
    const result = await run({
      command, workingCopy, outDir: path.join(root, 'out'), commandOutput: 2000, silence: 30,
      env: Object.fromEntries(TEST_ENV.filter((n) => Object.hasOwn(env, n) && env[n] !== undefined).map((n) => [n, env[n]])),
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

module.exports = { checkRepository, checkItem, compareAdmissions, tokenReadDenied, USAGE_CHECK };
