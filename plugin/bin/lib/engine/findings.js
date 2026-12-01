'use strict';
// The reader behind the Merge fact "no serious finding open": it reads an item's findings.json and says whether any
// finding is still open. The Review part adds its writer to this same file.
const path = require('node:path');
const files = require('./files');
const shapes = require('./shapes');

const FINDINGS_FILE = 'findings.json';

// -> { ok, why }. Never throws: a missing, linked, unreadable or invalid file is a refusal with its reason.
function noOpenFinding(itemDir) {
  let text;
  try {
    text = files.readText(path.join(itemDir, FINDINGS_FILE));
  } catch (err) {
    return { ok: false, why: `the findings file is not valid: ${files.collapse(err && err.message)}` };
  }
  if (text === null) return { ok: false, why: "no findings file in the item's folder" };
  let doc;
  try { doc = JSON.parse(text); } catch (err) {
    return { ok: false, why: `the findings file is not valid: ${files.collapse(err.message)}` };
  }
  const check = shapes.validateFindings(doc);
  if (!check.ok) return { ok: false, why: `the findings file is not valid: ${files.collapse(check.errors[0])}` };
  const open = doc.findings.filter((f) => f.state === 'open').map((f) => files.collapse(f.id, 60));
  if (open.length) return { ok: false, why: `${open.length === 1 ? 'finding' : 'findings'} ${open.join(', ')} ${open.length === 1 ? 'is' : 'are'} open` };
  return { ok: true, why: 'findings file: none open' };
}

module.exports = { noOpenFinding, FINDINGS_FILE };
