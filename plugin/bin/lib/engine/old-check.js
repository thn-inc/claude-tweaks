'use strict';
// The one-time old merge check (#6395). When the measured period has ended and none of its items is still being worked,
// one read-only worker reads the period's merged pull requests (the first twenty loop items in merge order) against
// Step 2 of the v6 merge check (skills/assess-agent-autonomy/merge-check.md, the skill-level mode the session lane uses,
// never the driver's own worker) and says, for each, whether that check would have sent it to a human. The answers go
// to merge-check-verdicts.json (period.js), appended, and the run is never repeated once that file holds a judged entry (a reply with no verdict line writes nothing and is retried).
//
// What the worker has. Only each pull request's title, file list and diff: not merge-check Step 1's blast-radius data
// (the sensitive-path configuration, the merge base summary) and not any review's findings, which a v6 session had when
// it judged. Its verdicts are a reading of Step 2's rules over the diff alone, and the input says so.
//
// Size. The input is held to the read step's fit rule (shapes.js checkFit): the process data's fixed load plus the
// input, counted at fit.charsPerToken characters to a token, stays under half the step's context; the other half is the
// worker's room to read and reply. What the rules, titles and file lists leave of that is shared equally among the diffs,
// each cut to its share (never more than DIFF_MAX), and each cut diff says at how many bytes it was cut.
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
const { allowanceWait } = require('./allowance');
const { readStep, replyText } = require('./review');
const { launchWorker } = require('./worker');
const { askPicker } = require('./account-pick');
const { pathScrubber } = require('./item-state');
const { fenceFor } = require('../markdown-blocks');
const { redactOrWithhold } = require('../walkthrough/redact');

const RULES_PATH = 'skills/assess-agent-autonomy/merge-check.md';
const DIFF_MAX = 60000;
const REASON_MAX = 300;
const PLUGIN_ROOT = path.join(__dirname, '..', '..', '..');
const INSTRUCTION = [
  'For each pull request above, answer on one line, exactly `PR {owner/name}#{n}: auto-merge — {reason}` or `PR {owner/name}#{n}: needs-human — {reason}`, judged by the rules above as v6\'s merge check judges a pull request before its merge.',
  'You judge from each pull request\'s title, files and diff alone: you have neither merge-check Step 1\'s blast-radius data nor any review\'s findings.',
].join(' ');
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

// prs: [{ pr, repo, item, title, files, diff, cut, items?, cutAt? }]. `items`: every record the pull request closed
// (absent: [item]); `cutAt`: the bytes a cut diff was cut at (absent: DIFF_MAX).
function oldCheckInput({ rules, prs }) {
  const blocks = prs.map((p) => {
    const items = p.items || [p.item];
    return [
      `### PR ${p.repo}#${p.pr} (record${items.length > 1 ? 's' : ''} ${items.map((n) => `#${n}`).join(', ')})`,
      'Title:',
      fenced(p.title),
      'Files changed:',
      fenced(p.files.join('\n')),
      p.cut ? `Diff (cut at ${p.cutAt ?? DIFF_MAX} bytes: the rest of this diff is not shown):` : 'Diff:',
      fenced(p.diff),
    ].join('\n');
  });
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

const VERDICT_LINE = /^\s*(?:[-*]\s+)?PR ([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#(\d+): (auto-merge|needs-human) [—–-] (.*)$/;
const keyOf = (repo, pr) => `${repo}#${pr}`;

// One entry per pull request in `prs`, in their order. A line names its pull request as `owner/name#n`; a bare `#n` is
// taken only when no two pull requests in `prs` share that number. The first line for a pull request wins. `scrub` is
// the path scrub run before the redaction and the cut; `now` stamps each entry.
function parseVerdicts(text, prs, { scrub = (t) => t, now = () => new Date() } = {}) {
  const reposOf = new Map(); // number -> the repositories with a pull request of that number
  for (const p of prs) reposOf.set(p.pr, new Set([...(reposOf.get(p.pr) || []), p.repo]));
  const found = new Map();
  for (const line of String(text === null || text === undefined ? '' : text).split('\n')) {
    const m = VERDICT_LINE.exec(line);
    if (!m) continue;
    const n = Number(m[2]);
    let repo = m[1];
    if (repo === undefined) {
      const repos = reposOf.get(n);
      if (!repos || repos.size !== 1) continue;
      [repo] = repos;
    }
    const key = keyOf(repo, n);
    if (!found.has(key)) found.set(key, { verdict: m[3], reason: m[4] });
  }
  const at = files.isoOf(now);
  return prs.map((p) => {
    const hit = found.get(keyOf(p.repo, p.pr));
    if (!hit) return { repo: p.repo, item: p.item, pr: p.pr, wouldSendToHuman: null, reason: NO_LINE, at };
    const reason = files.collapse(redactOrWithhold(scrub(hit.reason)).text, REASON_MAX);
    return { repo: p.repo, item: p.item, pr: p.pr, wouldSendToHuman: hit.verdict === 'needs-human', reason, at };
  });
}

const splitModel = (v) => { const [model, effort] = String(v).split('/'); return { model, effort }; };

// Per block, room for what the skeleton cannot know yet: a diff's fence grows past three backticks when the diff holds a
// longer run, and its cut line may name fewer digits than DIFF_MAX.
const BLOCK_HEADROOM = 64;

// The characters of diff the input may carry in all: the read step's fit rule, less everything but the diffs (`rest`, the
// input built with every diff empty) and each block's headroom.
function diffBudget(proc, step, rest, blocks) {
  const { fixedLoad, charsPerToken } = proc.fit;
  return Math.floor((step.context / 2 - fixedLoad) * charsPerToken) - rest.length - blocks * BLOCK_HEADROOM;
}

// The size and modification time of the files the period's state is read from, as one string; null when one cannot be had.
function stamp(dir) {
  try {
    return ['events.jsonl', period.PERIOD_FILE].map((name) => {
      const s = fs.statSync(path.join(dir, name), { throwIfNoEntry: false });
      return s ? `${s.size}:${s.mtimeMs}` : '-';
    }).join(' ');
  } catch { return null; }
}

// -> { ran, reason }: ran | done | not-ended | in-flight | none-merged | allowance | account | launch. `account` (with `text`) is
// the pick's wait: with a `picker` (account-pick.js) the allowance is not read, and a pick that finds no account or fails ends here.
// `now` is a function (or a time) as the engine's deps carry it; `launch` and `workerDeps` are the worker launch's seam;
// `account` (a name) defaults to the one the environment names; `proc` to the installed process data. `seen` (an object
// the caller keeps across calls) caches the period's computed state, so no call re-reads the events while neither file
// changed (and, for a period that has not ended, its end time has not come).
async function runIfDue({
  dir, github, now, launch = launchWorker, pluginRoot = PLUGIN_ROOT, out = () => {}, account, env = process.env,
  proc = shapes.loadProcess(), settingsDir, workerDeps, signal, seen = {}, picker = null,
}) {
  const written = period.readVerdicts(dir);
  if (period.verdictsRan(written)) return { ran: false, reason: 'done' };
  const before = stamp(dir);
  let state;
  if (seen.state && before !== null && seen.state.stamp === before && files.msOf(now) < seen.state.untilMs) state = seen.state.value;
  else {
    const read = report.readEvents(files.readText(path.join(dir, 'events.jsonl')) ?? '', { process: proc });
    state = period.periodState(read.events, period.readPeriod(dir), files.msOf(now));
    // an ended period stays ended, and a period with no loop item yet stays so, until a file changes
    seen.state = { stamp: before, untilMs: state.ended || state.period === null ? Infinity : Date.parse(state.period.end), value: state };
  }
  if (!state.ended) return { ran: false, reason: 'not-ended' };
  if (state.inFlight.length > 0) return { ran: false, reason: 'in-flight' };
  const merged = period.mergedInPeriod(state);
  if (merged.length === 0) return { ran: false, reason: 'none-merged' };
  const who = account ? { name: account, source: null } : events.accountName(env);
  if (!picker && allowanceWait({ dir, now, account: who })) return { ran: false, reason: 'allowance' };

  // every GitHub read before the launch
  const rules = mergeCheckRules(pluginRoot);
  const step = readStep(proc);
  // the tier's defaults, with no repository's policy: the check spans repositories, so no one repository's model policy is the one that applies
  const { model, effort } = splitModel(modelsFor(proc, {})[step.step]);
  let picked = null;
  if (picker) {
    picked = await askPicker(picker, model);
    if (picked.none !== undefined) return { ran: false, reason: 'account', text: `no account has room: ${picked.none}` };
    if (picked.fault !== undefined) return { ran: false, reason: 'account', text: picked.fault };
  }
  const found = new Map(); // `repo#item` -> its pull request's number, or null
  const byKey = new Map(); // `repo#pr` -> the input's block: one per pull request, however many records it closed
  for (const m of merged) {
    const pr = pulls.closingPull(github, m.repo, m.item);
    found.set(`${m.repo}#${m.item}`, pr);
    if (pr === null) continue;
    const known = byKey.get(keyOf(m.repo, pr));
    if (known) { known.items.push(m.item); continue; }
    const names = [...new Set(pulls.pullFiles(github, m.repo, pr).map((f) => f.path))];
    byKey.set(keyOf(m.repo, pr), { pr, repo: m.repo, item: m.item, items: [m.item], title: github.issue(m.repo, m.item).title, files: names, diff: '', cut: true });
  }
  const prs = [...byKey.values()];
  if (prs.length > 0) {
    const budget = diffBudget(proc, step, oldCheckInput({ rules, prs }), prs.length);
    const share = Math.min(DIFF_MAX, Math.floor(budget / prs.length));
    if (share < 1) throw new Error(`the old merge check's input leaves no room for a diff in ${step.context / 2 - proc.fit.fixedLoad} tokens`);
    for (const p of prs) {
      const { text, cut } = pulls.pullDiff(github, p.repo, p.pr, share);
      Object.assign(p, { diff: text, cut, cutAt: share });
    }
  }

  let verdicts = [];
  if (prs.length > 0) {
    const outDir = path.join(dir, 'period');
    const workingCopy = path.join(outDir, 'work');
    fs.mkdirSync(workingCopy, { recursive: true });
    const opts = {
      step, worker: proc.worker, input: oldCheckInput({ rules, prs }), model, account: picked ? picked.account : who.name,
      name: `old-check-${files.msOf(now)}`, workingCopy, outDir, settingsDir: settingsDir || path.join(dir, 'settings'),
      readPaths: [], testCommand: null, signal, ...(effort ? { effort } : {}),
      ...(picked ? { env: { ...env, CLAUDE_CONFIG_DIR: picked.configDir } } : {}),
    };
    const ran = await launch(opts, workerDeps);
    if (ran.outcome !== 'ended') {
      out(files.collapse(`the old merge check's worker ended ${ran.outcome}${ran.reason ? ` (${ran.reason})` : ''}: no verdict is written`, 300));
      return { ran: false, reason: 'launch' };
    }
    verdicts = parseVerdicts(replyText(ran.outputFile), prs, { scrub: pathScrubber(dir), now });
  }

  const at = files.isoOf(now);
  const byPr = new Map(verdicts.map((v) => [keyOf(v.repo, v.pr), v]));
  const entries = merged.map((m) => {
    const pr = found.get(`${m.repo}#${m.item}`);
    if (pr === null) return { repo: m.repo, item: m.item, pr: null, wouldSendToHuman: null, reason: NO_PULL, at };
    return { ...byPr.get(keyOf(m.repo, pr)), item: m.item };
  });
  // a reply with no parseable verdict line leaves every entry unjudged: that is a check that did not run, so nothing is
  // written and the loop counts it a failed attempt
  if (prs.length > 0 && !entries.some((e) => e.wouldSendToHuman !== null)) {
    out(`the old merge check's reply held no ${NO_LINE}: nothing is written`);
    return { ran: false, reason: 'launch' };
  }
  period.appendVerdicts(dir, entries);
  out(`the period has ended: the old merge check read ${prs.length} merged pull requests · see engine report`);
  return { ran: true, reason: 'ran' };
}

module.exports = { RULES_PATH, DIFF_MAX, mergeCheckRules, oldCheckInput, parseVerdicts, runIfDue };
