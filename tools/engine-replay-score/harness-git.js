'use strict';
// The harness's own git: one runner in a clean environment (no GIT_*, no GitHub tokens, hooks and templates off, as
// tools/engine-measure.js does), its first-line reader and the commit identity. score-item.js and merged-tests.js both use it.
const { execFileSync } = require('child_process');

const IDENTITY = { name: 'replay', email: 'replay@localhost' };
const ID_ENV = { GIT_AUTHOR_NAME: IDENTITY.name, GIT_AUTHOR_EMAIL: IDENTITY.email, GIT_COMMITTER_NAME: IDENTITY.name, GIT_COMMITTER_EMAIL: IDENTITY.email };

// The environment every git call of the harness runs in, and the one the engine's workspace calls get.
function cleanEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && k !== 'GH_TOKEN' && k !== 'GITHUB_TOKEN'));
}

function git(args, extraEnv = {}) {
  return execFileSync('git', ['-c', 'core.hooksPath=', '-c', 'init.templateDir=', ...args], {
    env: { ...cleanEnv(), ...extraEnv }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

// The first line of what a failure says: git's own stderr when there is one, else the error's message.
function firstLine(err) {
  const stderr = err && typeof err.stderr === 'string' ? err.stderr.trim() : '';
  const text = stderr || (err && (err.message || err.code)) || String(err);
  return String(text).split('\n')[0];
}

module.exports = { IDENTITY, ID_ENV, cleanEnv, git, firstLine };
