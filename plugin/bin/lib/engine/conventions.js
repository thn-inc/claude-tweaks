'use strict';
// The check on the short convention documents a worker is handed (#6389). A bare headless worker does not load
// this repository's long convention documents, so the project card's `conventions` map paths to short versions
// written for workers. Each short document's first line names its long source and the SHA-256 of that source,
// so a change to the long document shows up as a stale short one; and the documents one item can be handed
// together must stay within the process data's `convention` material limit. A test runs this check, and
// `engine status` reads its size rule (`normalise`, `conventionLimit`) over each card's documents on main.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { loadProcess, routeWorkerSteps } = require('./shapes.js');

const SOURCE_LINE = /^Source: (\S+) sha256 ([0-9a-f]{64})$/;

// A Windows checkout carries CRLF; the hash and the character count are taken on the LF text.
const normalise = (text) => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

const sourceHash = (text) => createHash('sha256').update(normalise(text), 'utf8').digest('hex');

function conventionLimit(proc = loadProcess()) {
  let limit = 0;
  for (const step of routeWorkerSteps(proc, 'small').values()) {
    const n = step.material && step.material.convention;
    if (Number.isInteger(n) && n > limit) limit = n;
  }
  return limit;
}

// { text } for a readable file, { text: null } for an absent one (or a directory), { text: null, code } for any other
// failure (EACCES, say), which the caller records as an error rather than throwing out of the check.
const readIfFile = (file) => {
  try {
    return { text: fs.readFileSync(file, 'utf8') };
  } catch (err) {
    const code = err && err.code;
    if (code === 'ENOENT' || code === 'EISDIR' || code === 'ENOTDIR') return { text: null };
    return { text: null, code: code || 'EUNKNOWN' };
  }
};

// One item can touch paths under every mapping, so the largest set of documents one item can be handed is every
// distinct `read` document: their summed characters are what the limit is checked against.
function checkConventions({ root, card, limit = conventionLimit() }) {
  const errors = [];
  const documents = [];
  const reads = [...new Set((card.conventions || []).map((c) => c.read))];
  for (const read of reads) {
    const { text, code } = readIfFile(path.join(root, read));
    if (text === null) {
      errors.push(code
        ? `${read} is named by the project card's conventions but could not be read (${code})`
        : `${read} is named by the project card's conventions but does not exist`);
      continue;
    }
    const body = normalise(text);
    const doc = { read, chars: body.length, source: null, hash: null, stale: false };
    documents.push(doc);
    const m = SOURCE_LINE.exec(body.split('\n')[0]);
    if (!m) {
      errors.push(`${read} has no Source line: its first line must be "Source: {long document path} sha256 {hex}"`);
      continue;
    }
    [, doc.source, doc.hash] = m;
    const { text: sourceText, code: sourceCode } = readIfFile(path.join(root, doc.source));
    if (sourceText === null) {
      errors.push(sourceCode
        ? `${read} names ${doc.source} as its source, which could not be read (${sourceCode})`
        : `${read} names ${doc.source} as its source, which does not exist`);
      continue;
    }
    const current = sourceHash(sourceText);
    if (current !== doc.hash) {
      doc.stale = true;
      errors.push(`${read} was written from ${doc.source}, which has changed since: read ${doc.source} again, `
        + `update ${read}, then set its Source line's hash to ${current}`);
    }
  }
  const total = documents.reduce((sum, d) => sum + d.chars, 0);
  if (total > limit) {
    const list = documents.map((d) => `${d.read} (${d.chars})`).join(', ');
    errors.push(`the convention documents one item can be handed total ${total} characters, over the limit of ${limit}: ${list}`);
  }
  return { ok: errors.length === 0, total, limit, documents, errors };
}

module.exports = { SOURCE_LINE, normalise, sourceHash, conventionLimit, checkConventions };
