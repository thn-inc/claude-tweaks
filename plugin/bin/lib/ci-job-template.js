// plugin/bin/lib/ci-job-template.js — the one matcher for a CI job listed under its unexpanded
// matrix template name. Consumers: verify/ci-source.js, init/ci-source-jobs.js, pr-checks/classify.js.
'use strict';

// A matrix job CI skipped is listed under its unexpanded template name, e.g.
// `Test (${{ matrix.package }})`. True when `declared` is a name that template
// could have expanded to: the literal parts around each `${{ … }}` expression
// match in order and each expression stands for at least one character. No
// RegExp is built from either name, and the middle-part search is KMP, so the
// whole match is worst-case linear in the two names' lengths (#6607).
function templateParts(templateName) {
  const parts = [];
  let from = 0;
  for (;;) {
    const open = templateName.indexOf('${{', from);
    const close = open === -1 ? -1 : templateName.indexOf('}}', open + 3);
    if (close === -1) { parts.push(templateName.slice(from)); return parts; }
    parts.push(templateName.slice(from, open));
    from = close + 2;
  }
}

// First index m in [from, to - pat.length] where `pat` occurs in `text`, else -1.
// `to` is exclusive: the whole match must end before index `to`.
function kmpFind(text, from, to, pat) {
  if (pat.length === 0) return from <= to ? from : -1;
  const fail = new Array(pat.length).fill(0);
  for (let i = 1, k = 0; i < pat.length; i++) {
    while (k > 0 && pat[i] !== pat[k]) k = fail[k - 1];
    if (pat[i] === pat[k]) k++;
    fail[i] = k;
  }
  for (let i = from, k = 0; i < to; i++) {
    while (k > 0 && text[i] !== pat[k]) k = fail[k - 1];
    if (text[i] === pat[k]) k++;
    if (k === pat.length) return i - k + 1;
  }
  return -1;
}

function matchesJobTemplate(templateName, declared) {
  if (typeof templateName !== 'string' || typeof declared !== 'string') return false;
  const parts = templateParts(templateName);
  if (parts.length < 2 || parts.every((p) => p === '')) return false;
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (!declared.startsWith(first) || !declared.endsWith(last)) return false;
  // `next` is the earliest index the next literal part may start at: every
  // expression before it consumes at least one character. `end` (exclusive,
  // for kmpFind) stops one character short of where `last` starts, so the
  // expression before `last` keeps at least one character too; the closing
  // check makes the same reservation when no middle part moved `next`.
  let next = first.length + 1;
  const end = declared.length - last.length - 1;
  for (let i = 1; i < parts.length - 1; i++) {
    const m = kmpFind(declared, next, end, parts[i]);
    if (m === -1) return false;
    next = m + parts[i].length + 1;
  }
  return declared.length - last.length >= next;
}

module.exports = { matchesJobTemplate };
