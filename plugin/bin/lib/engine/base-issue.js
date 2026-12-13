'use strict';
// The failing-base issue (#7001): what the engine files when main fails on its machine. This half is pure rendering: the
// title and body in six forms (main changed, the machine changed or the engine cannot tell, each with failing tests or with the
// install step failing), the comments that follow the base, and the markers that make a comment safe to post once.
//
// Everything published here leaves the machine, so each failing line is scrubbed with the caller's event scrubber (pathScrubber
// from item-state.js, never sayScrub) and then redactOrWithhold'd, before it is cut (skill engine-output-path-scrubbing).
// base-state is required where it is used, not at the top: base-state will call into this module.

const crypto = require('node:crypto');
const { markerLine } = require('./base-failed-marker');
const { redactOrWithhold } = require('../walkthrough/redact');

const baseState = () => require('./base-state');

const BODY_LIMIT = 65536;
const LIST_MAX = 10;
const TAIL_MAX = 20;
const PULLS_MAX = 20;
const KINDS = Object.freeze(['changed', 'reopened', 'passed', 'still-failing']);
const CLAIM_SENTENCE = 'A session holds a claim on this issue, so the engine leaves its state to that session and you.';
const TEST_FILE_RE = /\.(?:test\.js|test\.mjs|test\.cjs|spec\.js|js)$/;
const READY = '`ready`';

const DISPATCH_TAIL = 'builds it at once, also in a session on an older release.';
const DISPATCH_PENDING = '`/claude-tweaks:dispatch` with this issue\'s number ' + DISPATCH_TAIL;
const dispatchLine = (number) => '`/claude-tweaks:dispatch #' + number + '` ' + DISPATCH_TAIL;

const sha7 = (sha) => String(sha).slice(0, 7);
const dayOf = (at) => String(at).slice(0, 10);
const identity = (text) => text;

// 'main' | 'machine' | 'cannot-tell': a verdict that names no last pass reads as cannot-tell (base-state's rule).
function formOf(failing) {
  return failing.lastPassed ? failing.changed : 'cannot-tell';
}

const isInstall = (failing) => failing.failure === 'install';
const countOf = (failing) => baseState().failingCount(failing.tests);

function issueTitle(failing) {
  const form = formOf(failing);
  const install = isInstall(failing);
  const what = install ? 'the install step' : countOf(failing) + ' tests';
  if (form === 'main') return 'Main fails in the engine: ' + what + (install ? '' : ' under the test sandbox');
  if (form === 'machine') {
    return 'The engine\'s machine changed: ' + what + (install ? ' fails' : ' fail') + ' there at main and at the last base that passed';
  }
  return 'Main fails on the engine\'s machine: ' + what + ', and ' +
    (failing.lastPassed ? 'the last base that passed there could not be run again' : 'no base has passed there yet');
}

// One published line: the event scrubber, then redaction.
const publish = (line, scrub) => redactOrWithhold(scrub(String(line))).text;

// The failing list: tests, at most 10 distinct ids (each id's first source line, without the runner's marker and duration), then
// "... {n} more"; install, the last 20 lines of the install step. lineMax cuts one line (the body limit's last resort).
function listLines(failing, scrub = identity, { lineMax = Infinity } = {}) {
  const cut = (text) => (text.length > lineMax ? text.slice(0, Math.max(lineMax - 3, 0)) + '...' : text);
  if (isInstall(failing)) return (failing.installTail || []).slice(-TAIL_MAX).map((l) => cut(publish(l, scrub)));
  const { testIdOf } = baseState();
  const seen = new Set();
  const lines = [];
  for (const raw of failing.tests || []) {
    const id = testIdOf(raw);
    if (seen.has(id)) continue;
    seen.add(id);
    lines.push(id);
  }
  const shown = lines.slice(0, LIST_MAX).map((l) => cut(publish(l, scrub)));
  if (lines.length > LIST_MAX) shown.push('... ' + (lines.length - LIST_MAX) + ' more');
  return shown;
}

// Lines as a fenced code block: shapeGate reads fenced text as quoted, so a failing line holding TODO or TBD cannot make it
// drop the issue. The fence is longer than any backtick run in the lines, so a line holding backticks cannot close it early.
function fenced(lines) {
  const runs = lines.join('\n').match(/`+/g) || [];
  const fence = '`'.repeat(Math.max(3, ...runs.map((r) => r.length + 1)));
  return [fence, ...lines, fence];
}

// A path as an inline code span, with a backtick run longer than any inside it.
function codeSpan(text) {
  const runs = text.match(/`+/g) || [];
  const tick = '`'.repeat(Math.max(1, ...runs.map((r) => r.length + 1)));
  return runs.length ? tick + ' ' + text + ' ' + tick : tick + text + tick;
}

// The distinct failing test files, in the order the failing lines name them (each id's leading path token).
function keyFiles(failing) {
  if (isInstall(failing)) return [];
  const { testIdOf } = baseState();
  const files = [];
  for (const raw of failing.tests || []) {
    const token = testIdOf(raw).split(/\s/)[0];
    if (TEST_FILE_RE.test(token) && !files.includes(token)) files.push(token);
  }
  return files;
}

// The pull requests between the last pass and the base as { count, named }, or null for the fallback sentence.
function pullsOf(pulls) {
  if (!pulls || !Array.isArray(pulls.numbers) || !pulls.count || pulls.numbers.length === 0) return null;
  const shown = pulls.numbers.slice(0, PULLS_MAX);
  const more = Math.max(pulls.more || 0, 0) + (pulls.numbers.length - shown.length);
  return { count: pulls.count, named: shown.map((n) => '#' + n).join(', ') + (more > 0 ? ', and ' + more + ' more' : '') };
}

const failsClause = (failing) => (isInstall(failing) ? 'fails its install step' : 'fails ' + countOf(failing) + ' tests');

// The machine's facts that differ, in the lead's words: "git went from 2.47.1 to 2.48.0, the system from 27.2 to 27.3".
function wentFrom(failing) {
  return baseState().factLines(failing.machineThen, failing.machineNow)
    .map((p) => /^(.*?) (\S+) → (\S+)$/.exec(p)).filter(Boolean)
    .map((m, i) => m[1] + (i === 0 ? ' went' : '') + ' from ' + m[2] + ' to ' + m[3]).join(', ');
}

function leadOf(failing, number) {
  const form = formOf(failing);
  const dispatch = number === null || number === undefined ? DISPATCH_PENDING : dispatchLine(number);
  const install = isInstall(failing);
  if (form === 'main') {
    return [
      ...(install ? ['Main changed: the install step fails.'] : []),
      'Main changed. What you can do: add ' + READY + ' and the grant. The session lane\'s queue then takes this at its',
      'next pull, whatever its size. The engine does not build it and starts no session: a pull is yours to start,',
      'or your routine\'s. ' + dispatch,
    ];
  }
  if (form === 'machine') {
    const facts = wentFrom(failing);
    return [
      ...(install ? ['The machine changed, not main: the install step fails.'] : []),
      'The machine changed, not main. What you can do, one of two:',
      '  - Repair the machine' + (facts ? ' (' + facts + ')' : '') + '. The engine tries the',
      '    base again every hour and closes this issue itself when it passes. If a session holds a claim on the',
      '    issue by then, the engine only comments that the base passes, and leaves the rest to that session and you.',
      '  - Make the repository fit the machine as it is now: add ' + READY + ' and the grant. The session lane then builds',
      '    a change to these tests or to the refused-suites file, and you read it at its merge.',
      '  ' + dispatch,
    ];
  }
  return [
    failing.lastPassed
      ? 'The last base that passed on the engine\'s machine could not be run again, so the engine cannot tell whether main or the machine changed.'
      : 'No base has passed on the engine\'s machine yet, so the engine cannot tell whether main or the machine changed.',
    'What you can do, one of two:',
    '  - Repair the machine, if it is what changed. The engine tries the base again every hour and closes this',
    '    issue itself when it passes. If a session holds a claim on the issue by then, the engine only comments',
    '    that the base passes, and leaves the rest to that session and you.',
    '  - Make the repository fit the machine: add ' + READY + ' and the grant. The session lane then builds a change to',
    '    these tests, to main or to the refused-suites file, and you read it at its merge.',
    '  ' + dispatch,
  ];
}

function currentStateOf(failing, pulls) {
  const form = formOf(failing);
  const sha = sha7(failing.base);
  const lp = failing.lastPassed ? sha7(failing.lastPassed) : null;
  const head = 'Main at ' + sha + ' ' + failsClause(failing) + ' on the engine\'s machine';
  if (form === 'main') {
    const p = pullsOf(pulls);
    return [
      head + ' that ' + (isInstall(failing) ? 'passes' : 'pass') + ' in the "engine sandbox" check. The last base',
      'that passed there, ' + lp + ', still passes, so the cause is ' +
        (p ? 'among the ' + p.count + ' pull requests merged between them:' : 'in a change merged between them.'),
      ...(p ? [p.named + '.'] : []),
    ];
  }
  if (form === 'machine') {
    const run = failing.lastPassedRun;
    const then = failing.machineThen;
    const onDay = then && then.at ? ' on ' + dayOf(then.at) : '';
    const diff = baseState().factLines(then, failing.machineNow);
    let second;
    if (failing.lastPassed === failing.base) second = 'Main at ' + sha + ' passed on the engine\'s machine' + onDay + ' and fails now, so the machine changed.';
    else if (run && run.same === false) second = head + '. The last base that passed there, ' + lp + ', fails ' + run.tests + ' now, so the machine changed.';
    else second = head + '. The last base that passed there, ' + lp + ', fails the same ' + (isInstall(failing) ? 'step' : countOf(failing)) + ' now, so the machine changed.';
    return [second, diff.length ? 'Differs from the last pass' + onDay + ': ' + diff.join(', ') : 'No recorded fact differs from the last pass' + onDay + '.'];
  }
  return [lp
    ? head + '. The last base that passed there, ' + lp + ', could not be run again, so the engine cannot tell whether main or the machine changed.'
    : head + '. No base has passed there yet, so the engine cannot tell whether main or the machine changed.'];
}

function doneWhenOf(failing) {
  if (formOf(failing) === 'main') {
    return [
      (isInstall(failing) ? 'Done when: the install step passes' : 'Done when: these ' + countOf(failing) + ' tests pass') +
        ' on the engine\'s machine at main. A session cannot run that machine: it works',
      'from the failures above.',
    ];
  }
  return ['Done when: a base passes on the engine\'s machine, after the machine is repaired or after a change to these tests or to the refused-suites file has merged.'];
}

function renderBody(failing, { repoName, number, held, pulls, scrub }, { keyMax, lineMax }) {
  const files = keyFiles(failing);
  const shownFiles = files.slice(0, keyMax);
  const keyBullets = files.length === 0
    ? ['- none named by the failing output']
    : [...shownFiles.map((f) => '- ' + codeSpan(publish(f, scrub))), ...(files.length > shownFiles.length ? ['- ... ' + (files.length - shownFiles.length) + ' more'] : [])];
  return [
    ...leadOf(failing, number),
    '',
    '## Current State',
    '',
    ...currentStateOf(failing, pulls),
    '',
    isInstall(failing) ? 'The install step\'s last lines:' : 'Failing, with the first line of each failure:',
    ...fenced(listLines(failing, scrub, { lineMax })),
    '',
    '### Key Files',
    '',
    ...keyBullets,
    '',
    held + (held === 1 ? ' item of this repository waits' : ' items of this repository wait') + ' for this. No question was asked.',
    '',
    '## Deliverables',
    '',
    isInstall(failing) ? '- [ ] Make the install step pass on the engine\'s machine at main' : '- [ ] Make the failing tests pass on the engine\'s machine at main',
    '',
    '## Acceptance Criteria',
    '',
    ...doneWhenOf(failing),
    '',
    '## Release Note',
    '',
    'No user-visible change: the engine\'s test setup is repaired',
    '',
    markerLine(repoName, failing.base, formOf(failing)),
  ].join('\n');
}

// pulls: { numbers, more, count } or null (the fallback sentence); number: the issue's number, or null before it exists.
// Past GitHub's body limit the failing list's lines and the Key Files bullets shorten, never a section or the marker.
function issueBody(failing, { repoName, number = null, held = 0, pulls = null, scrub = identity } = {}) {
  const opts = { repoName, number, held, pulls, scrub };
  for (const keyMax of [Infinity, 200, 50, 10, 0]) {
    for (const lineMax of [Infinity, 1000, 300, 100]) {
      const body = renderBody(failing, opts, { keyMax, lineMax });
      if (body.length <= BODY_LIMIT) return body;
    }
  }
  return renderBody(failing, opts, { keyMax: 0, lineMax: 100 });
}

// The one body edit: the issue's number, once it exists.
function withNumber(body, number) {
  return String(body).replace(DISPATCH_PENDING, () => dispatchLine(number));
}

const verdictWords = (failing) => ({
  main: 'main changed',
  machine: 'the machine changed',
  'cannot-tell': 'the engine cannot tell whether main or the machine changed',
}[formOf(failing)]);

function keyHash(failing) {
  const { verdictKey } = baseState();
  return crypto.createHash('sha256').update(verdictKey(failing.failure, failing.tests) + '|' + formOf(failing)).digest('hex').slice(0, 12);
}

function commentMarker(repoName, kind, failing) {
  if (!KINDS.includes(kind)) throw new TypeError('commentMarker: kind must be one of ' + KINDS.join(', '));
  return '<!-- engine-base-comment ' + repoName + ' ' + kind + ' ' + keyHash(failing) + ' -->';
}

// A comment's text, its marker last. kind: changed | reopened | passed | still-failing. For 'changed', sameSet: true is a verdict
// that changed over the same set of tests ("The engine now reads this as"); otherwise the set is new. For 'passed' the caller
// hands the failing entry with base set to the base that passed.
function commentText(kind, failing, { repoName, held = 0, scrub = identity, claimed = false, sameSet = false } = {}) {
  if (!KINDS.includes(kind)) throw new TypeError('commentText: kind must be one of ' + KINDS.join(', '));
  const sha = sha7(failing.base);
  const install = isInstall(failing);
  const indented = () => fenced(listLines(failing, scrub));
  const lines = [];
  if (kind === 'changed' && sameSet) {
    lines.push('The engine now reads this as: ' + verdictWords(failing) + '.');
  } else if (kind === 'changed') {
    lines.push('The base ' + sha + ' fails other tests now: ' + (install ? 'the install step' : countOf(failing) + ' tests') + ' (' + verdictWords(failing) + ').', ...indented());
  } else if (kind === 'reopened') {
    lines.push('The fix merged and main at ' + sha + ' still fails ' + (install ? 'its install step' : 'the same ' + countOf(failing) + ' tests') +
      ' on the engine\'s machine. ' + (claimed ? CLAIM_SENTENCE : 'This issue is open again and ready is off.'), ...indented());
  } else if (kind === 'passed') {
    lines.push('Main at ' + sha + ' passes on the engine\'s machine. The engine goes on with the ' + held + ' items of this repository.');
    if (claimed) lines.push(CLAIM_SENTENCE);
  } else {
    lines.push('Main at ' + sha + ' still fails these tests on the engine\'s machine. This issue was closed by hand, so the engine leaves it closed.');
  }
  lines.push('', commentMarker(repoName, kind, failing));
  return lines.join('\n');
}

module.exports = {
  formOf, issueTitle, issueBody, DISPATCH_PENDING, withNumber, commentText, commentMarker, listLines, keyFiles,
};
