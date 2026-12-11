'use strict';
// The deputy's rule 1 (#6815) as pure tables and texts: what settings.js, word.js and holds.js read of the deputy without
// loading deputy.js and the engine modules it requires. deputy.js re-exports every name here.
//   RULE, ALLOWED                            the rule's number and the answer each kind of hold takes: a change to either is a new number
//   ruleText                                 the rule's paragraph
//   markerLine, markerPattern, noticeMarker  the answer's marker and its reader, and the settings notice's marker
//   draftMarkerLine, draftMarkerPattern      the draft's marker (#6956) and its reader: its own prefix, so markerPattern never reads it
//   isDraftMarker                            whether a line starts as the draft's marker: what the hold leaves out of its printed lines
// It requires question.js alone, which requires no engine module but shapes.js, so nothing here reaches deputy.js.
const question = require('./question');

const RULE = 1;

// The answer each kind of hold takes. Every other hold, and a third trip back caused by anything but a run, is not called.
const ALLOWED = Object.freeze({ 'third-trip-back': 'run-again', 'no-ci-run': 'run-again', ceiling: 'change', 'no-valid-card': 'change' });

// Storyboard screen 9's paragraph, without its "Rule 1 of the deputy: " prefix (the settings issue's renderText adds it).
const ruleText = () => 'where Test or CI failed three times or no CI run started it answers "run again"; where two tries ended at a ceiling or without a valid card it answers "change" with a note. Once per item, and only when it can quote the cause from what it was shown. Every other hold is passed on to you. It never merges, accepts, takes out or stops.';

const markerLine = (repoName, number, ask, hold) => `<!-- engine-deputy ${repoName}#${number} q${ask} ${hold} -->`;
// markerLine's reader, for one issue: a whole line -> [, ask, hold]. The repository name is matched literally.
const markerPattern = (repoName, number) => new RegExp(`^<!-- engine-deputy ${String(repoName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}#${number} q(\\d+) ([a-z-]+) -->$`);
// The draft's marker: sits directly before the question's own marker. A whole line -> [, ask, hold]; the repository name is matched literally.
const DRAFT_PREFIX = '<!-- engine-deputy-draft ';
const draftMarkerLine = (repoName, number, ask, hold) => `${DRAFT_PREFIX}${repoName}#${number} q${ask} ${hold} -->`;
const draftMarkerPattern = (repoName, number) => new RegExp(`^${DRAFT_PREFIX}${String(repoName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}#${number} q(\\d+) ([a-z-]+) -->$`);
const isDraftMarker = (line) => line.startsWith(DRAFT_PREFIX);
const noticeMarker = (handed, runs) => question.noticeMarker('deputy', handed, runs);

module.exports = { RULE, ALLOWED, ruleText, markerLine, markerPattern, draftMarkerLine, draftMarkerPattern, isDraftMarker, noticeMarker };
