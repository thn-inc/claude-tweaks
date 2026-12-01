'use strict';
// The answer words a held item's question takes, and what one comment means (#6386).
// A comment is an answer word, an unusable answer, or nothing; whose word counts is the
// commenter's repository permission, read through pulls.permissionOf (never a direct call).
const { permissionOf } = require('./pulls');
const { loadProcess } = require('./shapes');

const freezeAll = (table) => {
  for (const row of Object.values(table)) Object.freeze(row);
  return Object.freeze(table);
};

// One table; every reader below looks words up here. A word's usage ends in `<note>` when it takes a note.
const WORDS = freezeAll({
  merge: {
    usage: '/answer merge',
    withPr: 'merge it. If main has moved since CI ran, the branch is brought up to date and CI runs once more first.',
  },
  change: {
    usage: '/answer change <note>',
    withPr: 'close the pull request; back to Build with your note, then Test, Review and Merge again',
    withoutPr: 'back to Build with your note, then Test, Review and Merge again',
  },
  stop: {
    usage: '/answer stop',
    withPr: 'close the pull request and remove `ready`: the item returns to Shape. The branch is kept.',
    withoutPr: 'remove `ready`: the item returns to Shape. The branch is kept.',
  },
});

const implement = loadProcess().stations.build.find((s) => s.step === 'implement');
const NOTE_MAX = implement.material.note;

const takesNote = (word) => WORDS[word].usage.includes('<note>');
const isWord = (word) => Object.prototype.hasOwnProperty.call(WORDS, word);

function parseAnswer(body, offers) {
  const lines = String(body ?? '').split(/\r?\n/);
  const first = lines[0].replace(/^\s+/, ''); // \s includes U+FEFF: a BOM is not text the maintainer typed
  const m = /^\/answer(?:\s+(.*))?$/.exec(first);
  if (!m) return { kind: 'none' };
  const rest = (m[1] ?? '').trim();
  const word = rest.split(/\s+/)[0];
  if (!word) return { kind: 'unusable', why: '/answer needs a word' };
  if (!isWord(word)) return { kind: 'unusable', why: `${word} is not an answer word` };
  if (!offers.includes(word)) return { kind: 'unusable', why: `this question does not take ${word}` };
  const afterWord = rest.slice(word.length);
  if (!takesNote(word)) {
    if (afterWord.trim() !== '') { // later lines are discussion, not part of the answer
      return { kind: 'unusable', why: `\`${word}\` takes no note` };
    }
    return { kind: 'answer', word, note: '' };
  }
  const note = [afterWord, ...lines.slice(1)].join('\n').trim();
  if (note === '') return { kind: 'unusable', why: `${word} needs a note` };
  if (note.length > NOTE_MAX) {
    return { kind: 'unusable', why: `the note is ${note.length} characters; the limit is ${NOTE_MAX}` };
  }
  return { kind: 'answer', word, note };
}

function takesLine(offers, { pr } = {}) { // eslint-disable-line no-unused-vars
  const usages = Object.keys(WORDS).filter((w) => offers.includes(w)).map((w) => WORDS[w].usage);
  return `This question takes: ${usages.join(', ')}.`;
}

function whoseWord(github, slug, who) { // who is null for a deleted account
  if (!who || who.type !== 'User' || !who.login) return 'not-admin';
  const permission = permissionOf(github, slug, who.login);
  if (permission === 'admin') return 'admin';
  return permission === null ? 'unreadable' : 'not-admin';
}

module.exports = { WORDS, NOTE_MAX, parseAnswer, takesLine, whoseWord };
