'use strict';

// Reader and matcher for the `testRuns` key of .claude-tweaks/verify-scope.json (#6626).
//
// readTestRuns(root, { fs }) returns exactly one tagged outcome and never throws:
//   { status: 'no-declaration' }   the verify declaration file does not exist
//   { status: 'absent' }           the declaration has no testRuns key
//   { status: 'declined' }         testRuns is false
//   { status: 'invalid', errors }  unreadable file, bad JSON, any validation error, or a bad `root`
//   { status: 'declared', commands, files, workerEnv, ignore }
// matchCommand picks the declared command whose words are the longest whole-word
// leading prefix of an already-split invocation. Env-prefix and `cd x &&` stripping
// stays the caller's job.

const { readDeclaration, resolveScopePath, DECLARATION_PATH } = require('../verify/declaration');

function splitWords(text) {
  if (typeof text !== 'string') return [];
  return text.trim().split(/\s+/).filter(Boolean);
}

function matchCommand(commands, words) {
  if (!Array.isArray(commands) || !Array.isArray(words) || words.length === 0) return null;
  let best = null;
  let bestLen = 0;
  for (const command of commands) {
    const runWords = splitWords(command && command.run);
    if (runWords.length === 0 || runWords.length > words.length || runWords.length <= bestLen) continue;
    if (runWords.every((w, i) => w === words[i])) {
      best = command;
      bestLen = runWords.length;
    }
  }
  return best;
}

function readTestRuns(root, opts) {
  try {
    const fs = opts == null ? undefined : opts.fs;
    if (typeof root !== 'string' || root.trim() === '') {
      return { status: 'invalid', errors: ['test-runs: root must be a non-empty path'] };
    }
    const r = readDeclaration(resolveScopePath(DECLARATION_PATH, root, root), fs);
    if (!r.ok) return { status: 'invalid', errors: r.errors };
    if (r.missing || !r.decl) return { status: 'no-declaration' };
    const { testRuns } = r.decl;
    if (testRuns === null || testRuns === undefined) return { status: 'absent' };
    if (testRuns === false) return { status: 'declined' };
    const { commands, files, workerEnv, ignore } = testRuns;
    return { status: 'declared', commands, files, workerEnv, ignore };
  } catch (err) {
    return { status: 'invalid', errors: [`test-runs: ${err && err.message ? err.message : String(err)}`] };
  }
}

module.exports = { readTestRuns, splitWords, matchCommand };
