'use strict';
// The medium route's Review read of a change, shared by the engine (run-item.js's mediumRead) and the replay harness
// (tools/engine-replay-score/score-item.js), so both read, size and cut a change by the same code (#7024). The pieces of a
// change, one a file; and the read sized in tokens beside what it is sent besides it, whole when it fits, else whole files.
const fs = require('node:fs');
const path = require('node:path');
const workspace = require('./workspace');
const shapes = require('./shapes');
const { readStep, reviewInput, REVIEW_MATERIAL_OVER } = require('./review');
const { sizeReviewRead, splitDiff, cutPieces } = require('./review-size');

// A failure of the sizing that is not a material over its limit; the engine says it is a fault of the setup at review · read.
class SizingError extends Error {
  constructor(cause) {
    super(cause && cause.message ? cause.message : String(cause));
    this.name = 'SizingError';
    this.cause = cause;
  }
}

// The pieces of the change `base`..`commit`, one a file, in the diff's order. A diff git cannot hand back in one piece is read
// file by file (changedFiles, then fileDiff each); from the first file whose own diff is too large for git's buffer, every file
// is `over`: it never fits. `paths` (a fix read's files) limits the change to those files, read file by file in path order; a
// path whose diff is empty is left out of the pieces and of `files`. An empty `paths` is read as null, the whole change: a list
// of no file would send an empty diff.
// `where` is { exec?, github, workDir }. -> { pieces: [{ path, text }], over: [path], files }
function changePieces(where, { base, commit, paths: given = null }) {
  const paths = given !== null && given.length === 0 ? null : given;
  if (paths === null) {
    try {
      const pieces = splitDiff(workspace.diffText({ ...where, base, commit }));
      return { pieces, over: [], files: pieces.length };
    } catch (err) {
      if (!(err && err.code === 'too-large')) throw err;
    }
  }
  const files = paths === null ? workspace.changedFiles({ ...where, base, tree: commit }) : [...paths].sort();
  const pieces = [];
  let unchanged = 0;
  for (const [i, file] of files.entries()) {
    let text;
    try { text = workspace.fileDiff({ ...where, base, commit, path: file }); } catch (err) {
      if (!(err && err.code === 'too-large')) throw err;
      return { pieces, over: files.slice(i), files: files.length - unchanged };
    }
    // a path the range does not change (a fix's file a later commit of the range changed back) is no piece and no file
    if (text === '') unchanged += 1;
    else pieces.push({ path: file, text });
  }
  return { pieces, over: [], files: files.length - unchanged };
}

// plan.json's text as the planner's check measured it (JSON.stringify of the plan, compact; plan.js parsePlan): plan.json is
// written pretty-printed, so its bytes on disk can be over limits.medium.plan for a plan the planner was allowed to write, and a
// read refused on that would repeat at every run. Text that is not JSON is sent as it is.
function compactPlan(text) {
  try { return JSON.stringify(JSON.parse(text)); } catch { return text; }
}

// The read of `change` (changePieces' result) sized beside the brief filled, the card's slot (`slot`, the card or the
// "#{n} {title}" line), plan.json's text `plan`, the finding material and a continued try's `earlierTry`, as reviewInput sizes
// them with an empty diff, so the sizing counts what is sent. Whole when it fits; else whole files in order while they fit,
// the rest `left`. A material kind reviewInput refuses as over its limit (a plan over limits.medium.plan) is not sized: the
// read goes on whole and runReview refuses it. Any other failure of that sizing (whatever was thrown) is a SizingError.
// -> { material, left, files } | { none: true, left, files } (no room for the first file)
function sizeRead({ proc, plan, slot, change, finding, earlierTry }) {
  const step = readStep(proc);
  const fixedMaterial = { plan: compactPlan(plan), ...(finding === undefined ? {} : { finding }), ...(earlierTry === undefined ? {} : { 'earlier-try': earlierTry }) };
  const { pieces, over, files } = change;
  let sizes = null;
  try {
    const brief = fs.readFileSync(path.join(shapes.BRIEFS_DIR, `${step.brief}.md`), 'utf8');
    ({ sizes } = reviewInput({ proc, brief, card: slot, material: { diff: '', ...fixedMaterial }, route: 'medium' }));
  } catch (err) {
    if (!(err && err.code === REVIEW_MATERIAL_OVER)) throw new SizingError(err);
  }
  const all = pieces.map((p) => p.text).join('');
  if (sizes === null) return { material: { diff: all, ...fixedMaterial }, left: over, files };
  const fixed = [{ kind: 'brief', chars: sizes.brief }, { kind: 'card', chars: sizes.card }, ...['plan', 'finding', 'earlier-try'].map((kind) => ({ kind, chars: sizes.material[kind] || 0 }))];
  const sized = sizeReviewRead({ proc, diff: all.length, fixed });
  const cut = over.length === 0 && sized.verdict === 'whole' ? { kept: all, left: [] } : cutPieces(pieces, sized.room);
  const left = [...cut.left, ...over];
  if (cut.kept === '' && left.length > 0) return { none: true, left, files };
  return { material: { diff: cut.kept, ...fixedMaterial }, left, files };
}

module.exports = { changePieces, sizeRead, SizingError };
