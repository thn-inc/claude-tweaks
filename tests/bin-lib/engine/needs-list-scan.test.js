'use strict';
// Guard for #7020: the closed Needs list (walk 3b) is spelled once, in
// plugin/bin/lib/engine/shapes.js as NEEDS_WORDS; no other plugin/bin module spells a second copy.
// A copy is an array literal whose string literals include both 'network' and 'rename'.
// Recall limits: it reads source through the shared comment stripper, so a list built from
// parts, spread from another array, or held in a template with ${} is not seen, and a regex
// literal holding a quote can confuse the string skipping. It is a tripwire for new code.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stripComments, stripperVerdict, STRIPPER_VERDICT_MESSAGES } = require('../../helpers/strip-comments');
const { readText } = require('../../helpers/read-skill');
const { NEEDS_WORDS } = require('../../../plugin/bin/lib/engine/shapes');

const REPO = path.join(__dirname, '..', '..', '..');
const BIN_DIR = path.join(REPO, 'plugin', 'bin');
const SHAPES = path.join(BIN_DIR, 'lib', 'engine', 'shapes.js');

// Every array literal in code whose string literals include both 'network' and 'rename'.
function findNeedsCopies(code) {
  const out = [];
  for (let start = 0; start < code.length; start++) {
    if (code[start] !== '[') continue;
    const strings = [];
    let depth = 0;
    for (let i = start; i < code.length; i++) {
      const c = code[i];
      if (c === '\'' || c === '"' || c === '`') {
        let j = i + 1;
        while (j < code.length && code[j] !== c) j += code[j] === '\\' ? 2 : 1;
        strings.push(code.slice(i + 1, j));
        i = j;
      } else if (c === '[') depth++;
      else if (c === ']' && --depth === 0) break;
    }
    if (strings.includes('network') && strings.includes('rename')) {
      const line = code.slice(0, start).split('\n').length;
      out.push({ line, text: code.slice(start, start + 80).split('\n')[0] });
    }
  }
  return out;
}

function walk(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules') continue;
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(abs));
    else if (ent.isFile() && ent.name.endsWith('.js')) out.push(abs);
  }
  return out;
}

function copiesIn(raw) {
  const code = stripComments(raw);
  const verdict = stripperVerdict(raw, code);
  assert.equal(verdict, 'ok', STRIPPER_VERDICT_MESSAGES[verdict]);
  return findNeedsCopies(code);
}

test('NEEDS_WORDS is the eight words of walk 3b, in order, frozen', () => {
  assert.deepStrictEqual([...NEEDS_WORDS], ['github', 'sandbox', 'protected', 'network', 'tool', 'remove', 'rename', 'other']);
  assert.ok(Object.isFrozen(NEEDS_WORDS));
});

test('no module under plugin/bin other than shapes.js spells the Needs list', () => {
  const files = walk(BIN_DIR);
  assert.ok(files.length > 0, 'no .js file was walked under plugin/bin');
  const bad = [];
  for (const abs of files) {
    if (abs === SHAPES) continue;
    for (const s of copiesIn(readText(abs))) bad.push(path.relative(REPO, abs) + ':' + s.line + ' ' + s.text);
  }
  assert.deepStrictEqual(bad, []);
});

test('shapes.js holds exactly one spelling', () => {
  assert.equal(copiesIn(readText(SHAPES)).length, 1);
});

test('the scan finds a planted copy', () => {
  assert.equal(findNeedsCopies("const X = ['github', 'network', 'rename'];").length, 1);
  assert.equal(findNeedsCopies('const X = ["github", "network", "rename"];').length, 1);
  assert.equal(findNeedsCopies("const X = [\n  'github',\n  'network',\n  'rename',\n];").length, 1);
});

test('the scan ignores a comment and an array with only one of the words', () => {
  assert.deepStrictEqual(copiesIn("// ['network', 'rename']\nconst M = ['writeFile', 'rename'];"), []);
});
