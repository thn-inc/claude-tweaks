// plugin/bin/lib/init/ci-source-proposal.js — which declared test suites an
// existing pull-request workflow job can be proposed as the `ci` verification
// source of (#6452). proposeCiSources takes the declaration's checks.tests
// (a command string, a {suite: command} map or null), whether it is
// tool-scoped, the declared ci / localRuns / ciSkipped values, the rows
// listCiJobs returned, the root package.json scripts and any unreadable entries
// the caller already knows; it returns the proposals, the suites it declines
// with the reason, and the localRuns / ciSkipped offers that follow.
//
// A job is proposed only when exactly one always-reporting job runs the suite's
// command verbatim: a step's first line equals the command (trimmed), or is
// `npm|pnpm|yarn test` while the root `test` script is that command, or
// `npm|pnpm|yarn run {s}` for a root script {s} that is that command. A step
// under a step-level `if:`, a `working-directory:` or a job `defaults:` never
// matches and only makes its job a candidate. A wrong proposal is expensive: a
// verify against a ci source that never reports (a skipped job, a path-filtered
// workflow, a run that waits on a draft) waits out waitSeconds on every verify
// and then reads as a failure, so each uncertainty is a reason, never a guess.
// Pure: no fs, no spawn, no run history.
'use strict';

const { resolveSource, draftGatingJobs, classifyDraftCondition, onlyTestsJobOutputs } =require('./ci-source-jobs');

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
};
const WARNINGS = {
  otherIf: (text) => `job-level if: ${text} can skip the job; a skipped job leaves no verdict`,
  branches: 'runs only for PRs into the filtered branches',
};

const RUNNERS = ['npm', 'pnpm', 'yarn'];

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

// { matches, near }: [{ row, job }] for the PR rows' listed jobs.
function judgeJobs(rows, command, rootScripts) {
  const texts = runnersOf(command, rootScripts);
  const matches = [];
  const near = [];
  for (const row of rows) {
    if (row.prTrigger !== true) continue;
    for (const job of row.listed) {
      const hit = job.steps.filter((s) => isRunStep(s) && texts.has(s.value.trim()));
      if (hit.length === 0) continue;
      const clean = !job.defaults && hit.some((s) => !s.conditional && !s.workdir);
      (clean ? matches : near).push({ row, job });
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
// 'needs-output' (built only from tests of other jobs' outputs, onlyTestsJobOutputs)
// or 'other' (anything else can skip the job for its own reason).
function ifKind(text) {
  const draft = classifyDraftCondition(text);
  if (draft !== 'none') return draft;
  return onlyTestsJobOutputs(text) ? 'needs-output' : 'other';
}

// A job a skipped run is expected of: it has an `if:` and every one tests only job outputs.
const onlyNeedsOutput = (job) => job.ifs.length > 0 && job.ifs.every((t) => ifKind(t) === 'needs-output');

// The reason one single matching job cannot be proposed, or null.
function singleJobReason({ row, job }) {
  if (job.templated) return REASONS.templated(job.template);
  if (row.prFilters.includes('paths') || row.prFilters.includes('paths-ignore')) return REASONS.paths;
  if (!row.types.includes('synchronize')) return REASONS.noSynchronize;
  const kinds = job.ifs.map(ifKind);
  if (job.gate === 'draft') return REASONS.draft;
  if (kinds.includes('draft-only') || kinds.includes('unparsed')) return REASONS.ownDraft;
  if (job.gate === 'needs-output' && job.draftBehind) return REASONS.draftBehind(draftGatingJobs(job).join(', '));
  return null;
}

function warningsOf({ row, job }) {
  const out = [];
  for (const text of job.ifs) if (ifKind(text) === 'other') out.push(WARNINGS.otherIf(text));
  if (row.prFilters.includes('branches') || row.prFilters.includes('branches-ignore')) out.push(WARNINGS.branches);
  return out;
}

function suitesOf(tests, toolScoped) {
  if (toolScoped || tests === null || tests === undefined) return [];
  // readDeclaration refuses a non-string suite command (declaration.js: ok:false), so every command is a string here.
  if (typeof tests === 'string') return [['tests', tests]];
  return Object.entries(tests);
}

function proposeCiSources({ tests, toolScoped, ci, localRuns, ciSkipped, rows, rootScripts, extraUnreadable }) {
  const declared = ci && typeof ci === 'object' ? ci : {};
  const unreadable = unreadableOf(rows, extraUnreadable);
  const proposed = [];
  const proposedJobs = [];
  const notProposed = [];
  const sourced = [];
  for (const [suite, command] of suitesOf(tests, toolScoped)) {
    if (declared[suite]) { sourced.push(suite); continue; }
    const { matches, near } = judgeJobs(rows, command, rootScripts);
    const reject = (reason, candidates) => notProposed.push({ suite, reason, candidates });
    if (matches.length === 0 && near.length > 0) { reject(REASONS.near, near.map((m) => m.job.name)); continue; }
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
    unreadable,
    prWorkflows: rows.filter((r) => r.prTrigger === true).length,
  };
}

module.exports = { proposeCiSources, REASONS, WARNINGS };
