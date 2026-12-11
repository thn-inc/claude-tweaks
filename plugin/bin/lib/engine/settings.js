'use strict';
// The Engine settings issue: the maintainer's typed /set lines, read into the settings (#6811).
// Only the reader, the text and the stand-ins' notice on the issue (settingsNotice) live here; the grammar, the defaults and the judging order are the contract in
// docs/engine-files.md ("The Engine settings issue"). Reading follows answers.js: the first line only, an admin's word only,
// an edited comment counts for nothing as a value (it voids its setting instead), the engine's own comments never read.
const path = require('node:path');
const crypto = require('node:crypto');
const pulls = require('./pulls');
const issues = require('./issues');
const answers = require('./answers');
const events = require('./events');
const files = require('./files');
const period = require('./period');
const { GithubError } = require('./claim');
const { SETTING_NAMES, parseEventLines, isIsoTime } = require('./shapes');
const holds = require('./holds');
const { LABELS } = require('../issues/record-vocabulary');
const { RULE: CLEAN_ACCEPTS_RULE } = require('./stand-in');
const deputy = require('./deputy-rule');
const branches = require('./branches-rule');

const SETTINGS_LABEL = LABELS.ENGINE_SETTINGS;
const SETTINGS_TITLE = 'Engine settings';

const DEFAULTS = Object.freeze({
  'clean-accepts': Object.freeze({ on: false, rule: null }),
  'clean-accepts-limit': 20,
  deputy: Object.freeze({ on: false, rule: null, level: 'off' }),
  'deputy-points': 0.10,
  'priority-first': false,
  'count-mark': Object.freeze({ at: null }),
  'branches-up-to-date': Object.freeze({ on: false, rule: null }),
});

// [{ standIn: 'clean-accepts' | 'deputy' | 'branches-up-to-date', number, text }], one entry per rule-numbered setting, each added by the part that builds it.
const RULE_TEXTS = [{ standIn: CLEAN_ACCEPTS_RULE.name, number: CLEAN_ACCEPTS_RULE.number, text: CLEAN_ACCEPTS_RULE.text }, { standIn: 'deputy', number: deputy.RULE, text: deputy.ruleText() }, { standIn: branches.RULE.name, number: branches.RULE.number, text: branches.RULE.text }];

// How a rule's paragraph names its stand-in: Rule 1 of "Clean accepts": …, Rule 1 of the deputy: …
const STAND_IN_TITLES = Object.freeze({ 'clean-accepts': '"Clean accepts"', deputy: 'the deputy', 'branches-up-to-date': '"Branches up to date"' });

// ---- the grammar ----

const WHOLE = /^\d+$/;
const DECIMAL = /^\d+(\.\d{1,3})?$/;
const unusable = (why) => ({ kind: 'unusable', why });
const set = (setting, value, text) => ({ kind: 'set', setting, value, text });
// A rule: a whole number 1 to 999. A reason never repeats the comment's own words (an @word would notify an account).
const ruleOf = (word) => (WHOLE.test(word || '') && Number(word) >= 1 && Number(word) <= 999 ? Number(word) : null);

// The deputy's value carries its level beside on and rule; Clean accepts' does not.
function standIn(setting, rest) {
  const deputyValue = (on, rule, level) => (setting === 'deputy' ? { on, rule, level } : { on, rule });
  if (rest.length === 1 && rest[0] === 'off') return set(setting, deputyValue(false, null, 'off'), 'off');
  if (setting === 'deputy' && rest[0] === 'drafts') {
    if (rest.length === 1 || rest[1] !== 'rule') return unusable('drafts needs a rule: drafts rule {n}');
    if (rest.length === 2) return unusable('drafts rule needs a rule number from 1 to 999: drafts rule {n}');
    const rule = ruleOf(rest[2]);
    if (rule === null) return unusable('the rule is a whole number from 1 to 999: drafts rule {n}');
    if (rest.length > 3) return unusable('nothing may follow the rule number: drafts rule {n}');
    return set(setting, deputyValue(false, rule, 'drafts'), `drafts rule ${rest[2]}`);
  }
  if (rest[0] === 'on') {
    if (rest.length === 1 || rest[1] !== 'rule') return unusable('on needs a rule: on rule {n}');
    if (rest.length === 2) return unusable('on rule needs a rule number from 1 to 999');
    const rule = ruleOf(rest[2]);
    if (rule === null) return unusable('the rule is a whole number from 1 to 999');
    if (rest.length > 3) return unusable('nothing may follow the rule number');
    return set(setting, deputyValue(true, rule, 'answers'), `on rule ${rest[2]}`);
  }
  return unusable(setting === 'deputy' ? 'deputy takes on rule {n}, drafts rule {n} or off' : `${setting} takes on rule {n} or off`);
}

// body -> { kind: 'none' } | { kind: 'unusable', why } | { kind: 'set', setting, value, text }
function parseSetLine(body) {
  const first = String(body).split(/\r?\n/)[0].trim(); // trim drops a leading byte-order mark too
  const words = first.split(/[ \t]+/);
  if (words[0] !== '/set') return { kind: 'none' };
  if (words.length === 1) return unusable('/set needs a setting');
  const [, name, ...rest] = words;
  if (name === 'clean-accepts' && rest[0] === 'limit') {
    if (rest.length === 1) return unusable('limit needs a whole number from 0 to 1000');
    if (!WHOLE.test(rest[1]) || Number(rest[1]) > 1000) return unusable('the limit is a whole number from 0 to 1000');
    if (rest.length > 2) return unusable('nothing may follow the limit');
    return set('clean-accepts-limit', Number(rest[1]), rest[1]);
  }
  if (name === 'clean-accepts' || name === 'deputy' || name === 'branches-up-to-date') {
    if (name === 'deputy' && rest[0] === 'points') {
      if (rest.length === 1) return unusable('points needs a number from 0 to 10');
      if (!DECIMAL.test(rest[1]) || Number(rest[1]) > 10) return unusable('points is a number from 0 to 10 with at most three decimals');
      if (rest.length > 2) return unusable('nothing may follow the points');
      return set('deputy-points', Number(rest[1]), rest[1]);
    }
    return standIn(name, rest);
  }
  if (name === 'priority-first') {
    if (rest.length === 1 && (rest[0] === 'on' || rest[0] === 'off')) return set('priority-first', rest[0] === 'on', rest[0]);
    return unusable('priority-first takes on or off');
  }
  if (name === 'count-mark') {
    if (rest.length === 1 && rest[0] === 'here') return set('count-mark', { at: null }, 'here'); // the mark's time is the comment's own, which fold sets
    return unusable('count-mark takes here');
  }
  return unusable('the setting name is not one the engine knows');
}

// A setting's default in the words of a line after the setting name, as a decided event publishes it for a voided setting.
const DEFAULT_WORDS = Object.freeze({ 'clean-accepts': 'off', 'clean-accepts-limit': '20', deputy: 'off', 'deputy-points': '0.10', 'priority-first': 'off', 'count-mark': 'none', 'branches-up-to-date': 'off' });
const defaultWords = (setting) => DEFAULT_WORDS[setting];

// ---- the marker ----

const MARKER = /^<!-- engine-settings (\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)? -->$/;
// The version in the body's last line, a prerelease suffix ignored; null for any other last line.
function versionOf(body) {
  const lines = String(body).trimEnd().split(/\r?\n/);
  const m = MARKER.exec(lines[lines.length - 1]);
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) } : null;
}

// ---- reading ----

// The numbers of the open issues carrying the label, lowest first.
function settingsIssues(github, slug) {
  const { issues: found } = issues.listOpenIssues(github, slug, { labels: [SETTINGS_LABEL] });
  return found.map((i) => i.number).sort((a, b) => a - b);
}

// The lowest-numbered open issue carrying the label, or null.
function findSettingsIssue(github, slug) {
  const [lowest] = settingsIssues(github, slug);
  return lowest === undefined ? null : lowest;
}

// Each comment judged in the contract's order, the first rule that applies deciding it:
//   skipped (the engine's own, or no /set line), not-user, unreadable (the author's permission cannot be read),
//   not-admin, edited (an admin's parsed line, edited), unusable (an admin's line that does not parse, edited or not), taken.
// -> [{ comment, verdict, parsed }], in the order given. The permission is read once per login.
function judge(github, slug, comments) {
  const isMine = pulls.engineMatcher(github, slug);
  const word = new Map();
  const wordOf = (c) => {
    if (!word.has(c.login)) word.set(c.login, answers.whoseWord(github, slug, { login: c.login, type: c.type }));
    return word.get(c.login);
  };
  return comments.map((comment) => {
    const verdict = (v, parsed = null) => ({ comment, verdict: v, parsed });
    if (comment.login && isMine(comment.login)) return verdict('skipped');
    const parsed = parseSetLine(comment.body);
    if (parsed.kind === 'none') return verdict('skipped');
    if (comment.type !== 'User' || !comment.login) return verdict('not-user', parsed);
    const w = wordOf(comment);
    if (w !== 'admin') return verdict(w, parsed);
    if (parsed.kind === 'unusable') return verdict('unusable', parsed);
    return verdict(answers.edited(comment) ? 'edited' : 'taken', parsed);
  });
}

// The judged comments folded, in order, into what is in force: the value of each setting, the id of the comment in force for it
// (null for a default; an edited line that voided a setting is it), and whether that comment voided it.
function fold(judged) {
  const values = { ...DEFAULTS };
  const from = Object.fromEntries(SETTING_NAMES.map((n) => [n, null]));
  const voided = Object.fromEntries(SETTING_NAMES.map((n) => [n, false]));
  const text = {};
  for (const { comment, verdict, parsed } of judged) { // pulls.comments gives them in id order, so the later one is the newer
    if (verdict === 'taken') values[parsed.setting] = parsed.setting === 'count-mark' ? { at: comment.createdAt } : parsed.value;
    else if (verdict === 'edited') values[parsed.setting] = DEFAULTS[parsed.setting];
    else continue;
    from[parsed.setting] = comment.id;
    voided[parsed.setting] = verdict === 'edited';
    text[parsed.setting] = verdict === 'edited' ? defaultWords(parsed.setting) : parsed.text;
  }
  return { values, from, voided, text };
}

// -> { ok: true, issue, values, from } | { ok: false, why }
// `from` is the id of the comment in force for each setting (null for a default); an edited line that voided a setting is it.
// `numbers`: the settingsIssues result of this pass, when the caller already listed it; absent, the issues are listed here.
// `judged` is the issue's judged comments (judge's result), handed to upkeep as `read` so a pass reads and judges them once.
function readSettings(github, slug, { numbers } = {}) {
  let issue;
  let judged;
  try {
    issue = numbers === undefined ? findSettingsIssue(github, slug) : (numbers.length ? numbers[0] : null);
    judged = issue === null ? [] : judge(github, slug, pulls.comments(github, slug, issue));
  } catch (e) {
    if (e instanceof GithubError) return { ok: false, why: e.message };
    throw e;
  }
  const bad = judged.find((j) => j.verdict === 'unreadable');
  if (bad) return { ok: false, why: `the permission of ${bad.comment.login} cannot be read`, issue, judged };
  const { values, from } = fold(judged);
  return { ok: true, issue, values, from, judged };
}

// ---- the text ----

const LEVELS = ['off', 'drafts', 'answers'];
// 'off' | 'drafts' | 'answers'; the no-level branch serves test mocks and a value built by hand without level (a value parsed from
// the settings issue and DEFAULTS always set it); they read by their on flag.
const deputyLevel = (value) => (value && LEVELS.includes(value.level) ? value.level : value && value.on === true ? 'answers' : 'off');

const LINES = Object.freeze([
  ['/set clean-accepts on rule {n}', 'clean-accepts', 'the engine accepts a clean item itself, by rule {n}'],
  ['/set clean-accepts off', 'clean-accepts', 'the engine leaves every accept to you'],
  ['/set clean-accepts limit {n}', 'clean-accepts-limit', 'at most {n} clean accepts a day for each machine (0 to 1000)'],
  ['/set deputy on rule {n}', 'deputy', 'the engine answers a question for you, by rule {n}'],
  ['/set deputy drafts rule {n}', 'deputy', 'the engine writes its answer into the question; you send it', 'To move from answers to drafts while an older engine still runs here, post /set deputy off first.'],
  ['/set deputy off', 'deputy', 'the engine leaves every question to you'],
  ['/set deputy points {x}', 'deputy-points', 'at most {x} points of drafts and answers a day for each machine (0 to 10, three decimals)'],
  ['/set priority-first on', 'priority-first', 'the engine takes the highest priority first'],
  ['/set priority-first off', 'priority-first', 'the engine takes items in the order they come'],
  ['/set count-mark here', 'count-mark', "the engine counts your questions and the merged items from this comment's time; a new mark restarts the count"],
  ['/set branches-up-to-date on rule {n}', 'branches-up-to-date', "the engine brings an item's branch up to date with main before a worker's visit, by rule {n}"],
  ['/set branches-up-to-date off', 'branches-up-to-date', 'the engine leaves every branch as it is'],
].map((row) => Object.freeze(row)));

function renderText({ slug, version, rules = RULE_TEXTS }) {
  // Always every row of LINES; a rule line shows the rule number of its stand-in's newest entry, {n} when it has none.
  const newest = (name) => rules.filter((r) => r.standIn === name).pop();
  const lines = LINES.flatMap(([line, setting, effect, note]) => {
    const r = / rule \{n\}/.test(line) ? newest(setting) : undefined;
    const n = r ? String(r.number) : '{n}';
    return [`- \`${line.replace('{n}', n)}\`: ${effect.replace('{n}', n)}`, ...(note ? [`  ${note}`] : [])];
  });
  const paragraphs = rules.map((r) => `Rule ${r.number} of ${STAND_IN_TITLES[r.standIn] || r.standIn}: ${r.text}`);
  return [
    `# Engine settings for ${slug} (engine ${version})`,
    '',
    'Change a setting by posting a comment on this issue whose first line is one of the lines below. Only an admin of this repository can; the newest line for a setting counts, and an edited line from an admin puts the setting it names back to its default until a new comment (an edited line that cannot be read changes nothing).',
    'A line the engine cannot read changes nothing, and the engine replies to it once. Words are one or more spaces or tabs apart, in lowercase.',
    '',
    ...lines,
    '',
    'Defaults, when no line counts: clean-accepts off, clean-accepts limit 20, deputy off, deputy points 0.10, priority-first off, count-mark none, branches-up-to-date off.',
    ...(paragraphs.length ? ['', ...paragraphs.flatMap((p, i) => (i ? ['', p] : [p]))] : []),
    '',
    `<!-- engine-settings ${version} -->`,
  ].join('\n');
}

// ---- the upkeep ----

const TAKEN_FILE = 'settings-taken.json';
const takenFile = (dir) => path.join(dir, TAKEN_FILE);

const numbersOf = (text) => {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(text));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};
// -1, 0 or 1 by major, minor, patch; a prerelease suffix is ignored on both sides.
const compare = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; };

// The lines the engine takes, as the unusable reply lists them.
const takenLines = () => LINES.map(([line]) => `- \`${line}\``).join('\n');
const REPLY_NOT_ADMIN = 'Only an admin of this repository can change a setting, so this line changed nothing.';
// `inForce`: the edited line is the one in force for its setting, so the edit voided it; otherwise a newer line for the setting is in force.
const replyText = (j, inForce = true) => {
  if (j.verdict === 'edited') return inForce ? `This line was edited, so the setting it named (${j.parsed.setting}) is back to its default until a new comment sets it.` : `This line was edited, so it no longer counts; the newer line for ${j.parsed.setting} stays in force.`;
  if (j.verdict === 'unusable') return `The engine could not read this line (${j.parsed.why}), so it changed nothing. The lines it takes:\n\n${takenLines()}`;
  return REPLY_NOT_ADMIN;
};
// An edit can turn a line already answered as unusable into a valid one, which voids its setting: that reply carries its own
// marker, so the edit is answered too.
const replyMarker = (slug, issue, id, verdict) => `<!-- engine-settings-reply ${slug}#${issue} c${id}${verdict === 'edited' ? ' edited' : ''} -->`;
// only the engine's own comments carry a reply marker that counts
const hasLine = (comments, marker, isMine) => comments.some((c) => c.login && isMine(c.login) && c.body.split(/\r?\n/).some((l) => l.trim() === marker));

function readTaken(dir) {
  try {
    const o = JSON.parse(files.readText(takenFile(dir)));
    if (o && typeof o === 'object' && o.v === 1 && o.repos && typeof o.repos === 'object' && !Array.isArray(o.repos)) return o;
  } catch { /* a missing or damaged file starts over */ }
  return { v: 1, repos: {} };
}

// n counts the setting's publications on this issue, so a change back to an earlier in-force state is a new key, not a duplicate of the old one
const eventKey = (slug, issue, setting, comment, voided, n) => crypto.createHash('sha256').update(JSON.stringify([slug, issue, setting, comment, voided, n])).digest('hex').slice(0, 16);

// One repository's upkeep of its Engine settings issue, in the contract's order: publish what a kill left pending, find the issue
// (none: create the label and file it), rewrite its body when an older engine wrote it, read its comments once, reply to the lines
// not taken, publish the lines newly taken. A refused write or a failed read returns at once with `failure: { write, detail }`,
// nothing after it attempted. `say(kind, text)` is handed the lines for the maintainer (kind: 'twin' | 'author'). `numbers`: the
// settingsIssues result of this pass, when the loop already listed it; absent, the issues are listed here. `read`: the
// readSettings result of this pass; its judged comments stand in for the read of the issue's comments when it read the issue used.
// -> { issue, opened, rewritten, replied, published, failure? }
function upkeep({ github, slug, dir, now, account, version, say = () => {}, numbers: listed, read }) {
  const out = { issue: null, opened: false, rewritten: false, replied: 0, published: 0 };
  const stop = (write, detail) => ({ ...out, failure: { write, detail } });
  const taken = readTaken(dir);
  const mine = taken.repos[slug] || { issue: null, taken: {}, pending: [] };
  taken.repos[slug] = mine;
  const save = () => files.writeJsonAtomic(takenFile(dir), taken);
  const appendPending = () => {
    for (const { key, event, taken: was } of mine.pending) {
      if (events.appendEvent({ dir, event: { ...event, key }, now, account }).written) out.published += 1;
      if (was && event.settingsIssue === mine.issue) mine.taken[was.setting] = { comment: was.comment, voided: was.voided, n: was.n }; // so a later upkeep does not publish it again
    }
    mine.pending = [];
  };
  if (mine.pending.length) { appendPending(); save(); } // a kill between the write and the append: the same keys, so none repeats

  try {
    let numbers = listed === undefined ? settingsIssues(github, slug) : [...listed];
    if (numbers.length === 0) {
      const label = issues.createLabel(github, slug, SETTINGS_LABEL);
      if (!label.ok) return stop('create a label', label.detail);
      let n;
      try {
        n = period.fileIssue(github, slug, { title: SETTINGS_TITLE, body: renderText({ slug, version }), labels: [SETTINGS_LABEL] });
      } catch (err) {
        if (err instanceof GithubError) return stop('file an issue', err.message);
        throw err;
      }
      out.opened = true;
      numbers = [n];
    }
    const used = numbers[0];
    out.issue = used;
    if (numbers.length > 1) {
      const others = numbers.slice(1).map((n) => `#${n}`);
      say('twin', `${slug}: the Engine settings issue is #${used}; ${others.join(', ')} also ${others.length === 1 ? 'carries' : 'carry'} ${SETTINGS_LABEL} and ${others.length === 1 ? 'is' : 'are'} not read`);
    }
    const issue = github.issue(slug, used);
    const isMine = pulls.engineMatcher(github, slug);
    if (!(issue.author && isMine(issue.author))) say('author', `${slug}: the Engine settings issue #${used} was not opened by the engine`);

    // the body: an unknown running version leaves it; no marker, or a lower one, rewrites it
    const running = numbersOf(version);
    const marker = versionOf(issue.body);
    const own = running && version !== 'unknown';
    const markerNumbers = marker ? [marker.major, marker.minor, marker.patch] : null;
    if (own && (!markerNumbers || compare(markerNumbers, running) < 0)) {
      const edit = issues.editIssueBody(github, slug, used, renderText({ slug, version }));
      if (!edit.ok) return stop('edit the body of an issue', edit.detail);
      out.rewritten = true;
    }
    // an engine that cannot tell whether the marker is newer than itself, or sees one that is, replies to no line it cannot read
    const readsAll = own && !(markerNumbers && compare(markerNumbers, running) > 0);

    const judged = read && !out.opened && read.issue === used && Array.isArray(read.judged) ? read.judged : judge(github, slug, pulls.comments(github, slug, used));
    if (judged.some((j) => j.verdict === 'unreadable')) return stop('read a permission', 'the permission of a commenter cannot be read');

    const present = judged.map((j) => j.comment);
    const { values, from, voided, text } = fold(judged);
    for (const j of judged) {
      if (!['not-user', 'not-admin', 'edited', 'unusable'].includes(j.verdict)) continue;
      if (j.verdict === 'unusable' && !readsAll) continue;
      const line = replyMarker(slug, used, j.comment.id, j.verdict);
      if (hasLine(present, line, isMine)) continue;
      if (hasLine(pulls.comments(github, slug, used), line, isMine)) continue; // read again just before the post
      const posted = pulls.postComment(github, slug, used, `${replyText(j, from[j.parsed.setting] === j.comment.id)}\n\n${line}`);
      if (!posted.ok) return stop('comment on an issue', posted.detail);
      out.replied += 1;
    }

    if (mine.issue !== used) { mine.issue = used; mine.taken = {}; }
    const countOf = (setting) => (mine.taken[setting] && mine.taken[setting].n) || 0;
    const fresh = SETTING_NAMES.filter((s) => from[s] !== null && !(mine.taken[s] && mine.taken[s].comment === from[s] && mine.taken[s].voided === voided[s]));
    mine.pending = fresh.map((setting) => ({
      key: eventKey(slug, used, setting, from[setting], voided[setting], countOf(setting) + 1),
      taken: { setting, comment: from[setting], voided: voided[setting], n: countOf(setting) + 1 },
      // a mark's time is its comment's createdAt; one pulls.comments gave as null publishes no markedAt (an invalid event would jam pending)
      event: { kind: 'decided', repo: slug, item: null, decision: 'set', by: 'maintainer', setting, value: text[setting], ...(setting === 'count-mark' && !voided[setting] && isIsoTime(values[setting].at) ? { markedAt: values[setting].at } : {}), settingsIssue: used, settingsComment: from[setting] },
    }));
    save(); // the pending events, with their keys, before any is appended
    appendPending();
    save();
    return out;
  } catch (err) {
    if (err instanceof GithubError) return stop('read the settings issue', err.message);
    throw err;
  }
}

// The notice on the settings issue when the maintainer handed over another rule number: found by its marker among the engine's
// own comments, else posted (it passes holds.quiet before its marker line and s.scrub, as every posted text does). The `held`
// event carries it when this pass posted it, or found it and no event of this machine names its comment yet. A notice that
// cannot be made is said once and never stops the question. `text` is the stand-in's notice, its marker its last line: accept.js
// posts "Clean accepts"' through here, and the deputy (#6815) its own with `standIn: 'deputy'`.
function settingsNotice(s, issue, { standIn, text, handed, runs }) {
  if (!Number.isInteger(issue)) return null;
  const lines = text.split('\n');
  const marker = lines.pop();
  let found;
  let named = false;
  try {
    const isMine = pulls.engineMatcher(s.github, s.slug);
    found = pulls.comments(s.github, s.slug, issue).find((c) => isMine(c.login) && String(c.body).split(/\r?\n/).includes(marker));
    if (found) named = parseEventLines(files.readText(path.join(s.dir, 'events.jsonl')) || '').some((l) => l.event && l.event.notice && l.event.notice.comment === found.id);
  } catch (e) {
    s.say(s.scrub(`the notice on the settings issue could not be looked for: ${e && e.message ? e.message : String(e)}`));
    return null;
  }
  if (found) return named ? null : { standIn, handed, runs, comment: found.id };
  const posted = pulls.postComment(s.github, s.slug, issue, s.scrub(`${holds.quiet(lines.join('\n'))}\n${marker}`));
  if (!posted.ok) { s.say(s.scrub(`the notice on the settings issue could not be posted: ${posted.detail}`)); return null; }
  if (!Number.isInteger(posted.id)) { s.say('the notice on the settings issue could not be posted: GitHub reported no comment id'); return null; }
  return { standIn, handed, runs, comment: posted.id };
}

// Whether "Branches up to date" is on, for the rule number this engine runs. Never throws: a settings issue that cannot be read counts as
// off, and is said. A rule number handed over that this engine does not run leaves it off and posts the one notice (settingsNotice).
// `s` is the engine's run state (github, slug, dir, say, scrub). -> { on: boolean }
function branchesSetting(s) {
  let read;
  try { read = readSettings(s.github, s.slug); } catch (e) {
    s.say(s.scrub(`the branches-up-to-date setting could not be read: ${e && e.message ? e.message : String(e)}`));
    return { on: false };
  }
  if (!read || read.ok !== true) {
    s.say(s.scrub(`the branches-up-to-date setting could not be read: ${read && read.why ? read.why : 'no answer'}`));
    return { on: false };
  }
  const v = read.values['branches-up-to-date'];
  if (!v || v.on !== true) return { on: false };
  if (v.rule === branches.RULE.number) return { on: true };
  const repoName = String(s.slug).split('/')[1];
  try {
    settingsNotice(s, read.issue, { standIn: branches.RULE.name, text: branches.noticeText({ repoName, handed: v.rule, runs: branches.RULE.number }), handed: v.rule, runs: branches.RULE.number });
  } catch (e) { // a notice that cannot be made never changes the answer
    s.say(s.scrub(`the notice on the settings issue could not be made: ${e && e.message ? e.message : String(e)}`));
  }
  return { on: false };
}

module.exports = {
  SETTINGS_LABEL, SETTINGS_TITLE, SETTING_NAMES, DEFAULTS, RULE_TEXTS, LINES, deputyLevel,
  parseSetLine, defaultWords, settingsIssues, findSettingsIssue, readSettings, renderText, versionOf, judge, upkeep, settingsNotice, branchesSetting,
};
