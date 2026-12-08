// plugin/bin/lib/init/declaration-apply.js — what an `--apply` of CI-source
// proposals adds to a verify-scope declaration (#6452), for
// plugin/bin/init-verify-scope.js. Two entry points, one per target:
//
// mergeIntoExisting({ raw, named, proposed }) — `raw` is the parsed existing
// declaration, `named` the Set of applied keys (ci, localRuns, ciSkipped, draftPr),
// `proposed` proposeCiSources' `proposed` rows. It adds a ci source for each
// proposed suite with no own entry in `raw.ci`, and `localRuns: "on-request"` /
// `ciSkipped: "not-needed"` / `draftPr: "mark-ready"` for each named key `raw` has no own member for; it
// never changes or removes a value. Returns { next, additions, needsCi }:
// `additions` in the order made ({id, suite, workflow, job} for a source, {id,
// value} for a key), `needsCi` the named absent keys that need a ci block the
// result does not have — when it is non-empty the caller writes nothing.
//
// starterApply({ named, proposed }) — the same decision for a starter about to be
// created: { sources, needsCi, applied } where `sources` is the {suite:
// {workflow, job}} map for composeStarter's apply.ci and `applied` the ids added.
//
// serializeLike(text) — a serializer that writes a value in the indentation,
// line endings and trailing newline of the declaration text it replaces (CRLF
// throughout keeps CRLF; mixed endings are written LF).
//
// Every suite lookup is an own-property check, so a suite named `constructor`
// or `toString` never reads as already sourced. Pure: no fs, no spawn, no
// printing; validating the candidate and writing it stay with the caller.
'use strict';

const CI_DEPENDENT_KEYS = ['localRuns', 'ciSkipped', 'draftPr'];
const KEY_VALUES = { localRuns: 'on-request', ciSkipped: 'not-needed', draftPr: 'mark-ready' };

// The keys of `named` that need a ci block the result does not have.
function keysNeedingCi(named, hasCi) {
  return hasCi ? [] : CI_DEPENDENT_KEYS.filter((k) => named.has(k));
}

function mergeIntoExisting({ raw, named, proposed }) {
  const next = { ...raw };
  const additions = [];
  if (named.has('ci')) {
    let nextCi = raw.ci;
    for (const p of proposed) {
      if (nextCi && Object.hasOwn(nextCi, p.suite)) continue;
      nextCi = { ...(nextCi || {}), [p.suite]: { workflow: p.workflow, job: p.job } };
      additions.push({
        id: `ci.${p.suite}`, suite: p.suite, workflow: p.workflow, job: p.job,
      });
    }
    if (nextCi !== undefined) next.ci = nextCi;
  }
  const absent = CI_DEPENDENT_KEYS.filter((k) => named.has(k) && !Object.hasOwn(raw, k));
  const needsCi = keysNeedingCi(new Set(absent), next.ci !== undefined);
  if (needsCi.length) return { next: raw, additions: [], needsCi };
  for (const k of absent) {
    next[k] = KEY_VALUES[k];
    additions.push({ id: k, value: KEY_VALUES[k] });
  }
  return { next, additions, needsCi: [] };
}

function starterApply({ named, proposed }) {
  const sources = named.has('ci') ? Object.fromEntries(proposed.map((p) => [p.suite, { workflow: p.workflow, job: p.job }])) : {};
  const needsCi = keysNeedingCi(named, Object.keys(sources).length > 0);
  const applied = needsCi.length ? [] : [...Object.keys(sources).map((s) => `ci.${s}`), ...CI_DEPENDENT_KEYS.filter((k) => named.has(k))];
  return { sources, needsCi, applied };
}

function serializeLike(text) {
  const indentMatch = /^([ \t]+)\S/m.exec(text);
  const indent = indentMatch ? indentMatch[1] : '  ';
  const crlf = text.includes('\r\n') && !/(^|[^\r])\n/.test(text);
  const trailing = text.endsWith('\n') ? (crlf ? '\r\n' : '\n') : '';
  return (value) => {
    const body = JSON.stringify(value, null, indent);
    return `${crlf ? body.replace(/\n/g, '\r\n') : body}${trailing}`;
  };
}

module.exports = {
  mergeIntoExisting, starterApply, serializeLike, keysNeedingCi, CI_DEPENDENT_KEYS,
};
