// plugin/bin/lib/init/ci-workflow-review.js — /claude-tweaks:init's report-only
// review of a project's GitHub Actions PR workflows (#5162, #6452). Eight checks:
// the five shape checks are a pure function over readWorkflowShape results
// (bin/lib/merge-verification.js, the one place workflow text is parsed), read
// from normalizeJobAnchors' text so a harmless anchor in jobs: no longer leaves
// a workflow unparsed (a fatal normalisation reads the original text, which
// gives the reader's own `anchor or alias in jobs:`); the three ci-source checks
// run over listCiJobs / resolveSource (./ci-source-jobs.js). This module never
// parses YAML and never writes. It only classifies a job `if:` expression string
// (classifyDraftCondition). A workflow the reader could not follow, or whose
// draft condition is not understood, is reported as `unparsed` and never judged.
// Check-specific reasons suppress only their own checks: a `cancel-in-progress`
// expression, or a workflow-level concurrency the reader could not read, is
// unparsed for check 4 alone, and only where check 4 applies; a step alias
// (STEP_ALIAS_REASON) for check 5 alone, and only where check 5 applies; and
// `jobs not listed: ...` (the job list could not read what the shape reader did)
// for the three ci-source checks alone, and only where a declared source names
// the workflow.
// Remedies are section names in `_shared/ci-skips-drafts.md`, never restated text.
// readWorkflowSet / readCiSources discover the two inputs by convention under
// the checkout root; every leaf is realpath-resolved and must stay inside it,
// so a symlink out of the checkout is refused and never read.
'use strict';

const fs = require('fs');
const path = require('path');
const { readWorkflowShape, normalizeJobAnchors } = require('../merge-verification');
const {
  listCiJobs, resolveSource, draftGatingJobs, classifyDraftCondition, CONCURRENCY_ONLY, PR_TRIGGER_UNREAD, basenameOf, namesWorkflow, uniq,
} = require('./ci-source-jobs');
const { classifyExistingWorkflow } = require('../issue-branch-tracking');
const { lstatType, resolveLeaf, canonicalRealpath } = require('../path-guard');
const { isPathContained } = require('../shared-primitives');
const { readDeclaration } = require('../verify/declaration');

// Check 5's remedy is an issue pointer, not a section. It is printed in the
// adopting project, where a bare `#5152` would read as that repo's own issue,
// so it names the plugin's repository.
const PUSH_GATING_POINTER = 'see thn-inc/claude-tweaks#5152';

// Check id -> remedy, in report order.
const CHECKS = Object.freeze({
  'draft-skip-no-ready-for-review': 'Workflow shape',
  'draft-skip-with-ci-source': 'Coexistence with the `ci` verification source',
  'paths-filter-no-always-reporting-job': 'Path filters',
  'no-cancel-in-progress-concurrency': 'Concurrency',
  'push-all-step-gated': PUSH_GATING_POINTER,
  'ci-source-job-not-in-workflow': 'Coexistence with the `ci` verification source',
  'ci-source-job-skipped-on-job-output': 'Coexistence with the `ci` verification source',
  'draft-skip-behind-job-output': 'Coexistence with the `ci` verification source',
});

// The plugin's own generated issue-tracking workflow (init Step 16): skipped
// while it is the current or an earlier generated version, reviewed once edited.
const GENERATED_TRACKING_WORKFLOW = 'track-issue-fixes.yml';

// Check 1: drafts are skipped, and the PR going ready never re-runs the job.
function checkNoReadyForReview({ shape, draftSkipIds }) {
  if (draftSkipIds.length === 0 || shape.types.includes('ready_for_review')) return null;
  return `job(s) ${draftSkipIds.join(', ')} skip drafts; types: ${shape.types.join(', ')}${shape.typesDeclared ? '' : ' (default)'}`;
}

// Check 2: a `ci` verification source names a workflow in which any job skips
// drafts. The detail names each source's declared job beside the skipping ids.
function checkCiSource({ entry, shape, draftSkipIds, ciSources, draftPr }) {
  if (ciSources === null || draftSkipIds.length === 0 || draftPr === 'mark-ready') return null;
  const suites = [...new Set(ciSources.filter((s) => namesWorkflow(s.workflow, entry.workflow, shape.name))
    .map((s) => (typeof s.job === 'string' ? `${s.suite} (job ${s.job})` : s.suite)))];
  if (suites.length === 0) return null;
  return `ci source ${suites.join(', ')} names this workflow; job(s) ${draftSkipIds.join(', ')} skip drafts; declare "draftPr": "mark-ready" to mark the PR ready for a CI verdict`;
}

// A reviewed, not-unparsed PR workflow with no filter, types that cover every PR
// head (opened and synchronize; undeclared types read as the default set, which
// has both) and a job with no `if:`: it reports on every PR, so a required check
// never waits on a paths filter.
const isAlwaysReporting = (row) => row.reasons.length === 0 && row.shape.prTrigger
  && row.shape.prFilters.length === 0 && ['opened', 'synchronize'].every((t) => row.shape.types.includes(t))
  && row.shape.jobs.some((j) => j.if === null);

// An unparsed workflow that could have been the always-reporting one: an
// unreadable file (its trigger is unknown), a PR workflow, or one whose PR
// trigger was not read.
const isPrCandidate = (row) => row.reasons.length > 0
  && (row.shape === null || row.shape.prTrigger || row.reasons.some((r) => PR_TRIGGER_UNREAD.has(r)));

// Check 3: a paths filter, and no other workflow reports on every PR. An
// unparsed workflow never counts; the ones that might have are named.
function checkPathsFilter({ row, shape, rows }) {
  const carried = [];
  for (const [trigger, keys] of Object.entries(shape.prFiltersByTrigger)) {
    const filters = keys.filter((k) => k === 'paths' || k === 'paths-ignore');
    if (filters.length > 0) carried.push(`${filters.join(', ')} on ${trigger}`);
  }
  if (!shape.prTrigger || carried.length === 0) return null;
  const others = rows.filter((r) => r !== row);
  if (others.some(isAlwaysReporting)) return null;
  const files = others.filter(isPrCandidate).map((r) => r.entry.workflow);
  return `${carried.join('; ')}; no always-reporting workflow${files.length > 0 ? ` (unparsed, not counted: ${files.join(', ')})` : ''}`;
}

// Check 4 applies to a PR workflow a push to the PR re-runs: types undeclared
// (the default set) or including `synchronize`. Only those runs get superseded.
const concurrencyApplies = (shape) => shape.prTrigger && shape.types.includes('synchronize');

// Check 4: such a workflow without workflow-level `cancel-in-progress: true`.
// An expression is not evaluated, and an unread concurrency is not guessed:
// either is unparsed for this check alone (the row's concurrencyReasons).
function checkConcurrency({ shape, row }) {
  if (!concurrencyApplies(shape) || row.concurrencyReasons.length > 0 || shape.concurrency === 'cancel-true') return null;
  if (shape.concurrency === 'absent') {
    return shape.jobs.some((j) => j.concurrency) ? 'job-level concurrency only' : 'no workflow-level concurrency';
  }
  if (shape.concurrency === 'no-cancel') return 'concurrency has no cancel-in-progress';
  return 'cancel-in-progress: false';
}

// Check 5 applies to push on every branch with no job-level `if:`.
function pushAllApplies(shape) {
  if (!shape.pushTrigger || shape.pushBranchesIgnore) return false;
  // GitHub's rule: a push trigger that defines only a tag filter (`tags` or
  // `tags-ignore`) never runs for branch pushes, so it is no push-all trigger.
  if (shape.pushTags && shape.pushBranches === 'absent') return false;
  if (shape.pushBranches !== 'absent' && shape.pushBranches !== 'all') return false;
  return !shape.jobs.some((j) => j.if !== null);
}

// Check 5: push on every branch, gated only at step level. A row whose step
// lists are not fully known (step alias) holds a check-5-only reason instead.
function checkPushStepGated({ shape, row }) {
  if (!pushAllApplies(shape) || row.stepAliasReasons.length > 0) return null;
  const n = shape.jobs.reduce((sum, j) => sum + j.stepIfCount, 0);
  return n > 0 ? `push on every branch; no job-level if:, ${n} step-level if:` : null;
}

// Per-workflow checks, in CHECKS order.
const WORKFLOW_CHECKS = [
  ['draft-skip-no-ready-for-review', checkNoReadyForReview],
  ['draft-skip-with-ci-source', checkCiSource],
  ['paths-filter-no-always-reporting-job', checkPathsFilter],
  ['no-cancel-in-progress-concurrency', checkConcurrency],
  ['push-all-step-gated', checkPushStepGated],
];

function isGeneratedTrackingWorkflow(entry) {
  if (basenameOf(entry.workflow) !== GENERATED_TRACKING_WORKFLOW || typeof entry.text !== 'string') return false;
  const rung = classifyExistingWorkflow(entry.text);
  return rung === 'current' || rung === 'prior-generated';
}

// The unparsed reasons that leave only check 4 unknown (checks 1, 2, 3 and 5 never
// read concurrency, so they still run on that workflow) are CONCURRENCY_ONLY, in
// ci-source-jobs.js; this file adds only the expression it does not evaluate.
// Every other region's tab and anchor reasons still suppress every check. Where
// check 4 does not apply they are dropped, since nothing reads the value.
const CANCEL_EXPRESSION = 'cancel-in-progress expression not evaluated';

// Check-5-only reason: a step list the normaliser could not fully know hides
// step-level `if:` lines, so the count is not trusted.
const STEP_ALIAS_REASON = 'step alias in jobs: step-level if: not counted';

// The three checks about declared `ci` sources, over one listed row. One
// finding per check; its detail joins the per-source texts with `; `, each
// source named once however many listed jobs it resolves to.
function ciSourceFindings({ sources, listRow, ciSkipped }) {
  const out = { 'ci-source-job-not-in-workflow': [], 'ci-source-job-skipped-on-job-output': [], 'draft-skip-behind-job-output': [] };
  for (const source of sources) {
    const { jobs } = resolveSource(source, [listRow]);
    if (jobs.length === 0) {
      if (listRow.unopened.length === 0) {
        out['ci-source-job-not-in-workflow'].push(`ci source ${source.suite} names job ${source.job}; no job of this workflow shows that name (jobs: ${listRow.listed.map((j) => j.name).join(', ')})`);
      }
      continue;
    }
    const gated = jobs.filter((j) => j.gate === 'needs-output');
    if (gated.length === 0) continue;
    const gatedBy = uniq(gated.flatMap((j) => j.gatedBy)).join(', ');
    const head = `ci source ${source.suite} (job ${source.job}) runs only when job(s) ${gatedBy} allow it`;
    if (ciSkipped === null || ciSkipped === undefined) {
      out['ci-source-job-skipped-on-job-output'].push(`${head}; without ciSkipped a skipped job runs the suite on this machine`);
    }
    const behind = gated.filter((j) => j.draftBehind);
    if (behind.length > 0) {
      const ids = uniq(behind.flatMap((j) => draftGatingJobs(j))).join(', ');
      out['draft-skip-behind-job-output'].push(`${head}; job ${ids} reads the PR's draft flag, and on a draft PR a skip is never a verdict`);
    }
  }
  return out;
}

// `workflows`: `{workflow, text}` or `{workflow, unreadable: reason}` entries,
// `workflow` the repo-display ID. `ciSources`: the declared `ci` sources, or
// null when no verify-scope.json was read (check 2 skipped). `ciSkipped`: the
// declaration's `'not-needed'` or null. `draftPr`: its `'mark-ready'` or null (check 2 is then not reported).
// Every shape is read first (through normalizeJobAnchors): check 3 looks across
// the whole reviewed set. A row's `reasons` suppress every check;
// `concurrencyReasons` only check 4; `stepAliasReasons` only check 5; a
// `jobs not listed:` reason (named from listCiJobs' row) only the three
// ci-source checks, which run after the five over listCiJobs, computed once.
function reviewWorkflows({ workflows, ciSources, ciSkipped = null, draftPr = null }) {
  const findings = [];
  const unparsed = [];
  const skipped = [];
  const rows = [];
  for (const entry of workflows) {
    if (isGeneratedTrackingWorkflow(entry)) { skipped.push(entry.workflow); continue; }
    if (typeof entry.text !== 'string') { rows.push({ entry, shape: null, reasons: [entry.unreadable], concurrencyReasons: [], stepAliasReasons: [] }); continue; }
    // Read the normalised text; a fatal normalisation reads the original, so the
    // reader's own `anchor or alias in jobs:` reason stands.
    const norm = normalizeJobAnchors(entry.text);
    const shape = readWorkflowShape(norm.fatal ? entry.text : norm.text);
    const partialStepJobs = norm.fatal ? [] : norm.partialStepJobs;
    const reasons = shape.unparsed.filter((r) => !CONCURRENCY_ONLY.has(r));
    if (shape.prTrigger && shape.jobs.some((j) => j.if !== null && classifyDraftCondition(j.if) === 'unparsed')) {
      reasons.push('draft condition not understood');
    }
    const concurrencyReasons = concurrencyApplies(shape) ? [
      ...shape.unparsed.filter((r) => CONCURRENCY_ONLY.has(r)),
      ...(shape.concurrency === 'cancel-expression' ? [CANCEL_EXPRESSION] : []),
    ] : [];
    const stepAliasReasons = partialStepJobs.length > 0 && pushAllApplies(shape) ? [STEP_ALIAS_REASON] : [];
    rows.push({ entry, shape, reasons, concurrencyReasons, stepAliasReasons });
  }
  // A source that declares no job names a workflow only; the three job checks skip it.
  const sourcesFor = (row) => (ciSources || []).filter((s) => typeof s.job === 'string' && namesWorkflow(s.workflow, row.entry.workflow, row.shape.name));
  const hasSources = rows.some((r) => r.shape !== null && r.reasons.length === 0 && r.shape.prTrigger && sourcesFor(r).length > 0);
  const listRows = hasSources ? listCiJobs(workflows) : [];
  for (const row of rows) {
    const { entry, shape, reasons } = row;
    const sources = reasons.length === 0 && shape.prTrigger ? sourcesFor(row) : [];
    const listRow = sources.length > 0 ? listRows.find((l) => l.workflow === entry.workflow) : undefined;
    const listed = listRow !== undefined && listRow.state === 'read';
    const notListed = listRow !== undefined && !listed ? [`jobs not listed: ${listRow.reason}`] : [];
    const named = [...reasons, ...row.concurrencyReasons, ...(reasons.length === 0 ? [...row.stepAliasReasons, ...notListed] : [])];
    if (named.length > 0) unparsed.push({ workflow: entry.workflow, reason: named.join('; ') });
    if (reasons.length > 0) continue;
    const draftSkipIds = shape.prTrigger
      ? shape.jobs.filter((j) => j.if !== null && classifyDraftCondition(j.if) === 'skip').map((j) => j.id)
      : [];
    const ctx = { entry, shape, draftSkipIds, ciSources, draftPr, row, rows };
    for (const [check, fn] of WORKFLOW_CHECKS) {
      const detail = fn(ctx);
      if (detail !== null) findings.push({ workflow: entry.workflow, check, remedy: CHECKS[check], detail });
    }
    if (!listed) continue;
    const texts = ciSourceFindings({ sources, listRow, ciSkipped });
    for (const [check, parts] of Object.entries(texts)) {
      if (parts.length > 0) findings.push({ workflow: entry.workflow, check, remedy: CHECKS[check], detail: parts.join('; ') });
    }
  }
  return { reviewed: rows.length, findings, unparsed, skipped };
}

function formatRemedy(remedy) {
  return remedy === PUSH_GATING_POINTER ? remedy : `\`_shared/ci-skips-drafts.md\` § ${remedy}`;
}

// path-guard options: `realpath` only when the caller injected one.
const guardOpts = (fsImpl, realpath) => (realpath ? { fsImpl, realpath } : { fsImpl });

// One workflow file's entry: `{workflow, text}`, or `{workflow, unreadable}`
// naming why it was not read. Containment runs for a plain file too: a parent
// directory can be the symlink.
function readWorkflowEntry(dir, name, rootReal, fsImpl, opts) {
  const workflow = `.github/workflows/${name}`;
  const leaf = resolveLeaf(path.join(dir, name), opts);
  if (leaf.state === 'dangling') return { workflow, unreadable: 'dangling symlink — not read' };
  if (leaf.state === 'unreadable') return { workflow, unreadable: `unreadable: ${leaf.code}` };
  if (leaf.state === 'missing') return { workflow, unreadable: 'vanished during the review' };
  if (!isPathContained(leaf.path, rootReal, { orEqual: true })) {
    return { workflow, unreadable: 'symlink resolves outside the checkout — not read' };
  }
  if (lstatType(leaf.path, { fsImpl }).type !== 'file') return { workflow, unreadable: 'not a regular file' };
  try {
    return { workflow, text: fsImpl.readFileSync(leaf.path, 'utf8') };
  } catch (err) {
    return { workflow, unreadable: `could not read: ${(err && err.code) || 'EUNKNOWN'}` };
  }
}

// path-guard's `missing` covers ENOENT and ENOTDIR; only ENOENT is absent. An
// ENOTDIR (a regular file where a parent directory belongs) is unreadable.
const isAbsent = (leaf) => leaf.state === 'missing' && leaf.code === 'ENOENT';
const isUnreadable = (leaf) => leaf.state === 'unreadable' || (leaf.state === 'missing' && !isAbsent(leaf));

// resolveLeaf(p), after `parent` is resolved first: a parent that resolves
// outside the checkout is `outside` with `parent: true`, and nothing under it
// is touched, leaf or not. Then an ENOENT leaf is absent only when its parent
// is absent or a real directory. A parent that resolves to a non-directory
// reads as ENOTDIR (an OS that reports a path under a regular file as ENOENT,
// win32, must not make that file read as absent); a dangling-symlink parent
// is `dangling` with `parent: true`; an unreadable parent is unreadable.
function resolveUnder(p, parent, rootReal, fsImpl, opts) {
  const up = resolveLeaf(parent, opts);
  if (up.state === 'resolved' && !isPathContained(up.path, rootReal, { orEqual: true })) return { state: 'outside', parent: true };
  const leaf = resolveLeaf(p, opts);
  if (!isAbsent(leaf)) return leaf;
  if (up.state === 'dangling') return { state: 'dangling', parent: true };
  if (up.state === 'unreadable') return up;
  if (up.state === 'resolved' && lstatType(up.path, { fsImpl }).type !== 'directory') return { state: 'missing', code: 'ENOTDIR' };
  return leaf;
}

// `.github/workflows/*.y{a,}ml` under `root`, sorted. A missing directory is
// an empty set; a directory that exists but cannot be listed (or is not a
// directory, or it or `.github` resolves outside the checkout) is an error,
// never empty.
function readWorkflowSet(root, { fsImpl = fs, realpath } = {}) {
  const opts = guardOpts(fsImpl, realpath);
  const rootReal = canonicalRealpath(root, opts);
  if (rootReal === null) return { ok: false, error: 'could not resolve --root' };
  const leaf = resolveUnder(path.join(root, '.github', 'workflows'), path.join(root, '.github'), rootReal, fsImpl, opts);
  if (isAbsent(leaf)) return { ok: true, workflows: [] };
  if (leaf.state === 'outside') return { ok: false, error: '.github/workflows: .github resolves outside the checkout — not read' };
  if (leaf.state === 'dangling') {
    return { ok: false, error: `.github/workflows: ${leaf.parent ? '.github is a dangling symlink' : 'dangling symlink'} — not read` };
  }
  if (isUnreadable(leaf)) return { ok: false, error: `.github/workflows: unreadable: ${leaf.code} — not read` };
  if (!isPathContained(leaf.path, rootReal, { orEqual: true })) {
    return { ok: false, error: '.github/workflows resolves outside the checkout — not read' };
  }
  if (lstatType(leaf.path, { fsImpl }).type !== 'directory') return { ok: false, error: '.github/workflows is not a directory' };
  let names;
  try {
    names = fsImpl.readdirSync(leaf.path);
  } catch (err) {
    return { ok: false, error: `.github/workflows could not be listed: ${(err && err.code) || 'EUNKNOWN'}` };
  }
  const dir = path.join(root, '.github', 'workflows');
  const workflows = names.filter((n) => /\.ya?ml$/i.test(n)).sort()
    .map((name) => readWorkflowEntry(dir, name, rootReal, fsImpl, opts));
  return { ok: true, workflows };
}

// The `ci` verification sources declared in `.claude-tweaks/verify-scope.json`:
// null when the file is absent (check 2 skipped), [] when declared without
// `ci`. A declaration that is invalid, unreadable, dangling or outside the
// checkout, or under a `.claude-tweaks` that resolves outside it, is an error,
// never absent.
function readCiSources(root, { fsImpl = fs, realpath } = {}) {
  const opts = guardOpts(fsImpl, realpath);
  const rootReal = canonicalRealpath(root, opts);
  if (rootReal === null) return { ok: false, errors: ['could not resolve --root'] };
  const leaf = resolveUnder(path.join(root, '.claude-tweaks', 'verify-scope.json'), path.join(root, '.claude-tweaks'), rootReal, fsImpl, opts);
  if (isAbsent(leaf)) return { ok: true, ciSources: null, ciSkipped: null, draftPr: null };
  if (leaf.state === 'outside') return { ok: false, errors: ['verify-scope.json: .claude-tweaks resolves outside the checkout — not read'] };
  if (leaf.state === 'dangling') {
    return { ok: false, errors: [`verify-scope.json: ${leaf.parent ? '.claude-tweaks is a dangling symlink' : 'dangling symlink'} — not read`] };
  }
  if (isUnreadable(leaf)) return { ok: false, errors: [`verify-scope.json: unreadable: ${leaf.code}`] };
  if (!isPathContained(leaf.path, rootReal, { orEqual: true })) {
    return { ok: false, errors: ['verify-scope.json: resolves outside the checkout — not read'] };
  }
  const parsed = readDeclaration(leaf.path, fsImpl);
  if (!parsed.ok) return { ok: false, errors: parsed.errors };
  if (parsed.missing) return { ok: true, ciSources: null, ciSkipped: null, draftPr: null };
  const ciSkipped = parsed.decl.ciSkipped === 'not-needed' ? 'not-needed' : null;
  const draftPr = parsed.decl.draftPr === 'mark-ready' ? 'mark-ready' : null;
  if (parsed.decl.ci === null) return { ok: true, ciSources: [], ciSkipped, draftPr };
  return { ok: true, ciSources: Object.entries(parsed.decl.ci).map(([suite, s]) => ({ suite, workflow: s.workflow, job: s.job })), ciSkipped, draftPr };
}

// The declaration file `--write` / `--apply` of init-verify-scope.js may touch,
// through the same leaf-and-parent calls readCiSources makes, plus a refusal of a
// symlink at the leaf (a rename onto it would replace the link) unless the
// caller only reports the file as present and never writes through it
// (`allowSymlinkLeaf`; a link resolving outside the checkout is still refused).
// `{ ok: true, path, present }` or `{ ok: false, error, outside }` naming the
// path; `outside` is true when `.claude-tweaks` or the leaf resolves outside the
// checkout (a read there would read a file outside it).
function resolveDeclarationTarget(root, { fsImpl = fs, realpath, allowSymlinkLeaf = false } = {}) {
  const target = path.join(root, '.claude-tweaks', 'verify-scope.json');
  const opts = guardOpts(fsImpl, realpath);
  const rootReal = canonicalRealpath(root, opts);
  if (rootReal === null) return { ok: false, error: 'could not resolve --root', outside: false };
  const leaf = resolveUnder(target, path.join(root, '.claude-tweaks'), rootReal, fsImpl, opts);
  const refuse = (why, outside = false) => ({ ok: false, error: `${target}: ${why} — not touched`, outside });
  if (leaf.state === 'outside') return refuse('.claude-tweaks resolves outside the checkout', true);
  if (leaf.state === 'dangling') return refuse(leaf.parent ? '.claude-tweaks is a dangling symlink' : 'dangling symlink');
  if (isUnreadable(leaf)) return refuse(`unreadable: ${leaf.code}`);
  if (isAbsent(leaf)) return { ok: true, path: target, present: false };
  if (!isPathContained(leaf.path, rootReal, { orEqual: true })) return refuse('resolves outside the checkout', true);
  if (!allowSymlinkLeaf && lstatType(target, { fsImpl }).type === 'symlink') return refuse('is a symlink');
  return { ok: true, path: target, present: true };
}

module.exports = {
  resolveDeclarationTarget, CHECKS, GENERATED_TRACKING_WORKFLOW, STEP_ALIAS_REASON, classifyDraftCondition, reviewWorkflows, formatRemedy, readWorkflowSet, readCiSources, guardOpts,
};
