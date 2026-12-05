'use strict';
// The forms of a macOS-only test (#6643), shared by the refusing scan in
// tests/macos-only-tests-conformance.test.js. A test is macOS-only when the platform not being
// `darwin` skips it: a `skip` option (inline, or through a constant such as `DARWIN`), a
// `t.skip(...)` call or an early `return` at the top of the body under that condition, or a
// `describe`/`suite`-level `skip`. A skip value is the platform not being darwin or a ternary on darwin
// whose darwin arm is falsy; the options object may hold one level of nested braces before `skip`. A test that branches on the platform and still asserts on every platform
// is not one. Each matcher reads comment-stripped text (comments blanked, literals kept, so line
// numbers match the file) and returns the 1-based lines where its form starts.
//
// Recall limits: the platform read through another name (`const p = process.platform`), a condition
// split across lines, an early return that is not the first statement of the body, and a skip
// option built by a call. The real-tree scan also reads only files that mention `darwin`, so a form
// whose file never mentions darwin (a constant imported from another file) is not scanned. Keep this file out of the scan's own reach: no form may sit in a string
// in an ordinary test file, so a fixture is a `.txt` under tests/fixtures/macos-only-forms/.
const { stripComments } = require('../../plugin/bin/lib/strip-comments');

// The platform not being darwin: `!== 'darwin'`, `!= 'darwin'`, either operand order, or a negated `=== 'darwin'`.
const Q = '[\'"]darwin[\'"]';
const PLATFORM = 'process\\.platform';
const NOT_DARWIN = `(?:${PLATFORM}\\s*!==?\\s*${Q}|${Q}\\s*!==?\\s*${PLATFORM}|!\\s*\\(\\s*${PLATFORM}\\s*===?\\s*${Q}\\s*\\))`;
const TITLE = '(?:\'[^\'\\n]*\'|"[^"\\n]*"|`[^`]*`)';

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function lines(text, re, group = 0) {
  const out = [];
  for (const m of text.matchAll(re)) out.push(lineOf(text, m.index + (group ? m[0].indexOf(m[group]) : 0)));
  return out;
}

// A skip option's value: the platform not being darwin (unless a ternary on it makes the non-darwin arm falsy,
// which skips on macOS), or a ternary on darwin whose darwin arm is falsy (`false`, `0`, `null`, `undefined`, `''`, `""`).
const FALSY = '(?:false|0|null|undefined|\'\'|"")';
const SKIP_COND = `(?:${NOT_DARWIN}(?!\\s*\\?\\s*${FALSY}\\s*:)|${PLATFORM}\\s*===?\\s*${Q}\\s*\\?\\s*${FALSY}\\s*:)`;
// An options object up to its `skip`: any text, one level of nested braces allowed (`{ env: { a: 1 }, skip: ... }`).
const OPTS = '\\{(?:[^{}]|\\{[^{}]*\\})*?';
const INLINE_SKIP = new RegExp(`\\b(?:test|it)\\s*\\(\\s*${TITLE}\\s*,\\s*${OPTS}\\bskip\\s*:\\s*${SKIP_COND}`, 'g');
const DESCRIBE_SKIP = new RegExp(`\\b(?:describe|suite)\\s*\\(\\s*${TITLE}\\s*,\\s*${OPTS}\\bskip\\s*:\\s*${SKIP_COND}`, 'g');
const CONSTANT_DECL = new RegExp(`\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*${OPTS}\\bskip\\s*:\\s*${SKIP_COND}`, 'g');
const T_SKIP = new RegExp(`\\bif\\s*\\(\\s*${NOT_DARWIN}[^)]*\\)\\s*\\{?\\s*[A-Za-z_$][\\w$]*\\.skip\\s*\\(`, 'g');
const TOP = '(?:=>\\s*\\{|\\bfunction\\s*[\\w$]*\\s*\\([^)]*\\)\\s*\\{)';
const EARLY_RETURN = new RegExp(`${TOP}\\s*(if\\s*\\(\\s*${NOT_DARWIN}[^)]*\\)\\s*\\{?\\s*return\\b)`, 'g');

function constantSkip(text) {
  const out = [];
  for (const m of text.matchAll(CONSTANT_DECL)) {
    const used = new RegExp(`\\b(?:test|it|describe|suite)\\s*\\(\\s*${TITLE}\\s*,\\s*${m[1].replace(/\$/g, '\\$')}\\s*[,)]`);
    if (used.test(text)) out.push(lineOf(text, m.index));
  }
  return out;
}

const FORMS = [
  { name: 'inline skip option', test: (text) => lines(text, INLINE_SKIP) },
  { name: 'skip through a constant', test: constantSkip },
  { name: 't.skip under the condition', test: (text) => lines(text, T_SKIP) },
  { name: 'early return under the condition', test: (text) => lines(text, EARLY_RETURN, 1) },
  { name: 'describe-level skip', test: (text) => lines(text, DESCRIBE_SKIP) },
];

// tests/x.test.js -> tests/x.macos.test.js
function macosName(file) {
  return file.replace(/\.test\.js$/, '.macos.test.js');
}

function scanSource(source) {
  const text = stripComments(source);
  const out = [];
  for (const form of FORMS) for (const line of form.test(text)) out.push({ form: form.name, line });
  return out.sort((a, b) => a.line - b.line || a.form.localeCompare(b.form));
}

module.exports = { FORMS, macosName, scanSource };
