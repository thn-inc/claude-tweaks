'use strict';
// The measured period's end and the maintainer's answer to it (#6395): the period's state read from the events, and
// the three files beside them in the engine's folder. `period.json` holds the answers and the keep phase,
// `merge-check-verdicts.json` the one-time old merge check (appended, never overwritten), and
// `admission-comparison.json` the two admissions compared before `keep`. Their validators live here, as baseline.js
// keeps validateBaseline, not in shapes.js: these files are this machine's own and are never shared.
//
// The answers (`engine period [keep|another --change …|stop]`). recordAnswer writes the answer to period.json first, then
// carries it out. The driver's removal is reachable from its keep branch alone, after the two admissions compared show no
// item the engine would not take, and runs in two releases: phase 1 opens one reviewed change that drops the
// express-driver keys from the settings file (with a record whose release note says the driver is going); phase 2, once
// a release carrying phase 1 is published and a session on it has run with the keys absent, files one record for the
// code's deletion. The engine opens pull requests and records; it never merges one and never deletes a file itself.
const fs = require('node:fs');
const path = require('node:path');
const files = require('./files');
const { result, isIsoTime, isSlug, parseProjectCard, loadProcess } = require('./shapes');
const { GithubError } = require('./claim');
const pulls = require('./pulls');
const paths = require('./paths');
const { CARD_PATH, POLICY_PATH } = require('./admit');
const { compareAdmissions } = require('./check');
const { LABELS, TIERS } = require('../issues/record-vocabulary');
const { lstatType } = require('../path-guard');
const { stripComments } = require('../strip-comments');
const { compareVersions } = require('../changelog');
const { neutralizeClosingPhrases, prRepoFromUrl } = require('../flow/closing-links');

// report.js is required when used, not at load: report.js reads this module's files, so a load-time require would
// hand one of the two a half-built exports object.
const report = () => require('./report');

const PERIOD_FILE = 'period.json';
const VERDICTS_FILE = 'merge-check-verdicts.json';
const COMPARISON_FILE = 'admission-comparison.json';
const ANSWERS = Object.freeze(['keep', 'another', 'stop']);
const MAX_TEXT = 2000;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPosInt = (v) => Number.isInteger(v) && v >= 1;
const isText = (v) => typeof v === 'string' && v.length <= MAX_TEXT;
const isNumList = (v) => Array.isArray(v) && v.every(isPosInt);
const orNull = (test) => (v) => v === null || test(v);

// ---- validators ----

function answerErrors(a, i) {
  const at = `answers[${i}]`;
  if (!isObject(a)) return [`${at} must be an object`];
  const errors = [];
  if (!ANSWERS.includes(a.answer)) errors.push(`${at}.answer must be one of ${ANSWERS.join(', ')}`);
  if (!isIsoTime(a.at)) errors.push(`${at}.at must be an ISO 8601 time with a time zone`);
  if (typeof a.carriedOut !== 'boolean') errors.push(`${at}.carriedOut must be a boolean`);
  if ('change' in a && !isText(a.change)) errors.push(`${at}.change must be a string of at most ${MAX_TEXT} characters`);
  if ('note' in a && !isText(a.note)) errors.push(`${at}.note must be a string of at most ${MAX_TEXT} characters`);
  if ('prs' in a && !isNumList(a.prs)) errors.push(`${at}.prs must be a list of pull request numbers`);
  return errors;
}

function phase1Errors(p) {
  if (p === null) return [];
  if (!isObject(p)) return ['phase1 must be null or an object'];
  const errors = [];
  if ('record' in p && !isPosInt(p.record)) errors.push('phase1.record must be an integer >= 1');
  if ('repo' in p && !isSlug(p.repo)) errors.push('phase1.repo must be owner/name');
  // between the phase-1 record's filing and its change, phase1 holds the record and its repository alone ({ record }
  // without `repo` is still read: the repository is then resolved again, or the answer refused)
  const recordOnly = isPosInt(p.record) && !('pr' in p) && !('url' in p);
  if (!recordOnly && !isPosInt(p.pr)) errors.push('phase1.pr must be an integer >= 1');
  if (!recordOnly && (!isText(p.url) || !p.url)) errors.push('phase1.url must be a non-empty string');
  if ('mergeCommit' in p && !orNull((v) => typeof v === 'string' && /^[0-9a-f]{7,64}$/.test(v))(p.mergeCommit)) {
    errors.push('phase1.mergeCommit must be a commit sha or null');
  }
  if ('release' in p && !orNull(isText)(p.release)) errors.push('phase1.release must be a string or null');
  if ('sessionAt' in p && !orNull(isIsoTime)(p.sessionAt)) errors.push('phase1.sessionAt must be an ISO 8601 time or null');
  return errors;
}

function validatePeriod(doc) {
  if (!isObject(doc)) return result(['period must be an object']);
  const errors = [];
  if (doc.v !== 1) errors.push('v must be 1');
  if (![0, 1, 2].includes(doc.phase)) errors.push('phase must be 0, 1 or 2');
  if (!Array.isArray(doc.answers)) errors.push('answers must be an array');
  else doc.answers.forEach((a, i) => errors.push(...answerErrors(a, i)));
  if ('phase1' in doc) errors.push(...phase1Errors(doc.phase1));
  if ('phase2Record' in doc && !isPosInt(doc.phase2Record)) errors.push('phase2Record must be an integer >= 1');
  return result(errors);
}

function verdictErrors(e, i) {
  const at = `entries[${i}]`;
  if (!isObject(e)) return [`${at} must be an object`];
  const errors = [];
  if (!isSlug(e.repo)) errors.push(`${at}.repo must be owner/name`);
  if (!isPosInt(e.item)) errors.push(`${at}.item must be an integer >= 1`);
  if (!orNull(isPosInt)(e.pr)) errors.push(`${at}.pr must be an integer >= 1 or null`);
  if (!orNull((v) => typeof v === 'boolean')(e.wouldSendToHuman)) errors.push(`${at}.wouldSendToHuman must be a boolean or null`);
  if (!isText(e.reason)) errors.push(`${at}.reason must be a string of at most ${MAX_TEXT} characters`);
  if (!isIsoTime(e.at)) errors.push(`${at}.at must be an ISO 8601 time with a time zone`);
  return errors;
}

function validateVerdicts(doc) {
  if (!isObject(doc)) return result(['verdicts must be an object']);
  const errors = [];
  if (doc.v !== 1) errors.push('v must be 1');
  if (!Array.isArray(doc.entries)) errors.push('entries must be an array');
  else doc.entries.forEach((e, i) => errors.push(...verdictErrors(e, i)));
  return result(errors);
}

function validateComparison(doc) {
  if (!isObject(doc)) return result(['comparison must be an object']);
  const errors = [];
  if (doc.v !== 1) errors.push('v must be 1');
  if (!isIsoTime(doc.at)) errors.push('at must be an ISO 8601 time with a time zone');
  if (!Array.isArray(doc.repositories)) errors.push('repositories must be an array');
  else {
    doc.repositories.forEach((r, i) => {
      const at = `repositories[${i}]`;
      if (!isObject(r)) { errors.push(`${at} must be an object`); return; }
      if (!isSlug(r.repo)) errors.push(`${at}.repo must be owner/name`);
      if (!isNumList(r.driverAdmits)) errors.push(`${at}.driverAdmits must be a list of issue numbers`);
      if (!isNumList(r.engineWouldNotTake)) errors.push(`${at}.engineWouldNotTake must be a list of issue numbers`);
    });
  }
  return result(errors);
}

// ---- files ----

// The parsed file, null when it is absent; a link is refused (files.readText), and a file that does not parse or
// fails its validator throws `{name} is not valid: …`.
function readChecked(dir, name, validate) {
  const text = files.readText(path.join(dir, name));
  if (text === null) return null;
  let doc;
  try { doc = JSON.parse(text); } catch (err) { throw new Error(`${name} is not valid: ${err.message}`); }
  const checked = validate(doc);
  if (!checked.ok) throw new Error(`${name} is not valid: ${checked.errors.join('; ')}`);
  return doc;
}

function writeChecked(dir, name, validate, doc) {
  const checked = validate(doc);
  if (!checked.ok) throw new Error(`${name} is not valid: ${checked.errors.join('; ')}`);
  files.writeJsonAtomic(path.join(dir, name), doc);
}

const readPeriod = (dir) => readChecked(dir, PERIOD_FILE, validatePeriod) ?? { v: 1, answers: [], phase: 0 };
const writePeriod = (dir, doc) => writeChecked(dir, PERIOD_FILE, validatePeriod, doc);
const readVerdicts = (dir) => readChecked(dir, VERDICTS_FILE, validateVerdicts);
// The old merge check has run when its verdict file holds at least one judged entry, or entries none of which had a
// pull request to judge (no worker runs then, and running again would only append the same entries). A worker reply
// with no parseable verdict line leaves pull requests unjudged: that is a check that did not run.
const verdictsRan = (v) => v !== null && v !== undefined && v.entries.length > 0
  && (v.entries.some((e) => e.wouldSendToHuman !== null) || v.entries.every((e) => e.pr === null));
const readComparison = (dir) => readChecked(dir, COMPARISON_FILE, validateComparison);
const writeComparison = (dir, doc) => writeChecked(dir, COMPARISON_FILE, validateComparison, doc);

// The verdicts file only grows: the new entries go after the ones already written, which are kept as they were read.
function appendVerdicts(dir, entries) {
  const current = readVerdicts(dir) ?? { v: 1, entries: [] };
  writeChecked(dir, VERDICTS_FILE, validateVerdicts, { ...current, entries: [...current.entries, ...entries] });
}

// ---- the period's state ----

// The `at` of the last carried-out `another` answer: a new period counts loop items taken from then on.
function sinceOf(doc) {
  const answers = isObject(doc) && Array.isArray(doc.answers) ? doc.answers : [];
  const another = answers.filter((a) => isObject(a) && a.answer === 'another' && a.carriedOut === true);
  return another.length > 0 ? another[another.length - 1].at : null;
}

// events (report.readEvents' list), the period doc and now -> { since, period, ended, inPeriod, inFlight }. The period
// ends when it holds PERIOD_ITEMS loop items or reaches its end time, whichever comes first; with no loop item it never
// ends. inFlight: the in-period items still being worked (not merged, stopped, taken out or held).
function periodState(events, doc, now) {
  const { itemFacts, PERIOD_ITEMS } = report();
  const since = sinceOf(doc);
  const facts = itemFacts(events, { since });
  const inPeriod = facts.loop.filter((f) => f.inPeriod);
  const period = facts.period;
  const ended = period !== null && (inPeriod.length >= PERIOD_ITEMS || files.msOf(now) >= Date.parse(period.end));
  const inFlight = inPeriod.filter((f) => !f.merged && !f.stopped && !f.takenOut && !f.heldNow).map((f) => f.key);
  return { since, period, ended, inPeriod, inFlight };
}

// The in-period loop items that merged, in the order they landed, the first PERIOD_ITEMS: [{ repo, item, landAt }].
function mergedInPeriod(state) {
  const { isLand, PERIOD_ITEMS } = report();
  return state.inPeriod
    .filter((f) => f.merged)
    .map((f) => ({ repo: f.repo, item: f.number, landAt: f.events.find(isLand).at }))
    .sort((a, b) => Date.parse(a.landAt) - Date.parse(b.landAt))
    .slice(0, PERIOD_ITEMS);
}

// ---- the answers ----

const USAGE_PERIOD = 'usage: engine period [keep|another --change <#N|key: value>|stop]';
const PHASE1_BRANCH = 'engine/keep-phase-1';
const STOP_BRANCH = 'engine/stop';
const PHASE1_MARKER = '<!-- engine: keep phase 1 -->';
const PHASE2_MARKER = '<!-- engine: keep phase 2 -->';
const PHASE1_RELEASE_NOTE = 'The v6 driver is going: its express-driver settings left this repository\'s settings file in this release, and drive.js, its modules and the express-driver keys are removed in the next release.';
const PHASE1_TITLE = 'Remove the express-driver settings (keep, phase 1)';
const PHASE2_TITLE = 'Delete the v6 driver (keep, phase 2)';
const STOP_TITLE = 'Switch the engine off (stop, refs the period)';
const DRIVE_PATH = 'plugin/bin/drive.js';
const DRIVER_DIR = 'plugin/bin/lib/driver/';
const DRIVER_TESTS = 'tests/bin-lib/driver/';
const DRIVER_KEY_RE = /^express-driver[a-z-]*\s*:/;
const TAKES_SMALL_RE = /^engine-takes-small\s*:/;
const CHANGE_RES = [/^#\d+$/, /^[a-z][a-z0-9-]*: \S.{0,200}$/];
// `engine: on` exactly as the card parser reads it on: a top-level key, spaces after the colon, `on` bare or quoted, then
// spaces to the line's end or a comment set off by a space or tab (shapes.js cardScalar). The value becomes a bare `off`.
const ENGINE_ON_RE = /^(\uFEFF?engine: +)(?:on|"on"|'on')(?=[ \t]*\r?$|[ \t]+#)/m;
const PLUGIN_ROOT = path.join(__dirname, '..', '..', '..');
const DAYS = 28;

const hasDriverKey = (text) => String(text).split(/\r?\n/).some((l) => DRIVER_KEY_RE.test(l));
const isIndented = (l) => /^[ \t]+\S/.test(l);
const isComment = (l) => /^[ \t]*#/.test(l);
const neutral = (text) => neutralizeClosingPhrases(text).text;
const repoOfUrl = (url) => { const r = prRepoFromUrl(url); return r ? `${r.owner}/${r.repo}` : null; };

// The settings text without the express-driver keys, and with `engine-takes-small: on`. A dropped block key takes its
// indented rows with it (and blank lines between them), up to the next line at column 0; a comment line naming
// express-driver goes when it sits in the comment lines directly above a dropped line. Line endings are kept.
function withoutDriverKeys(policyText) {
  const text = String(policyText);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const drop = lines.map(() => false);
  for (let i = 0; i < lines.length; i++) {
    if (!DRIVER_KEY_RE.test(lines[i])) continue;
    drop[i] = true;
    let j = i + 1;
    while (j < lines.length) {
      if (isIndented(lines[j])) { drop[j++] = true; continue; }
      let k = j;
      while (k < lines.length && lines[k].trim() === '') k++;
      if (k === j || k >= lines.length || !isIndented(lines[k])) break;
      for (; j < k; j++) drop[j] = true;
    }
    i = j - 1;
  }
  for (let i = 0; i < lines.length; i++) {
    if (!drop[i] || i === 0) continue;
    for (let k = i - 1; k >= 0 && !drop[k] && isComment(lines[k]); k--) if (lines[k].includes('express-driver')) drop[k] = true;
  }
  const kept = lines.filter((_, i) => !drop[i]);
  const at = kept.findIndex((l) => TAKES_SMALL_RE.test(l));
  if (at >= 0) kept[at] = 'engine-takes-small: on';
  else {
    const last = kept.length - 1;
    if (last >= 0 && kept[last] === '') kept.splice(last, 0, 'engine-takes-small: on');
    else kept.push('engine-takes-small: on', '');
  }
  return kept.join(eol);
}

// The first repository in `repos` whose default branch has the driver, or null.
function driverRepository({ github, repos }) {
  for (const slug of repos) if (github.fileAtMain(slug, DRIVE_PATH) !== null) return slug;
  return null;
}

// The `.js` files under `dirs` of `root` outside the driver that require into plugin/bin/lib/driver/, comments stripped,
// as sorted repository-relative paths. `prefix` maps an installed plugin's own layout (`bin/…`) onto the repository's.
function driverRequirers(root, { dirs = ['plugin'], prefix = '' } = {}) {
  const found = [];
  const walk = (rel) => {
    const abs = path.join(root, rel);
    if (lstatType(abs).type !== 'directory') return;
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.isSymbolicLink()) continue;
      const child = path.posix.join(rel, ent.name);
      if (ent.isDirectory()) { walk(child); continue; }
      if (!ent.isFile() || !ent.name.endsWith('.js')) continue;
      const shown = prefix + child;
      if (shown.startsWith(DRIVER_DIR) || shown.startsWith(DRIVER_TESTS) || shown === DRIVE_PATH) continue;
      const text = files.readText(path.join(root, child));
      if (text === null) continue;
      const code = stripComments(text);
      for (const m of code.matchAll(/\brequire\(\s*(['"])([^'"\n]+)\1\s*\)/g)) {
        if (!m[2].startsWith('.')) continue;
        const target = path.posix.join(path.posix.dirname(shown), m[2]);
        if (`${target}/`.startsWith(DRIVER_DIR)) { found.push(shown); break; }
      }
    }
  };
  for (const d of dirs) walk(d);
  return found.sort();
}

// At runtime: a checkout holds `plugin/`; an installed plugin's root is the plugin itself.
function requirersHere() {
  const parent = path.dirname(PLUGIN_ROOT);
  if (path.basename(PLUGIN_ROOT) === 'plugin' && lstatType(path.join(parent, 'plugin')).type === 'directory') return driverRequirers(parent, { dirs: ['plugin'] });
  return driverRequirers(PLUGIN_ROOT, { dirs: ['bin'], prefix: 'plugin/' });
}

// Why phase 2 may not be filed yet, or null when the removal condition holds.
function phase2Refusal({ doc, policyText }) {
  if (!(doc.phase >= 1)) return 'phase 1 has not merged';
  if (!doc.phase1 || doc.phase1.release === null || doc.phase1.release === undefined) return 'no published release carries phase 1 yet';
  if (doc.phase1.sessionAt === null || doc.phase1.sessionAt === undefined) return 'no session on the phase-1 release has run with the keys absent yet';
  if (hasDriverKey(policyText)) return 'the settings file on the default branch still sets an express-driver key';
  return null;
}

// GitHub reads and writes of the answers. A read that fails throws GithubError; so does a write, as nothing after it may
// run on a guess.
const apiJson = pulls.must;

// The open issue the engine's own account filed whose body carries `marker` as a line, or null: the read-back before
// a record is filed, so a run killed after filing finds its record instead of filing a second.
function markedIssue(github, slug, marker) {
  const what = `open issues of ${slug}`;
  const login = pulls.viewerLogin(github, slug);
  const out = apiJson(github, what, [`repos/${slug}/issues?state=open&creator=${encodeURIComponent(login)}&per_page=100`, '--paginate', '-q', '.[]'], 'list issues');
  for (const line of String(out).split('\n')) {
    if (line.trim() === '') continue;
    let i;
    try { i = JSON.parse(line); } catch { throw new GithubError(what, 'GitHub answered with text that is not JSON'); }
    if (!i || i.pull_request || !Number.isInteger(i.number)) continue;
    if (String(i.body || '').split(/\r?\n/).some((l) => l.trim() === marker)) return i.number;
  }
  return null;
}

function fileIssue(github, slug, { title, body, labels = [] }) {
  const what = `a new issue in ${slug}`;
  const j = readJson(github, what, ['--method', 'POST', `repos/${slug}/issues`, '-f', `title=${title}`, '-f', `body=${body}`, ...labels.flatMap((l) => ['-f', `labels[]=${l}`])], 'file an issue');
  if (!j || !Number.isInteger(j.number)) throw new GithubError(what, 'GitHub answered without a number');
  return j.number;
}

function closeIssue(github, slug, n) {
  apiJson(github, `closing ${slug}#${n}`, ['--method', 'PATCH', `repos/${slug}/issues/${n}`, '-f', 'state=closed', '-f', 'state_reason=not_planned'], 'close an issue');
}

function readJson(github, what, args, call) {
  return pulls.json(what, apiJson(github, what, args, call));
}

// The earliest published release whose tag holds `sha`, or null. Releases are read newest first; the walk stops at the
// first that does not hold it.
function releaseWith(github, slug, sha) {
  const what = `releases of ${slug}`;
  const list = readJson(github, what, [`repos/${slug}/releases?per_page=100`], 'list releases');
  if (!Array.isArray(list)) throw new GithubError(what, 'GitHub answered with something that is not a list');
  const published = list.filter((r) => r && r.draft !== true && typeof r.tag_name === 'string' && r.tag_name !== '' && typeof r.published_at === 'string')
    .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
  let found = null;
  for (const r of published) {
    const cmp = readJson(github, `${slug} ${sha} against ${r.tag_name}`, [`repos/${slug}/compare/${encodeURIComponent(sha)}...${encodeURIComponent(r.tag_name)}`], 'compare two commits');
    if (!cmp || (cmp.status !== 'ahead' && cmp.status !== 'identical')) break;
    found = r.tag_name;
  }
  return found;
}

const atOrPast = (installed, release) => {
  try { return compareVersions(String(installed).replace(/^v/, ''), String(release).replace(/^v/, '')) >= 0; } catch { return false; }
};

function readEventsOf(dir) {
  return report().readEvents(files.readText(path.join(dir, 'events.jsonl')) ?? '', { process: loadProcess() }).events;
}

// `{n} of 20 · day {d} of 28`, `ended`, or `no loop item yet`.
function periodLine(state, now) {
  if (state.ended) return 'ended';
  if (state.period === null) return 'no loop item yet';
  const day = Math.floor((files.msOf(now) - Date.parse(state.period.start)) / report().DAY_MS) + 1;
  return `${state.inPeriod.length} of ${report().PERIOD_ITEMS} · day ${Math.max(1, day)} of ${DAYS}`;
}

const standing = (doc, answer) => doc.answers.length > 0 && doc.answers[doc.answers.length - 1].answer === answer;

function phase1RecordBody() {
  return neutral([
    PHASE1_MARKER,
    '## Overview',
    '',
    'The maintainer answered keep at the end of the engine\'s measured period. This first of two releases removes the express-driver keys from `.claude-tweaks/policy.yml` and sets `engine-takes-small: on`; a session on an older release then reads the driver\'s default, off. The driver\'s code is removed a release later, once the removal condition in `docs/driver.md` holds: a release carrying this change is published, and a session on it has run once with the keys absent.',
    '',
    '## Release Note',
    '',
    PHASE1_RELEASE_NOTE,
    '',
  ].join('\n'));
}

function phase2RecordBody({ release, requirers }) {
  return neutral([
    PHASE2_MARKER,
    '## Overview',
    '',
    `The removal condition in \`docs/driver.md\` holds: release ${release} carries phase 1 (the express-driver keys left \`.claude-tweaks/policy.yml\`), and a session on it has run with the keys absent. Delete the v6 driver.`,
    '',
    '## Files to delete',
    '',
    `- \`${DRIVE_PATH}\``,
    `- \`${DRIVER_DIR}\` (every module)`,
    `- \`${DRIVER_TESTS}\` (every test)`,
    '- the express-driver keys in `plugin/bin/lib/policy-schema.js`',
    '',
    '## Move first',
    '',
    requirers.length ? 'These files outside the driver still require into it; move what they use before the deletion:' : 'No file outside the driver requires into it.',
    ...requirers.map((r) => `- \`${r}\``),
    '',
    '## Removal record',
    '',
    `The deleting change writes \`First release: ${release}\` into \`docs/driver.md\`'s Removal section in place of the placeholder line.`,
    '',
  ].join('\n'));
}

// The driver's removal, one phase per call. Its one caller is recordAnswer's keep branch.
async function deleteDriver({ dir, github, now, out, doc }) {
  if (doc.phase >= 1) {
    const slug = doc.phase1 ? repoOfUrl(doc.phase1.url) : null;
    const policy = slug ? github.fileAtMain(slug, POLICY_PATH) : null;
    const reason = slug === null ? 'phase 1 names no repository' : phase2Refusal({ doc, policyText: policy === null ? '' : policy.text });
    if (reason !== null) { out(`keep: phase 2 waits · ${reason}`); return 0; }
    if (Number.isInteger(doc.phase2Record)) { out(`keep: phase 2 is record #${doc.phase2Record} in ${slug}`); return 0; }
    const found = markedIssue(github, slug, PHASE2_MARKER);
    // at phase 2 the driver is gone from main: a record asking to delete it would ask for nothing, so none is filed
    if (found === null && doc.phase >= 2) { out('keep: the driver is already gone from the default branch: nothing to file'); return 0; }
    const record = found ?? fileIssue(github, slug, { title: PHASE2_TITLE, body: phase2RecordBody({ release: doc.phase1.release, requirers: requirersHere() }) });
    writePeriod(dir, { ...readPeriod(dir), phase2Record: record });
    out(`keep: phase 2 is record #${record} in ${slug}: the driver's code is deleted by that record's change`);
    return 0;
  }
  // a phase1 already in period.json names its record (and pull request): it is used as it stands, never filed again, and
  // never overwritten. Its record is closed once its pull request has merged, so markedIssue (open issues) cannot find it.
  const prior = doc.phase1 && Number.isInteger(doc.phase1.record) ? doc.phase1 : null;
  const slug = prior && Number.isInteger(prior.pr) && typeof prior.url === 'string' && repoOfUrl(prior.url) !== null
    ? repoOfUrl(prior.url) : phase1Repo({ github, dir, phase1: prior });
  if (slug === null) { out(`keep: no repository the engine checks has ${DRIVE_PATH} on its default branch; nothing to remove`); return 1; }
  if (prior) {
    const mergedIn = Number.isInteger(prior.pr) ? (pulls.pull(github, slug, prior.pr).merged ? prior.pr : null) : mergedPull(github, slug, PHASE1_BRANCH);
    // a record-only phase1 (killed before its final write) gets the merged pull request written in, or periodStatus,
    // which reads the repository from phase1.url, would never advance it
    if (mergedIn !== null && !Number.isInteger(prior.pr)) {
      const url = pulls.pull(github, slug, mergedIn).url || `https://${github.host || 'github.com'}/${slug}/pull/${mergedIn}`;
      writePeriod(dir, { ...readPeriod(dir), phase1: { mergeCommit: null, release: null, sessionAt: null, ...prior, pr: mergedIn, url } });
    }
    if (mergedIn !== null) { out(`keep: phase 1 has merged in #${mergedIn}: engine period advances it; nothing more to open`); return 0; }
  }
  const record = prior ? prior.record
    : markedIssue(github, slug, PHASE1_MARKER)
      ?? fileIssue(github, slug, { title: PHASE1_TITLE, body: phase1RecordBody(), labels: ['type:task', LABELS.READY, `size:${TIERS[0]}`] });
  // the record is written before the change is opened, so a later answer finds it after a kill or a failed change
  const current = readPeriod(dir);
  if (!current.phase1) writePeriod(dir, { ...current, phase1: { record, repo: slug } });
  const body = `${neutral('Removes the express-driver keys from `.claude-tweaks/policy.yml` and sets `engine-takes-small: on` (keep, phase 1). The engine opened this change and does not merge it: merging it ships phase 1.')}\n\nFixes #${record}\n`;
  const made = pulls.proposeFileChange(github, slug, {
    base: github.defaultBranch(slug), branch: PHASE1_BRANCH, path: POLICY_PATH, edit: withoutDriverKeys,
    message: 'Remove the express-driver settings — keep, phase 1', title: `${PHASE1_TITLE} (#${record})`, body,
  });
  const url = made.url || `https://${github.host || 'github.com'}/${slug}/pull/${made.pr}`;
  writePeriod(dir, { ...readPeriod(dir), phase1: { mergeCommit: null, release: null, sessionAt: null, ...(prior || {}), record, pr: made.pr, url } });
  out(`keep: phase 1 · record #${record}, pull request #${made.pr} in ${slug} removes the express-driver settings; merging it ships phase 1`);
  return 0;
}

// The repository a record-only phase1 is in: its own `repo`, else the driver repository found again, else null.
function phase1Repo({ github, dir, phase1 }) {
  if (phase1 && typeof phase1.repo === 'string') return phase1.repo;
  return driverRepository({ github, repos: paths.readRepositories(dir) });
}

// The number of a merged pull request from `branch`, or null.
function mergedPull(github, slug, branch) {
  const what = `merged pull requests of ${branch} in ${slug}`;
  const list = readJson(github, what, [`repos/${slug}/pulls?state=closed&head=${encodeURIComponent(`${slug.split('/')[0]}:${branch}`)}&per_page=100`], 'find a merged pull request');
  if (!Array.isArray(list)) throw new GithubError(what, 'GitHub answered with something that is not a list');
  const hit = list.find((p) => p && typeof p.merged_at === 'string' && p.merged_at !== '' && Number.isInteger(p.number));
  return hit ? hit.number : null;
}

// `another` or `stop` after a keep that has not shipped: the phase-1 pull request and record are closed. With no full
// phase1 in period.json (a run killed, or a change that failed, after the record was filed) both are read back from the
// driver repository as deleteDriver finds them. -> a refusal line, or null when the keep is replaced.
function replaceKeep({ github, doc, dir }) {
  const shipped = (pr) => `keep has shipped (phase 1 merged in #${pr}): it cannot be replaced`;
  if (doc.phase >= 1) return shipped(doc.phase1 && doc.phase1.pr ? doc.phase1.pr : '?');
  const known = doc.phase1 && Number.isInteger(doc.phase1.pr) ? doc.phase1 : null;
  const slug = known ? repoOfUrl(known.url) : phase1Repo({ github, dir, phase1: doc.phase1 });
  if (known && slug === null) throw new Error('period.json: phase1.url names no repository');
  if (slug === null) {
    // a record the engine filed but cannot find again is refused, never forgotten: period.json keeps the pointer
    if (doc.phase1 && Number.isInteger(doc.phase1.record)) {
      return `keep cannot be replaced yet: its phase-1 record #${doc.phase1.record} is in no repository the engine can find (none it checks has ${DRIVE_PATH} on its default branch); run engine check in the repository that holds #${doc.phase1.record}, then answer again`;
    }
    return null;
  }
  const close = (pr) => {
    const closed = pulls.closePull(github, slug, pr);
    if (!closed.ok) throw new GithubError(`closing ${slug}#${pr}`, closed.detail);
  };
  if (known) {
    const p = pulls.pull(github, slug, known.pr);
    if (p.merged) return shipped(known.pr);
    if (p.state === 'open') close(known.pr);
  } else {
    const merged = mergedPull(github, slug, PHASE1_BRANCH);
    if (merged !== null) return shipped(merged);
    const open = pulls.findOpenPull(github, slug, PHASE1_BRANCH);
    if (open) close(open.number);
  }
  const record = doc.phase1 && Number.isInteger(doc.phase1.record) ? doc.phase1.record : markedIssue(github, slug, PHASE1_MARKER);
  if (record !== null) closeIssue(github, slug, record);
  return null;
}

// `keep` or `another` after a standing stop: stop's engine-off pull requests still open are closed, read back by their
// branch in each repository, so a run killed after one close finds it closed and closes the rest. One already merged
// stands: the card on main then says engine: off, and keep's comparison holds the driver there.
function withdrawStop({ github, dir, answer, out }) {
  for (const slug of paths.readRepositories(dir)) {
    const open = pulls.findOpenPull(github, slug, STOP_BRANCH);
    if (!open) continue;
    const closed = pulls.closePull(github, slug, open.number);
    if (!closed.ok) throw new GithubError(`closing ${slug}#${open.number}`, closed.detail);
    out(`${answer}: ${slug} pull request #${open.number}, which switched the engine off, is closed`);
  }
}

// `engine period keep|another|stop` -> exit code: 2 for a usage error, 1 for a refusal, 0 when the answer is recorded.
async function recordAnswer({ answer, change, dir, github, now, out }) {
  if (!ANSWERS.includes(answer)) { out(USAGE_PERIOD); return 2; }
  if (answer === 'another' ? !(typeof change === 'string' && CHANGE_RES.some((re) => re.test(change))) : change !== undefined) { out(USAGE_PERIOD); return 2; }
  let doc = readPeriod(dir);
  const state = periodState(readEventsOf(dir), doc, files.msOf(now));
  if (!state.ended) { out(`the period has not ended: ${periodLine(state, now)}`); return 1; }
  if (answer === 'keep') {
    const verdicts = readVerdicts(dir);
    if (!verdictsRan(verdicts)) { out('keep is not offered: the old merge check has not run'); return 1; }
  }
  const at = files.isoOf(now);
  // a standing keep or stop answered again is read back and carried out again, not written a second time
  if (!((answer === 'keep' || answer === 'stop') && standing(doc, answer))) {
    if (answer !== 'keep' && standing(doc, 'keep')) {
      const refusal = replaceKeep({ github, doc, dir });
      if (refusal !== null) { out(refusal); return 1; }
      const answers = doc.answers.slice();
      answers[answers.length - 1] = { ...answers[answers.length - 1], carriedOut: false, note: `replaced by ${answer}` };
      doc = { ...doc, answers, phase1: null };
    }
    if (answer !== 'stop' && standing(doc, 'stop')) {
      withdrawStop({ github, dir, answer, out });
      const answers = doc.answers.slice();
      answers[answers.length - 1] = { ...answers[answers.length - 1], note: `replaced by ${answer}` };
      doc = { ...doc, answers };
    }
    // carriedOut: `another` is written carried out (it starts the new period, via sinceOf); `keep` and `stop` are written
    // not carried out and flip only in periodStatus (keep once phase 2 is observed, stop once no card says engine: on);
    // replacing a keep (above) resets its flag
    doc = { ...doc, answers: [...doc.answers, { answer, at, carriedOut: answer === 'another', ...(answer === 'another' ? { change } : {}) }] };
    writePeriod(dir, doc);
  }

  if (answer === 'keep') {
    // from phase 1 on, main's settings hold no express-driver key, so the driver admits nothing: the phase-0 comparison
    // that gated the change stands and is not written over
    if (!(doc.phase >= 1)) {
      const repos = paths.readRepositories(dir);
      if (repos.length === 0) { out('the driver stays: no repository has been checked (engine check adds one)'); return 1; }
      const compared = repos.map((slug) => compareAdmissions({ github, slug, dir }));
      writeComparison(dir, { v: 1, at, repositories: compared.map((c) => ({ repo: c.repo, driverAdmits: c.driverAdmits, engineWouldNotTake: c.engineWouldNotTake })) });
      const notTaken = compared.flatMap((c) => c.engineWouldNotTake.map((n) => `${c.repo}#${n}`));
      if (notTaken.length) {
        const held = readPeriod(dir);
        let pr = null;
        if (held.phase < 1 && held.phase1) {
          if (Number.isInteger(held.phase1.pr)) pr = held.phase1.pr;
          else {
            // killed after the change opened and before its number was written: read it back
            const slug = phase1Repo({ github, dir, phase1: held.phase1 });
            const found = slug === null ? null : pulls.findOpenPull(github, slug, PHASE1_BRANCH);
            if (found) pr = found.number;
          }
        }
        const open = pr !== null ? ` · phase-1 pull request #${pr} is still open; answer another or stop to withdraw it` : '';
        out(`the driver stays: the engine would not take ${notTaken.join(', ')}${open}`);
        return 0;
      }
    }
    return deleteDriver({ dir, github, now, out, doc: readPeriod(dir) });
  }
  if (answer === 'another') {
    out(`another period: the change ${files.collapse(change, 220)} is recorded; the new period starts at the next loop item`);
    return 0;
  }
  // stop: a reviewed change per repository whose card says engine: on; nothing deleted, nothing merged
  const prs = [];
  const save = () => {
    const d = readPeriod(dir);
    const answers = d.answers.slice();
    const last = answers[answers.length - 1];
    answers[answers.length - 1] = { ...last, prs: [...new Set([...(last.prs || []), ...prs])] };
    writePeriod(dir, { ...d, answers });
  };
  let failed = 0;
  try {
    for (const slug of paths.readRepositories(dir)) {
      // a repository whose change cannot be made is said and passed over; the others still get theirs
      try {
        const card = github.fileAtMain(slug, CARD_PATH);
        if (card === null || !cardSaysOn(card.text)) continue;
        const made = pulls.proposeFileChange(github, slug, {
          base: github.defaultBranch(slug), branch: STOP_BRANCH, path: CARD_PATH, edit: (t) => t.replace(ENGINE_ON_RE, '$1off'),
          message: 'Switch the engine off — stop', title: STOP_TITLE,
          body: `${neutral('The maintainer answered stop at the end of the engine\'s measured period: this change sets `engine: off` on the project card. The engine opened it and does not merge it. Items the engine still holds are answered through.')}\n`,
        });
        prs.push(made.pr);
        out(`stop: ${slug} pull request #${made.pr} switches the engine off`);
      } catch (err) {
        if (!(err instanceof GithubError)) throw err;
        failed += 1;
        out(`stop: ${slug}: the change could not be made (${files.collapse(err.message, 200)}); answer stop again to try it`);
      }
    }
  } finally { save(); }
  if (failed > 0) return 1;
  if (prs.length === 0) out('stop: no project card says engine: on');
  return 0;
}

function cardSaysOn(text) {
  try { return parseProjectCard(text).engine === 'on'; } catch { return false; }
}

// `engine period` with no answer: the period's line, the old check, the answers and the phase; then the phase advances
// on what GitHub shows. -> exit code
async function periodStatus({ dir, github, now, out, version }) {
  const doc = readPeriod(dir);
  const state = periodState(readEventsOf(dir), doc, files.msOf(now));
  out(`period: ${periodLine(state, now)}`);
  const verdicts = readVerdicts(dir);
  out(verdictsRan(verdicts) ? `the old merge check ran: ${verdicts.entries.length} verdicts` : 'the old merge check has not run');
  for (const a of doc.answers) {
    const parts = [`answer: ${a.answer} at ${a.at}`, a.carriedOut ? 'carried out' : 'not carried out'];
    if (a.change) parts.push(`change ${files.collapse(a.change, 220)}`);
    if (a.prs && a.prs.length) parts.push(`pull requests ${a.prs.map((n) => `#${n}`).join(', ')}`);
    if (a.note) parts.push(files.collapse(a.note, 200));
    out(parts.join(' · '));
  }
  out(`phase: ${doc.phase}${doc.phase1 && Number.isInteger(doc.phase1.pr) ? ` · phase 1 pull request #${doc.phase1.pr}` : ''}${Number.isInteger(doc.phase2Record) ? ` · phase 2 record #${doc.phase2Record}` : ''}`);

  const next = { ...doc, answers: doc.answers.map((a) => ({ ...a })), ...(doc.phase1 ? { phase1: { ...doc.phase1 } } : {}) };
  const p1 = next.phase1;
  const slug = p1 ? repoOfUrl(p1.url) : null;
  if (p1 && slug) {
    if (next.phase === 0) {
      const p = pulls.pull(github, slug, p1.pr);
      if (p.merged && p.mergeCommit) { p1.mergeCommit = p.mergeCommit; next.phase = 1; out(`phase 1 merged in #${p1.pr}`); }
    }
    if (next.phase >= 1 && p1.mergeCommit && (p1.release === null || p1.release === undefined)) {
      const release = releaseWith(github, slug, p1.mergeCommit);
      if (release !== null) { p1.release = release; out(`phase 1 is in release ${release}`); }
    }
    if (next.phase >= 1 && typeof p1.release === 'string' && (p1.sessionAt === null || p1.sessionAt === undefined)) {
      const installed = typeof version === 'function' ? version() : version;
      if (typeof installed === 'string' && atOrPast(installed, p1.release)) {
        const policy = github.fileAtMain(slug, POLICY_PATH);
        if (!hasDriverKey(policy === null ? '' : policy.text)) { p1.sessionAt = files.isoOf(now); out(`a session on ${files.collapse(installed, 40)} ran with the express-driver keys absent`); }
      }
    }
    // phase 2 is inferred from drive.js being gone from the default branch; this is also where `keep` becomes carried out
    if (next.phase === 1 && github.fileAtMain(slug, DRIVE_PATH) === null) {
      next.phase = 2;
      const k = next.answers.map((a) => a.answer).lastIndexOf('keep');
      if (k >= 0) next.answers[k].carriedOut = true;
      out('phase 2: the driver is gone from the default branch');
    }
    // only `engine period keep` files the phase-2 record: say so once the removal condition holds and none is filed
    if (next.phase === 1 && !Number.isInteger(next.phase2Record)) {
      const policy = github.fileAtMain(slug, POLICY_PATH);
      if (phase2Refusal({ doc: next, policyText: policy === null ? '' : policy.text }) === null) out('phase 2 is ready: answer engine period keep to file its record');
    }
  }
  const s = next.answers.length ? next.answers[next.answers.length - 1] : null;
  if (s && s.answer === 'stop' && !s.carriedOut) {
    const on = paths.readRepositories(dir).filter((r) => { const c = github.fileAtMain(r, CARD_PATH); return c !== null && cardSaysOn(c.text); });
    if (on.length === 0) { s.carriedOut = true; out('stop: no project card says engine: on'); }
  }
  if (JSON.stringify(next) !== JSON.stringify(doc)) writePeriod(dir, next);
  return 0;
}

module.exports = {
  PERIOD_FILE, VERDICTS_FILE, COMPARISON_FILE, ANSWERS,
  readPeriod, writePeriod, validatePeriod,
  readVerdicts, verdictsRan, appendVerdicts, validateVerdicts,
  readComparison, writeComparison, validateComparison,
  periodState, mergedInPeriod, sinceOf,
  USAGE_PERIOD, PHASE1_BRANCH, PHASE1_RELEASE_NOTE, PHASE1_MARKER, PHASE2_MARKER, DRIVER_KEY_RE,
  withoutDriverKeys, driverRepository, driverRequirers, phase2Refusal, recordAnswer, deleteDriver, periodStatus, fileIssue,
};
