// plugin/bin/lib/init/ci-source-proposal.js — which declared test suites an
// existing pull-request workflow job can be proposed as the `ci` verification
// source of (#6452). proposeCiSources takes the declaration's checks.tests
// (a command string, a {suite: command} map or null), whether it is
// tool-scoped, the declared ci / localRuns / ciSkipped / draftPr values, the rows
// listCiJobs returned, the root package.json scripts and any unreadable entries
// the caller already knows; it returns the proposals, the suites it declines
// with the reason, and the localRuns / ciSkipped / draftPr offers that follow.
// draftPr is offered only when draftSkipWithCiSource says a draft-skipping
// workflow is named by a ci source.
//
// A job is proposed only when exactly one always-reporting job runs the suite's
// command verbatim: a step's first line equals the command (trimmed), or is
// `npm|pnpm|yarn test` while the root `test` script is that command, or
// `npm|pnpm|yarn run {s}` for a root script {s} that is that command. A step
// under a step-level `if:`, a `working-directory:` or a job `defaults:` never
// matches and only makes its job a candidate; so does a step that may not fail
// its job (a step or job `continue-on-error:`, a `shell:` other than bash or sh,
// or no `shell:` where the suite command is not the step's last command line and
// the job's runs-on: is not a plain `ubuntu-`/`macos-` scalar — Windows' default
// pwsh reports only the last command's exit code), a job whose step list is not
// fully known (stepsKnown false), a job with an `if:` that reads
// `needs.{id}.outputs` for an id outside that job's own `needs:` (an output that
// is always empty), and any job of a
// workflow whose only PR trigger is pull_request_target. ciSkipped is offered
// only when every `if:` of the job tests only outputs of jobs in its `needs:`,
// and each such gating job is one that skips only on its own gate (no `if:`, no
// `needs:`, no `uses:`); otherwise a warning says why. A wrong proposal is expensive: a
// verify against a ci source that never reports (a skipped job, a path-filtered
// workflow, a run that waits on a draft) waits out waitSeconds on every verify
// and then reads as a failure, so each uncertainty is a reason, never a guess.
// Pure: no fs, no spawn, no run history.
'use strict';

const { resolveSource, draftGatingJobs, classifyDraftCondition, onlyTestsJobOutputs } = require('./ci-source-jobs');

// The reason and warning strings, one source for the CLI output and the prose test.
const REASONS = {
  near: 'a step runs it under a step-level if:, a working-directory or defaults: — not judged',
  notRead: (files) => `not judged: ${files} was not read`,
  none: 'no PR workflow job runs this command',
  several: 'more than one job runs it',
  templated: (template) => `the job's name depends on a matrix or an expression — declare it by hand as ${template}`,
  paths: 'the workflow has a paths filter, so some PRs get no run and each verify would wait out waitSeconds',
  noSynchronize: 'the workflow does not run on a push to the PR',
  draft: 'the job skips draft PRs',
  ownDraft: "the job's own if: reads the PR's draft flag — not judged",
  draftBehind: (ids) => `job ${ids} reads the PR's draft flag and decides whether this job runs`,
  mayNotFail: 'continue-on-error, or a shell other than bash or sh, may let a failing run pass — not judged',
  partialSteps: "the job's steps are not fully read (a step alias or merge key) — not judged",
  targetOnly: "the workflow's only PR trigger is pull_request_target, which runs the base branch's workflow — not judged",
  outsideNeeds: "the job's if: reads an output of a job it does not wait on — not judged",
};
const WARNINGS = {
  otherIf: (text) => `job-level if: ${text} can skip the job; a skipped job leaves no verdict`,
  branches: 'runs only for PRs into the filtered branches',
  gatingSkips: (ids) => `job ${ids}, which it waits on, can itself be skipped; a skipped job leaves no verdict`,
};

const RUNNERS = ['npm', 'pnpm', 'yarn'];
// The shells GitHub runs fail-fast (`bash --noprofile --norc -eo pipefail {0}`, `sh -e {0}`).
const FAIL_FAST_SHELLS = new Set(['bash', 'sh']);
// GitHub-hosted runner labels whose default shell (no `shell:` key) is `bash -e`; Windows' is pwsh.
const BASH_DEFAULT_RUNNERS = ['ubuntu-', 'macos-'];

// The step texts (trimmed) that run `command`.
function runnersOf(command, rootScripts) {
  const want = command.trim();
  const texts = new Set([want]);
  const scripts = rootScripts && typeof rootScripts === 'object' ? rootScripts : {};
  const same = (v) => typeof v === 'string' && v.trim() === want;
  if (same(scripts.test)) for (const r of RUNNERS) texts.add(`${r} test`);
  for (const [key, text] of Object.entries(scripts)) {
    if (same(text)) for (const r of RUNNERS) texts.add(`${r} run ${key}`);
  }
  return texts;
}

const isRunStep = (step) => step.kind === 'command' && typeof step.value === 'string';

// A step that fails its job when its command fails: no continue-on-error, and
// a fail-fast shell — `shell: bash` or `sh`, or no `shell:` key when every
// default shell reports the suite's exit code (the suite command is the step's
// last command line, lastLine) or the job's plain runs-on: is a bash-default runner.
function failsJob(s, job, texts) {
  if (s.continueOnError === true) return false;
  if (s.shell !== null && s.shell !== undefined) return FAIL_FAST_SHELLS.has(s.shell);
  if (typeof s.lastLine === 'string' && texts.has(s.lastLine.trim())) return true;
  return typeof job.runsOn === 'string' && BASH_DEFAULT_RUNNERS.some((p) => job.runsOn.startsWith(p));
}

// Why a listed job whose steps run the command is only a candidate, or null
// when it matches. Returns the first failing check, and that check's reason is
// the one shown to the user. The defaults:, step-level if: and working-directory
// checks come first because their reason ("not judged", spec Deliverable 5)
// takes precedence over the later, more specific ones.
function nearReason(row, job, hit, texts) {
  if (job.defaults || !hit.some((s) => !s.conditional && !s.workdir)) return REASONS.near;
  if (!Array.isArray(row.prTriggers) || !row.prTriggers.includes('pull_request')) return REASONS.targetOnly;
  if (job.stepsKnown === false) return REASONS.partialSteps;
  if (job.continueOnError || !hit.some((s) => !s.conditional && !s.workdir && failsJob(s, job, texts))) return REASONS.mayNotFail;
  // An output of a job outside the `if:`'s own job's needs: is always empty: the job may never run.
  if ((job.ifGates || []).some((g) => g.inNeeds === false)) return REASONS.outsideNeeds;
  return null;
}

// { matches: [{ row, job }], near: [{ row, job, reason }] } for the PR rows' listed jobs.
function judgeJobs(rows, command, rootScripts) {
  const texts = runnersOf(command, rootScripts);
  const matches = [];
  const near = [];
  for (const row of rows) {
    if (row.prTrigger !== true) continue;
    for (const job of row.listed) {
      const hit = job.steps.filter((s) => isRunStep(s) && texts.has(s.value.trim()));
      if (hit.length === 0) continue;
      const reason = nearReason(row, job, hit, texts);
      if (reason === null) matches.push({ row, job });
      else near.push({ row, job, reason });
    }
  }
  return { matches, near };
}

function unreadableOf(rows, extraUnreadable) {
  const out = [...(Array.isArray(extraUnreadable) ? extraUnreadable : [])];
  for (const row of rows) {
    if (row.state === 'unread' && row.prTrigger !== false) out.push({ workflow: row.workflow, reason: row.reason });
    if (row.prTrigger !== true) continue;
    for (const u of row.unopened) out.push({ workflow: u.file, reason: u.reason });
    if (row.partialStepJobs.length > 0) out.push({ workflow: row.workflow, reason: 'step alias in jobs: steps not fully read' });
  }
  return out;
}

// One own `if:` as 'skip' | 'draft-only' | 'unparsed' (it reads the draft flag),
// 'needs-output' (built only from tests of other jobs' outputs, onlyTestsJobOutputs,
// every one of a job in the `needs:` of the job the `if:` sits on — `gate`, the
// listed job's ifGates entry for it) or 'other' (anything else can skip the job
// for its own reason; an output of a job outside `needs:` is always empty).
function ifKind(text, gate) {
  const draft = classifyDraftCondition(text);
  if (draft !== 'none') return draft;
  if (!onlyTestsJobOutputs(text)) return 'other';
  return gate && gate.inNeeds === false ? 'other' : 'needs-output';
}

const kindsOf = (job) => job.ifs.map((t, i) => ifKind(t, (job.ifGates || [])[i]));

// The gating ids of the job's job-output `if:`s that can skip for a reason of
// their own (ci-source-jobs.js isPlainJob), file order, deduped.
const gatingSkipsOf = (job) => [...new Set(kindsOf(job)
  .flatMap((k, i) => (k === 'needs-output' ? ((job.ifGates || [])[i] || { canSkip: [] }).canSkip : [])))];

// A job a skipped run is expected of: it has an `if:`, every one tests only job
// outputs, and no gating job it names can be skipped for its own reason.
const onlyNeedsOutput = (job) => job.ifs.length > 0 && kindsOf(job).every((k) => k === 'needs-output')
  && gatingSkipsOf(job).length === 0;

// The reason one single matching job cannot be proposed, or null. Every branch
// is a hard decline (a wrong proposal stalls every verify — spec Gotchas "A wrong
// proposal is expensive"); the first true condition supplies the one reason shown.
// Order: the job's identity (templated name), the workflow's filters, then the
// job's own skip gates, most specific first (ci-source-jobs.js GATES).
function singleJobReason({ row, job }) {
  if (job.templated) return REASONS.templated(job.template);
  if (row.prFilters.includes('paths') || row.prFilters.includes('paths-ignore')) return REASONS.paths;
  if (!row.types.includes('synchronize')) return REASONS.noSynchronize;
  const kinds = kindsOf(job);
  if (job.gate === 'draft') return REASONS.draft;
  if (kinds.includes('draft-only') || kinds.includes('unparsed')) return REASONS.ownDraft;
  if (job.gate === 'needs-output' && job.draftBehind) return REASONS.draftBehind(draftGatingJobs(job).join(', '));
  return null;
}

function warningsOf({ row, job }) {
  const out = [];
  const kinds = kindsOf(job);
  job.ifs.forEach((text, i) => { if (kinds[i] === 'other') out.push(WARNINGS.otherIf(text)); });
  const skips = gatingSkipsOf(job);
  if (skips.length > 0) out.push(WARNINGS.gatingSkips(skips.join(', ')));
  if (row.prFilters.includes('branches') || row.prFilters.includes('branches-ignore')) out.push(WARNINGS.branches);
  return out;
}

function suitesOf(tests, toolScoped) {
  if (toolScoped || tests === null || tests === undefined) return [];
  // readDeclaration refuses a non-string suite command (declaration.js: ok:false), so every command is a string here.
  if (typeof tests === 'string') return [['tests', tests]];
  return Object.entries(tests);
}

function proposeCiSources({ tests, toolScoped, ci, localRuns, ciSkipped, draftPr, draftSkipWithCiSource, rows, rootScripts, extraUnreadable }) {
  const declared = ci && typeof ci === 'object' ? ci : {};
  const unreadable = unreadableOf(rows, extraUnreadable);
  const proposed = [];
  const proposedJobs = [];
  const notProposed = [];
  const sourced = [];
  for (const [suite, command] of suitesOf(tests, toolScoped)) {
    // Own-property check: a suite named `constructor` or `toString` must not read as sourced via Object.prototype.
    if (Object.hasOwn(declared, suite) && declared[suite]) { sourced.push(suite); continue; }
    const { matches, near } = judgeJobs(rows, command, rootScripts);
    const reject = (reason, candidates) => notProposed.push({ suite, reason, candidates });
    // Several candidates with different reasons: the first candidate's (file and job order) is the one reason.
    if (matches.length === 0 && near.length > 0) { reject(near[0].reason, near.map((m) => m.job.name)); continue; }
    if (matches.length === 0 && unreadable.length > 0) { reject(REASONS.notRead(unreadable.map((u) => u.workflow).join(', ')), []); continue; }
    if (matches.length === 0) { reject(REASONS.none, []); continue; }
    if (matches.length > 1) { reject(REASONS.several, matches.map((m) => m.job.name)); continue; }
    const reason = singleJobReason(matches[0]);
    if (reason !== null) { reject(reason, [matches[0].job.name]); continue; }
    proposed.push({ suite, workflow: matches[0].row.basename, job: matches[0].job.name, warnings: warningsOf(matches[0]) });
    proposedJobs.push(matches[0].job);
  }
  let skipped = [];
  if (ciSkipped === null || ciSkipped === undefined) {
    skipped = proposed.filter((p, i) => onlyNeedsOutput(proposedJobs[i])).map((p) => p.suite);
    for (const suite of sourced) {
      // `sourced` holds only suites with an own declared[suite], so this read is never inherited.
      const { jobs } = resolveSource(declared[suite], rows);
      if (jobs.length > 0 && jobs.every(onlyNeedsOutput)) skipped.push(suite);
    }
  }
  const hasCi = Object.keys(declared).length > 0 || proposed.length > 0;
  return {
    proposed,
    notProposed,
    localRuns: hasCi && (localRuns === null || localRuns === undefined),
    ciSkipped: skipped,
    draftPr: hasCi && draftSkipWithCiSource === true && (draftPr === null || draftPr === undefined),
    unreadable,
    prWorkflows: rows.filter((r) => r.prTrigger === true).length,
  };
}

module.exports = { proposeCiSources, REASONS, WARNINGS };
