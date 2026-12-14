'use strict';
// The setting pull request's texts (#7030): what the engine comments on a pull request that adds or removes
// `engine-takes-wider: on` in .claude-tweaks/policy.yml, and what it replies after the merge. This file holds the
// pure texts and helpers only: it reads no file and calls nothing on GitHub. The pass that reads pull requests and posts
// these texts is added to it later in the same order. The engine never merges, reverts or edits a settings pull request
// and runs nothing from its head; a head file is read as text and parsed by parseFlatLines, nothing more.
const { parseFlatLines } = require('../policy-schema');
const { neutralizeClosingPhrases } = require('../flow/closing-links');
const { REASONS, REASON_WORDS } = require('./door');

const WIDER_KEY = 'engine-takes-wider';
const COUNT_OF = 30;
const COUNT_DAYS = 28;
const DAY_MS = 86400000;

// A settings file's text -> its flat key/value object. null text (no file) is {}; a line that is not blank, not a comment,
// not indented, not a YAML document marker (`---`, `...`), not a block-list item (`- x`) and not `key: value` makes the
// file unreadable and answers null (parseFlatLines itself skips such lines).
function flatOrNull(text) {
  if (text === null || text === undefined) return {};
  for (const rawLine of String(text).split('\n')) {
    if (/^\s/.test(rawLine)) continue;
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line === '---' || line === '...' || /^- /.test(line)) continue;
    if (!/^[a-zA-Z0-9_.-]+:/.test(line)) return null;
  }
  return parseFlatLines(String(text));
}

// The line is on only when its value reads exactly `on`.
function lineOn(flat) {
  return Boolean(flat) && flat[WIDER_KEY] === 'on';
}

function nameOf(slug) { return String(slug).split('/').pop(); }
function beforeMarker(slug, pr) { return `<!-- engine-setting-pr ${nameOf(slug)}#${pr} before -->`; }
function afterMarker(slug, pr) { return `<!-- engine-setting-pr ${nameOf(slug)}#${pr} after -->`; }

// A span since an ISO time, floored: under 60 min '{m} min', under 48 h '{h} h', else '{d} days'.
function ago(fromIso, nowMs) {
  const ms = Math.max(0, nowMs - Date.parse(fromIso));
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m} min`;
  const h = Math.floor(ms / 3600000);
  if (h < 48) return `${h} h`;
  return `${Math.floor(ms / DAY_MS)} days`;
}

const dateOf = (iso) => new Date(iso).toISOString().slice(0, 10);

function stampLine(f) {
  const { release, direction } = f;
  if (direction === 'off') return `Once this merges, medium items stay with the session lane, whatever the stamp of plugin ${release} says.`;
  const { verdict, runs = [] } = f.stamp || {};
  if (!verdict || verdict === 'none') return `The medium route of plugin ${release} has no stamp, so medium items stay with the session lane.`;
  const last = runs[runs.length - 1];
  const detail = `(${runs.map((r) => r.passes).join(' and ')} of ${last ? last.of : 0}, ${runs.length} ${runs.length === 1 ? 'run' : 'runs'} kept)`;
  if (verdict === 'met') return `The medium route of plugin ${release} met its bar ${detail}, so medium items go to the engine.`;
  return `The medium route of plugin ${release} is under its bar ${detail}, so medium items stay with the session lane.`;
}

function doorRow(label, n, tail) {
  return '  ' + label.padEnd(20) + String(n).padStart(4) + (tail ? ` · ${tail}` : '');
}

function doorBlock(d) {
  const reasons = d.session.map(([reason, n], i) => ({ reason, n, i }))
    .sort((a, b) => b.n - a.n || REASONS.indexOf(a.reason) - REASONS.indexOf(b.reason) || a.i - b.i);
  const sessionTotal = d.session.reduce((sum, [, n]) => sum + n, 0);
  const lines = [
    doorRow("the engine's", d.engine, `of those, ${d.guarded} name a guarded path and will stop at Merge for you`),
    doorRow("the session lane's", sessionTotal, reasons.filter((r) => r.n > 0).map((r) => `${REASON_WORDS[r.reason] || r.reason} ${r.n}`).join(' · ')),
    doorRow('name no key files', d.noKeyFiles, "the engine's, and the plan names their files"),
  ];
  if (d.waits > 0) lines.push(doorRow('wait or are claimed', d.waits, ''));
  return lines;
}

function claimsBlock(f) {
  const { claims, release, nowMs } = f;
  const lines = [];
  lines.push(claims.last
    ? `The session lane last claimed an item here ${ago(claims.last.claimedAt, nowMs)} ago.`
    : 'The session lane has not claimed an item here in the last 7 days.');
  lines.push("Who pulled this repository's queue in the last 7 days, by the plugin release written on each claim:");
  const first = `this engine's release, ${release}, or later`;
  const w = first.length;
  const count = (n) => String(n).padStart(6) + ' ' + (n === 1 ? 'claim' : 'claims');
  lines.push('  ' + first.padEnd(w) + count(claims.current));
  let older = '  ' + 'an older release'.padEnd(w) + count(claims.older);
  if (claims.older > 0 && claims.lastOlder) {
    older += ` · the last ${ago(claims.lastOlder.claimedAt, nowMs)} ago (${dateOf(claims.lastOlder.claimedAt)}, on #${claims.lastOlder.issue})`;
  }
  lines.push(older);
  return lines;
}

function countOpen(count, nowMs) {
  if (!count) return false;
  return count.merged < COUNT_OF && nowMs < Date.parse(count.markedAt) + COUNT_DAYS * DAY_MS;
}

function beforeText(f) {
  const on = f.direction === 'on';
  const lines = [
    `This pull request switches the wider route ${on ? 'on' : 'off'} in ${f.slug}: medium items, parts of an order,`,
    "and the door's new reasons.",
    stampLine(f),
    `The door over this repository's ${f.door.total} granted, ready medium items, as they are today:`,
    ...doorBlock(f.door),
  ];
  if (f.door.unread > 0) lines.push(`${f.door.unread} of these items could not be read and are not counted above.`);
  lines.push(...claimsBlock(f));
  if (on && f.claims.older > 0) {
    lines.push(
      "A session on a release older than the engine's still takes medium items, and leaves given-back items with no lane.",
      'Update it before you merge. A claim names no account or machine. When the last older claim is from before',
      'your last update, no older session is left.',
    );
  }
  if (on && countOpen(f.count, f.nowMs)) {
    const closes = dateOf(new Date(Date.parse(f.count.markedAt) + COUNT_DAYS * DAY_MS).toISOString());
    lines.push(
      `The count since your mark of ${dateOf(f.count.markedAt)} is open, at ${f.count.merged} of ${COUNT_OF} merged items; it closes at ${COUNT_OF} or on ${closes}.`,
      'Merged now, the medium items and parts the engine builds enter that count.',
    );
  }
  lines.push(beforeMarker(f.slug, f.pr));
  return lines.join('\n');
}

function nameList(names) {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function afterText({ slug, pr, direction, missing = [], mergedAt }) {
  const lines = [];
  if (direction === 'off') {
    lines.push(`The wider route is off in ${slug} from this merge: the engine finishes the items it holds and takes no new medium item or part.`);
  } else {
    lines.push(`The wider route is on in ${slug} from this merge: medium items and parts of an order.`);
    if (missing.length === 0) {
      lines.push(`The measure's four weeks run from this merge, ${dateOf(mergedAt)}.`);
    } else {
      lines.push(
        `The measure's four weeks have not started. They run from the same merge in ${nameList(missing)}.`,
        "Medium items the engine merges here until then count toward the measure's 20.",
      );
    }
  }
  lines.push(afterMarker(slug, pr));
  return lines.join('\n');
}

// Every posted text: the event scrubber (which drops this machine's engine folder and home), then closing phrases
// neutralized, then a zero-width space after an @ that starts a name.
function publish(text, scrub) {
  const scrubbed = typeof scrub === 'function' ? scrub(String(text)) : String(text);
  return neutralizeClosingPhrases(scrubbed).text.replace(/@(?=[A-Za-z0-9])/g, '@\u200b');
}

module.exports = { WIDER_KEY, COUNT_OF, COUNT_DAYS, flatOrNull, lineOn, beforeMarker, afterMarker, ago, beforeText, afterText, publish };
