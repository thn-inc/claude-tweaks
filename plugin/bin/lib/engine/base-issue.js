'use strict';
// The failing-base issue (#7001): what the engine files when main fails on its machine. This half is pure rendering: the
// title and body in six forms (main changed, the machine changed or the engine cannot tell, each with failing tests or with the
// install step failing), the comments that follow the base, and the markers that make a comment safe to post once.
//
// Everything published here leaves the machine, so each failing line is scrubbed with the caller's event scrubber (pathScrubber
// from item-state.js, never sayScrub) and then redactOrWithhold'd, before it is cut (skill engine-output-path-scrubbing).
// The verdict helpers come from base-verdict.js, a leaf: base-state.js requires this module lazily, so this one never requires base-state.

const crypto = require('node:crypto');
const os = require('node:os');
const { markerLine, parseBaseFailedMarker } = require('./base-failed-marker');
const { redactOrWithhold } = require('../walkthrough/redact');

const { GithubError, IN_PROGRESS_LABEL, readClaim } = require('./claim');
const pulls = require('./pulls');
const period = require('./period');
const { collapse, codeSpan } = require('./files');
const lock = require('./lock');
const { LABELS } = require('../issues/record-vocabulary');
const { FAILURE_SEP, testIdOf, failureTextOf, verdictKey, failingCount, factLines } = require('./base-verdict');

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
const countOf = (failing) => failingCount(failing.tests);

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
  // each id once, with the first message line any of its lines carries (the spec reporter names a failure twice, once bare)
  const texts = new Map();
  for (const raw of failing.tests || []) {
    const id = testIdOf(raw);
    if (!texts.get(id)) texts.set(id, failureTextOf(raw));
  }
  const lines = [...texts].map(([id, text]) => (text ? id + FAILURE_SEP + text : id));
  const shown = lines.slice(0, LIST_MAX).map((l) => cut(publish(l, scrub)));
  if (lines.length > LIST_MAX) shown.push('... ' + (lines.length - LIST_MAX) + ' more');
  return shown;
}

// Lines as a fenced code block: shapeGate reads fenced text as quoted, so a failing line holding TODO or TBD cannot make it
// drop the issue. The fence is longer than any backtick run in the lines, so a line holding backticks cannot close it early.
// A loop finds the longest run, not Math.max(...runs), which enough runs would overflow (files.js's codeSpan does the same).
function fenced(lines) {
  let longest = 0;
  for (const [run] of lines.join('\n').matchAll(/`+/g)) longest = Math.max(longest, run.length);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return [fence, ...lines, fence];
}

// The distinct failing test files, in the order the failing lines name them (each id's leading path token).
function keyFiles(failing) {
  if (isInstall(failing)) return [];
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
  return factLines(failing.machineThen, failing.machineNow)
    .map((p) => /^(.*?) (\S+) → (\S+)$/.exec(p)).filter(Boolean)
    .map((m, i) => m[1] + (i === 0 ? ' went' : '') + ' from ' + m[2] + ' to ' + m[3]).join(', ');
}

function leadOf(failing, number) {
  const form = formOf(failing);
  const dispatch = number === null || number === undefined ? DISPATCH_PENDING : dispatchLine(number);
  const install = isInstall(failing);
  if (form === 'main') {
    return [
      ...(install ? ['Main changed: the install step fails.', 'What you can do: add ' + READY + ' and the grant. The session lane\'s queue then takes this at its']
        : ['Main changed. What you can do: add ' + READY + ' and the grant. The session lane\'s queue then takes this at its']),
      'next pull, whatever its size. The engine does not build it and starts no session: a pull is yours to start,',
      'or your routine\'s. ' + dispatch,
    ];
  }
  if (form === 'machine') {
    const facts = wentFrom(failing);
    return [
      ...(install ? ['The machine changed, not main: the install step fails.', 'What you can do, one of two:'] : ['The machine changed, not main. What you can do, one of two:']),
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
    const diff = factLines(then, failing.machineNow);
    let second;
    if (failing.lastPassed === failing.base) second = 'Main at ' + sha + ' passed on the engine\'s machine' + onDay + ' and fails now, so the machine changed.';
    else if (run && run.same === false) second = head + '. The last base that passed there, ' + lp + ', fails ' + run.tests + ' now, so the machine changed.';
    else second = head + '. The last base that passed there, ' + lp + ', fails ' + (isInstall(failing) ? 'its install step' : 'the same ' + countOf(failing)) + ' now, so the machine changed.';
    return [second, diff.length ? 'Differs from the last pass' + onDay + ': ' + diff.join(', ') : 'No recorded fact differs from the last pass' + onDay + '.'];
  }
  return [lp
    ? head + '. The last base that passed there, ' + lp + ', could not be run again, so the engine cannot tell whether main or the machine changed.'
    : head + '. No base has passed there yet, so the engine cannot tell whether main or the machine changed.'];
}

const FIX_RUN_SENTENCE = 'The engine runs these tests on a pull request that closes this issue and comments the result there, before the merge.';

function doneWhenOf(failing) {
  if (formOf(failing) === 'main') {
    return [
      (isInstall(failing) ? 'Done when: the install step passes' : 'Done when: these ' + countOf(failing) + ' tests pass') +
        ' on the engine\'s machine at main. A session cannot run that machine: it works',
      'from the failures above.',
      FIX_RUN_SENTENCE,
    ];
  }
  return ['Done when: a base passes on the engine\'s machine, after the machine is repaired or after a change to these tests or to the refused-suites file has merged.', FIX_RUN_SENTENCE];
}

// files: the Key Files paths, already published (scrubbed and redacted) and wrapped as code spans.
function renderBody(failing, { repoName, number, held, pulls, scrub, files }, { keyMax, lineMax }) {
  const shownFiles = files.slice(0, keyMax);
  const keyBullets = files.length === 0
    ? ['- none named by the failing output']
    : [...shownFiles.map((f) => '- ' + f), ...(files.length > shownFiles.length ? ['- ... ' + (files.length - shownFiles.length) + ' more'] : [])];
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
  // Published once: the ladder below renders up to twenty times, and a path is scrubbed and redacted each time otherwise.
  const files = keyFiles(failing).map((f) => codeSpan(publish(f, scrub)));
  const opts = { repoName, number, held, pulls, scrub, files };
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

// The claim variant of a reopened or passed comment is another text, so it hashes apart: a plain comment posted after the claim is
// released is not taken for the claim one's repeat. base is given for a reopened comment alone: a reopen is per base, so a second
// failed fix (the same set at a later base) posts its own comment, while a crash's repeat at the same base still finds the first.
function keyHash(failing, claimed = false, base = null) {
  const variant = claimed ? '|claimed' : '';
  const at = base === null ? '' : '|' + base;
  return crypto.createHash('sha256').update(verdictKey(failing.failure, failing.tests) + '|' + formOf(failing) + variant + at).digest('hex').slice(0, 12);
}

function commentMarker(repoName, kind, failing, claimed = false) {
  if (!KINDS.includes(kind)) throw new TypeError('commentMarker: kind must be one of ' + KINDS.join(', '));
  const variant = claimed && (kind === 'reopened' || kind === 'passed');
  return '<!-- engine-base-comment ' + repoName + ' ' + kind + ' ' + keyHash(failing, variant, kind === 'reopened' ? String(failing.base) : null) + ' -->';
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
    lines.push('Main at ' + sha + ' passes on the engine\'s machine. The engine goes on with the ' + (held === 1 ? '1 item' : held + ' items') + ' of this repository.');
    if (claimed) lines.push(CLAIM_SENTENCE);
  } else {
    lines.push('Main at ' + sha + ' still fails ' + (install ? 'its install step' : 'these tests') + ' on the engine\'s machine. This issue was closed by hand, so the engine leaves it closed.');
  }
  lines.push('', commentMarker(repoName, kind, failing, claimed));
  return lines.join('\n');
}

// ---- The GitHub half: filing, following the base, the claim rule ----
//
// ctx is base-state's (dir, github, now, scrub) plus machine and machineId, which readClaim takes as its other callers pass
// them; ctx.readClaim replaces claim.readClaim (a test seam). repo is the repository's slug, record(patch) writes
// { issue?, filedTests?, filedChanged? } into its failing entry, say prints one line. A GitHub failure prints one line and
// throws nothing: the next call (the hour's retry) starts from what GitHub and the record then say.

const FILING_LABELS = Object.freeze(['size:low', 'type:bug']);

const slugOf = (repo) => String(repo);
const nameOf = (repo) => slugOf(repo).split('/').pop();
// Everything published leaves the machine: with no scrubber given, the engine's own (the folder reads <engine folder>, home ~).
const scrubOf = (ctx) => (typeof ctx.scrub === 'function' ? ctx.scrub : require('./item-state').pathScrubber(ctx.dir));

// A deleted issue answers 410, a transferred one 404 (a token that cannot read the repository also reads 404: the engine stops following either way).
const isGone = (err) => err instanceof GithubError && (err.status === 404 || err.status === 410);
const goneLine = (slug, n, err) => collapse(slug + ': the failing-base issue #' + n + ' cannot be read (HTTP ' + err.status + '); the engine no longer follows it', 300);

function readIssue(github, slug, n) {
  const what = slug + '#' + n;
  const j = pulls.json(what, pulls.must(github, what, ['repos/' + slug + '/issues/' + n], 'read an issue'));
  if (!j || typeof j !== 'object' || (j.state !== 'open' && j.state !== 'closed')) throw new GithubError(what, 'GitHub answered without a state');
  return {
    open: j.state === 'open',
    labels: (Array.isArray(j.labels) ? j.labels : []).map((l) => (typeof l === 'string' ? l : l && l.name)).filter((l) => typeof l === 'string'),
    body: typeof j.body === 'string' ? j.body : '',
  };
}

// The open issue the engine's own login filed whose body holds a failing-base marker for this repository, or null
// (period.js's markedIssue, matching the marker's repository field rather than a whole line).
function readBack(github, slug) {
  const what = 'open issues of ' + slug;
  const login = pulls.viewerLogin(github, slug);
  const out = pulls.must(github, what, ['repos/' + slug + '/issues?state=open&creator=' + encodeURIComponent(login) + '&per_page=100', '--paginate', '-q', '.[]'], 'list issues');
  for (const line of String(out).split('\n')) {
    if (line.trim() === '') continue;
    let i;
    try { i = JSON.parse(line); } catch { throw new GithubError(what, 'GitHub answered with text that is not JSON'); }
    if (!i || i.pull_request || !Number.isInteger(i.number)) continue;
    const body = typeof i.body === 'string' ? i.body : '';
    if (body.split(/\r?\n/).some((l) => { const m = parseBaseFailedMarker(l); return m !== null && m.repoName === nameOf(slug); })) return { number: i.number, body };
  }
  return null;
}

// True when another lane's claim, or one that cannot be read on an issue carrying bot:in-progress, leaves the issue's state
// to its owner. Read just before each action that would change the state.
function claimBlocks(ctx, slug, number, labels) {
  let seen;
  try {
    seen = (ctx.readClaim || readClaim)({ github: ctx.github, slug, number, host: ctx.machine || os.hostname(), machine: ctx.machineId || lock.readMachineId(ctx.dir), now: ctx.now });
  } catch (err) {
    if (!(err instanceof GithubError)) throw err;
    seen = { state: 'unreadable' };
  }
  if (seen.state === 'foreign') return true;
  return seen.state === 'unreadable' && labels.includes(IN_PROGRESS_LABEL);
}

// Posts a comment unless the engine's own last comment on the issue ends in the same marker. A refused post throws.
function postOnce(ctx, slug, number, text) {
  const marker = text.split('\n').pop();
  const isMine = pulls.engineMatcher(ctx.github, slug);
  const own = pulls.comments(ctx.github, slug, number).filter((c) => isMine({ login: c.login, type: c.type }));
  const last = own[own.length - 1];
  if (last && last.body.trimEnd().split('\n').pop().trim() === marker) return;
  const r = pulls.postComment(ctx.github, slug, number, text);
  if (!r.ok) throw new GithubError('comment on ' + slug + '#' + number, r.detail);
}

function editBody(ctx, slug, number, body) {
  pulls.must(ctx.github, 'editing ' + slug + '#' + number, ['--method', 'PATCH', 'repos/' + slug + '/issues/' + number, '-f', 'body=' + body], 'edit the body of an issue');
}

function closeCompleted(ctx, slug, number) {
  pulls.must(ctx.github, 'closing ' + slug + '#' + number, ['--method', 'PATCH', 'repos/' + slug + '/issues/' + number, '-f', 'state=closed', '-f', 'state_reason=completed'], 'close an issue');
}

// The distinct merged pull requests between two commits, in compare order, as { numbers, more, count }; null when the
// commits are not ahead of one another in a line, the list is cut, or any read fails.
function pullsBetween(github, slug, from, to) {
  try {
    const what = 'comparing ' + from + ' and ' + to + ' in ' + slug;
    const c = pulls.json(what, pulls.must(github, what, ['repos/' + slug + '/compare/' + from + '...' + to], 'compare two commits'));
    if (!c || c.status !== 'ahead' || !Array.isArray(c.commits) || !(c.total_commits <= c.commits.length)) return null;
    const numbers = [];
    for (const commit of c.commits) {
      const sha = commit && commit.sha;
      if (typeof sha !== 'string') return null;
      const w = 'pull requests of commit ' + sha + ' in ' + slug;
      const list = pulls.json(w, pulls.must(github, w, ['repos/' + slug + '/commits/' + sha + '/pulls'], 'find the pull request of a commit'));
      if (!Array.isArray(list)) return null;
      const hit = list.find((p) => p && p.merge_commit_sha === sha && Number.isInteger(p.number));
      if (hit && !numbers.includes(hit.number)) numbers.push(hit.number);
    }
    return { numbers, more: 0, count: numbers.length };
  } catch (err) {
    if (err instanceof GithubError) return null;
    throw err;
  }
}

// Whether `base` holds commit `sha` (the compare of sha...base is ahead or identical); a failed read throws.
function holds(github, slug, sha, base) {
  const what = 'comparing ' + sha + ' and ' + base + ' in ' + slug;
  const c = pulls.json(what, pulls.must(github, what, ['repos/' + slug + '/compare/' + sha + '...' + base], 'compare two commits'));
  if (!c || typeof c !== 'object' || typeof c.status !== 'string') throw new GithubError(what, 'GitHub answered without a status');
  return c.status === 'ahead' || c.status === 'identical';
}

// An issue a killed run filed, or one this run just filed: record it, then give a body that still holds the pending
// dispatch line its number.
// An adopted issue another base filed gets the 'changed' comment, so it tells the new base, the verdict and the failing lines.
function adopt(ctx, slug, { number, body }, { failing, held, key, record }) {
  if (body.includes(DISPATCH_PENDING)) editBody(ctx, slug, number, withNumber(body, number));
  const marker = body.split(/\r?\n/).map((l) => parseBaseFailedMarker(l)).find((m) => m !== null && m.repoName === nameOf(slug));
  if (marker && marker.sha !== sha7(failing.base)) {
    postOnce(ctx, slug, number, commentText('changed', failing, { repoName: nameOf(slug), held, scrub: scrubOf(ctx) }));
  }
  // recorded last, as follow's open path posts first and records second: a failed edit or post leaves nothing recorded, so the
  // next call reads the issue back and adopts it again rather than matching the key and returning
  record({ issue: number, filedTests: key, filedChanged: formOf(failing) });
}

function fileNew(ctx, slug, { failing, held, key, record, say }) {
  const found = readBack(ctx.github, slug);
  if (found) return adopt(ctx, slug, found, { failing, held, key, record });
  const text = issueBody(failing, {
    repoName: nameOf(slug), number: null, held, scrub: scrubOf(ctx),
    pulls: formOf(failing) === 'main' && failing.lastPassed ? pullsBetween(ctx.github, slug, failing.lastPassed, failing.base) : null,
  });
  const title = issueTitle(failing);
  // Tried with both labels, then without type:bug, then without size:low, then without either, a read-back before each retry.
  for (const labels of [FILING_LABELS, ['size:low'], ['type:bug'], []]) {
    if (labels !== FILING_LABELS) {
      const again = readBack(ctx.github, slug);
      if (again) return adopt(ctx, slug, again, { failing, held, key, record });
    }
    let number;
    try {
      number = period.fileIssue(ctx.github, slug, { title, body: text, labels });
    } catch (err) {
      if (!(err instanceof GithubError) || err.status !== 422 || labels.length === 0) throw err;
      continue;
    }
    record({ issue: number, filedTests: key, filedChanged: formOf(failing) });
    for (const label of ['type:bug', 'size:low']) {
      if (!labels.includes(label)) say(slug + ': the failing-base issue #' + number + ' is filed without the label ' + label + ', which GitHub refused');
    }
    editBody(ctx, slug, number, withNumber(text, number));
    return undefined;
  }
  return undefined;
}

// The spec's decision table, in the order of the branches below:
//   no issue recorded (or one GitHub no longer has) -> file a new one, or adopt the one a read-back finds;
//   open, same set and verdict -> nothing;
//   open, set or verdict changed -> a 'changed' comment;
//   closed, another set -> file a new issue;
//   closed by hand (the latest close carries no commit a pull request merged as) -> the 'still-failing' comment, once;
//   closed by a merged pull request the tested base does not hold yet -> nothing: the next retry tests main's newer head;
//   closed by a merged pull request -> the 'reopened' comment, then (unless another lane holds a claim) remove ready and reopen.
async function follow(ctx, { repo, failing, held = 0, record, say }) {
  const slug = slugOf(repo);
  const repoName = nameOf(slug);
  const key = verdictKey(failing.failure, failing.tests);
  const form = formOf(failing);
  const o = { repoName, held, scrub: scrubOf(ctx) };
  const n = failing.issue;
  if (!Number.isInteger(n)) return fileNew(ctx, slug, { failing, held, key, record, say });
  let issue;
  try {
    issue = readIssue(ctx.github, slug, n);
  } catch (err) {
    // an issue GitHub no longer has (deleted, or moved to another repository) is filed again, not read every hour
    if (isGone(err)) {
      say(goneLine(slug, n, err));
      return fileNew(ctx, slug, { failing, held, key, record, say });
    }
    throw err;
  }
  if (issue.open) {
    if (issue.body.includes(DISPATCH_PENDING)) editBody(ctx, slug, n, withNumber(issue.body, n));
    if (failing.filedTests === key && failing.filedChanged === form) return undefined;
    postOnce(ctx, slug, n, commentText('changed', failing, { ...o, sameSet: failing.filedTests === key }));
    record({ filedTests: key, filedChanged: form });
    return undefined;
  }
  if (failing.filedTests !== key) return fileNew(ctx, slug, { failing, held, key, record, say });
  // the latest close decides: an earlier merge close followed by a reopen and a close by hand is a close by hand
  const close = pulls.lastCloseMerge(ctx.github, slug, n);
  if (close === null) {
    postOnce(ctx, slug, n, commentText('still-failing', failing, o));
    return undefined;
  }
  // a base run that started before the fix merged says nothing about the fix
  if (!holds(ctx.github, slug, close.commitId, failing.base)) return undefined;
  const claimed = claimBlocks(ctx, slug, n, issue.labels);
  postOnce(ctx, slug, n, commentText('reopened', failing, { ...o, claimed }));
  if (claimed) return undefined;
  // ready comes off before the reopen (both after the comment): a failed removal leaves the issue closed, so the next call
  // repeats the whole reopen, where the other order leaves an open issue with ready, which the open branch never looks at again
  if (issue.labels.includes(LABELS.READY)) {
    const rm = pulls.removeLabel(ctx.github, slug, n, LABELS.READY);
    if (!rm.ok) throw new GithubError('removing a label of ' + slug + '#' + n, rm.detail);
  }
  const r = pulls.reopenIssue(ctx.github, slug, n);
  if (!r.ok) throw new GithubError('reopening ' + slug + '#' + n, r.detail);
  return undefined;
}

// failing: the entry whose base is the base that passed.
async function onPassed(ctx, { repo, failing, held = 0, say }) {
  const slug = slugOf(repo);
  const n = failing.issue;
  if (!Number.isInteger(n)) return;
  let issue;
  try {
    issue = readIssue(ctx.github, slug, n);
  } catch (err) {
    if (isGone(err)) { // an issue GitHub no longer has needs no close
      say(goneLine(slug, n, err));
      return;
    }
    throw err;
  }
  const claimed = issue.open && claimBlocks(ctx, slug, n, issue.labels);
  postOnce(ctx, slug, n, commentText('passed', failing, { repoName: nameOf(slug), held, scrub: scrubOf(ctx), claimed }));
  if (issue.open && !claimed) closeCompleted(ctx, slug, n);
}

// One line for a GitHub failure, and nothing thrown: the next call starts from what GitHub and the record then say.
// Resolves to whether the action finished (false after a GitHub failure), so a caller can keep what it still owes.
const guarded = (fn) => async (ctx, args) => {
  try {
    await fn(ctx, args);
    return true;
  } catch (err) {
    if (!(err instanceof GithubError) && !(err && err.name === 'NoCredentialError')) throw err;
    args.say(slugOf(args.repo) + ': the failing-base issue: ' + collapse(err.message, 300));
    return false;
  }
};

const onFailing = guarded(follow);
// One function on purpose: follow tells a new failure from a retry by the entry's filedTests and filedChanged, not by which entry point was called.
const onRetried = onFailing;
const onPassedGuarded = guarded(onPassed);

module.exports = {
  formOf, issueTitle, issueBody, DISPATCH_PENDING, withNumber, commentText, commentMarker, listLines, keyFiles, nameOf, sha7,
  onFailing, onRetried, onPassed: onPassedGuarded, pullsBetween,
};
