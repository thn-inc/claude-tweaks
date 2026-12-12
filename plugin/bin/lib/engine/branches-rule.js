'use strict';
// The rule of "Branches up to date" (#6957) as pure tables and texts: what settings.js and word.js read of it without loading
// the modules that carry the rule out.
//   RULE                the rule's name, its number and its paragraph: a change to what the rule does is a new number
//   noticeMarker        the settings notice's marker
//   noticeText          the notice on the settings issue when the maintainer handed over a rule number this engine does not run
// It requires question.js alone, as deputy-rule.js does.
const question = require('./question');

const RULE = Object.freeze({
  name: 'branches-up-to-date',
  number: 1,
  text: 'before a worker\'s visit, the engine brings the item\'s branch up to date with main when it is behind and does not conflict. It adds no visit. A branch that conflicts is left as it is, and its next question says so.',
});

const noticeMarker = (handed, runs) => question.noticeMarker('branches-up-to-date', handed, runs);

function noticeText({ repoName, handed, runs }) {
  return [
    `"Branches up to date" is off in ${repoName}: you handed over rule ${handed}; this engine runs rule ${runs}.`,
    `Rule ${runs}: ${RULE.text}`,
    `To switch it on: /set branches-up-to-date on rule ${runs}`,
    noticeMarker(handed, runs),
  ].join('\n');
}

module.exports = { RULE, noticeMarker, noticeText };
