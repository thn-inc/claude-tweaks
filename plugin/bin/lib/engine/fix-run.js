'use strict';
// The failing tests run on a fix pull request (#7002). This half is pure: which test files the run is given, the command it
// runs, how many of the issue's tests still fail, and the comment that carries the result. The cycle that runs them follows.
//
// The comment leaves the machine, so every line in it goes through the caller's event scrubber (pathScrubber from item-state.js,
// never sayScrub) and then redactOrWithhold, before it is cut (skill engine-output-path-scrubbing).

const fs = require('node:fs');
const path = require('node:path');
const { lstatType, resolveWithin } = require('../path-guard');
const { isPathContained } = require('../shared-primitives');
const { redactOrWithhold } = require('../walkthrough/redact');
const { collapse, codeSpan } = require('./files');
const { baselineCommand } = require('./base-test');
const { keyFiles, listLines } = require('./base-issue');
const { testIdOf, idSet, failingCount } = require('./base-verdict');

const LIST_MAX = 10;
const DETAIL_MAX = 300;
const OPERAND_RE = /^[A-Za-z0-9_./-]+$/;
const sha7 = (sha) => String(sha).slice(0, 7);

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
    const file = path.resolve(workDir, list);
    if (!isPathContained(file, path.resolve(workDir))) throw unreadable;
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

module.exports = { excludedFiles, chooseFiles, commandFor, countAgain, commentOf, markerOf };
