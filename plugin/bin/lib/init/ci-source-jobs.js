// plugin/bin/lib/init/ci-source-jobs.js — the jobs a pull request run shows
// (#6452). listCiJobs turns readWorkflowSet's entries into one row per workflow
// file, each with the jobs that file contributes to a pull request run (a local
// reusable workflow's jobs listed under the caller as `{caller} / {callee}`),
// their gates (draft skip, an `if:` on another job's outputs, other, none) and
// whether a gating job reads the draft flag. resolveSource finds the listed jobs
// a declared `ci` source names; draftGatingJobs names the gating jobs that read
// the draft flag. Pure: no fs, no spawn, and no YAML reading of its own — the
// text goes through normalizeJobAnchors, readWorkflowShape and readWorkflowFacts
// (merge-verification.js, ci-audit/workflow-facts.js), the one place each is
// parsed. classifyDraftCondition, CONCURRENCY_ONLY, PR_TRIGGER_UNREAD, basenameOf,
// namesWorkflow (the one rule for a source naming a workflow) and uniq live here
// so ci-workflow-review.js can import them, with listCiJobs, resolveSource and
// draftGatingJobs, without a require cycle.
'use strict';

const { normalizeJobAnchors, readWorkflowShape, DRAFT_REF } = require('../merge-verification');
const { readWorkflowFacts } = require('../ci-audit/workflow-facts');
const { matchesJobTemplate } = require('../verify/ci-source');

const D = String.raw`github\.event\.pull_request(?:\.draft|\[[ \t]*'draft'[ \t]*\]|\[[ \t]*"draft"[ \t]*\])`;
const SKIP = new RegExp(String.raw`^(?:![ \t]*${D}|${D}[ \t]*==[ \t]*false|${D}[ \t]*!=[ \t]*true)$`);
const DRAFT_ONLY = new RegExp(String.raw`^(?:${D}[ \t]*==[ \t]*true|${D}[ \t]*!=[ \t]*false)$`);

// `s` split on `&&` at paren depth 0 outside quotes, in one pass; null when a
// quote never closes or the parens do not balance.
function splitTopLevelAnd(s) {
  const clauses = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote !== null) { if (c === quote) quote = null; continue; }
    if (c === "'" || c === '"') quote = c;
    else if (c === '(') depth++;
    else if (c === ')') { if (--depth < 0) return null; }
    else if (c === '&' && s[i + 1] === '&' && depth === 0) {
      clauses.push(s.slice(start, i).trim());
      start = i + 2;
      i++;
    }
  }
  if (quote !== null || depth !== 0) return null;
  clauses.push(s.slice(start).trim());
  return clauses;
}

// A job `if:` as 'skip' (the job never runs on a draft), 'draft-only' (it runs
// only on drafts), 'none' (no draft reference) or 'unparsed' (a draft reference
// in a shape not recognised whole: `||`, a function around it, a reversed
// comparison, mixed polarity). Never guesses a polarity.
function classifyDraftCondition(expr) {
  let s = String(expr).trim();
  if (s.startsWith('${{') && s.endsWith('}}')) s = s.slice(3, -2).trim();
  if (!DRAFT_REF.test(s)) return 'none';
  if (s.includes('${{') || s.includes('||')) return 'unparsed';
  const clauses = splitTopLevelAnd(s);
  if (clauses === null) return 'unparsed';
  let skip = 0;
  let draftOnly = 0;
  for (const clause of clauses) {
    if (!DRAFT_REF.test(clause)) continue;
    if (SKIP.test(clause)) skip++;
    else if (DRAFT_ONLY.test(clause)) draftOnly++;
    else return 'unparsed';
  }
  if (skip > 0 && draftOnly === 0) return 'skip';
  if (draftOnly > 0 && skip === 0) return 'draft-only';
  return 'unparsed';
}

// The unparsed reasons that leave only the concurrency check unknown: the
// reader's workflow-level concurrency reasons, the concurrency: region's own tab
// and anchor-or-alias reasons among them. Every other region's reason still
// leaves the workflow unread.
const CONCURRENCY_ONLY = new Set([
  'concurrency not read', 'cancel-in-progress value not read',
  'tab indentation in concurrency:', 'anchor or alias in concurrency:',
]);

// The reader reasons that leave a workflow's PR trigger unknown.
const PR_TRIGGER_UNREAD = new Set(['pull_request trigger not read', 'on: block not read', 'tab indentation in on:', 'anchor or alias in on:']);

const NEEDS_OUTPUT = /\bneeds\.([A-Za-z_][A-Za-z0-9_-]*)\.outputs\./;
const WORKFLOWS_DIR = '.github/workflows/';
const GATES = ['draft', 'needs-output', 'other', 'always'];

const basenameOf = (workflow) => workflow.slice(workflow.lastIndexOf('/') + 1);
const uniq = (list) => [...new Set(list)];

// A declared source's `workflow` names a workflow by file name, repo path or `name:`.
const namesWorkflow = (declared, workflowPath, name) => declared === basenameOf(workflowPath)
  || declared === workflowPath || (name !== null && declared === name);

// One entry read once: the shape and facts of the normalised text, or why not.
function readEntry(entry) {
  const base = { entry, shape: null, facts: null, partialStepJobs: [], state: 'unread', reason: '', prTrigger: null };
  if (typeof entry.text !== 'string') return { ...base, reason: String(entry.unreadable) };
  const norm = normalizeJobAnchors(entry.text);
  if (norm.fatal) return { ...base, reason: 'anchor or alias in jobs:' };
  const shape = readWorkflowShape(norm.text);
  const facts = readWorkflowFacts(norm.text);
  const reasons = uniq([...shape.unparsed, ...facts.unparsed].filter((r) => !CONCURRENCY_ONLY.has(r)));
  const triggerRead = !shape.unparsed.some((r) => PR_TRIGGER_UNREAD.has(r));
  const read = {
    ...base, shape, facts, partialStepJobs: norm.partialStepJobs, prTrigger: triggerRead ? shape.prTrigger === true : null,
  };
  if (reasons.length > 0) return { ...read, reason: reasons.join('; ') };
  return { ...read, state: 'read' };
}

const classifyIf = (text) => {
  if (classifyDraftCondition(text) === 'skip') return 'draft';
  return NEEDS_OUTPUT.test(text) ? 'needs-output' : 'other';
};

// The job-level `if:` of `id` in `parsed`'s shape, or null.
const ifOf = (parsed, id) => {
  const j = parsed.shape.jobs.find((s) => s.id === id);
  return j && typeof j.if === 'string' ? j.if : null;
};

// Gating ids of `ifText` that sit in `parsed`'s file, and the subset of them
// whose shape job reads the draft flag.
function gatingOf(parsed, ifText) {
  if (classifyIf(ifText) !== 'needs-output') return { ids: [], draft: [] };
  const ids = [];
  const re = new RegExp(NEEDS_OUTPUT.source, 'g');
  for (let m = re.exec(ifText); m !== null; m = re.exec(ifText)) ids.push(m[1]);
  const draft = ids.filter((id) => (parsed.shape.jobs.find((s) => s.id === id) || {}).draftReference === true);
  return { ids: uniq(ids), draft: uniq(draft) };
}

// listed job -> the gatedBy ids whose job reads the draft flag.
const DRAFT_GATING = new WeakMap();

// `parts`: [{ parsed, fjob }] caller first; the steps, stepsKnown and defaults
// come from the last part (the job that holds the steps).
function listedJob(parts, names) {
  const ifs = [];
  const gatedBy = [];
  const draftGated = [];
  for (const { parsed, fjob } of parts) {
    const text = ifOf(parsed, fjob.id);
    if (text === null) continue;
    ifs.push(text);
    const g = gatingOf(parsed, text);
    gatedBy.push(...g.ids);
    draftGated.push(...g.draft);
  }
  const kinds = ifs.map(classifyIf);
  const holder = parts[parts.length - 1];
  const templated = parts.some(({ fjob }) => fjob.name.includes('${{') || fjob.matrix);
  const template = !templated ? null : parts.map(({ fjob }) => {
    if (fjob.name.includes('${{')) return fjob.name;
    return fjob.matrix ? `${fjob.name} (\${{ matrix }})` : fjob.name;
  }).join(' / ');
  const job = {
    name: names.join(' / '),
    templated,
    template,
    gate: GATES.find((g) => g === 'always' || kinds.includes(g)),
    gatedBy: uniq(gatedBy),
    draftBehind: draftGated.length > 0,
    ifs,
    jobId: parts[0].fjob.id,
    calleeFile: parts.length > 1 ? basenameOf(parts[1].parsed.entry.workflow) : null,
    calleeJobId: parts.length > 1 ? holder.fjob.id : null,
    steps: holder.fjob.steps,
    stepsKnown: !holder.parsed.partialStepJobs.includes(holder.fjob.id),
    defaults: holder.fjob.defaults === true || holder.parsed.facts.defaultsDeclared === true,
  };
  DRAFT_GATING.set(job, uniq(draftGated));
  return job;
}

// A job's `uses` as { local: file path in the set } or { remote, reason }.
function calleePath(uses) {
  const rel = uses.startsWith('./') ? uses.slice(2) : null;
  if (rel === null) return null;
  return rel.startsWith(WORKFLOWS_DIR) && !rel.slice(WORKFLOWS_DIR.length).includes('/') ? rel : '';
}

function listRow(parsed, byPath) {
  const { entry, shape } = parsed;
  const row = {
    workflow: entry.workflow,
    basename: basenameOf(entry.workflow),
    name: shape ? shape.name : null,
    state: parsed.state,
    reason: parsed.reason,
    prTrigger: parsed.prTrigger,
    types: shape ? shape.types : [],
    prFilters: shape ? shape.prFilters : [],
    partialStepJobs: parsed.partialStepJobs,
    unopened: [],
    listed: [],
  };
  if (parsed.state !== 'read') return row;
  const addUnopened = (file, reason) => {
    if (!row.unopened.some((u) => u.file === file && u.reason === reason)) row.unopened.push({ file, reason });
  };
  for (const fjob of parsed.facts.jobs) {
    const caller = { parsed, fjob };
    if (fjob.uses === null) {
      if (row.prTrigger === true) row.listed.push(listedJob([caller], [fjob.name]));
      continue;
    }
    if (fjob.uses === '') { addUnopened('', 'reusable workflow not read'); continue; }
    const target = calleePath(fjob.uses);
    if (target === null) { addUnopened(fjob.uses, 'remote reusable workflow not opened'); continue; }
    const callee = target === '' ? undefined : byPath.get(target);
    if (callee === undefined) { addUnopened(fjob.uses, 'reusable workflow file not found'); continue; }
    if (callee.state !== 'read') { addUnopened(fjob.uses, callee.reason); continue; }
    for (const cjob of callee.facts.jobs) {
      if (cjob.uses !== null) { addUnopened(fjob.uses, 'nested reusable workflow not opened'); continue; }
      if (row.prTrigger === true) row.listed.push(listedJob([caller, { parsed: callee, fjob: cjob }], [fjob.name, cjob.name]));
    }
  }
  return row;
}

// `workflows`: readWorkflowSet(...).workflows. One row per entry, in input order.
function listCiJobs(workflows) {
  const parsed = workflows.map(readEntry);
  const byPath = new Map(parsed.map((p) => [p.entry.workflow, p]));
  return parsed.map((p) => listRow(p, byPath));
}

// The gatedBy ids of `job` whose job reads the draft flag. Throws for an object
// listCiJobs did not return: a copy keeps draftBehind but loses the ids.
function draftGatingJobs(job) {
  const ids = DRAFT_GATING.get(job);
  if (ids === undefined) throw new Error('draftGatingJobs needs a listed job returned by listCiJobs, not a copy of one');
  return [...ids];
}

// The rows `source.workflow` names (file name, repo path or workflow name) and
// their listed jobs `source.job` names, by exact name or by template.
function resolveSource(source, rows) {
  const workflows = rows.filter((r) => namesWorkflow(source.workflow, r.workflow, r.name));
  const jobs = workflows.flatMap((r) => r.listed)
    .filter((j) => j.name === source.job || (j.templated && matchesJobTemplate(j.template, source.job)));
  return { workflows, jobs };
}

module.exports = {
  listCiJobs, resolveSource, draftGatingJobs, classifyDraftCondition, CONCURRENCY_ONLY, PR_TRIGGER_UNREAD, basenameOf, namesWorkflow, uniq,
};
