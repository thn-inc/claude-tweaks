// plugin/bin/lib/init/one-line.js — the one definition of `oneLine`, shared by
// the init CLIs that print repo-supplied values on a text line (ci-workflow-review.js,
// init-verify-scope.js). A control character (C0, DEL or C1, NEL included) or
// U+2028/U+2029 is printed as an escape, so a value carrying a line break can
// never forge another output line. --json is already escaped by JSON.stringify.
'use strict';

const oneLine = (s) => String(s).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, (c) => {
  if (c === '\n') return '\\n';
  if (c === '\r') return '\\r';
  if (c === '\t') return '\\t';
  return `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
});

module.exports = { oneLine };
