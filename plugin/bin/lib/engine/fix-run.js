'use strict';
// The failing tests run on a fix pull request (#7002): which test files the run is given, the command it runs, how many of the
// issue's tests still fail and the comment that carries the result, then the cycle that runs them and posts it.
//
// The comment leaves the machine, so every line in it goes through the caller's event scrubber (pathScrubber from item-state.js,
// never sayScrub) and then redactOrWithhold, before it is cut (skill engine-output-path-scrubbing).

const fs = require('node:fs');
const path = require('node:path');
const { lstatType, resolveWithin } = require('../path-guard');
const { redactOrWithhold } = require('../walkthrough/redact');
const { collapse, codeSpan, faultText, isoOf } = require('./files');
const { baselineCommand } = require('./base-test');
const { keyFiles, listLines, nameOf, sha7 } = require('./base-issue');
const baseState = require('./base-state');
const pulls = require('./pulls');
const workspace = require('./workspace');
const { GithubError } = require('./claim');
const { testIdOf, idSet, failingCount } = require('./base-verdict');

const LIST_MAX = 10;
const DETAIL_MAX = 300;
const OPERAND_RE = /^[A-Za-z0-9_./-]+$/;

// Every file a `--exclude-from <list>` in the card's tests.affected names, each list read from workDir: one path a line, blank
// lines and `#` lines skipped. A list that cannot be read throws, and the run becomes a setup fault.
function excludedFiles(card, workDir) {
  const affected = card && card.tests && typeof card.tests.affected === 'string' ? card.tests.affected : '';
  const words = affected.split(/\s+/).filter(Boolean);
  const excluded = new Set();
  words.forEach((word, i) => {
    const joined = word.startsWith('--exclude-from=');
    if (word !== '--exclude-from' && !joined) return;
    const list = joined ? word.slice('--exclude-from='.length) : words[i + 1];
    const unreadable = new Error('the exclude list ' + list + ' cannot be read');
    if (!list) throw unreadable;
    // by its real path, so a directory link that leads outside the checkout is refused like a `..`
    const file = resolveWithin(path.resolve(workDir, list), workDir);
    if (file === null) throw unreadable;
    let text;
    try {
      if (lstatType(file).type !== 'file') throw unreadable;
      text = fs.readFileSync(file, 'utf8');
    } catch { throw unreadable; }
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line && !line.startsWith('#')) excluded.add(path.posix.normalize(line));
    }
  });
  return excluded;
}

// An operand the run may be given: a plain name, not an option, with no `..` segment, a regular file at the head (never a link),
// and not one the card leaves out.
function runnable(file, workDir, excluded) {
  if (!OPERAND_RE.test(file) || file.startsWith('-') || file.split('/').includes('..')) return false;
  if (excluded.has(path.posix.normalize(file))) return false;
  const full = path.join(workDir, file);
  try {
    return lstatType(full).type === 'file' && resolveWithin(full, workDir) !== null;
  } catch { return false; }
}

// The issue's key files split into those the run is given and those it is not.
function chooseFiles(failing, workDir, excluded) {
  const files = [];
  const notRun = [];
  for (const file of keyFiles(failing)) (runnable(file, workDir, excluded) ? files : notRun).push(file);
  return { files, notRun };
}

// What to run at a head: the card's base command whole when the issue is an install failure or its lines name no file;
// null when it names files and none can be run; else tests.affected followed by the files. An unreadable --exclude-from list throws.
function commandFor(card, failing, workDir) {
  if (failing.failure === 'install' || keyFiles(failing).length === 0) return { command: baselineCommand(card), notRun: [], whole: true };
  const { files, notRun } = chooseFiles(failing, workDir, excludedFiles(card, workDir));
  if (files.length === 0) return { command: null, notRun, whole: false };
  return { command: card.tests.affected + ' ' + files.join(' '), notRun, whole: false };
}

// How many of the issue's tests are among the run's failing lines, each id once whatever the runner's marker and duration.
function countAgain(issueTests, runLines) {
  const issue = new Set(idSet(issueTests));
  return idSet(runLines).filter((id) => issue.has(id)).length;
}

const markerOf = (repoName, pr, head) => '<!-- engine-fix-run ' + repoName + '#' + pr + ' ' + sha7(head) + ' -->';

// One published line: the event scrubber, then redaction, then the cut.
const publish = (text, scrub) => collapse(redactOrWithhold(scrub(String(text))).text, DETAIL_MAX);

function leadOf(row) {
  const at = 'On the engine\'s machine at ' + sha7(row.head) + ': ';
  const tests = 'the ' + row.n + ' tests';
  if (row.outcome === 'setup') return at + 'the tests could not be run';
  if (row.install) {
    if (row.outcome === 'passed') return at + 'the install step and the tests pass';
    return at + (row.detail ? 'the install step still fails' : 'the install step passes and the tests fail');
  }
  if (row.outcome === 'passed' && !(row.notRun || []).length) return at + tests + ' pass';
  return at + row.k + ' of ' + tests + ' still fail';
}

// The failing tests as listLines cuts them (ten, then "... m more"), each in a code span.
function failingBlock(row, scrub) {
  const lines = listLines({ failure: 'tests', tests: row.failing || [] }, scrub, { lineMax: DETAIL_MAX });
  const more = failingCount(row.failing || []) > LIST_MAX;
  return lines.map((line, i) => '  ' + (more && i === lines.length - 1 ? line : codeSpan(line)));
}

// The pull request comment for a finished row: its first line, what the form adds, the files left out, then the marker.
function commentOf(row, { repoName, scrub } = {}) {
  if (typeof scrub !== 'function') throw new TypeError('commentOf: scrub is required, the comment leaves the machine');
  if (row.outcome === 'running') throw new TypeError('commentOf: a run still going has no comment');
  const lines = [leadOf(row)];
  const installFailed = row.install && row.outcome === 'failed' && Boolean(row.detail);
  if (row.outcome === 'setup' || installFailed) lines.push('  ' + codeSpan(publish(row.detail || '', scrub)));
  else if (row.outcome === 'failed') lines.push(...failingBlock(row, scrub));
  for (const file of row.notRun || []) lines.push('  not run here: ' + codeSpan(publish(file, scrub)));
  lines.push('', markerOf(repoName, row.pr, row.head));
  return lines.join('\n');
}

// ---- one cycle (#7002) ----
// The write order across a restart: the row is recorded running before the run, then its outcome, then the comment is posted,
// then the row is marked commented. A row left uncommented is finished first in the next cycle by reading the pull request's
// comments for its marker, so a kill between the post and the mark neither posts twice nor loses the comment.

const NONE_RUNNABLE = 'none of the issue\'s test files can be run here';
const NO_DETAIL = 'the test command could not be run';
// a copy that could not be fetched or cloned says nothing about the head: no verdict, tried again next cycle
const NO_VERDICT = new Set(['fetch-failed', 'clone-failed']);
// the twin of check.js's isGithubFault, which check.js does not export
const githubFault = (err) => err instanceof GithubError || (err && err.name === 'NoCredentialError');
const messageOf = (err) => collapse(err && err.message ? err.message : String(err), 200);

// Posts a finished row's comment, unless `readBack` finds the engine's own comment holding its marker, then marks the row
// commented. A refused read or post is said and leaves the row for the next cycle.
function postAndMark(ctx, repo, row, { readBack, say, once }) {
  const marker = markerOf(nameOf(repo), row.pr, row.head);
  let detail = null;
  try {
    let found = false;
    if (readBack) {
      const isMine = pulls.engineMatcher(ctx.github, repo);
      found = pulls.comments(ctx.github, repo, row.pr).some((c) => isMine({ login: c.login, type: c.type }) && c.body.split(/\r?\n/).some((l) => l.trim() === marker));
    }
    if (!found) {
      const r = pulls.postComment(ctx.github, repo, row.pr, commentOf(row, { repoName: nameOf(repo), scrub: ctx.scrub }));
      if (!r.ok) detail = collapse(r.detail, 200);
    }
  } catch (err) {
    if (!githubFault(err)) throw err;
    detail = messageOf(err);
  }
  if (detail !== null) {
    const text = `${repo}: the fix-run comment on #${row.pr} could not be posted (${detail}); tried again next cycle`;
    once(`${ctx.dir}:${repo}:fix-run:${text}`, text);
    return;
  }
  baseState.recordFixRun(ctx.dir, repo, { ...row, commented: true }, { say });
}

// The copy's commit and tree before the run, or null when it has none or they cannot be read.
function copyState(at) {
  if (lstatType(path.join(at.workDir, '.git')).type !== 'directory') return null;
  try { return { commit: workspace.headAt(at), tree: workspace.headTree(at) }; } catch { return null; }
}

// One pull request's head run in the repository's base copy and recorded -> 'not-started' (bases.json refused the running row:
// nothing ran) | 'interrupted' | 'no-verdict' (the head could not be fetched or cloned: its row dropped, nothing posted) | 'unrecorded'
// (it refused the outcome) | the finished row.
async function runHead(ctx, { repo, failing, pr, card, say }) {
  const at = { exec: ctx.exec, github: ctx.github, workDir: path.join(baseState.baseDirOf(ctx.dir, repo), 'work') };
  const earlier = copyState(at);
  const running = {
    issue: failing.issue, pr: pr.number, head: pr.headSha, n: failingCount(failing.tests), install: failing.failure === 'install',
    outcome: 'running', notRun: [], at: isoOf(ctx.now()), failing: [], k: null, detail: null, commented: false,
  };
  if (!baseState.recordFixRun(ctx.dir, repo, running, { say })) return 'not-started';
  let chosen = null;
  let r;
  try {
    r = await baseState.runBaseAt(ctx, {
      repo, commit: pr.headSha, card, baseRef: pr.headRefName,
      command: (workDir) => { chosen = commandFor(card, failing, workDir); return chosen.command; },
    });
  } catch (err) {
    if (!(err instanceof workspace.WorkspaceError) && !githubFault(err)) throw err;
    r = { outcome: 'unrunnable', failure: null, tests: [], detail: collapse(faultText(err), DETAIL_MAX), code: err instanceof workspace.WorkspaceError ? err.code : null, endedAt: ctx.now() };
  } finally {
    // base runs share this working copy: put it back at the commit and tree it had before. A failed restore is only said, since
    // the next base run fetches and checks out its own commit whatever state the copy was left in.
    if (earlier) {
      try {
        workspace.detachAt({ ...at, commit: earlier.commit });
        workspace.restoreTree({ ...at, tree: earlier.tree });
      } catch (err) {
        say(`${repo}: the base working copy could not be put back at ${sha7(earlier.commit)} (${messageOf(err)})`);
      }
    }
  }
  if (r.outcome === 'interrupted') return 'interrupted';
  if (r.outcome === 'unrunnable' && NO_VERDICT.has(r.code)) {
    baseState.dropFixRun(ctx.dir, repo, { issue: failing.issue, pr: pr.number, head: pr.headSha }, { say });
    // the detail goes raw: ctx.sayOnce is the loop's printer, which scrubs it for the terminal
    ctx.sayOnce(`${ctx.dir}:${repo}:fix-run-no-verdict:${pr.number}:${pr.headSha}:${r.code}`, `${repo}: pull request #${pr.number} at ${sha7(pr.headSha)} could not be ${r.code === 'clone-failed' ? 'cloned' : 'fetched'} (${r.detail || NO_DETAIL}); its tests are tried again next cycle`);
    return 'no-verdict';
  }
  const tail = r.installTail || [];
  const installLine = tail.length ? tail[tail.length - 1] : (r.detail || 'the install failed');
  const row = { ...running, notRun: chosen ? chosen.notRun : [], at: isoOf(r.endedAt), failing: r.tests || [], k: countAgain(failing.tests, r.tests || []) };
  if (r.outcome === 'passed') row.outcome = 'passed';
  // an install that fails at the head of a tests-failing issue: the tests were never run there
  else if (r.outcome === 'failed' && r.failure === 'install') Object.assign(row, { outcome: running.install ? 'failed' : 'setup', detail: installLine });
  else if (r.outcome === 'failed') row.outcome = 'failed';
  else Object.assign(row, { outcome: 'setup', detail: chosen && chosen.command === null ? NONE_RUNNABLE : (r.detail || NO_DETAIL) });
  // an outcome bases.json refused stays running: posting it now could never be marked, so the next cycle runs it again
  return baseState.recordFixRun(ctx.dir, repo, row, { say }) ? row : 'unrecorded';
}

// What a repository has pending, read only: its failing state, whether that state holds an open issue, the finished fix runs not
// yet commented, and the stale rows: those a crash left running once no issue is open or their issue is not the open one. cycle
// drops the stale rows: a run that never finished is not a run, and is never commented.
function pendingOf(dir, repo, say) {
  const failing = baseState.failingOf(dir, repo, { say });
  const open = failing !== null && Number.isInteger(failing.issue);
  const rows = baseState.fixRunsOf(dir, repo, null, { say });
  const stale = rows.filter((row) => row.outcome === 'running' && (!open || row.issue !== failing.issue));
  const unposted = rows.filter((row) => row.outcome !== 'running' && row.commented !== true);
  return { failing, open, unposted, stale };
}

// Whether the repository has a fix run to make, a comment to post or a stale row to drop: the loop builds the repository's GitHub
// client only when it does. It writes nothing.
function hasWork(dir, repo, { say = () => {} } = {}) {
  const { open, unposted, stale } = pendingOf(dir, repo, say);
  return open || unposted.length > 0 || stale.length > 0;
}

// The backoff of a repository whose cycle ended in a GitHub fault or a head that could not be fetched or cloned, in this process
// only: the first fault is tried again the next cycle, then the closing pull requests are not read again for 1 min, 2 min, ...
// at most BASE_RETRY_MS. A cycle that reads them and fetches every head clears it.
const FIX_RETRY_MS = 60 * 1000;
const backoff = new Map(); // `${dir}:${repo}` -> { faults, until }
const backingOff = (ctx, repo) => { const b = backoff.get(`${ctx.dir}:${repo}`); return b !== undefined && ctx.now() < b.until; };
function faulted(ctx, repo) {
  const key = `${ctx.dir}:${repo}`;
  const faults = (backoff.has(key) ? backoff.get(key).faults : 0) + 1;
  const wait = faults === 1 ? 0 : Math.min(FIX_RETRY_MS * 2 ** (faults - 2), baseState.BASE_RETRY_MS);
  backoff.set(key, { faults, until: ctx.now() + wait });
}

// One cycle for a repository -> 'idle' | 'ran' | 'interrupted'. ctx is retryBases' base-run ctx plus readCard: () => card (throws
// when the card cannot be read) and sayOnce: (key, text), the loop's once-per-key printer, which every line said once goes through.
// Other lines print through `say`; GitHub's refusals are said once and never thrown.
async function cycle(ctx, { repo, say = () => {} }) {
  if (typeof ctx.sayOnce !== 'function') throw new TypeError('fix-run cycle: ctx.sayOnce is required');
  const once = ctx.sayOnce;
  const sayOnceText = (text) => once(`${ctx.dir}:${repo}:fix-run:${text}`, text);
  const { failing, open, unposted, stale } = pendingOf(ctx.dir, repo, say);
  for (const row of stale) baseState.dropFixRun(ctx.dir, repo, row, { say });
  if (!open && unposted.length === 0) return 'idle';
  for (const row of unposted) postAndMark(ctx, repo, row, { readBack: true, say, once });
  if (!open || backingOff(ctx, repo)) return 'idle';
  let list;
  try {
    list = pulls.closingPulls(ctx.github, repo, failing.issue);
  } catch (err) {
    if (!githubFault(err)) throw err;
    faulted(ctx, repo);
    sayOnceText(`${repo}: the pull requests that close issue #${failing.issue} could not be read (${messageOf(err)}); tried again next cycle`);
    return 'idle';
  }
  let card;
  let ran = false;
  let noVerdict = false;
  for (const pr of list) {
    // fail closed: only a branch of the repository itself is fetched and run, never a fork's or a gone repository's
    if (typeof pr.headRepo !== 'string' || pr.headRepo.toLowerCase() !== repo.toLowerCase()) {
      once(`${ctx.dir}:${repo}:fix-run-fork:${pr.number}:${pr.headSha}`, `${repo}: pull request #${pr.number} comes from a fork; the engine leaves it alone`);
      continue;
    }
    const rows = baseState.fixRunsOf(ctx.dir, repo, failing.issue, { say }).filter((row) => row.pr === pr.number);
    // a head with a finished row is not run again, commented or not: a finished row whose comment was never marked posted is
    // pendingOf's unposted row, which the postAndMark pass above posts each cycle. This skip relies on that pass: without it
    // such a comment would be lost
    if (rows.some((row) => row.head === pr.headSha && row.outcome !== 'running')) continue;
    // a row left running for another head of this pull request is a superseded run: that head is no longer the one to test
    for (const row of rows) if (row.outcome === 'running' && row.head !== pr.headSha) baseState.dropFixRun(ctx.dir, repo, { issue: failing.issue, pr: pr.number, head: row.head }, { say });
    if (card === undefined) {
      try {
        card = ctx.readCard();
      } catch (err) {
        sayOnceText(`${repo}: the project card could not be read (${messageOf(err)}); the fix's tests are not run this cycle`);
        return ran ? 'ran' : 'idle';
      }
    }
    const row = await runHead(ctx, { repo, failing, pr, card, say });
    if (row === 'interrupted') return 'interrupted';
    // a bases.json that refuses a row refuses the next one too
    if (row === 'not-started') return ran ? 'ran' : 'idle';
    if (row === 'no-verdict') { noVerdict = true; continue; }
    ran = true;
    if (row === 'unrecorded') return 'ran';
    postAndMark(ctx, repo, row, { readBack: false, say, once });
  }
  if (noVerdict) faulted(ctx, repo); else backoff.delete(`${ctx.dir}:${repo}`);
  return ran ? 'ran' : 'idle';
}

module.exports = { excludedFiles, chooseFiles, commandFor, countAgain, commentOf, markerOf, hasWork, cycle };
