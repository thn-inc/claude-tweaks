'use strict';
// The six facts the Merge station checks before it lands an item (#6386): granted to merge, CI green, no conflict with
// the default branch, no guarded file, no screen path, no serious finding open. Each is a pure function over what the
// facts step read from GitHub and the project card on the default branch, and returns { ok, detail } (the detail is one
// line, shown in the facts table; a path in it passes through files.collapse). `grant` is pure except for the
// `permissionOf(login) -> permission|null` function it is handed.
//
// check(inputs) -> [{ name, ok, detail }] (+ `unknown: true` on the conflict row when GitHub has not decided), in this order:
//   inputs = {
//     grant:    { events, labels, mergeGrantsFrom, permissionOf },   // pulls.issueEvents rows, the source of the decision; labels is kept, unused
//     ci:       { run, jobs, job, headSha },                          // pulls.runsFor row, pulls.jobsOf rows, the job's name
//     conflict: { mergeable, mergeableState },                        // from pulls.pull()
//     files,                                                          // pulls.pullFiles rows { path, patch, sha }
//     card:     { guarded, screens, sha7 },                           // glob lists from the card on the default branch; sha7: its short sha (string|null, shown in the pass texts)
//     itemDir,                                                        // the item's engine folder (findings.json)
//     allowed,                                                        // the checkpoint's { reasons, hashes } or null
//   }
const crypto = require('node:crypto');
const files = require('./files');
const paths = require('./paths');
const findings = require('./findings');
const { labelState } = require('./admin-labels');
const { isDay } = require('./shapes'); // a real calendar day, as the card's validator reads merge-grants-from
// A file name of the repository is shown in a code span (files.codeSpan: a longer fence when it holds backticks): the
// detail reaches a question on the issue, and GitHub links nothing inside a code span (`notes/#12.md`, `acme/widgets#4`).
const { codeSpan } = files;

const LABEL = 'auto:merge';
const BAD_JOB = new Set(['failure', 'cancelled', 'timed_out']);
const ANSWERED = 'allowed by your answer';

const pass = (detail) => ({ ok: true, detail });
const fail = (detail) => ({ ok: false, detail });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function grant({ events, labels, mergeGrantsFrom, permissionOf }) {
  // the admin test for labels (#6812): the counted change is the newest one by an account that holds admin rights today.
  // The issue's own labels are not read: once a non-admin took the label off, the issue no longer carries it and the
  // counted state still holds. permissionOf maps a GitHub failure to null itself; any other throw is a defect and passes. The caller
  // owns the engine exclusion: this takes no login, so its permissionOf answers 'none' for the engine's own (merge.js).
  const state = labelState(events, LABEL, permissionOf);
  const lastPut = [...state.notCounted].reverse().find((c) => c.event === 'labeled');
  if (!state.on && state.by !== null) return fail(`${LABEL} was taken off by an account with admin rights`);
  if (!state.on && !lastPut) return fail(`no ${LABEL} on the issue`);
  if (!isDay(mergeGrantsFrom)) return fail("the card's merge-grants-from could not be read");
  if (state.unreadable !== null) return fail("the labeler's permission could not be read");
  if (!state.on) {
    return fail(lastPut.type !== 'User' || lastPut.by === null ? `${LABEL} was put on by a bot or a deleted account` : `${LABEL} was put on by an account without admin rights`);
  }
  const at = new Date(typeof state.at === 'string' ? state.at : NaN); // new Date(null) is 1970, not unreadable
  if (Number.isNaN(at.getTime())) return fail(`the time ${LABEL} was put on could not be read`);
  const date = at.toISOString().slice(0, 10);
  if (date < mergeGrantsFrom) return fail(`${LABEL} was put on ${date}, before the card's merge-grants-from ${mergeGrantsFrom}`);
  const last = state.notCounted[state.notCounted.length - 1];
  const since = last && last.event === 'unlabeled' ? '; taken off since by an account without admin rights, not counted' : '';
  return pass(`${LABEL} on the issue, put on by an account with admin rights on ${date}, on or after the card's merge-grants-from${since}`);
}

// The newest of a commit's runs (pulls.runsFor rows), by id; null for none. Merge's ci step and a take-out's revert
// (take-out.js) read the same run.
const latest = (runs) => runs.reduce((a, b) => (a === null || b.id > a.id ? b : a), null);
// The setup wait for a workflow that starts on a push: Merge's and a take-out's revert say the same.
const PUSH_WAIT = 'the card\'s workflow starts on a push; the engine needs CI that starts on a pull request';

// The jobs of a run read against the job the card names: -> { state: 'pending' | 'green' | 'red', failing: job|null }.
function ciVerdict({ run, jobs, job }) {
  if (!run || run.status !== 'completed') return { state: 'pending', failing: null };
  const all = jobs || [];
  const bad = all.find((j) => BAD_JOB.has(j.conclusion));
  if (bad) return { state: 'red', failing: bad };
  const named = all.find((j) => j.name === job);
  if (!named || named.conclusion !== 'success') return { state: 'red', failing: named || null };
  return { state: 'green', failing: null };
}

function ciGreen({ run, jobs, job, headSha }) {
  if (!run) return fail('no run for this commit');
  if (run.headSha !== headSha) return fail('the run is for another commit');
  if (run.status !== 'completed') return fail('the run has not completed');
  const v = ciVerdict({ run, jobs, job });
  if (v.state === 'green') return pass(`run ${run.id}, job ${files.collapse(job, 80)}, on this commit`);
  if (v.failing && BAD_JOB.has(v.failing.conclusion)) return fail(`job ${files.collapse(v.failing.name, 80)} ${v.failing.conclusion}`);
  return fail(`job ${files.collapse(job, 80)} did not succeed`);
}

function noConflict({ mergeable, mergeableState }) {
  if (mergeable === false || mergeableState === 'dirty') return fail('GitHub reports a conflict with the default branch');
  if (mergeable === true) return pass('no conflict');
  return { ok: false, unknown: true, detail: 'GitHub has not worked out whether it conflicts' };
}

// A fingerprint of the part of the diff a card list governs: what an answer of merge was given for.
function partHash(diffFiles, globs) {
  const part = new Set(paths.matching((diffFiles || []).map((f) => f.path), globs || []));
  const rows = (diffFiles || []).filter((f) => part.has(f.path)).map((f) => `${f.path}\n${f.sha || ''}\n${f.patch === undefined || f.patch === null ? '' : f.patch}`).sort();
  return crypto.createHash('sha256').update(rows.join('\n\0\n')).digest('hex');
}

function listFact({ diffFiles, globs, allowed, reason, one, many, none }) {
  const hit = paths.matching((diffFiles || []).map((f) => f.path), globs || []);
  if (!hit.length) return pass(none);
  if (allowed && Array.isArray(allowed.reasons) && allowed.reasons.includes(reason)
    && allowed.hashes && allowed.hashes[reason] === partHash(diffFiles, globs)) return pass(ANSWERED);
  return fail(`${plural(hit.length, one, many)}: ${hit.map((p) => codeSpan(files.collapse(p, 100))).join(', ')}`);
}

const noneMatch = (diffFiles, sha7) => `${plural((diffFiles || []).length, 'file', 'files')}, none match the project card on the default branch${sha7 ? `, ${sha7}` : ''}`;

// The engine's own code and its card, guarded whatever the project card on the default branch says: a change to them is
// asked about at Merge even by a repository whose card guards nothing.
const ENGINE_GUARDED = Object.freeze(['.claude-tweaks/project-card.yml', 'plugin/bin/engine.js', 'plugin/bin/lib/engine/**', 'plugin/engine/**']);

// The card's guarded globs, then the engine's, each once. -> string[]
const guardedGlobs = (card) => [...new Set([...(card && Array.isArray(card.guarded) ? card.guarded : []), ...ENGINE_GUARDED])];

const noGuardedNone = (diffFiles, sha7) => `${noneMatch(diffFiles, sha7)}, or the engine's own guarded files`;

function noGuarded({ files: diffFiles, guarded, allowed, sha7 }) {
  return listFact({
    diffFiles, globs: guarded, allowed, reason: 'guarded-file', one: 'guarded file', many: 'guarded files',
    none: noGuardedNone(diffFiles, sha7),
  });
}

function noScreen({ files: diffFiles, screens, allowed, sha7 }) {
  return listFact({
    diffFiles, globs: screens, allowed, reason: 'screen-path', one: 'screen path', many: 'screen paths',
    none: noneMatch(diffFiles, sha7),
  });
}

// The pass or fail is findings.js's noOpenFinding (the Review part's reader); the detail says why from the same file, and a
// read that fails here is the invalid file noOpenFinding already failed.
function noOpenFindingFact({ itemDir }) {
  if (findings.noOpenFinding(itemDir)) return { ok: true, detail: 'findings file: none open' };
  let doc;
  try { doc = findings.readFindings(itemDir); } catch (err) {
    return { ok: false, detail: `the findings file is not valid: ${files.collapse(err && err.message)}` };
  }
  if (doc === null) return { ok: false, detail: "no findings file in the item's folder" };
  const open = findings.openFindings(doc).map((f) => files.collapse(f.id, 60));
  return { ok: false, detail: `${open.length === 1 ? 'finding' : 'findings'} ${open.join(', ')} ${open.length === 1 ? 'is' : 'are'} open` };
}

function check(inputs) {
  const { allowed } = inputs;
  const card = inputs.card || {};
  let g = grant(inputs.grant);
  if (!g.ok && allowed && Array.isArray(allowed.reasons) && allowed.reasons.includes('no-merge-grant')) g = pass(ANSWERED);
  const rows = [
    ['granted to merge', g],
    ['CI green', ciGreen(inputs.ci)],
    ['no conflict with main', noConflict(inputs.conflict)],
    ['no guarded file', noGuarded({ files: inputs.files, guarded: guardedGlobs(card), allowed, sha7: card.sha7 })],
    ['no screen path', noScreen({ files: inputs.files, screens: card.screens, allowed, sha7: card.sha7 })],
    ['no serious finding open', noOpenFindingFact({ itemDir: inputs.itemDir })],
  ];
  return rows.map(([name, r]) => ({ name, ...r }));
}

module.exports = { latest, PUSH_WAIT, grant, ciGreen, ciVerdict, noConflict, noGuarded, ENGINE_GUARDED, guardedGlobs, noScreen, noOpenFindingFact, partHash, check };
