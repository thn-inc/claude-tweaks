'use strict';
// The Engine settings issue: the maintainer's typed /set lines, read into the five settings (#6811).
// Only the reader and the text live here; the grammar, the defaults and the judging order are the contract in
// docs/engine-files.md ("The Engine settings issue"). Reading follows answers.js: the first line only, an admin's word only,
// an edited comment counts for nothing as a value (it voids its setting instead), the engine's own comments never read.
const pulls = require('./pulls');
const issues = require('./issues');
const answers = require('./answers');
const { GithubError } = require('./claim');
const { SETTING_NAMES } = require('./shapes');
const { LABELS } = require('../issues/record-vocabulary');

const SETTINGS_LABEL = LABELS.ENGINE_SETTINGS;
const SETTINGS_TITLE = 'Engine settings';

const DEFAULTS = Object.freeze({
  'clean-accepts': Object.freeze({ on: false, rule: null }),
  'clean-accepts-limit': 20,
  deputy: Object.freeze({ on: false, rule: null }),
  'deputy-points': 0.10,
  'priority-first': false,
});

// [{ standIn: 'clean-accepts' | 'deputy', number, text }], filled by the stand-in parts.
const RULE_TEXTS = [];

// ---- the grammar ----

const WHOLE = /^\d+$/;
const DECIMAL = /^\d+(\.\d{1,3})?$/;
const unusable = (why) => ({ kind: 'unusable', why });
const set = (setting, value, text) => ({ kind: 'set', setting, value, text });
// A rule: a whole number 1 to 999. A reason never repeats the comment's own words (an @word would notify an account).
const ruleOf = (word) => (WHOLE.test(word || '') && Number(word) >= 1 && Number(word) <= 999 ? Number(word) : null);

function standIn(setting, rest) {
  if (rest.length === 1 && rest[0] === 'off') return set(setting, { on: false, rule: null }, 'off');
  if (rest[0] === 'on') {
    if (rest.length === 1 || rest[1] !== 'rule') return unusable('on needs a rule: on rule {n}');
    if (rest.length === 2) return unusable('on rule needs a rule number from 1 to 999');
    const rule = ruleOf(rest[2]);
    if (rule === null) return unusable('the rule is a whole number from 1 to 999');
    if (rest.length > 3) return unusable('nothing may follow the rule number');
    return set(setting, { on: true, rule }, `on rule ${rest[2]}`);
  }
  return unusable(`${setting} takes on rule {n} or off`);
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
  if (name === 'clean-accepts' || name === 'deputy') {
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
  return unusable('the setting name is not one of the five settings');
}

// A setting's default in the words of a line after the setting name, as a decided event publishes it for a voided setting.
const DEFAULT_WORDS = Object.freeze({ 'clean-accepts': 'off', 'clean-accepts-limit': '20', deputy: 'off', 'deputy-points': '0.10', 'priority-first': 'off' });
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

// The lowest-numbered open issue carrying the label, or null.
function findSettingsIssue(github, slug) {
  const { issues: found } = issues.listOpenIssues(github, slug, { labels: [SETTINGS_LABEL] });
  return found.length === 0 ? null : Math.min(...found.map((i) => i.number));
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

// -> { ok: true, issue, values, from } | { ok: false, why }
// `from` is the id of the comment in force for each setting (null for a default); an edited line that voided a setting is it.
function readSettings(github, slug) {
  let issue;
  let judged;
  try {
    issue = findSettingsIssue(github, slug);
    judged = issue === null ? [] : judge(github, slug, pulls.comments(github, slug, issue));
  } catch (e) {
    if (e instanceof GithubError) return { ok: false, why: e.message };
    throw e;
  }
  const bad = judged.find((j) => j.verdict === 'unreadable');
  if (bad) return { ok: false, why: `the permission of ${bad.comment.login} cannot be read` };
  const values = { ...DEFAULTS };
  const from = Object.fromEntries(SETTING_NAMES.map((n) => [n, null]));
  for (const { comment, verdict, parsed } of judged) { // pulls.comments gives them in id order, so the later one is the newer
    if (verdict === 'taken') values[parsed.setting] = parsed.value;
    else if (verdict === 'edited') values[parsed.setting] = DEFAULTS[parsed.setting];
    else continue;
    from[parsed.setting] = comment.id;
  }
  return { ok: true, issue, values, from };
}

// ---- the text ----

const LINES = [
  ['/set clean-accepts on rule {n}', 'clean-accepts', 'the engine accepts a clean item itself, by rule {n}'],
  ['/set clean-accepts off', 'clean-accepts', 'the engine leaves every accept to you'],
  ['/set clean-accepts limit {n}', 'clean-accepts-limit', 'at most {n} clean accepts a day for each machine (0 to 1000)'],
  ['/set deputy on rule {n}', 'deputy', 'the engine answers a question for you, by rule {n}'],
  ['/set deputy off', 'deputy', 'the engine leaves every question to you'],
  ['/set deputy points {x}', 'deputy-points', 'at most {x} points of answers a day for each machine (0 to 10, three decimals)'],
  ['/set priority-first on', 'priority-first', 'the engine takes the highest priority first'],
  ['/set priority-first off', 'priority-first', 'the engine takes items in the order they come'],
];

function renderText({ slug, version, rules = RULE_TEXTS }) {
  // Always the eight lines; an on-rule line shows the rule number of its stand-in's newest entry, {n} when it has none.
  const newest = (name) => rules.filter((r) => r.standIn === name).pop();
  const lines = LINES.map(([line, setting, effect]) => {
    const r = line.includes('on rule') ? newest(setting) : undefined;
    const n = r ? String(r.number) : '{n}';
    return `- \`${line.replace('{n}', n)}\`: ${effect.replace('{n}', n)}`;
  });
  const paragraphs = rules.map((r) => `Rule ${r.number} (${r.standIn}): ${r.text}`);
  return [
    `# Engine settings for ${slug} (engine ${version})`,
    '',
    'Change a setting by posting a comment on this issue whose first line is one of the lines below. Only an admin of this repository can; the newest line for a setting counts, and an edited line from an admin puts the setting it names back to its default until a new comment (an edited line that cannot be read changes nothing).',
    'A line the engine cannot read changes nothing, and the engine replies to it once. Words are one or more spaces or tabs apart, in lowercase.',
    '',
    ...lines,
    '',
    'Defaults, when no line counts: clean-accepts off, clean-accepts limit 20, deputy off, deputy points 0.10, priority-first off.',
    ...(paragraphs.length ? ['', ...paragraphs.flatMap((p, i) => (i ? ['', p] : [p]))] : []),
    '',
    `<!-- engine-settings ${version} -->`,
  ].join('\n');
}

module.exports = {
  SETTINGS_LABEL, SETTINGS_TITLE, SETTING_NAMES, DEFAULTS, RULE_TEXTS,
  parseSetLine, defaultWords, findSettingsIssue, readSettings, renderText, versionOf, judge,
};
