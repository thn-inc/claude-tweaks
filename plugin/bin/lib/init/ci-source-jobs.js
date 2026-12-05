// plugin/bin/lib/init/ci-source-jobs.js — the jobs a pull request run shows
// (#6452). listCiJobs turns readWorkflowSet's entries into one row per workflow
// file, each with the jobs that file contributes to a pull request run (a local
// reusable workflow's jobs listed under the caller as `{caller} / {callee}`),
// their gates (draft skip, an `if:` on another job's outputs, other, none),
// whether a gating job — or a job it needs, transitively — reads the draft flag,
// per `if:` whether its gating ids are in the job's `needs:` and which of them
// can skip for a reason of their own (`ifGates`), `continueOnError`, the
// step-holding job's `runsOn` (readWorkflowShape's opt-in), and per row
// the PR trigger names (`prTriggers`). resolveSource finds the listed jobs
// a declared `ci` source names; draftGatingJobs names the jobs behind a job's
// gate that read the draft flag. Pure: no fs, no spawn, and no YAML reading of
// its own — the text goes through normalizeJobAnchors, readWorkflowShape and
// readWorkflowFacts (merge-verification.js, ci-audit/workflow-facts.js), the one
// place each is parsed. classifyDraftCondition, onlyTestsJobOutputs (the one
// rule for an `if:` that tests only other jobs' outputs, stricter than a job's
// `needs-output` gate, which any read of `needs.{id}.outputs.` sets),
// CONCURRENCY_ONLY, PR_TRIGGER_UNREAD, basenameOf, namesWorkflow (the one rule
// for a source naming a workflow) and uniq live here so ci-workflow-review.js
// can import them, with listCiJobs, resolveSource and draftGatingJobs, without a
// require cycle.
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

const ID = String.raw`[A-Za-z_][A-Za-z0-9_-]*`;
const NEEDS_OUTPUT = new RegExp(String.raw`\bneeds\.(${ID})\.outputs\.`);
const OUTPUT_TEST = new RegExp(String.raw`^needs\.${ID}\.outputs\.${ID}$`);
const NUMBER = /^-?[0-9]+(?:\.[0-9]+)?$/;
const MAX_NESTING = 100;
const WORKFLOWS_DIR = '.github/workflows/';
// A job's gate precedence: most specific skip cause first, `always` only when no
// `if:` exists. With both a caller and a callee `if:`, the first kind in this
// order decides (spec Deliverable 3); callers such as singleJobReason rely on it.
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
  const shape = readWorkflowShape(norm.text, { prTriggers: true, runsOn: true });
  const facts = readWorkflowFacts(norm.text);
  const reasons = uniq([...shape.unparsed, ...facts.unparsed].filter((r) => !CONCURRENCY_ONLY.has(r)));
  const triggerRead = !shape.unparsed.some((r) => PR_TRIGGER_UNREAD.has(r));
  const read = {
    ...base, shape, facts, partialStepJobs: norm.partialStepJobs, prTrigger: triggerRead ? shape.prTrigger === true : null,
  };
  if (reasons.length > 0) return { ...read, reason: reasons.join('; ') };
  return { ...read, state: 'read' };
}

const WORD = /[A-Za-z0-9_.-]+/y;

// `text` as tokens — `(` `)` `!` `!=` `==` `&&` `||`, a single-quoted string kept
// with its quotes, or a run of [A-Za-z0-9_.-] — or null for any other character
// (a lone `&` `|` `=`, `[`, `$`, a double quote) or an unclosed quote. One pass.
function exprTokens(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { i++; continue; }
    if (two === '&&' || two === '||' || two === '==' || two === '!=') { out.push(two); i += 2; continue; }
    if (c === '(' || c === ')' || c === '!') { out.push(c); i++; continue; }
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      if (end === -1) return null;
      out.push(text.slice(i, end + 1));
      i = end + 1;
      continue;
    }
    WORD.lastIndex = i;
    const m = WORD.exec(text);
    if (m === null) return null;
    out.push(m[0]);
    i += m[0].length;
  }
  return out;
}

// Whether a job `if:` is built only from tests of other jobs' outputs: an
// optional `${{ }}` wrapper, `&&` `||` and parentheses, and atoms that are
// `needs.{id}.outputs.{name}` (alone, `!`-negated, or `==`/`!=` against a
// 'string', true, false or a number, either order) or one of `!cancelled()`,
// `success()`, `always()` — the status calls that cannot skip a job in a
// successful run, never a direct operand of `||` in a group (a parenthesised
// group of status calls only counts as one). Anything else, an unbalanced paren
// or quote, or no output test at all is false: a job whose `if:` this cannot
// fully account for may skip for another reason. One tokenizer pass and a
// recursive descent: linear.
function onlyTestsJobOutputs(ifText) {
  if (typeof ifText !== 'string') return false;
  let s = ifText.trim();
  if (s.length >= 5 && s.startsWith('${{') && s.endsWith('}}')) s = s.slice(3, -2);
  const toks = exprTokens(s);
  if (toks === null) return false;
  let pos = 0;
  let outputs = 0;
  const isOutput = (t) => t !== undefined && OUTPUT_TEST.test(t);
  const isLiteral = (t) => t !== undefined && (t[0] === "'" || t === 'true' || t === 'false' || NUMBER.test(t));
  const isCompare = (t) => t === '==' || t === '!=';
  // A status call is 'status', any other accepted atom true, a rejected one false.
  const call = (name) => {
    if (toks[pos] !== name || toks[pos + 1] !== '(' || toks[pos + 2] !== ')') return false;
    pos += 3;
    return 'status';
  };
  const atom = (depth) => {
    const t = toks[pos];
    if (t === '(') {
      if (depth >= MAX_NESTING) return false;
      pos++;
      const inner = expr(depth + 1);
      if (!inner || toks[pos] !== ')') return false;
      pos++;
      // A group of status calls only is itself a status call to the `||` rule.
      return inner === 'status' ? 'status' : true;
    }
    if (t === '!') {
      pos++;
      if (!isOutput(toks[pos])) return call('cancelled');
      outputs++;
      pos++;
      return true;
    }
    if (t === 'success' || t === 'always') return call(t);
    const [output, other] = isOutput(t) ? [true, isLiteral] : [false, isOutput];
    if (!output && !isLiteral(t)) return false;
    pos++;
    if (output) outputs++;
    if (!isCompare(toks[pos])) return output;
    pos++;
    if (!other(toks[pos])) return false;
    if (!output) outputs++;
    pos++;
    return true;
  };
  // A group that has an `||` at its own level holds no status call at that level:
  // `A || always()` never skips, and `A && (always() || B)` is not read. A group
  // made only of status calls is 'status' (so `(always()) || A` is refused too).
  const expr = (depth) => {
    const first = atom(depth);
    if (!first) return false;
    let status = first === 'status';
    let onlyStatus = status;
    let or = false;
    while (toks[pos] === '&&' || toks[pos] === '||') {
      if (toks[pos] === '||') or = true;
      pos++;
      const next = atom(depth);
      if (!next) return false;
      if (next === 'status') status = true;
      else onlyStatus = false;
    }
    if (or && status) return false;
    return onlyStatus ? 'status' : true;
  };
  return expr(0) && pos === toks.length && outputs > 0;
}

const classifyIf = (text) => {
  if (classifyDraftCondition(text) === 'skip') return 'draft';
  return NEEDS_OUTPUT.test(text) ? 'needs-output' : 'other';
};

// The job-level `if:` of `id` in `parsed`'s shape, or null.
const ifOf = (parsed, id) => {
  const j = shapeJob(parsed, id);
  return j && typeof j.if === 'string' ? j.if : null;
};

const shapeJob = (parsed, id) => parsed.shape.jobs.find((s) => s.id === id);
const factsJob = (parsed, id) => parsed.facts.jobs.find((f) => f.id === id);
const readsDraft = (parsed, id) => (shapeJob(parsed, id) || {}).draftReference === true;

// A gating job whose own skip is only ever its gate's: a job of the same file
// with no job-level `if:`, no `needs:` and no `uses:`.
function isPlainJob(parsed, id) {
  const s = shapeJob(parsed, id);
  const f = factsJob(parsed, id);
  return s !== undefined && f !== undefined && s.if === null && f.needs.length === 0 && f.uses === null;
}

// The jobs `id` needs, transitively in the same file (cycle-safe), that read the
// draft flag; a reader's own needs are not followed. Such a job is reached only
// through `needs:`, never consulted as `needs.{id}.outputs`, so its
// draftReference is normalizeJobAnchors' lower bound: a true is sound, a false
// proves nothing and is no finding.
function draftThroughNeeds(parsed, id) {
  const seen = new Set([id]);
  const queue = [id];
  const found = [];
  while (queue.length > 0) {
    const f = factsJob(parsed, queue.shift());
    for (const next of f ? f.needs : []) {
      if (seen.has(next)) continue;
      seen.add(next);
      if (readsDraft(parsed, next)) found.push(next);
      else queue.push(next);
    }
  }
  return found;
}

// Gating ids of `ifText` that sit in `parsed`'s file, and the jobs that read the
// draft flag behind them: a gating job that reads it, else the jobs it needs
// (draftThroughNeeds) that do.
function gatingOf(parsed, ifText) {
  if (classifyIf(ifText) !== 'needs-output') return { ids: [], draft: [] };
  const ids = [];
  const re = new RegExp(NEEDS_OUTPUT.source, 'g');
  for (let m = re.exec(ifText); m !== null; m = re.exec(ifText)) ids.push(m[1]);
  const draft = uniq(ids).flatMap((id) => (readsDraft(parsed, id) ? [id] : draftThroughNeeds(parsed, id)));
  return { ids: uniq(ids), draft: uniq(draft) };
}

// listed job -> the gatedBy ids whose job reads the draft flag.
const DRAFT_GATING = new WeakMap();

// `parts`: [{ parsed, fjob }] caller first; the steps, stepsKnown and defaults
// come from the last part (the job that holds the steps).
function listedJob(parts, names) {
  const ifs = [];
  const ifGates = [];
  const gatedBy = [];
  const draftGated = [];
  for (const { parsed, fjob } of parts) {
    const text = ifOf(parsed, fjob.id);
    if (text === null) continue;
    ifs.push(text);
    const g = gatingOf(parsed, text);
    gatedBy.push(...g.ids);
    draftGated.push(...g.draft);
    ifGates.push({ inNeeds: g.ids.every((id) => fjob.needs.includes(id)), canSkip: g.ids.filter((id) => !isPlainJob(parsed, id)) });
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
    ifGates,
    jobId: parts[0].fjob.id,
    calleeFile: parts.length > 1 ? basenameOf(parts[1].parsed.entry.workflow) : null,
    calleeJobId: parts.length > 1 ? holder.fjob.id : null,
    steps: holder.fjob.steps,
    stepsKnown: !holder.parsed.partialStepJobs.includes(holder.fjob.id),
    defaults: holder.fjob.defaults === true || holder.parsed.facts.defaultsDeclared === true,
    continueOnError: parts.some(({ fjob }) => fjob.continueOnError === true),
    runsOn: (shapeJob(holder.parsed, holder.fjob.id) || { runsOn: null }).runsOn,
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
    prTriggers: shape ? shape.prTriggers : null,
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
  listCiJobs, resolveSource, draftGatingJobs, classifyDraftCondition, onlyTestsJobOutputs,
  CONCURRENCY_ONLY, PR_TRIGGER_UNREAD, basenameOf, namesWorkflow, uniq,
};
