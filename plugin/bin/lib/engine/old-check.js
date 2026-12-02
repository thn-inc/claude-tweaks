'use strict';
// The one-time old merge check (#6395). When the measured period has ended and none of its items is still being worked,
// one read-only worker reads the period's merged pull requests (the first twenty loop items in merge order) against
// Step 2 of the v6 merge check (skills/assess-agent-autonomy/merge-check.md, the skill-level mode the session lane uses,
// never the driver's own worker) and says, for each, whether that check would have sent it to a human. The answers go
// to merge-check-verdicts.json (period.js), appended, and the run is never repeated once that file holds an entry.
//
// Order. Every GitHub read (the closing pull request, its diff, its files, the item's title) happens before the launch;
// after it only the reply is parsed and the file appended. A kill between the launch and the append repeats the one
// worker on the next loop start: accepted, as nothing is posted anywhere.
//
// Text. The diffs, titles and file names are forge-written, so each goes in a fence longer than any backtick run inside
// it. A verdict's reason is a model's words written to the engine's folder and printed by the report: it is path-scrubbed,
// then redacted, then cut to 300 characters, and only the fields the verdict shape names are kept.
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const events = require('./events');
const period = require('./period');
const report = require('./report');
const pulls = require('./pulls');
const shapes = require('./shapes');
const { modelsFor } = require('./admit');
const { readStep, replyText } = require('./review');
const { launchWorker } = require('./worker');
const { pathScrubber } = require('./item-state');
const { fenceFor } = require('../markdown-blocks');
const { redactOrWithhold } = require('../walkthrough/redact');

const RULES_PATH = 'skills/assess-agent-autonomy/merge-check.md';
const DIFF_MAX = 60000;
const REASON_MAX = 300;
const PLUGIN_ROOT = path.join(__dirname, '..', '..', '..');
const INSTRUCTION = 'For each pull request above, answer on one line, exactly `PR #{n}: auto-merge — {reason}` or `PR #{n}: needs-human — {reason}`, judged by the rules above as v6\'s merge check judges a pull request before its merge.';
const NO_LINE = 'no verdict line';
const NO_PULL = 'no merged pull request found';

// The text of merge-check.md from its `## Step 2` heading up to the next `## ` heading.
function mergeCheckRules(pluginRoot) {
  const text = files.readText(path.join(pluginRoot, RULES_PATH));
  if (text === null) throw new Error(`${RULES_PATH} is not there`);
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => /^## Step 2\b/.test(l));
  if (start < 0) throw new Error('merge-check.md has no Step 2');
  const next = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  return lines.slice(start, next < 0 ? lines.length : next).join('\n').trimEnd();
}

const fenced = (text) => {
  const fence = fenceFor(text);
  return `${fence}\n${text}\n${fence}`;
};

// prs: [{ pr, repo, item, title, files, diff, cut }]
function oldCheckInput({ rules, prs }) {
  const blocks = prs.map((p) => [
    `### PR #${p.pr} (${p.repo}, record #${p.item})`,
    'Title:',
    fenced(p.title),
    'Files changed:',
    fenced(p.files.join('\n')),
    p.cut ? `Diff (cut at ${DIFF_MAX} bytes: the rest of this diff is not shown):` : 'Diff:',
    fenced(p.diff),
  ].join('\n'));
  return `${[
    '# The old merge check',
    'You judge merged pull requests by the v6 merge check\'s rules below. You cannot read their repositories: the title, files and diff of each are all you have.',
    rules,
    '## Pull requests',
    ...blocks,
    '## Your answer',
    INSTRUCTION,
  ].join('\n\n')}\n`;
}

const VERDICT_LINE = /^\s*(?:[-*]\s+)?PR #(\d+): (auto-merge|needs-human) [—–-] (.*)$/;

// One entry per pull request in `prs`, in their order; the first line naming a pull request wins. `scrub` is the path
// scrub run before the redaction and the cut; `now` stamps each entry.
function parseVerdicts(text, prs, { scrub = (t) => t, now = () => new Date() } = {}) {
  const found = new Map();
  for (const line of String(text === null || text === undefined ? '' : text).split('\n')) {
    const m = VERDICT_LINE.exec(line);
    if (m && !found.has(Number(m[1]))) found.set(Number(m[1]), { verdict: m[2], reason: m[3] });
  }
  const at = files.isoOf(now);
  return prs.map((p) => {
    const hit = found.get(p.pr);
    if (!hit) return { repo: p.repo, item: p.item, pr: p.pr, wouldSendToHuman: null, reason: NO_LINE, at };
    const reason = files.collapse(redactOrWithhold(scrub(hit.reason)).text, REASON_MAX);
    return { repo: p.repo, item: p.item, pr: p.pr, wouldSendToHuman: hit.verdict === 'needs-human', reason, at };
  });
}

const splitModel = (v) => { const [model, effort] = String(v).split('/'); return { model, effort }; };

// -> { ran, reason }. `now` is a function (or a time) as the engine's deps carry it; `launch` and `workerDeps` are the
// worker launch's seam; `account` defaults to the one the environment names; `proc` to the installed process data.
async function runIfDue({
  dir, github, now, launch = launchWorker, pluginRoot = PLUGIN_ROOT, out = () => {}, account, env = process.env,
  proc = shapes.loadProcess(), settingsDir, workerDeps, signal,
}) {
  const written = period.readVerdicts(dir);
  if (written !== null && written.entries.length > 0) return { ran: false, reason: 'done' };
  const read = report.readEvents(files.readText(path.join(dir, 'events.jsonl')) ?? '', { process: proc });
  const state = period.periodState(read.events, period.readPeriod(dir), files.msOf(now));
  if (!state.ended) return { ran: false, reason: 'not-ended' };
  if (state.inFlight.length > 0) return { ran: false, reason: 'in-flight' };
  const merged = period.mergedInPeriod(state);
  if (merged.length === 0) return { ran: false, reason: 'none-merged' };

  // every GitHub read before the launch
  const rules = mergeCheckRules(pluginRoot);
  const prs = [];
  const found = new Map(); // `repo#item` -> its pull request's number, or null
  for (const m of merged) {
    const pr = pulls.closingPull(github, m.repo, m.item);
    found.set(`${m.repo}#${m.item}`, pr);
    if (pr === null) continue;
    const { text, cut } = pulls.pullDiff(github, m.repo, pr, DIFF_MAX);
    const names = [...new Set(pulls.pullFiles(github, m.repo, pr).map((f) => f.path))];
    prs.push({ pr, repo: m.repo, item: m.item, title: github.issue(m.repo, m.item).title, files: names, diff: text, cut });
  }

  let verdicts = [];
  if (prs.length > 0) {
    const step = readStep(proc);
    const { model, effort } = splitModel(modelsFor(proc, {})[step.step]);
    const outDir = path.join(dir, 'period');
    const workingCopy = path.join(outDir, 'work');
    fs.mkdirSync(workingCopy, { recursive: true });
    const opts = {
      step, worker: proc.worker, input: oldCheckInput({ rules, prs }), model, account: account || events.accountName(env).name,
      name: `old-check-${files.msOf(now)}`, workingCopy, outDir, settingsDir: settingsDir || path.join(dir, 'settings'),
      readPaths: [], testCommand: null, signal, ...(effort ? { effort } : {}),
    };
    const ran = await launch(opts, workerDeps);
    if (ran.outcome !== 'ended') {
      out(files.collapse(`the old merge check's worker ended ${ran.outcome}${ran.reason ? ` (${ran.reason})` : ''}: no verdict is written`, 300));
      return { ran: false, reason: 'launch' };
    }
    verdicts = parseVerdicts(replyText(ran.outputFile), prs, { scrub: pathScrubber(dir), now });
  }

  const at = files.isoOf(now);
  const byPr = new Map(verdicts.map((v) => [v.pr, v]));
  const entries = merged.map((m) => {
    const pr = found.get(`${m.repo}#${m.item}`);
    return pr === null ? { repo: m.repo, item: m.item, pr: null, wouldSendToHuman: null, reason: NO_PULL, at } : byPr.get(pr);
  });
  period.appendVerdicts(dir, entries);
  out(`the period has ended: the old merge check read ${prs.length} merged pull requests · see engine report`);
  return { ran: true, reason: 'ran' };
}

module.exports = { RULES_PATH, DIFF_MAX, mergeCheckRules, oldCheckInput, parseVerdicts, runIfDue };
