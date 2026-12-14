'use strict';
// The setting pull request's texts (#7030): what the engine comments on a pull request that adds or removes
// `engine-takes-wider: on` in .claude-tweaks/policy.yml, and what it replies after the merge. The texts and helpers are pure;
// the pass (settingPrPass, below) reads pull requests, keeps setting-prs.json in the engine folder and posts the texts: its
// only write call on GitHub is 'comment on an issue'. The engine never merges, reverts or edits a settings pull request
// and runs nothing from its head; a head file is read as text and parsed by parseFlatLines, nothing more.
const path = require('node:path');
const { parseFlatLines } = require('../policy-schema');
const { neutralizeClosingPhrases } = require('../flow/closing-links');
const { isOlderRelease } = require('../issues/claims');
const door = require('./door');
const pulls = require('./pulls');
const issues = require('./issues');
const files = require('./files');
const paths = require('./paths');
const stamps = require('./stamps');
const measure = require('./measure');
const report = require('./report');
const { loadRelease } = require('./release');
const { GithubError } = require('./claim');
const { sessionClaims } = require('./claim-history');
const { guardedGlobs } = require('./facts');
const { ageText } = require('./accept');
const holds = require('./holds');
const { LABELS, TIERS } = require('../issues/record-vocabulary');

const { REASONS, REASON_WORDS } = door;

const WIDER_KEY = 'engine-takes-wider';
const COUNT_OF = 30;
const COUNT_DAYS = 28;
const DAY_MS = 86400000;
const MEDIUM_LABEL = `size:${TIERS[1]}`;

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

// The line is on only as the door reads it: its value exactly `on`, with `engine-takes-small: on` beside it (door.settingOf).
function lineOn(flat) {
  return Boolean(flat) && door.settingOf(flat, false).setting.wider;
}

function nameOf(slug) { return String(slug).split('/').pop(); }
function beforeMarker(slug, pr) { return `<!-- engine-setting-pr ${nameOf(slug)}#${pr} before -->`; }
function afterMarker(slug, pr) { return `<!-- engine-setting-pr ${nameOf(slug)}#${pr} after -->`; }

// A span since an ISO time, floored as accept.ageText words it: under 60 min '{m} min', under 48 h '{h} h', else '{d} days'.
function ago(fromIso, nowMs) {
  return ageText(Math.max(0, nowMs - Date.parse(fromIso)));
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
    doorRow("the engine's", d.engine, `of those, ${d.namingGuarded} name a guarded path and will stop at Merge for you`),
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
// neutralized, then holds.quiet (a zero-width space after every @ that is not followed by a space or one already).
function publish(text, scrub) {
  const scrubbed = typeof scrub === 'function' ? scrub(String(text)) : String(text);
  return holds.quiet(neutralizeClosingPhrases(scrubbed).text);
}

// ---- the pass ----

const STATE_FILE = 'setting-prs.json';
const WEEK_MS = 7 * DAY_MS;
const RELEASE_FORM = /^\d+\.\d+\.\d+$/;

const emptyState = () => ({ v: 1, prs: [] });
const validRow = (r) => Boolean(r) && typeof r === 'object' && typeof r.repo === 'string' && Number.isInteger(r.pr)
  && (r.direction === 'on' || r.direction === 'off') && typeof r.replied === 'boolean'
  && (r.commentedAt === null || typeof r.commentedAt === 'string');
const KEEP_REPLIED_MS = 30 * DAY_MS;

// setting-prs.json -> { v: 1, prs: [{ repo, pr, direction, commentedAt, replied, repliedAt? }] }. commentedAt null is a pending
// row: written just before the comment is posted, so a kill between the post and the next write still leaves the pull request
// known. A file that is missing, cannot be read, does not parse or is not v 1 gives no rows (the markers on GitHub keep a comment
// from being posted twice); a row of another shape is left out.
function readState(dir) {
  let text;
  try { text = files.readText(path.join(dir, STATE_FILE)); } catch { return emptyState(); }
  if (text === null) return emptyState();
  let j;
  try { j = JSON.parse(text); } catch { return emptyState(); }
  if (!j || typeof j !== 'object' || j.v !== 1 || !Array.isArray(j.prs)) return emptyState();
  return { v: 1, prs: j.prs.filter(validRow) };
}

// With nowMs, a replied row whose repliedAt is more than 30 days before it is dropped first.
function writeState(dir, state, nowMs) {
  if (Number.isFinite(nowMs)) {
    state.prs = state.prs.filter((r) => !(r.replied && typeof r.repliedAt === 'string' && nowMs - Date.parse(r.repliedAt) > KEEP_REPLIED_MS));
  }
  files.writeJsonAtomic(path.join(dir, STATE_FILE), { v: 1, prs: state.prs });
}

// A failure of the pass that is not GitHub's refusal of a read (an own release that is not X.Y.Z): one line, tried next cycle.
const passFailure = (detail) => Object.assign(new Error(detail), { passFailure: true });
// A post GitHub refused: its own line, naming the pull request, tried next cycle.
const postFailure = (key, detail) => Object.assign(new Error(detail), { postFailure: key });

const lastLine = (body) => {
  const kept = String(body).split('\n').map((l) => l.trim()).filter((l) => l !== '');
  return kept.length ? kept[kept.length - 1] : '';
};

// Whether one of the engine's own comments on the pull request ends with the marker.
function engineMarked(github, slug, n, marker) {
  const isMine = pulls.engineMatcher(github, slug);
  return pulls.comments(github, slug, n).some((c) => isMine(c.login) && lastLine(c.body) === marker);
}

// The settings file at one commit of the repository, parsed: {} when absent, null when it does not parse.
function flatAt(github, slug, sha) {
  const read = pulls.fileAtCommit(github, slug, door.POLICY_PATH, sha);
  return flatOrNull(read === null ? null : read.text);
}

const dated = (c) => typeof c.claimedAt === 'string' && Number.isFinite(Date.parse(c.claimedAt));
const newer = (c, than) => than === null || Date.parse(c.claimedAt) > Date.parse(than.claimedAt);

// Everything the before-merge comment prints (beforeText's fields). The door is read with the head's lines as the setting
// (`policy: head`), so its counts say what the merge will do. A GithubError outside the per-item door reads propagates.
function gatherComment({ github, slug, pr, direction, head, now, nowMs, who, dir, gather, version }) {
  const release = version();
  if (!RELEASE_FORM.test(String(release))) throw passFailure(`the engine's own release reads ${files.oneLine(JSON.stringify(release))}, not X.Y.Z`);
  const rel = who.release ?? loadRelease({ process: who.process });
  const stamp = stamps.routeVerdict(rel.stamps, rel.bar, 'medium');
  // a medium item as the door routes it (door.js routeOf): an item labelled small (door.SMALL) as well is on the small route first
  const items = issues.listOpenIssues(github, slug, { labels: [LABELS.READY] }).issues
    .filter((i) => i.parent === null && i.subIssues === 0 && i.labels.includes(MEDIUM_LABEL) && !i.labels.includes(door.SMALL));
  const cached = door.cachedFiles(github);
  const permissions = new Map();
  const tally = { total: 0, engine: 0, namingGuarded: 0, session: new Map(), noKeyFiles: 0, waits: 0, unread: 0 };
  for (const i of items) {
    let out;
    try {
      out = gather({ github: cached, slug, number: i.number, permissions, host: who.host, machine: who.machine, now, issue: undefined, policy: head, release: rel });
    } catch (err) {
      if (err instanceof GithubError || err instanceof door.DoorSetupError) { tally.total += 1; tally.unread += 1; continue; }
      throw err;
    }
    // the grant is the door's fact (the last change an admin made to auto:build, admin-labels.js): an item with none is not
    // counted, whatever its verdict (a claimed one is outside 'claimed' before the grant is asked)
    if (out.facts.granted === false) continue;
    const v = door.verdict(out.facts, rel);
    tally.total += 1;
    if (v.verdict === 'engine') {
      const keys = out.facts.keyFiles || [];
      if (keys.length === 0) { tally.noKeyFiles += 1; continue; }
      tally.engine += 1;
      const guarded = guardedGlobs(out.card);
      if (keys.some((f) => paths.matchesAny(f, guarded))) tally.namingGuarded += 1;
    } else if (v.verdict === 'session') {
      tally.session.set(v.reason, (tally.session.get(v.reason) || 0) + 1);
    } else tally.waits += 1;
  }

  // a failed claims read throws: no comment this cycle
  const list = sessionClaims(github, slug, { since: new Date(nowMs - WEEK_MS).toISOString() });
  const claims = { last: null, current: 0, older: 0, lastOlder: null };
  for (const c of list) {
    const old = isOlderRelease(c.release, release);
    if (old) claims.older += 1; else claims.current += 1;
    if (!dated(c)) continue; // a claim with no readable time counts, but is never the last one named
    if (newer(c, claims.last)) claims.last = c;
    if (old && newer(c, claims.lastOlder)) claims.lastOlder = c;
  }

  let count = null;
  try {
    const read = report.readEvents(files.readText(path.join(dir, 'events.jsonl')) ?? '', { process: who.process });
    const mark = measure.markOf(read.events, slug);
    count = mark === null ? null : { markedAt: mark.markedAt, merged: measure.countSince({ facts: report.itemFacts(read.events), repo: slug, mark, isLand: report.isLand }).merged };
  } catch { count = null; } // the count's lines are printed only when the mark can be read; the comment is still posted

  return {
    slug, pr, direction, release, stamp, nowMs, count, claims,
    door: { ...tally, session: [...tally.session.entries()] },
  };
}

// One cycle over one repository's settings pull requests (#7030): the before-merge comment on an open pull request that adds or
// removes the line, and the reply once it merged. `say(line)` prints (the caller scrubs for the terminal); `scrub` is the event
// scrubber for posted text; `memo` (a Map the caller keeps across cycles) holds the pull requests read quiet at a head and base,
// and the repository's last could-not-be-read line, said once until its text changes or a pass reads the pull requests again.
// `deps.gather` stands in for door.gatherDoor, `deps.version` for files.engineVersion. A NoCredentialError is rethrown.
function settingPrPass({ github, slug, dir, now, doorWho, say, scrub, memo, repos, deps = {} }) {
  const failed = (err) => sayFailure(err, { slug, say, memo });
  try {
    const clean = passOnce({ github, slug, dir, now, doorWho, say, scrub, memo, repos, failed, gather: deps.gather || door.gatherDoor, version: deps.version || files.engineVersion });
    if (clean) memo.delete(unreadKey(slug));
  } catch (err) {
    if (!failed(err) && !(err && err.passFailure === true && sayUnread(err, { slug, say, memo }))) throw err;
  }
}

// One failure's line: a refused post names the pull request; a GithubError is the repository's could-not-be-read line, said once
// until its text changes or a pass reads the pull requests again. -> true when said (or kept quiet as said before), false for any
// other error (a NoCredentialError, a bug), which the caller rethrows.
function sayFailure(err, { slug, say, memo }) {
  if (err && typeof err.postFailure === 'string') {
    say(`${err.postFailure}: the comment could not be posted (${files.oneLine(err.message)}); tried again next cycle`);
    return true;
  }
  if (err instanceof GithubError) return sayUnread(err, { slug, say, memo });
  return false;
}

function sayUnread(err, { slug, say, memo }) {
  const line = `${slug}: the settings pull requests could not be read (${files.oneLine(err.message)}); tried again next cycle`;
  if (memo.get(unreadKey(slug)) === line) return true;
  memo.set(unreadKey(slug), line);
  say(line);
  return true;
}

// The memo key of a repository's last could-not-be-read line (no `#`: the pass's pruning of closed pull requests leaves it alone).
const unreadKey = (slug) => `${slug} unread`;

// Whether the pull request's own change to the settings file (GitHub's patch, against the merge base) adds or removes a line
// naming the key. A patch GitHub did not give (a binary or very large diff) cannot tell: true, and the base and head decide.
function patchNamesKey(rows) {
  if (rows.some((f) => f.patch === '')) return true;
  return rows.some((f) => f.patch.split('\n').some((l) => /^[+-]/.test(l) && l.includes(WIDER_KEY)));
}

// -> true when no pull request or reply row failed. One pull request's or row's failure (a GithubError from its reads, a refused
// post) is said by `failed` and the pass goes on to the next; any other error, and a failure of the reads before the loop (the
// open list, the pending rows), leaves the pass.
function passOnce({ github, slug, dir, now, doorWho, say, scrub, memo, repos, failed, gather, version }) {
  const nowMs = files.msOf(now);
  const state = readState(dir);
  const write = () => writeState(dir, state, nowMs);
  const open = pulls.openPulls(github, slug);
  const openNumbers = new Set(open.map((p) => p.number));
  // a pending row (a kill between its write and the comment's): the engine's marker on the pull request makes it commented, so
  // the reply follows at the merge; no marker drops it, and a pull request still open is read again below as if never met
  for (const row of state.prs.filter((r) => r.repo === slug && r.commentedAt === null)) {
    if (engineMarked(github, slug, row.pr, beforeMarker(slug, row.pr))) row.commentedAt = new Date(nowMs).toISOString();
    else state.prs = state.prs.filter((r) => r !== row);
    write();
  }
  const known = (n) => state.prs.some((r) => r.repo === slug && r.pr === n);
  // a pull request no longer open leaves the memo (its quiet entry and its printed-line keys)
  for (const k of [...memo.keys()]) {
    const m = typeof k === 'string' && k.startsWith(`${slug}#`) ? /^(\d+)(?: |$)/.exec(k.slice(slug.length + 1)) : null;
    if (m && !openNumbers.has(Number(m[1]))) memo.delete(k);
  }
  const sayOnce = (k, line) => { if (memo.has(k)) return; memo.set(k, true); say(line); };
  let clean = true;
  const local = (step) => {
    try { step(); } catch (err) {
      if (!failed(err)) throw err;
      clean = false;
    }
  };

  // only a pull request into the default branch: the door reads the setting from the head of the default branch
  for (const p of open.filter((x) => x.baseRef !== null && x.baseRef === x.defaultBranch)) local(() => {
    if (known(p.number) || !p.headSha || !p.baseSha) return;
    const key = `${slug}#${p.number}`;
    const seen = memo.get(key);
    if (seen && seen.headSha === p.headSha && seen.baseSha === p.baseSha) return;
    const quiet = () => memo.set(key, { headSha: p.headSha, baseSha: p.baseSha });
    const policyRows = pulls.pullFiles(github, slug, p.number).filter((f) => f.path === door.POLICY_PATH);
    // base.sha is the base tip at the last push, not the merge base: a pull request whose own change does not name the line
    // is quiet, whatever the base and head say (a stale base that another merge moved past would read as a change)
    if (policyRows.length === 0 || !patchNamesKey(policyRows)) { quiet(); return; }
    const base = flatAt(github, slug, p.baseSha);
    const head = flatAt(github, slug, p.headSha); // a fork's head commit is readable on this repository
    if (head === null) {
      sayOnce(`${key} head ${p.headSha}`, `${key}: the settings file at the pull request's head does not parse; read again next cycle`);
      return;
    }
    if (base === null) {
      sayOnce(`${key} base ${p.baseSha}`, `${key}: the settings file at the pull request's base does not parse; read again next cycle`);
      return;
    }
    if (lineOn(base) === lineOn(head)) { quiet(); return; }
    const direction = lineOn(head) ? 'on' : 'off';
    const row = { repo: slug, pr: p.number, direction, commentedAt: null, replied: false };
    if (!engineMarked(github, slug, p.number, beforeMarker(slug, p.number))) {
      const who = doorWho();
      const f = gatherComment({ github, slug, pr: p.number, direction, head, now, nowMs, who, dir, gather, version });
      const text = publish(beforeText(f), scrub);
      state.prs.push(row); // pending: written before the post, so a kill after it still leaves the pull request known
      write();
      memo.delete(unreadKey(slug)); // the reads have succeeded: only an unbroken run of read failures is de-duplicated
      const posted = pulls.postComment(github, slug, p.number, text);
      if (!posted.ok) {
        state.prs = state.prs.filter((r) => r !== row);
        write();
        throw postFailure(key, posted.detail);
      }
    } else state.prs.push(row);
    row.commentedAt = new Date(nowMs).toISOString();
    write();
  });

  for (const row of state.prs.filter((r) => r.repo === slug && !r.replied && !openNumbers.has(r.pr))) local(() => {
    const pr = pulls.pull(github, slug, row.pr);
    if (pr.state === 'open') return; // listed open again next cycle
    if (!pr.merged) {
      state.prs = state.prs.filter((r) => r !== row);
      write();
      return;
    }
    const done = () => { row.replied = true; row.repliedAt = new Date(nowMs).toISOString(); write(); };
    const rowKey = `${slug}#${row.pr}`;
    if (pr.mergeCommit === null) {
      say(`${rowKey}: merged with no merge commit to read; no reply`);
      done();
      return;
    }
    const target = row.direction === 'on';
    const at = flatAt(github, slug, pr.mergeCommit);
    const parent = pulls.commitParent(github, slug, pr.mergeCommit); // the merge commit's first parent, never the pull's base.sha
    const before = parent === null ? {} : flatAt(github, slug, parent);
    if (at === null || before === null) {
      say(`${rowKey}: the settings file at the merge does not parse; no reply`);
      done();
      return;
    }
    // the reply only when the merge commit reads the line in the posted direction, its first parent does not, and the engine has
    // not replied yet: a merge that no longer changes the line (reverted before the merge, or main gained it first) gets none.
    // The known limit: a rebase merge whose change sits in an earlier commit of the pull request than the last reads no change.
    if (lineOn(at) === target && lineOn(before) !== target && !engineMarked(github, slug, row.pr, afterMarker(slug, row.pr))) {
      const list = repos === undefined ? paths.readRepositories(dir) : repos;
      const missing = list.filter((other) => other !== slug).filter((other) => {
        const read = door.readSetting(github, other);
        return read.settingUnread || !lineOn(read.flat);
      });
      const text = afterText({ slug, pr: row.pr, direction: row.direction, missing, mergedAt: pr.mergedAt || new Date(nowMs).toISOString() });
      memo.delete(unreadKey(slug));
      const posted = pulls.postComment(github, slug, row.pr, publish(text, scrub));
      if (!posted.ok) throw postFailure(rowKey, posted.detail);
    }
    done();
  });
  return clean;
}

module.exports = { WIDER_KEY, COUNT_OF, COUNT_DAYS, flatOrNull, lineOn, beforeMarker, afterMarker, ago, beforeText, afterText, publish, settingPrPass, readState, writeState, STATE_FILE };
