'use strict';
// The give-back act's comment (#7017): the three forms the engine posts when it gives an item back to the session lane,
// the marker line that ends each, and the reader of both.
//
//   givenBackComment({ where, need, words, built, points, route, repoName, number, release, scrub })
//                                                the comment: where 'plan' | 'build'; need 'large' is the proved-large form;
//                                                a Build give-back of a `small` route item (no plan) closes on the price of another build
//                                                (the marker line, its reader and the needs' labels are given-back-marker.js's)
//   giveBack(s, cp, { where, need, words, spent, built, route })   the act: one `given-back` move, the comment, the pull request closed, the
//                                                branch deleted, the claim released, the folder removed -> { end: 'given-back', need, text }
//   removeBranch(s, cp)                          the branch deleted once, recorded as `branchRemoved` -> { ok: true, cp } | { ok: false, detail }
//   resumeGiveBack(s)                            the rerun run-item.js makes (not end.js's endFor) for a checkpoint whose ending is 'given-back'
//   spentOf(s)                                   the points of every worker block of the item since its newest `planned` event (every
//                                                step's, trips back included), weighed with weights.json; 0 when the weights are missing or invalid,
//                                                or the item has no `planned` event
//
// The act's steps, in order, each recorded and each skipped on a rerun: the move writes `ending` (with the raw worker words, which
// the comment processes itself) and the event; the comment is read back by its marker before it is posted, then `ending.commented`;
// the pull request is closed, then `ending.closed`; the branch is deleted, then `branchRemoved`; the claim's run id is kept on
// `ending.claimRunId` before the release; the waits end and the folder goes. No card, no question; `ready` and `auto:build` stay.
//
// The comment is public and permanent: worker words take Accept's text path (scrub, redact or withhold, one line, cut).

const files = require('./files');
const holds = require('./holds');
const checkpoint = require('./checkpoint');
const claim = require('./claim');
const issues = require('./issues');
const pulls = require('./pulls');
const workspace = require('./workspace');
const end = require('./end');
const deputyDay = require('./deputy-day');
const { GIVEN_BACK_NEEDS } = require('./shapes');
const { NEED_LABELS, givenBackMarker, lastLine, markerNeed } = require('./given-back-marker');

// A worker's text as the comment shows it: a line, or null when nothing of it is left to read.
function wordsOf(scrub, text) {
  if (typeof text !== 'string') return null;
  const words = holds.publicWords(scrub, text);
  return words === null ? null : holds.quiet(files.collapse(words, 200));
}

function givenBackComment({ where, need, words, built, points, route, repoName, number, release, scrub = (t) => t }) {
  if (!GIVEN_BACK_NEEDS.includes(need)) throw new Error(`not a give-back need: ${need}`);
  const large = need === 'large';
  if (!large && where !== 'plan' && where !== 'build') throw new Error(`not a station to give back at: ${where}`);
  const shown = (text) => { const w = wordsOf(scrub, text); return w === null ? `(${holds.NO_READING})` : w; };
  const spent = points.toFixed(2);
  const nothingBuilt = built === null || built === undefined;
  const builtLine = nothingBuilt ? 'Nothing was built.' : `Built, in the builder's words: ${shown(built)}.`;
  // a small item has no plan, so its builder's give-back costs another build only; an ending without a route keeps the planned form
  let lastSentence = 'Otherwise a builder gives\n  it back again, for the price of another plan and build.';
  if (where === 'plan') lastSentence = 'Otherwise the planner gives\n  it back again, for the price of another plan.';
  else if (!large && route === 'small') lastSentence = 'Otherwise a builder gives\n  it back again, for the price of another build.';
  let head;
  if (large && where === 'plan') {
    head = [ // the plan itself is too large: nothing was built, and the cause is the plan check's own words
      `The engine gives this item back: ${shown(words)}.`,
      '  Nothing was built.',
      `  Spent ${spent} points. The engine has released its claim.`,
    ];
  } else if (large) {
    // the cause in the give-back's own words; an ending written before they were kept (null) reads as the old sentence
    const cause = typeof words === 'string'
      ? `The engine gives this item back: ${shown(words)}.`
      : 'The engine gives this item back: a build visit ended at the ceiling and the planner has no split left.';
    head = [
      cause,
      nothingBuilt ? '  Nothing was built.' : `  Built, in the builder's words and not checked: ${shown(built)}`,
      `  Spent ${spent} points. The engine has released its claim.`,
    ];
  } else {
    const plan = where === 'plan';
    head = [
      `The engine gives this item back at ${plan ? 'Plan' : 'Build'}: the work needs something no engine worker may do.`,
      `  Needs, in the ${plan ? "planner's" : "builder's"} words and not checked: ${NEED_LABELS[need]}, ${shown(words)}`,
      plan
        ? `  Spent ${spent} points. Nothing was built. The engine has released its claim.`
        : `  Spent ${spent} points. ${builtLine} The engine has released its claim.`,
    ];
  }
  return [
    ...head,
    `  The item keeps \`ready\` and its grant. The session lane's queue takes it at its next pull, from plugin ${release} on.`,
    `  The engine starts no session. A pull is yours to start, or your routine's; \`/claude-tweaks:dispatch #${number}\``,
    '  builds this item at once.',
    '  The engine does not take it again while this comment stands. Deleting the comment helps only before a session',
    `  claims the item, and only if you have edited the issue so that the need is gone. ${lastSentence}`,
    givenBackMarker(repoName, number, need),
  ].join('\n');
}

function lineOfResult(where, need) {
  if (need !== 'large') return `given back at ${where === 'plan' ? 'Plan' : 'Build'}: needs ${NEED_LABELS[need]}`;
  return where === 'plan' ? 'given back at Plan: large' : 'given back at Build: proved large';
}

// The comment is posted once: found by its marker among the engine's own comments before it is posted. -> { ok } | { ok: false, detail }
function postOnce(s, ending) {
  const repoName = s.slug.split('/')[1];
  const isMine = pulls.engineMatcher(s.github, s.slug);
  let posted;
  try {
    posted = pulls.comments(s.github, s.slug, s.number)
      .some((c) => isMine(c.login) && markerNeed(lastLine(c.body), repoName, s.number) === ending.need);
  } catch (err) {
    if (err && err.name === 'NoCredentialError') throw err;
    return { ok: false, detail: `the comments could not be read: ${files.oneLine(err && err.message)}` };
  }
  if (posted) return { ok: true };
  return pulls.postComment(s.github, s.slug, s.number, givenBackComment({
    where: ending.where, need: ending.need, words: ending.words, built: ending.built, points: ending.points, route: ending.route,
    repoName, number: s.number, release: files.engineVersion(), scrub: s.scrub,
  }));
}

function removeBranch(s, cp) {
  if (cp.branchRemoved === true || typeof cp.branch !== 'string' || cp.branch === '') return { ok: true, cp };
  const gone = pulls.deleteBranch(s.github, s.slug, cp.branch);
  if (!gone.ok) return { ok: false, detail: gone.detail };
  return { ok: true, cp: checkpoint.writeCheckpoint(s.itemDir, { ...cp, branchRemoved: true }, s.ctx.now) };
}

function giveBack(s, cp, { where, need, words, spent, built, route }) {
  const now = s.ctx.now;
  if (cp.ending && cp.ending.reason !== 'given-back') throw new Error(`an item ending as ${cp.ending.reason} is not given back`);
  // an ending already begun is finished whatever the setting line says now: resumeGiveBack finishes a half-ended item after the line was turned off
  if (!cp.ending && (checkpoint.readAdmit(s.itemDir) || {}).wider !== true) throw new Error('a given-back comment is written only where the setting line is on');
  if (!cp.ending) {
    const owed = checkpoint.draftOwed(cp, 'given-back'); // a sent draft's outcome: written once, on the given-back event
    cp = checkpoint.move({
      dir: s.dir, itemDir: s.itemDir, checkpoint: cp, now, account: s.account,
      patch: {
        ...owed.patch,
        ending: { reason: 'given-back', commented: false, where, need, words: words === undefined ? null : words, built: built === undefined ? null : built, points: spent, ...(typeof route === 'string' ? { route } : {}) },
        ...(cp.question ? { question: null } : {}), ...(cp.held ? { held: null } : {}), worker: null, engine: null,
      },
      event: { kind: 'given-back', repo: s.slug, item: s.number, where, need, points: spent, ...owed.event },
    }).checkpoint;
  }
  const text = lineOfResult(cp.ending.where, cp.ending.need);
  const result = { end: 'given-back', need: cp.ending.need, text };
  const stays = (line) => { s.say(s.sayScrub(line)); s.say(text); return { ...result, done: false }; };
  if (!cp.ending.commented) {
    const posted = postOnce(s, cp.ending);
    if (!posted.ok) return stays(`the given-back comment could not be posted (${files.collapse(posted.detail, 200)}); the next run tries again`);
    cp = checkpoint.writeCheckpoint(s.itemDir, { ...cp, ending: { ...cp.ending, commented: true } }, now);
  }
  if (Number.isInteger(cp.pr) && cp.ending.closed !== true) {
    const closed = issues.closePull(s.github, s.slug, cp.pr);
    if (!closed.ok) return stays(`${files.collapse(closed.detail, 200)}; the next run closes it again`);
    cp = checkpoint.writeCheckpoint(s.itemDir, { ...cp, ending: { ...cp.ending, closed: true } }, now);
  }
  const removed = removeBranch(s, cp);
  if (!removed.ok) return stays(`${files.collapse(removed.detail, 200)}; the next run deletes it again`);
  cp = removed.cp;
  const who = { github: s.github, slug: s.slug, number: s.number, now, host: s.machine, machine: s.machineId };
  if (typeof cp.ending.claimRunId !== 'string') { // kept before the release: once the claim is released it can no longer be read back
    let runId = null;
    try { runId = end.ownRunId(who); } catch (err) {
      if (err && err.name === 'NoCredentialError') throw err;
      return stays(`${files.collapse(files.oneLine(err && err.message), 300)}; the next run releases the claim`);
    }
    if (runId) cp = checkpoint.writeCheckpoint(s.itemDir, { ...cp, ending: { ...cp.ending, claimRunId: runId } }, now);
  }
  if (!end.release({ ...who, reason: 'given-back', runId: cp.ending.claimRunId, print: s.say })) return stays('the claim is still held; the next run releases it');
  end.endWaits({ dir: s.dir, slug: s.slug, number: s.number, now, account: s.account });
  try { workspace.remove(s.itemDir); } catch (err) {
    return stays(`the item's folder could not be removed (${files.collapse(files.oneLine(err && err.message), 200)}); the next run finishes the end`);
  }
  s.say(text);
  return result;
}

function resumeGiveBack(s) {
  const cp = checkpoint.readCheckpoint(s.itemDir);
  if (!cp || !cp.ending || cp.ending.reason !== 'given-back') throw new Error('no given-back ending to resume');
  const e = cp.ending;
  return giveBack(s, cp, { where: e.where, need: e.need, words: e.words, built: e.built, spent: e.points, route: e.route });
}

// The engine's whole spend on the item (#7018): what the report's guard counts for an item given back.
function spentOf(s) {
  const weights = deputyDay.readWeights(s.dir);
  if (!weights.ok) return 0;
  const mine = deputyDay.readEvents(s.dir).filter((e) => e && typeof e === 'object' && e.repo === s.slug && e.item === s.number);
  const from = mine.map((e) => e.kind).lastIndexOf('planned');
  if (from < 0) return 0; // no planned event: nothing is "since" it
  return mine.slice(from).reduce((sum, e) => sum + (e.worker ? deputyDay.blockPoints(e.worker, weights.ok) : 0), 0);
}

module.exports = { givenBackComment, giveBack, removeBranch, resumeGiveBack, spentOf };
