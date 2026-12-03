// bin/lib/reconcile/ledger-residue.js — convergence check: a run's open-items
// ledger (`docs/plans/{name}-ledger.md`) that has reached the INTEGRATION
// BRANCH. The ledger is pipeline bookkeeping the run's own teardown deletes
// (single-spec cleanup item 2, multi-spec Shared teardown step 0); it is
// supposed to land nowhere. It still reaches the integration branch whenever
// the run's PR is merged before that teardown runs — by a human, by the fleet,
// by a later session — because a delete step inside the run cannot cover a
// merge made outside it (#3812; the teardown reorderings #3420 and #3595 closed
// the in-run window only). This check converges the leftover: it opens a PR
// that removes the residue.
//
// Residue is defined on the integration branch alone: a direct
// `docs/plans/*-ledger.md` entry at origin/{integration}'s tip. An in-flight
// run's branch legitimately carries its ledger until teardown, so nothing but
// the integration tip is ever read.
//
// Removable residue follows tidy's orphan-ledger rule
// (skills/tidy/scan-procedures.md), extended for a FINISHED run (#5637): each
// candidate's blob is read at the tip and kept (a per-path skip) unless it
// carries the ledger signature (`not-a-ledger`), has no unrecognized status
// (`ledger-status-unrecognized`) — parsed by wrap-up/pack.js's parseLedger —
// and no run directory attributed to it is live (`run-live`). Blocking rows are counted as
// delete-ledger counts them: a `#N` naming one of the ledger's own runs' records (the number tokens of
// those run-dir names, live and archived) is not a record reference, so such a deferral still blocks. A run directory
// is attributed by the ledger's heading (every `#{N}` token on its first line,
// matched as a whole dash-separated token of a run-dir name after its leading
// timestamp, else the filename's `{feature}` slug as a substring of the name) or
// by the number tokens of its filename (`…-3315-ledger.md` -> run 3315; a token
// shorter than 3 digits, as in `phase-2-…`, counts only when the heading cites it as
// `#N`). Only the filename's runs are the ledger's OWN (the heading's when no
// filename token counts): a heading that merely cites a record can keep a ledger, never
// permit its removal or receive its rows. ledgerRunDirs (this attribution) is also read by hooks.js's
// delete-ledger verb (ledgerNamesRun), so a change to the rule reaches that verb too. Attribution covers the non-archived
// directories under {root}/.claude-tweaks/pipelines/ and, for a ledger with
// blocking rows, the archived ones that are not tracked `work/` shells (every
// clone holds those for runs it never ran). A run is finished (runFinished) by
// its OWN directory first: run-state.json status `clean` (what closeRunState
// writes) or run-liveness's verdict `dead`; an unknown verdict and an unreadable
// or absent run-state are not finished. An archive twin never overrides a live
// directory (a failed archive attempt leaves one behind): it counts only for a
// tracked shell with a `clean` twin, or when no live directory exists. The
// liveness probe runs at most once per directory per pass. An open (or
// deferred-unstaged) row no longer keeps a ledger forever: with at least one run
// of its own and every attributed run finished the ledger goes, after its rows
// are saved into the first of its own runs, newest name first (saveOpenRows:
// `ledger.md`, else the ledger's own basename; a failed write skips the ledger
// as `open-rows-not-saved`). With open rows and no run of its own on this machine
// (or a run-directory listing unreadable), the ledger is kept
// (`ledger-has-open-rows`) — there is nowhere to save them. Rows are saved only
// in a non-dry pass, for a ledger about to be proposed, before the push. An open work
// record that references it keeps it (`referenced-by-open-record`, carrying the
// record numbers): its namedTarget path equals the ledger's path, or its body
// contains the ledger's filename or `{feature}` slug, as in tidy. The open-record
// list is read once per pass, and only when a ledger clears every earlier check.
// It comes from `gh issue list --state open`, or from `specs/` under
// `work-backend: local-files`. A failed read keeps every such ledger
// (`record-scan-failed`, or the classified `gh-absent` / `network-failure`).
// One deliberate difference from tidy: tidy deletes the ledger and closes the
// referencing records in one approved action, while this unattended check never
// closes a record, so it keeps the ledger and leaves it to `/claude-tweaks:tidy`.
// The PR this check opens is never armed or merged by it.
//
// Write posture: a NEW ref plus a PR — never a push to the integration branch,
// never a force or lease (the family never pushes there). The removal commit is
// built with plumbing on a scratch index, so the checkout's index, HEAD and
// working tree are untouched. PR state comes from ONE list of every PR whose
// head starts `build/ledger-residue-` (any state, heads enumerated by ref prefix
// with no recency window), not a lookup of the current branch only, so earlier
// PRs stay visible after the residue set changes: any OPEN one skips
// every path (`removal-pr-open`); a path a CLOSED-unmerged PR's body names is
// `removal-pr-declined` and never re-proposed; a path a MERGED PR's body names
// that is still present is `removal-merged-but-present`. The branch name hashes
// only the remaining removable set (removalBranchName). FETCHES FIRST (unless
// `skipFetch`, reconcile()'s shared fetch): a stale origin/{integration} would
// flag a ledger a merged removal PR already deleted. A fetch failure skips the
// WHOLE check (`fetch-failed`) — fail closed. Pure decision functions with I/O
// at the edges, matching the family; see docs/reconcile-checks.md's Ledger
// residue section.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSyncTimed } = require('./timing');
const { DEFAULT_TIMEOUT_MS } = require('../hooks/git-exec');
const { splitNul } = require('../git-z');
const sharedPrimitives = require('../shared-primitives');
const { classifyExecError } = require('./pr-state');
const { defaultRefExists } = require('./prune-remote');
const { namedTarget } = require('../issues/named-target');
const { queryRecords } = require('../issues/local-store');
const { readWorkBackend } = require('../work-backend');
const { ghOptions } = require('../repo-resolve');

// Carried in the PR body so a human or later tooling can recognise the PR.
const LEDGER_RESIDUE_MARKER = '<!-- ledger-residue-pr -->';
// Tidy's housekeeping marker, beside the residue one: compose-subject accepts this record-less PR on it.
const HOUSEKEEPING_MARKER = '<!-- tidy-housekeeping-pr -->';

const BRANCH_PREFIX = 'build/ledger-residue-';
const LEDGER_PATH_RE = /^docs\/plans\/[^/]+-ledger\.md$/;
const LEDGER_HEADING_RE = /^# Open Items(?:\s|$)/;
const LEDGER_TABLE_HEADER_RE = /^\|\s*#\s*\|\s*Phase\s*\|\s*Item\s*\|\s*Status\s*\|\s*Resolution\s*\|\s*$/;
const RUN_DIR_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d+/;
const BODY_LEDGER_PATH_RE = /`(docs\/plans\/[^`/]+-ledger\.md)`/g;
const IDENTITY_UNSET_RE = /(?:Author|Committer) identity unknown/;

// Skip reasons the reconcile-background summary keeps quiet: expected states
// (a live run, a human's decline, a file that is not a ledger, a dry run) and
// transport failures the next pass retries. Every other reason — including any
// added later — surfaces at SessionStart.
const QUIET_SKIP_REASONS = new Set([
  'dry-run', 'run-live', 'not-a-ledger', 'removal-pr-declined', 'gh-absent', 'network-failure', 'ref-check-failed',
]);

// NUL-separated `git ls-tree --name-only -z` output -> the sorted residue paths.
// Pure. Only direct children of docs/plans/ whose name ends `-ledger.md`.
function residueLedgerPaths(lsTreeZ) {
  return splitNul(lsTreeZ)
    .filter((p) => LEDGER_PATH_RE.test(p))
    .sort();
}

// The deterministic branch for one removable set — order-independent, so the
// same set always maps to the same branch.
function removalBranchName(paths) {
  const key = paths.slice().sort().join('\n');
  return `${BRANCH_PREFIX}${crypto.createHash('sha1').update(key).digest('hex').slice(0, 8)}`;
}

// A filename's `{feature}` slug: `YYYY-MM-DD-{feature}-ledger.md` -> `{feature}`;
// a name without the date prefix keeps its whole stem.
function ledgerFeatureSlug(ledgerPath) {
  const stem = path.posix.basename(ledgerPath).replace(/-ledger\.md$/, '');
  const m = /^\d{4}-\d{2}-\d{2}-(.+)$/.exec(stem);
  return m ? m[1] : stem;
}

// Whether run-dir `name` names record `n`: a whole dash-separated token after
// the leading `YYYY-MM-DDT{time}` segment, so `21` never matches `2026-10-21T…`.
function runDirNamesNumber(name, n) {
  return name.replace(RUN_DIR_TIMESTAMP_RE, '').split('-').includes(String(n));
}

// tidy's live-run attribution. Pure. -> every matching run-dir name, in input order.
function attributedRunDirs(ledgerPath, text, runDirNames) {
  const firstLine = String(text).split(/\r?\n/)[0] || '';
  const numbers = [...firstLine.matchAll(/#(\d+)/g)].map((m) => m[1]);
  if (numbers.length > 0) {
    return runDirNames.filter((name) => numbers.some((n) => runDirNamesNumber(name, n)));
  }
  const slug = ledgerFeatureSlug(ledgerPath);
  return runDirNames.filter((name) => name.includes(slug));
}

// The number tokens of a ledger's filename after its date prefix (`…-3315-ledger.md` -> ['3315']) that count as the
// ledger's own record number: one of 3 or more digits, or a shorter one (`phase-2-…`) only when the heading cites it
// as `#N`. A shorter token the heading does not cite is not a record number and is ignored.
function filenameNumberTokens(ledgerPath, text) {
  const stem = path.posix.basename(ledgerPath).replace(/-ledger\.md$/, '').replace(/^\d{4}-\d{2}-\d{2}-/, '');
  return stem.split('-').filter(recordNumberToken(text));
}

// The one rule for a dash-separated token that is a record number: 3 or more digits, or a shorter one the
// ledger heading cites as `#N`. -> a `(token) => boolean` predicate for `text`'s heading.
function recordNumberToken(text) {
  const cited = new Set([...(String(text).split(/\r?\n/)[0] || '').matchAll(/#(\d+)/g)].map((m) => m[1]));
  return (t) => /^\d+$/.test(t) && (t.length >= 3 || cited.has(t));
}

// The run directories that are this ledger's own, for the finished-run rule (#5637): the ones whose name
// carries a number token of the ledger's filename (`…-3315-ledger.md` -> run 3315). They alone permit
// removal and receive its saved rows, because a heading that merely cites a record (`found by the #2767
// class map`) says nothing about whose rows these are. A token shorter than 3 digits counts only when the heading
// cites it as `#N` (filenameNumberTokens). A filename with no counted number token falls back to
// attributedRunDirs (the heading's `#N` tokens, then the slug), except that a filename whose only number tokens
// were ignored never uses the slug: `spec-5` is a substring of run `spec-57`. In input order.
function ownRunDirs(ledgerPath, text, names) {
  const tokens = filenameNumberTokens(ledgerPath, text);
  if (tokens.length === 0) {
    const ignored = ledgerFeatureSlug(ledgerPath).split('-').some((t) => /^\d+$/.test(t));
    const headingCites = /#\d/.test(String(text).split(/\r?\n/)[0] || '');
    return ignored && !headingCites ? [] : attributedRunDirs(ledgerPath, text, names);
  }
  return names.filter((n) => tokens.some((t) => runDirNamesNumber(n, t)));
}

// Every run directory that may be running this ledger: the own ones plus the heading's attribution. A
// heading match can only keep a ledger (any one live keeps it), never permit its removal. In input order.
function ledgerRunDirs(ledgerPath, text, names) {
  const own = ownRunDirs(ledgerPath, text, names);
  const cited = attributedRunDirs(ledgerPath, text, names);
  return names.filter((n) => own.includes(n) || cited.includes(n));
}

// The record numbers of the ledger's own runs among `names` (ownRunDirs): each run-dir name's number tokens after its
// timestamp, by recordNumberToken (`…-spec-3898-4012-4041` -> 3898, 4012, 4041). The `excludeRecords` blockingRows takes,
// as delete-ledger passes the run's own records: a deferral naming only these is not carried by a record.
function ownRunRecordNumbers(ledgerPath, text, names) {
  const counts = recordNumberToken(text);
  const tokens = ownRunDirs(ledgerPath, text, names).flatMap((n) => n.replace(RUN_DIR_TIMESTAMP_RE, '').split('-').filter(counts));
  return [...new Set(tokens)].map(Number);
}

// The first match of attributedRunDirs, or null.
function attributedRunDir(ledgerPath, text, runDirNames) {
  return attributedRunDirs(ledgerPath, text, runDirNames)[0] || null;
}

// The open records that reference a ledger, as ascending numbers. Pure. A record
// references it when namedTarget resolves its path to the ledger's, or when its
// body contains the ledger's filename (which covers the full path) or feature
// slug: tidy's referencing-record pass (skills/tidy/scan-procedures.md).
function referencingRecords(ledgerPath, records) {
  const basename = path.posix.basename(ledgerPath);
  const slug = ledgerFeatureSlug(ledgerPath);
  return records
    .filter((r) => {
      const target = namedTarget(r);
      if (target && target.path === ledgerPath) return true;
      return typeof r.body === 'string' && (r.body.includes(basename) || r.body.includes(slug));
    })
    .map((r) => r.number)
    .sort((a, b) => a - b);
}

// One candidate's blob -> the reason it is kept, or null when removable. Pure
// given its injected loader. text is the blob (null when it could not be read);
// runDirNames lists the non-archived run directories (null when the scan failed);
// loadOpenRecords is a zero-arg loader returning the open-record array,
// 'gh-absent' / 'network-failure', or null on any other failure. An omitted
// loader fails closed. The loader runs only after every earlier check has passed.
//
// runFinished is a one-arg `(name) => boolean` over a non-archived run-dir name
// and archivedRunDirNames the archived names (null when the scan failed). Omit
// runFinished and the older rule holds (an open row, or any attributed run
// directory, keeps the ledger). With it, a ledger with open rows is kept
// `run-live` while any run attributed by the filename or the heading is not
// finished (checked first), and `ledger-has-open-rows` when either name list is
// not an array or no run of its own (ownRunDirs) exists.
//
// excludeRecords is blockingRows' own-record list; omitted, it is ownRunRecordNumbers over both name lists.
function classifyLedgerCandidate({
  path: ledgerPath, text, runDirNames, loadOpenRecords, archivedRunDirNames, runFinished, excludeRecords,
}) {
  if (typeof text !== 'string') return 'ledger-read-failed';
  const lines = text.split(/\r?\n/);
  if (!LEDGER_HEADING_RE.test(lines[0] || '') || !lines.some((l) => LEDGER_TABLE_HEADER_RE.test(l))) return 'not-a-ledger';
  const { parseLedger } = require('../wrap-up/pack');
  const parsed = parseLedger(text);
  const finishAware = typeof runFinished === 'function';
  if (!finishAware && parsed.open > 0) return 'ledger-has-open-rows';
  if (parsed.unrecognized > 0) return 'ledger-status-unrecognized';
  // Rows that must survive removal: an open row, or a deferred one with nothing staged or recorded (blockingRows),
  // where a `#N` naming one of the ledger's own runs' records is no record reference (as delete-ledger counts).
  const exclude = Array.isArray(excludeRecords) ? excludeRecords
    : ownRunRecordNumbers(ledgerPath, text, [runDirNames, archivedRunDirNames].flatMap((l) => (Array.isArray(l) ? l : [])));
  if (finishAware && require('../wrap-up/ledger-delete').blockingRows(text, { excludeRecords: exclude }) > 0) {
    if (!Array.isArray(runDirNames) || !Array.isArray(archivedRunDirNames)) return 'ledger-has-open-rows';
    // A live run keeps the ledger first, heading matches included: `run-live` is the quiet reason, and a ledger a live
    // run is still writing must not read as one with nowhere to save its rows. `every` over no match is true.
    if (!ledgerRunDirs(ledgerPath, text, runDirNames).every((name) => runFinished(name))) return 'run-live';
    // A run of the ledger's own, finished or archived, must exist to hold its rows; a heading match alone is not one.
    if (ownRunDirs(ledgerPath, text, runDirNames).length + ownRunDirs(ledgerPath, text, archivedRunDirNames).length === 0) return 'ledger-has-open-rows';
  } else {
    if (!Array.isArray(runDirNames)) return 'run-dir-scan-failed';
    // Without runFinished, today's attribution: the filename's number tokens are not read.
    const live = finishAware ? ledgerRunDirs(ledgerPath, text, runDirNames) : attributedRunDirs(ledgerPath, text, runDirNames);
    if (live.length > 0 && !(finishAware && live.every((name) => runFinished(name)))) return 'run-live';
  }
  const records = typeof loadOpenRecords === 'function' ? loadOpenRecords() : null;
  if (records === 'gh-absent' || records === 'network-failure') return records;
  if (!Array.isArray(records)) return 'record-scan-failed';
  if (referencingRecords(ledgerPath, records).length > 0) return 'referenced-by-open-record';
  return null;
}

function bodyLedgerPaths(body) {
  return new Set([...String(body || '').matchAll(BODY_LEDGER_PATH_RE)].map((m) => m[1]));
}

// Removable candidates x the removal-PR list -> { skips, removable }. Pure.
// removalPrs is an array of { number, state, headRefName, body }, or the
// strings 'gh-absent' / 'network-failure'.
function partitionByRemovalPrs(paths, removalPrs) {
  if (!Array.isArray(removalPrs)) {
    return { skips: paths.map((p) => ({ path: p, reason: removalPrs })), removable: [] };
  }
  const open = removalPrs.filter((pr) => pr.state === 'OPEN').sort((a, b) => b.number - a.number)[0];
  if (open) {
    return { skips: paths.map((p) => ({ path: p, reason: 'removal-pr-open', prNumber: open.number })), removable: [] };
  }
  const named = (state) => removalPrs.filter((pr) => pr.state === state).map((pr) => ({ pr, paths: bodyLedgerPaths(pr.body) }));
  const merged = named('MERGED');
  const closed = named('CLOSED');
  const skips = [];
  const removable = [];
  for (const p of paths) {
    const m = merged.find((x) => x.paths.has(p));
    const c = closed.find((x) => x.paths.has(p));
    if (m) skips.push({ path: p, reason: 'removal-merged-but-present', prNumber: m.pr.number });
    else if (c) skips.push({ path: p, reason: 'removal-pr-declined', prNumber: c.pr.number });
    else removable.push(p);
  }
  return { skips, removable };
}

// Evidence -> what to do. Pure — no I/O.
//   { action: 'none' | 'skip' | 'open', reason, push, skips, removable, branch }
// skips are the per-path PR-state skips; reason applies to the removable set.
// refExists is whether removalBranchName(removable) is already on origin
// (true / false / null = indeterminate).
function decideLedgerResidue({ paths, removalPrs, refExists, dryRun }) {
  const { skips, removable } = partitionByRemovalPrs(paths || [], removalPrs);
  const branch = removable.length > 0 ? removalBranchName(removable) : null;
  const base = { skips, removable, branch, push: false };
  if (removable.length === 0) return { ...base, action: 'none', reason: null };
  if (refExists === null) return { ...base, action: 'skip', reason: 'ref-check-failed' };
  if (dryRun) return { ...base, action: 'skip', reason: 'dry-run' };
  return { ...base, action: 'open', reason: null, push: !refExists };
}

function makeDefaultGit(root) {
  return (args, opts = {}) => execFileSyncTimed('git', ['-C', root, ...args], {
    encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: DEFAULT_TIMEOUT_MS, windowsHide: true, ...opts,
  });
}

// Non-archived run directories directly under {root}/.claude-tweaks/pipelines/.
// An absent pipelines directory is no runs; any other read failure is null.
function defaultListRunDirs(root) {
  try {
    return fs.readdirSync(path.join(root, '.claude-tweaks', 'pipelines'), { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== 'archive')
      .map((d) => d.name);
  } catch (e) {
    return e && e.code === 'ENOENT' ? [] : null;
  }
}

// Archived run directories (`pipelines/archive/`). An absent archive is none; any other read failure is null.
function defaultListArchivedRunDirs(root) {
  try {
    return fs.readdirSync(path.join(root, '.claude-tweaks', 'pipelines', 'archive'), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch (e) {
    return e && e.code === 'ENOENT' ? [] : null;
  }
}

// Whether the run directory `name` is finished. The live directory is judged on its own state first:
// run-state.json status `clean` (what closeRunState writes — the only terminal status), or run-liveness
// reading it `dead`; an unknown verdict and an unreadable or absent run-state are not finished. The
// archive twin never overrides a live run, because archiveRunDir creates it first and a failed attempt
// leaves it behind (hooks/context.js's #1103 note): with a live directory present the twin counts only
// when that directory is a tracked `work/` shell with no run-state of its own and the twin's run-state is
// `clean`. Bare existence of the twin counts only when no live directory exists.
function runFinished(root, name) {
  if (typeof name !== 'string' || name === '' || name !== path.basename(name)) return false;
  const { lstatType } = require('../path-guard');
  const { readRunState, isTrackedShellDir } = require('../hooks/context');
  const pipelines = path.join(root, '.claude-tweaks', 'pipelines');
  const dir = path.join(pipelines, name);
  const twin = path.join(pipelines, 'archive', name);
  if (lstatType(dir).type !== 'directory') return lstatType(twin).type === 'directory';
  const state = readRunState(dir);
  if (state !== null && typeof state === 'object') {
    if (state.status === 'clean') return true;
    return require('../run-liveness').runLiveness(dir).verdict === 'dead';
  }
  if (!isTrackedShellDir(dir)) return false;
  const twinState = readRunState(twin);
  return twinState !== null && typeof twinState === 'object' && twinState.status === 'clean';
}

// Copies a ledger's rows into one of the attributed run directories `dirs` (absolute paths under
// {root}/.claude-tweaks/pipelines/, in the caller's preference order). A tracked shell (only `work/`
// content — what a clone holds for a run it never ran) never receives the copy: it is gitignored there
// and a `ledger.md` in a live shell hides the pending tracked move from archive-merged. Of the rest, the
// first directory holding a run-state.json among those sharing the first one's name (a live directory
// and its archive twin) wins, else the first. `{dir}/ledger.md` when absent; when a
// different `ledger.md` is there, `{dir}/{ledger basename}`; a copy already holding these bytes is ok and
// written again never. -> { ok: true, dest } or { ok: false, reason }. The write is create-only (`wx`),
// so it never replaces a file.
function saveOpenRows({ root, ledgerPath, text, dirs }) {
  const { lstatType, isAncestorOrSelf } = require('../path-guard');
  const pipelines = path.resolve(root, '.claude-tweaks', 'pipelines');
  // Strictly inside the pipelines directory: a sibling sharing its name prefix or the directory itself is not.
  const usable = (dirs || []).filter((d) => typeof d === 'string' && path.resolve(d) !== pipelines && isAncestorOrSelf(pipelines, path.resolve(d)));
  if (usable.length === 0) return { ok: false, reason: 'no-run-dir' };
  const { isTrackedShellDir } = require('../hooks/context');
  const present = usable.filter((d) => lstatType(d).type === 'directory');
  if (present.length === 0) return { ok: false, reason: 'run-dir-missing' };
  const real = present.filter((d) => !isTrackedShellDir(d));
  if (real.length === 0) return { ok: false, reason: 'tracked-shell' };
  // The state preference only breaks a tie between one run's live directory and its archive twin (same
  // name); it never moves the rows to a different run than the first preference.
  const tied = real.filter((d) => path.basename(d) === path.basename(real[0]));
  const dir = tied.find((d) => lstatType(path.join(d, 'run-state.json')).type === 'file') || real[0];
  const bytes = Buffer.from(String(text), 'utf8');
  const dests = [path.join(dir, 'ledger.md'), path.join(dir, path.posix.basename(ledgerPath))];
  const absent = [];
  for (const dest of dests) {
    try {
      if (fs.readFileSync(dest).equals(bytes)) return { ok: true, dest };
    } catch (e) {
      if (!e || e.code !== 'ENOENT') return { ok: false, reason: 'read-failed' };
      absent.push(dest);
    }
  }
  if (absent.length === 0) return { ok: false, reason: 'copy-exists' };
  // Create-only: a failure after the file was created leaves a truncated copy readers would resolve first, so this
  // call removes what it created (a failed `wx` open created nothing and is never removed).
  let created = false;
  try {
    const fd = fs.openSync(absent[0], 'wx');
    created = true;
    try { fs.writeFileSync(fd, bytes); } finally { fs.closeSync(fd); }
  } catch {
    if (created) { try { fs.rmSync(absent[0], { force: true }); } catch { /* best effort */ } }
    return { ok: false, reason: 'write-failed' };
  }
  return { ok: true, dest: absent[0] };
}

// The open work records the reference scan reads, as { number, body, labels }:
// `specs/` under work-backend: local-files, else `gh issue list --state open`.
// -> the array, 'gh-absent' / 'network-failure' (github-issues), or null when a
// local read fails. `exec` is injectable for tests.
function defaultListOpenRecords(root, exec = execFileSyncTimed) {
  if (readWorkBackend(root) === 'local-files') {
    const specsDir = path.join(root, 'specs');
    try {
      // queryRecords reads a failed readdir as "no records"; only a missing specs/ may mean that.
      fs.readdirSync(specsDir);
    } catch (e) {
      return e && e.code === 'ENOENT' ? [] : null;
    }
    try {
      return queryRecords(specsDir).map((r) => ({
        number: r.id, body: r.body, labels: r.facets.origin ? [`by:${r.facets.origin}`] : [],
      }));
    } catch {
      return null;
    }
  }
  return sharedPrimitives.runClassified(
    () => {
      const args = ['issue', 'list', '--state', 'open', '--limit', '10000', '--json', 'number,body,labels'];
      const issues = JSON.parse(exec('gh', args, ghOptions(args, {
        cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: sharedPrimitives.GH_TIMEOUT_MS, maxBuffer: sharedPrimitives.LARGE_MAX_BUFFER_BYTES, windowsHide: true,
      })));
      if (!Array.isArray(issues)) throw new Error('gh issue list returned a non-array');
      return issues;
    },
    classifyExecError,
    { retryOnTimeout: true },
  );
}

// Every PR whose head starts BRANCH_PREFIX, any state, with its body — or
// 'gh-absent' / 'network-failure'. Enumerates the removal heads by ref prefix
// (matching-refs), then lists each head's PRs, so a PR is found however old it
// is — no recency window. A merged removal PR's branch is deleted after merge,
// so only a surviving head is found. Any failing call fails the whole list.
// `exec` is injectable for tests.
function defaultListRemovalPrs(root, exec = execFileSyncTimed) {
  const opts = { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: sharedPrimitives.GH_TIMEOUT_MS, windowsHide: true };
  return sharedPrimitives.runClassified(
    () => {
      const refsArgs = ['api', '--paginate', `repos/{owner}/{repo}/git/matching-refs/heads/${BRANCH_PREFIX}`, '--jq', '.[].ref'];
      const refsOut = exec('gh', refsArgs, ghOptions(refsArgs, opts));
      const heads = [...new Set(String(refsOut).split(/\r?\n/)
        .filter((ref) => ref.startsWith('refs/heads/'))
        .map((ref) => ref.slice('refs/heads/'.length))
        .filter((head) => head.startsWith(BRANCH_PREFIX)))];
      const byNumber = new Map();
      for (const head of heads) {
        const prArgs = ['pr', 'list', '--head', head, '--state', 'all', '--json', 'number,state,headRefName,body,isCrossRepository'];
        const prs = JSON.parse(exec('gh', prArgs, ghOptions(prArgs, opts)));
        if (!Array.isArray(prs)) throw new Error('gh pr list returned a non-array');
        for (const pr of prs) {
          // `--head` matches the branch name alone, so a fork PR that reuses it is not ours: its body is not ours to trust.
          if (pr && pr.isCrossRepository !== true && typeof pr.headRefName === 'string' && pr.headRefName.startsWith(BRANCH_PREFIX)) byNumber.set(pr.number, pr);
        }
      }
      return [...byNumber.values()];
    },
    classifyExecError,
    { retryOnTimeout: true },
  );
}

// -> { number, url }, or 'gh-absent' / 'network-failure'. Never retried: a
// timed-out create may still have opened the PR. `exec` is injectable for tests.
function defaultCreatePr({ root, base, head, title, body }, exec = execFileSyncTimed) {
  try {
    const args = ['pr', 'create', '--base', base, '--head', head, '--title', title, '--body', body];
    const stdout = exec(
      'gh',
      args,
      ghOptions(args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: sharedPrimitives.GH_TIMEOUT_MS, windowsHide: true }),
    );
    const url = String(stdout).split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
    const number = Number(url.split('/').pop());
    if (!Number.isInteger(number) || number <= 0) return 'network-failure';
    return { number, url };
  } catch (e) {
    return classifyExecError(e);
  }
}

function prTitle(paths) {
  const n = paths.length;
  return `Remove ${n} residue ledger${n === 1 ? '' : 's'} from docs/plans`;
}

// saved: path -> { rows, runDir } for a ledger whose open rows were copied into a run directory.
function prBody(paths, saved = new Map()) {
  return [
    LEDGER_RESIDUE_MARKER,
    HOUSEKEEPING_MARKER,
    '',
    'These pipeline ledgers reached the integration branch through PRs merged before their run\'s teardown deleted them.',
    'Each has no live run directory and no open work record referencing it. A bullet that names a run directory had its open rows copied there before this PR; the others had none.',
    '',
    ...paths.map((p) => {
      const s = saved.get(p);
      return `- \`${p}\`${s ? ` — ${s.rows} open row(s) saved to ${s.runDir}` : ''}`;
    }),
    '',
    'Opened by the reconcile `ledger-residue` check; see `docs/reconcile-checks.md`.',
    'Closing this PR unmerged declines these paths: the check never proposes them again.',
  ].join('\n');
}

function isIdentityError(e) {
  const text = [e && e.message, e && e.stderr].filter(Boolean).map(String).join(' ');
  return IDENTITY_UNSET_RE.test(text);
}

// Builds and pushes the removal commit (parent = the integration tip) to
// refs/heads/{branch}. -> null on success, else 'committer-identity-unset' /
// 'commit-failed' / 'push-failed'.
function pushRemovalCommit({ git, tip, paths, branch }) {
  const scratchIndex = path.join(os.tmpdir(), `ledger-residue-index-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const env = { ...process.env, GIT_INDEX_FILE: scratchIndex };
  let commit;
  try {
    git(['read-tree', tip], { env });
    git(['update-index', '--force-remove', '--', ...paths], { env });
    const tree = git(['write-tree'], { env }).trim();
    commit = git(['commit-tree', tree, '-p', tip, '-m', 'Remove residue pipeline ledgers from docs/plans — reconcile ledger-residue check'], { env }).trim();
  } catch (e) {
    return isIdentityError(e) ? 'committer-identity-unset' : 'commit-failed';
  } finally {
    try {
      fs.rmSync(scratchIndex, { force: true });
    } catch {
      /* best-effort cleanup — never mask the write's own outcome */
    }
  }
  try {
    git(['push', 'origin', `${commit}:refs/heads/${branch}`]);
  } catch {
    return 'push-failed';
  }
  return null;
}

// The per-pass classification context: the run-dir listings read once, the finished verdict asked at
// most once per run directory, the open-record list loaded at most once and only when a ledger clears
// every local check, and the archived listing read only when some ledger may have rows to save.
// classify(p, text) -> { reason, records? } (reason null = removable). saveTarget(p, text) -> null, or
// { text, rows, dirs } when the ledger has rows to keep and run directories (absolute) to keep them in.
function makeClassifier({ root, listRunDirs, listArchivedRunDirs, runFinished: finishedFn, listOpenRecords }) {
  const runDirNames = listRunDirs(root);
  let archived;
  const archivedNames = () => {
    if (archived === undefined) archived = listArchivedRunDirs(root);
    return archived;
  };
  const verdicts = new Map();
  const finished = (name) => {
    if (!verdicts.has(name)) verdicts.set(name, finishedFn(root, name) === true);
    return verdicts.get(name);
  };
  let openRecords;
  const loadOpenRecords = () => {
    if (openRecords === undefined) openRecords = listOpenRecords(root);
    return openRecords;
  };
  const { blockingRows } = require('../wrap-up/ledger-delete');
  // The ledger's own runs' record numbers, live and archived (every archived name: a tracked shell's record is still
  // its run's own). Excluding a number only ever adds blocking rows, so a ledger with none even when every `#N` it
  // holds is excluded needs no archived listing.
  const excludeOf = (p, text) => {
    if (typeof text !== 'string') return [];
    const names = Array.isArray(runDirNames) ? [...runDirNames] : [];
    const everyHash = [...text.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
    if (blockingRows(text, { excludeRecords: everyHash }) > 0) {
      const all = archivedNames();
      if (Array.isArray(all)) names.push(...all);
    }
    return ownRunRecordNumbers(p, text, names);
  };
  const rowsOf = (text, excludeRecords) => (typeof text === 'string' ? blockingRows(text, { excludeRecords }) : 0);
  const pipelines = path.join(root, '.claude-tweaks', 'pipelines');
  // An archived directory counts only when it holds a run's content: every clone carries tracked
  // `archive/*/work/*-spec.md` shells for runs it never held, and rows saved into one are lost with the clone.
  // Only the names attributed to this ledger are tested, not the ~1800 directories of a long-lived checkout.
  const qualifiedArchived = (p, text) => {
    const all = archivedNames();
    if (!Array.isArray(all)) return all;
    const { isTrackedShellDir } = require('../hooks/context');
    return ownRunDirs(p, text, all).filter((n) => !isTrackedShellDir(path.join(pipelines, 'archive', n)));
  };
  return {
    classify(p, text) {
      const excludeRecords = excludeOf(p, text);
      const reason = classifyLedgerCandidate({
        path: p, text, runDirNames, loadOpenRecords, archivedRunDirNames: rowsOf(text, excludeRecords) > 0 ? qualifiedArchived(p, text) : [], runFinished: finished, excludeRecords,
      });
      return reason === 'referenced-by-open-record' ? { reason, records: referencingRecords(p, openRecords) } : { reason };
    },
    saveTarget(p, text) {
      const rows = rowsOf(text, excludeOf(p, text));
      if (rows === 0) return null;
      const archivedQualified = qualifiedArchived(p, text);
      const entries = [
        ...(Array.isArray(runDirNames) ? ownRunDirs(p, text, runDirNames).map((name) => ({ name, dir: path.join(pipelines, name) })) : []),
        ...(Array.isArray(archivedQualified) ? archivedQualified.map((name) => ({ name, dir: path.join(pipelines, 'archive', name) })) : []),
      ];
      // Own runs only (a heading citation never receives rows), newest name first; a live directory and its
      // archive twin tie, and saveOpenRows then prefers whichever holds the run's state.
      entries.sort((a, b) => {
        if (a.name === b.name) return 0;
        return a.name < b.name ? 1 : -1;
      });
      return entries.length > 0 ? { text, rows, dirs: entries.map((e) => e.dir) } : null;
    },
  };
}

// The working tree's `docs/plans/*-ledger.md` files through the same classifier, for tidy:
// -> [{ path, reason, records?, rows?, dirs? }] sorted by path, `reason: null` = removable by the
// ledger-residue rule; a removable (`null`) or `referenced-by-open-record` ledger (tidy deletes it and closes
// the records) with blocking rows also carries `rows`, `dirs` (the absolute
// save targets in preference order) and `runRoot` (the main checkout they sit under), ready for
// saveOpenRows({ root: entry.runRoot, ledgerPath: entry.path, text, dirs: entry.dirs }). The linked
// worktree is not a valid `root` there: saveOpenRows refuses it (`no-run-dir`) and the ledger stays. Blocking
// rows with no run of the ledger's own are classified `ledger-has-open-rows` before the record scan, so a
// removable or cited entry with `rows` always has `dirs` at classification time.
// Ledger files are read from `root`; run directories from the MAIN checkout (`runRoot`, resolved with
// worktree-detect's mainCheckoutRoot, or injected), because inside a linked worktree the live run
// directories are gitignored and absent. An unresolvable run root keeps every ledger
// (`run-root-unresolved`); an unreadable docs/plans is reported as one kept entry, never as no ledgers.
// Reads only; `listOpenRecords`, `listRunDirs`, `listArchivedRunDirs` and `runFinished` are injectable.
function classifyLocalLedgers({
  root, runRoot, listOpenRecords, listRunDirs, listArchivedRunDirs, runFinished: runFinishedFn,
} = {}) {
  const base = root || process.cwd();
  let names;
  try {
    names = fs.readdirSync(path.join(base, 'docs', 'plans')).filter((n) => LEDGER_PATH_RE.test(`docs/plans/${n}`)).sort();
  } catch (e) {
    return e && e.code === 'ENOENT' ? [] : [{ path: 'docs/plans', reason: 'ledger-read-failed' }];
  }
  const resolvedRoot = runRoot || require('../hooks/worktree-detect').mainCheckoutRoot(base);
  if (!resolvedRoot) return names.map((n) => ({ path: `docs/plans/${n}`, reason: 'run-root-unresolved' }));
  const classifier = makeClassifier({
    root: resolvedRoot,
    listRunDirs: listRunDirs || defaultListRunDirs,
    listArchivedRunDirs: listArchivedRunDirs || defaultListArchivedRunDirs,
    runFinished: runFinishedFn || runFinished,
    listOpenRecords: listOpenRecords || defaultListOpenRecords,
  });
  return names.map((n) => {
    const p = `docs/plans/${n}`;
    let text = null;
    try {
      text = fs.readFileSync(path.join(base, p), 'utf8');
    } catch {
      /* unreadable: classified as ledger-read-failed */
    }
    const verdict = classifier.classify(p, text);
    const target = verdict.reason === null || verdict.reason === 'referenced-by-open-record' ? classifier.saveTarget(p, text) : null;
    return { path: p, ...verdict, ...(target ? { rows: target.rows, dirs: target.dirs, runRoot: resolvedRoot } : {}) };
  });
}

function ledgerResidue({
  cwd, integration, dryRun, skipFetch, listRemovalPrs, listRunDirs, listOpenRecords, refExists, createPr, git,
  listArchivedRunDirs, runFinished: runFinishedFn,
} = {}) {
  const root = cwd || process.cwd();
  const run = git || makeDefaultGit(root);
  const listPrs = listRemovalPrs || defaultListRemovalPrs;
  const listRuns = listRunDirs || defaultListRunDirs;
  const listOpen = listOpenRecords || defaultListOpenRecords;
  const listArchived = listArchivedRunDirs || defaultListArchivedRunDirs;
  const finishedFn = runFinishedFn || runFinished;
  const checkRefExists = refExists || ((r, b) => defaultRefExists(r, b, DEFAULT_TIMEOUT_MS));
  const open = createPr || defaultCreatePr;

  if (!skipFetch) {
    try {
      run(['fetch', 'origin', integration]);
    } catch {
      return { entries: [], failure: 'fetch-failed' };
    }
  }

  let tip;
  let paths;
  try {
    tip = run(['rev-parse', '--verify', `origin/${integration}^{commit}`]).trim();
    paths = residueLedgerPaths(run(['ls-tree', '--name-only', '-z', '--end-of-options', tip, '--', 'docs/plans/']));
  } catch {
    return { entries: [], failure: 'git-failure' };
  }
  if (paths.length === 0) return { entries: [], failure: null };

  const entries = [];
  const done = () => ({ entries: entries.sort((a, b) => (a.path < b.path ? -1 : 1)), failure: null });
  const skip = (p, reason, extra = {}) => entries.push({ path: p, kind: 'ledger', action: 'skip', reason, ...extra });

  const classifier = makeClassifier({
    root, listRunDirs: listRuns, listArchivedRunDirs: listArchived, runFinished: finishedFn, listOpenRecords: listOpen,
  });
  const candidates = [];
  const saves = new Map();
  for (const p of paths) {
    let text = null;
    try {
      text = run(['cat-file', '-p', `${tip}:${p}`]);
    } catch {
      /* unreadable blob: stays null, classified as ledger-read-failed */
    }
    const { reason, records } = classifier.classify(p, text);
    if (reason === 'referenced-by-open-record') skip(p, reason, { records });
    else if (reason) skip(p, reason);
    else {
      candidates.push(p);
      const target = classifier.saveTarget(p, text);
      if (target) saves.set(p, target);
    }
  }
  if (candidates.length === 0) return done();

  const removalPrs = listPrs(root);
  // Rows are saved only in a non-dry pass, for a ledger about to be proposed: a path an open PR (or a
  // declined or merged one) already covers is not in `removable`, so it saves nothing.
  const saved = new Map();
  let proposed = candidates;
  if (!dryRun) {
    const failed = new Set();
    for (const p of partitionByRemovalPrs(candidates, removalPrs).removable) {
      const target = saves.get(p);
      if (!target) continue;
      const result = saveOpenRows({ root, ledgerPath: p, text: target.text, dirs: target.dirs });
      if (result.ok) saved.set(p, { rows: target.rows, runDir: path.basename(path.dirname(result.dest)) });
      else {
        failed.add(p);
        skip(p, 'open-rows-not-saved');
      }
    }
    proposed = candidates.filter((p) => !failed.has(p));
    if (proposed.length === 0) return done();
  }
  const { removable } = partitionByRemovalPrs(proposed, removalPrs);
  const exists = removable.length > 0 ? checkRefExists(root, removalBranchName(removable)) : null;
  const decision = decideLedgerResidue({ paths: proposed, removalPrs, refExists: exists, dryRun });
  for (const s of decision.skips) skip(s.path, s.reason, s.prNumber !== undefined ? { prNumber: s.prNumber } : {});
  const { branch } = decision;
  const skipRemovable = (reason) => decision.removable.forEach((p) => skip(p, reason, { branch }));

  if (decision.action === 'none') return done();
  if (decision.action === 'skip') {
    skipRemovable(decision.reason);
    return done();
  }

  if (decision.push) {
    const failed = pushRemovalCommit({ git: run, tip, paths: decision.removable, branch });
    if (failed) {
      skipRemovable(failed);
      return done();
    }
  }

  const created = open({
    root, base: integration, head: branch, title: prTitle(decision.removable), body: prBody(decision.removable, saved),
  });
  if (!created || typeof created !== 'object') {
    skipRemovable('pr-create-failed');
    return done();
  }
  for (const p of decision.removable) {
    entries.push({
      path: p, kind: 'ledger', action: 'pr-opened', reason: 'removal-pr-opened', branch, prNumber: created.number, prUrl: created.url,
    });
  }
  return done();
}

module.exports = {
  LEDGER_RESIDUE_MARKER,
  BRANCH_PREFIX,
  QUIET_SKIP_REASONS,
  residueLedgerPaths,
  removalBranchName,
  ledgerFeatureSlug,
  runDirNamesNumber,
  attributedRunDir,
  attributedRunDirs,
  ledgerRunDirs,
  classifyLedgerCandidate,
  classifyLocalLedgers,
  saveOpenRows,
  runFinished,
  defaultListArchivedRunDirs,
  partitionByRemovalPrs,
  decideLedgerResidue,
  referencingRecords,
  defaultListRunDirs,
  defaultListOpenRecords,
  defaultListRemovalPrs,
  defaultCreatePr,
  ledgerResidue,
};
