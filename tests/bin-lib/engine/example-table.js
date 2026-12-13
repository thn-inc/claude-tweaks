'use strict';
// The one table of example file -> validator (AC1.1), shared by shapes.test.js and release-compat.test.js so the
// two cannot drift. Not a test file: the runner discovers only *.test.js.
const path = require('node:path');
const S = require(path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib', 'engine', 'shapes'));

const EXAMPLE_TABLE = [
  ['allowance.json', (t) => S.validateAllowance(JSON.parse(t))],
  ['checkpoint.json', (t) => S.validateCheckpoint(JSON.parse(t))],
  ['events.jsonl', (t) => {
    const errors = S.parseEventLines(t).flatMap((p) => (p.error ? [p.error] : S.validateEvent(p.event).errors));
    return { ok: errors.length === 0, errors };
  }],
  ['findings.json', (t) => S.validateFindings(JSON.parse(t))],
  ['github-identity.json', (t) => S.validateGithubIdentity(JSON.parse(t))],
  ['github-token-report.json', (t) => S.validateGithubTokenReport(JSON.parse(t))],
  ['github-token.json', (t) => S.validateGithubToken(JSON.parse(t))],
  ['handoff-card.txt', (t) => S.validateHandoffCard(t)],
  ['handoff-card-needs.txt', (t) => S.validateHandoffCard(t)],
  ['project-card.yml', (t) => S.validateProjectCard(S.parseProjectCard(t))],
  ['repositories.json', (t) => S.validateRepositories(JSON.parse(t))],
  ['weights.json', (t) => S.validateWeights(JSON.parse(t))],
];

module.exports = { EXAMPLE_TABLE };
