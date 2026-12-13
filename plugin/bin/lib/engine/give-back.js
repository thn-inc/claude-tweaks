'use strict';
// The give-back act's comment (#7017): the three forms the engine posts when it gives an item back to the session lane,
// the marker line that ends each, and the reader of both.
//
//   GIVE_BACK_NEEDS, NEED_LABELS                 the closed list of needs (NEEDS_WORDS without 'other', plus 'large') and their labels
//   givenBackMarker(repoName, number, need)      the marker line
//   givenBackComment({ where, need, words, built, points, repoName, number, release, scrub })
//                                                the comment: where 'plan' | 'build'; need 'large' is the proved-large form
//   markerNeed(line, repoName, number)           the need when the line is exactly this issue's marker, else null
//   readGivenBack(body)                          { station, need, words, points } read from a comment, or null
//   giveBack(s, cp, { where, need, words, spent, built })   the act: one `given-back` move, the comment, the pull request closed, the
//                                                branch deleted, the claim released, the folder removed -> { end: 'given-back', need, text }
//   removeBranch(s, cp)                          the branch deleted once, recorded as `branchRemoved` -> { ok: true, cp } | { ok: false, detail }
//   resumeGiveBack(s)                            the rerun end.js's endFor makes for a checkpoint whose ending is 'given-back'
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
const { GIVEN_BACK_NEEDS } = require('./shapes');
const { redactOrWithhold } = require('../walkthrough/redact');

const GIVE_BACK_NEEDS = GIVEN_BACK_NEEDS;
const NEED_LABELS = Object.freeze({
  github: 'an edit on GitHub',
  sandbox: 'what the test sandbox refuses',
  protected: 'a path no worker may write',
  network: 'the network',
  tool: 'a tool that is not there',
  remove: 'a file removed',
  rename: 'a file renamed',
});

const givenBackMarker = (repoName, number, need) => `<!-- engine-given-back ${repoName}#${number} ${need} -->`;

// A worker's text as the comment shows it: a line, or null when nothing of it is left to read.
function wordsOf(scrub, text) {
  if (typeof text !== 'string') return null;
  const words = holds.modelWords(redactOrWithhold(scrub(text)).text);
  return words === null ? null : holds.quiet(files.collapse(words, 200));
}

function givenBackComment({ where, need, words, built, points, repoName, number, release, scrub = (t) => t }) {
  if (!GIVE_BACK_NEEDS.includes(need)) throw new Error(`not a give-back need: ${need}`);
  const large = need === 'large';
  if (!large && where !== 'plan' && where !== 'build') throw new Error(`not a station to give back at: ${where}`);
  const shown = (text) => { const w = wordsOf(scrub, text); return w === null ? `(${holds.NO_READING})` : w; };
  const spent = points.toFixed(2);
  const nothingBuilt = built === null || built === undefined;
  const builtLine = nothingBuilt ? 'Nothing was built.' : `Built, in the builder's words: ${shown(built)}.`;
  const lastSentence = where === 'plan' && !large
    ? 'Otherwise the planner gives\n  it back again, for the price of another plan.'
    : 'Otherwise a builder gives\n  it back again, for the price of another plan and build.';
  let head;
  if (large) {
    head = [
      'The engine gives this item back: a build visit ended at the ceiling and the planner has no split left.',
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

// The last non-empty line of a comment body, trimmed.
const lastLine = (body) => String(body).split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '').pop();

// The marker line, as a whole line: repository name, issue number, need word.
const MARKER_RE = /^<!-- engine-given-back (\S+)#(\d+) (\S+) -->$/;

function markerNeed(line, repoName, number) {
  if (typeof line !== 'string') return null;
  const t = line.trim();
  const m = MARKER_RE.exec(t);
  if (!m || m[1] !== repoName || m[2] !== String(number)) return null;
  return GIVE_BACK_NEEDS.includes(m[3]) ? m[3] : null;
}

function readGivenBack(body) {
  if (typeof body !== 'string') return null;
  const lines = body.split(/\r?\n/).map((l) => l.trimEnd());
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  const marker = MARKER_RE.exec((lines[lines.length - 1] || '').trim());
  if (!marker || !GIVE_BACK_NEEDS.includes(marker[3])) return null;
  const need = marker[3];
  const first = /^The engine gives this item back(?: at (Plan|Build))?: /.exec(lines[0] || '');
  if (!first) return null;
  const large = need === 'large';
  if (large !== (first[1] === undefined)) return null;
  const spent = lines.map((l) => /^ {2}Spent (\d+\.\d+) points\./.exec(l)).find(Boolean);
  if (!spent) return null;
  if (large) return { station: 'Build', need, words: null, points: spent[1] };
  const prefix = `not checked: ${NEED_LABELS[need]}, `;
  const needs = lines.find((l) => /^ {2}Needs, in the (?:planner's|builder's) words and not checked: /.test(l));
  if (!needs || !needs.includes(prefix)) return null;
  return { station: first[1], need, words: needs.slice(needs.indexOf(prefix) + prefix.length), points: spent[1] };
}

const lineOfResult = (where, need) => (need === 'large' ? 'given back at Build: proved large'
  : `given back at ${where === 'plan' ? 'Plan' : 'Build'}: needs ${NEED_LABELS[need]}`);

// The comment is posted once: found by its marker among the engine's own comments before it is posted. -> { ok } | { ok: false, detail }
function postOnce(s, ending) {
  const repoName = s.slug.split('/')[1];
  const isMine = pulls.engineMatcher(s.github, s.slug);
  const posted = pulls.comments(s.github, s.slug, s.number)
    .some((c) => isMine(c.login) && markerNeed(lastLine(c.body), repoName, s.number) === ending.need);
  if (posted) return { ok: true };
  return pulls.postComment(s.github, s.slug, s.number, givenBackComment({
    where: ending.where, need: ending.need, words: ending.words, built: ending.built, points: ending.points,
    repoName, number: s.number, release: files.engineVersion(), scrub: s.scrub,
  }));
}

function removeBranch(s, cp) {
  if (cp.branchRemoved === true || typeof cp.branch !== 'string' || cp.branch === '') return { ok: true, cp };
  const gone = pulls.deleteBranch(s.github, s.slug, cp.branch);
  if (!gone.ok) return { ok: false, detail: gone.detail };
  return { ok: true, cp: checkpoint.writeCheckpoint(s.itemDir, { ...cp, branchRemoved: true }, s.ctx.now) };
}

function giveBack(s, cp, { where, need, words, spent, built }) {
  const now = s.ctx.now;
  if (cp.ending && cp.ending.reason !== 'given-back') throw new Error(`an item ending as ${cp.ending.reason} is not given back`);
  if (!cp.ending && (checkpoint.readAdmit(s.itemDir) || {}).wider !== true) throw new Error('a given-back comment is written only where the setting line is on');
  if (!cp.ending) {
    const owed = checkpoint.draftOwed(cp, 'given-back'); // a sent draft's outcome: written once, on the given-back event
    cp = checkpoint.move({
      dir: s.dir, itemDir: s.itemDir, checkpoint: cp, now, account: s.account,
      patch: {
        ...owed.patch,
        ending: { reason: 'given-back', commented: false, where, need, words: words === undefined ? null : words, built: built === undefined ? null : built, points: spent },
        ...(cp.question ? { question: null } : {}), ...(cp.held ? { held: null } : {}), worker: null, engine: null,
      },
      event: { kind: 'given-back', repo: s.slug, item: s.number, where, need, points: spent, ...owed.event },
    }).checkpoint;
  }
  const text = lineOfResult(cp.ending.where, cp.ending.need);
  const result = { end: 'given-back', need: cp.ending.need, text };
  const stays = (line) => { s.say(line); s.say(text); return { ...result, done: false }; };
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
  if (typeof cp.ending.claimRunId !== 'string') {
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
  return giveBack(s, cp, { where: e.where, need: e.need, words: e.words, built: e.built, spent: e.points });
}

module.exports = { GIVE_BACK_NEEDS, NEED_LABELS, givenBackMarker, givenBackComment, markerNeed, lastLine, readGivenBack, giveBack, removeBranch, resumeGiveBack };
