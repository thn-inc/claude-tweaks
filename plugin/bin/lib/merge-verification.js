// bin/lib/merge-verification.js — derived default for the `merge-verification`
// policy key (#559): how much CI verification a merge into the integration
// branch requires. The four-branch ladder is stated in prose exactly once, in
// skills/_shared/policy-schema-coverage.md's merge-verification coverage block; this
// file is its code twin, the same way bin/lib/policy-schema.js's
// detectIntegrationModel twins skills/_shared/forge-detection.md.
//
// A flat sibling of policy-schema.js rather than part of it: branch (3)/(4)
// reuses bin/lib/hooks/worktree-reap.js's resolveIntegrationBranch — the shared
// code resolver for skills/_shared/integration-branch.md's rank 3 (policy.yml)
// + rank-5 GitHub-default half — and worktree-reap.js -> bin/lib/policy.js ->
// policy-schema.js would make that a require cycle. Never hand-roll branch
// detection here; cite the fragment.
//
// Every branch fails toward 'off' (the permissive default), never toward the
// stricter value. Zero runtime npm deps: no YAML library — the on: trigger
// detector below is line-based and deliberately shallow.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { resolveIntegrationModel } = require('./policy-schema');
const { resolveIntegrationBranch, bareIntegrationName } = require('./hooks/worktree-reap');
const { ghOptions, injectedGhDeps, pickInjected } = require('./repo-resolve');
const sharedPrimitives = require('./shared-primitives');
const { readRepoIdentity } = require('./gh-cache/repo-identity');

const PR_TRIGGERS = new Set(['pull_request', 'pull_request_target']);

function stripQuotes(s) {
  return s.trim().replace(/^['"]|['"]$/g, '');
}

function stripComment(s) {
  const m = /\s#/.exec(s);
  return (m === null ? s : s.slice(0, m.index)).trim();
}

// Depth-aware key scan for a flow mapping like `{ push: { branches: [x] },
// pull_request: {} }`: returns the identifiers that sit immediately before a
// `:` while brace depth is 1 (directly inside the outer `{ }`). A key nested
// inside another trigger's value sits at depth 2+ and is never returned.
// Quoted spans are tracked so a colon inside a quoted value can't be mistaken
// for a key separator.
// Twin: flowMappingEntries (below) scans the same shape for readPullRequestWorkflow.
// This one feeds workflowHasPullRequestTrigger and fails toward "no PR trigger"
// (off); the twin's callers fail toward "unparsed" (wait for a ready run).
function flowMappingKeysAtDepth1(s) {
  const keys = [];
  let depth = 0;
  let quote = null;
  let token = '';
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = null;
      else token += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === '{') { depth++; token = ''; continue; }
    if (ch === '}') { depth--; token = ''; continue; }
    if (ch === ',') { token = ''; continue; }
    if (ch === ':') {
      if (depth === 1) keys.push(token.trim());
      token = '';
      continue;
    }
    token += ch;
  }
  return keys;
}

// True iff the workflow's top-level `on:` (col 0; `on`, 'on', or "on") names
// pull_request or pull_request_target — as a bare scalar, inside a flow array
// [a, b], as a flow-mapping key { pull_request: … }, as a block-list item
// (`  - pull_request`), or as a block-mapping key at the trigger indent
// (`  pull_request:`). Keys nested deeper than the trigger level (e.g. a
// `branches:` under push:) never count. Trigger PRESENCE is the proxy for "CI
// verification is requested" — enforcement (branch protection) is out of scope.
// Twin: readPullRequestWorkflow (below) repeats this `on:` walk, and the two
// have diverged on purpose. This one is unchanged and fails toward `false` ("no
// PR trigger", the permissive `off` direction) on any shape it cannot read; the
// twin additionally strips a leading `&anchor`, reads the `on:` line with a
// quote-aware comment strip, walks an indentless top-level sequence, and
// reports every unreadable shape as `unparsed` (fail closed) instead.
function workflowHasPullRequestTrigger(text) {
  if (typeof text !== 'string' || !text) return false;
  // Strip a leading UTF-8 BOM (some editors/tools save workflow YAML with
  // one) so the on: line-anchor regex below still matches at col 0.
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^(?:on|'on'|"on")\s*:(.*)$/.exec(lines[i]);
    if (!m) continue;
    const rest = stripComment(m[1]);
    if (rest) {
      if (rest.startsWith('[')) {
        return rest.replace(/^\[|\]$/g, '').split(',').map(stripQuotes).some((k) => PR_TRIGGERS.has(k));
      }
      if (rest.startsWith('{')) {
        return flowMappingKeysAtDepth1(rest).some((k) => PR_TRIGGERS.has(k));
      }
      return PR_TRIGGERS.has(stripQuotes(rest));
    }
    // Block form: the trigger level is the indent of the first non-blank,
    // non-comment line after `on:`; only lines at exactly that indent count.
    let triggerIndent = null;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (!line.trim() || line.trim().startsWith('#')) continue;
      const indent = /^(\s*)/.exec(line)[1].length;
      if (indent === 0) break; // next top-level key — end of the on: block
      if (triggerIndent === null) triggerIndent = indent;
      if (indent !== triggerIndent) continue;
      const item = /^\s*-\s*(['"]?[A-Za-z_]+['"]?)\s*(?:#.*)?$/.exec(line);
      if (item && PR_TRIGGERS.has(stripQuotes(item[1]))) return true;
      const key = /^\s*(['"]?[A-Za-z_]+['"]?)\s*:/.exec(line);
      if (key && PR_TRIGGERS.has(stripQuotes(key[1]))) return true;
    }
    return false;
  }
  return false;
}

// Reads every *.yml / *.yaml directly under {root}/.github/workflows. An
// absent directory is the ordinary "no CI" case and returns []; any other fs
// error throws so hasPullRequestCi can degrade uniformly.
function readWorkflowFiles(repoRoot) {
  const dir = path.join(repoRoot, '.github', 'workflows');
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
  return names
    .filter((n) => /\.ya?ml$/i.test(n))
    .map((name) => ({ name, text: fs.readFileSync(path.join(dir, name), 'utf8') }));
}

// Detection is GitHub Actions-only by intent (spec Non-Goals): a repo on
// another CI system reads as "no PR CI" and opts in with an explicit value.
// Never throws — a read/parse failure resolves toward `off` in the ladder.
function hasPullRequestCi(repoRoot, { readWorkflows = readWorkflowFiles } = {}) {
  try {
    return readWorkflows(repoRoot).some((f) => workflowHasPullRequestTrigger(f && f.text));
  } catch {
    return false;
  }
}

// --- Workflow reader: PR trigger `types:`, draft reference, unparsed (#5153) ---
//
// The merge gate must wait for the CI run `gh pr ready` starts, but only when a
// workflow actually runs on ready_for_review. This reader answers, per workflow
// file and line-based like workflowHasPullRequestTrigger (no YAML library):
// which activity types its pull_request/pull_request_target triggers fire on,
// and whether any job `if:` references the PR's draft flag.
//
// Two failure directions, both deliberate. A miss — a trigger or draft guard
// that lives in a reusable workflow (`uses:`) this reader never opens — leaves
// today's behaviour (no ready-run wait). A false hit — an `on:` it cannot read
// (an unbalanced flow list/mapping, an alias or expression scalar, a `<<:`
// merge key) or a `types:` value it cannot read — is reported as `unparsed`
// with prTrigger true: the gate waits for a ready run and parks with a named
// reason (spec Gotcha 3). Unreadable is never read as "no PR trigger" and never
// collapsed into the default types. (workflowHasPullRequestTrigger, by
// contrast, keeps its fail-toward-off direction.)

// GitHub's default activity types for pull_request / pull_request_target.
const DEFAULT_PR_TYPES = Object.freeze(['opened', 'synchronize', 'reopened']);

// `github.event.pull_request.draft` and its index forms `['draft']` / `["draft"]`.
const DRAFT_REF = /\bgithub\.event\.pull_request(?:\.draft\b(?!\w)|\[\s*['"]draft['"]\s*\])/;

// stripComment, but a `#` inside a quoted string is not a comment start (an `if:`
// expression such as contains(x, ' #wip') carries one). A quote opens only after
// a non-word character, so an in-word apostrophe (`Don't`) never swallows a
// later real comment.
function stripCommentQuoteAware(s) {
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (quote === '"' && ch === '\\') i++; // an escaped character never closes the quote
      else if (ch === quote) quote = null;
      continue;
    }
    if ((ch === "'" || ch === '"') && (i === 0 || !/[\p{L}\p{M}\p{N}_]/u.test(s[i - 1]))) { quote = ch; continue; }
    if (ch === '#' && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i).trim();
  }
  return s.trim();
}
const TYPE_ITEM = /^[A-Za-z_]+$/;
const BLOCK_ITEM = /^['"]?[A-Za-z_]+['"]?$/;

// A trigger that fires on GitHub's default activity types.
const defaultTrigger = () => ({ types: [...DEFAULT_PR_TYPES], declared: false, unparsed: false });

// A trigger the reader knows exists but cannot read: contributes no types, sets
// prTrigger and unparsed.
const UNREADABLE_TRIGGER = () => ({ types: [], declared: false, unparsed: true });

function emptyWorkflowRead() {
  return { prTrigger: false, types: [], typesDeclared: false, draftReference: false, unparsed: false };
}

// Entries {key, value} sitting directly inside the outer `{ }` of a one-line
// flow mapping, plus whether the braces balanced on this line, and `keyless`:
// how many non-empty entries had no colon (`{a, b}`, implicit null values),
// which `entries` leaves out. Commas and colons inside nested braces/brackets
// or quotes never split an entry.
// Twin: flowMappingKeysAtDepth1 (above) — it feeds workflowHasPullRequestTrigger
// and fails toward "no PR trigger"; this one's callers fail toward `unparsed`.
function flowMappingEntries(s) {
  const entries = [];
  let depth = 0;
  let bracket = 0;
  let quote = null;
  let cur = '';
  let key = null;
  let keyless = 0;
  const flush = () => {
    if (key !== null) entries.push({ key, value: cur.trim() });
    else if (cur.trim() !== '') keyless++;
    key = null;
    cur = '';
  };
  for (const ch of s) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue; }
    if (ch === '{') {
      depth++;
      if (depth === 1) cur = ''; else cur += ch;
      continue;
    }
    if (ch === '}') {
      if (depth === 1) flush(); else cur += ch;
      depth--;
      continue;
    }
    if (ch === '[') bracket++;
    else if (ch === ']') bracket--;
    if (depth === 1 && bracket === 0) {
      if (ch === ',') { flush(); continue; }
      if (ch === ':' && key === null) { key = stripQuotes(cur); cur = ''; continue; }
    }
    cur += ch;
  }
  flush();
  return { entries, balanced: depth === 0, keyless };
}

// Items of a one-line `[a, b]`; null when any item is not a plain identifier.
function readFlowItems(inner) {
  const items = inner.split(',').map(stripQuotes).filter((x) => x !== '');
  return items.every((x) => TYPE_ITEM.test(x)) ? items : null;
}

// The effective types of a PR trigger whose value sits on the trigger's own
// line (scalar-less key value or a flow-mapping value): {} / null / ~ / empty
// are the defaults; a value mentioning `types` is read only from a one-line
// `types: [..]`; a value without `types` declares none (defaults).
function readInlineTriggerValue(value) {
  const v = stripComment(value);
  if (v === '' || v === '{}' || v === 'null' || v === '~') return defaultTrigger();
  if (!/\btypes\b/.test(v)) {
    return v.startsWith('{')
      ? defaultTrigger()
      : { types: [], declared: false, unparsed: true };
  }
  const m = /\btypes\s*:\s*\[([^\][]*)\]/.exec(v);
  const items = m ? readFlowItems(m[1]) : null;
  return items ? { types: items, declared: true, unparsed: false } : { types: [], declared: true, unparsed: true };
}

// The effective types of a block-form trigger key at lines[at] (indent
// `indent`, text after the colon `rest`): scan its sub-block for a `types:` key
// at the sub-block's first indent.
function readBlockTrigger(lines, at, indent, rest) {
  if (stripComment(rest) !== '') return readInlineTriggerValue(rest);
  let subIndent = null;
  for (let j = at + 1; j < lines.length; j++) {
    const line = lines[j];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const ind = /^(\s*)/.exec(line)[1].length;
    if (ind <= indent) break;
    if (subIndent === null) subIndent = ind;
    if (ind !== subIndent) continue;
    const km = /^\s*(?:types|'types'|"types")\s*:(.*)$/.exec(line);
    if (!km) continue;
    const val = stripComment(km[1]);
    if (val.startsWith('[')) {
      const items = val.endsWith(']') ? readFlowItems(val.slice(1, -1)) : null;
      return items ? { types: items, declared: true, unparsed: false } : { types: [], declared: true, unparsed: true };
    }
    if (val !== '') {
      return TYPE_ITEM.test(val)
        ? { types: [val], declared: true, unparsed: false }
        : { types: [], declared: true, unparsed: true };
    }
    // Empty value: `- item` lines at an indent >= the key's (the indentless
    // `types:\n- opened` form included).
    const items = [];
    for (let k = j + 1; k < lines.length; k++) {
      const l = lines[k];
      if (!l.trim() || l.trim().startsWith('#')) continue;
      const lind = /^(\s*)/.exec(l)[1].length;
      const im = /^\s*-\s+(.*)$/.exec(l);
      if (lind < ind || !im) break;
      const item = stripComment(im[1]);
      if (!BLOCK_ITEM.test(item)) return { types: [], declared: true, unparsed: true };
      items.push(stripQuotes(item));
    }
    return items.length > 0
      ? { types: items, declared: true, unparsed: false }
      : { types: [], declared: true, unparsed: true };
  }
  return defaultTrigger();
}

// Never throws; a non-string or empty input reads as all-false.
function readPullRequestWorkflow(text) {
  const out = emptyWorkflowRead();
  if (typeof text !== 'string' || !text) return out;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = text.split(/\r?\n/);
  out.draftReference = lines.some((l) => !l.trim().startsWith('#') && DRAFT_REF.test(stripCommentQuoteAware(l)));
  // A file that never spells `pull_request` cannot name a PR trigger, however
  // its `on:` is shaped, so a shape this reader cannot follow (an alias, a merge
  // key, an indentless schedule list) costs no ready-run wait there. A
  // double-quoted escape is the one way to spell the name without the literal,
  // so a backslash inside double quotes keeps the full, fail-closed read.
  if (!text.includes('pull_request') && !/"[^"]*\\/.test(text)) return out;

  const triggers = [];
  const onIdx = lines.findIndex((l) => /^(?:on|'on'|"on")\s*:/.test(l));
  if (onIdx >= 0) {
    // A leading `&anchor` only names the node; the block (if any) still follows.
    const rest = stripCommentQuoteAware(/^(?:on|'on'|"on")\s*:(.*)$/.exec(lines[onIdx])[1]).replace(/^&[^\s[\]{},]+\s*/, '');
    if (rest) {
      if (rest.startsWith('[')) {
        if (!rest.endsWith(']')) {
          triggers.push(UNREADABLE_TRIGGER()); // multi-line flow list
        } else {
          const names = rest.slice(1, -1).split(',').map(stripQuotes).filter((k) => k !== '');
          if (!names.every((k) => TYPE_ITEM.test(k))) {
            triggers.push(UNREADABLE_TRIGGER()); // *alias, ${{ … }} or another non-name item
          } else if (names.some((k) => PR_TRIGGERS.has(k))) {
            triggers.push(defaultTrigger());
          }
        }
      } else if (rest.startsWith('{')) {
        const { entries, balanced } = flowMappingEntries(rest);
        for (const e of entries) {
          if (PR_TRIGGERS.has(e.key)) triggers.push(readInlineTriggerValue(e.value));
        }
        // Multi-line flow mapping: the PR key may sit on a later line.
        if (!balanced) triggers.push(UNREADABLE_TRIGGER());
      } else if (!TYPE_ITEM.test(stripQuotes(rest))) {
        triggers.push(UNREADABLE_TRIGGER()); // *alias, ${{ … }}, anything but a name (a leading &anchor was stripped above)
      } else if (PR_TRIGGERS.has(stripQuotes(rest))) {
        triggers.push(defaultTrigger());
      }
    } else {
      let triggerIndent = null;
      let sequence = false;
      for (let j = onIdx + 1; j < lines.length; j++) {
        const line = lines[j];
        if (!line.trim() || line.trim().startsWith('#')) continue;
        const indent = /^(\s*)/.exec(line)[1].length;
        // An indentless top-level sequence (`on:\n- push`) keeps `- ` items at col 0.
        if (indent === 0 && !/^-(?:\s|$)/.test(line)) break;
        if (triggerIndent === null) {
          triggerIndent = indent;
          // The first item decides the `on:` value's shape. Under a mapping, a `- ` line at
          // the trigger indent is an indentless sequence value of the key above it
          // (`  schedule:\n  - cron: …`), never a trigger.
          sequence = /^\s*-(?:\s|$)/.test(line);
        }
        if (indent !== triggerIndent) continue;
        if (!sequence && /^\s*-(?:\s|$)/.test(line)) continue;
        if (/^\s*<<\s*:/.test(line)) { // merge key: triggers come from an anchor
          triggers.push(UNREADABLE_TRIGGER());
          continue;
        }
        const li = /^\s*-\s*(.*)$/.exec(line);
        if (li) {
          const item = stripCommentQuoteAware(li[1]);
          if (!BLOCK_ITEM.test(item)) triggers.push(UNREADABLE_TRIGGER()); // `- *pr`, `- ${{ … }}`
          else if (PR_TRIGGERS.has(stripQuotes(item))) triggers.push(defaultTrigger());
          continue;
        }
        const key = /^\s*(['"]?[A-Za-z_]+['"]?)\s*:(.*)$/.exec(line);
        if (key && PR_TRIGGERS.has(stripQuotes(key[1]))) triggers.push(readBlockTrigger(lines, j, indent, key[2]));
      }
    }
  }

  if (triggers.length === 0) return out;
  out.prTrigger = true;
  const union = new Set();
  for (const t of triggers) {
    for (const ty of t.types) union.add(ty);
    if (t.declared) out.typesDeclared = true;
    if (t.unparsed) out.unparsed = true;
  }
  out.types = [...union];
  return out;
}

// Classifies readPullRequestWorkflow rows ({ file, ...result }, input order,
// PR-triggered rows only): a workflow that fires on ready_for_review — or whose
// `types:` could not be read — needs the ready run's CI waited on; one that
// references the draft flag without firing on ready_for_review skips drafts
// with nothing re-running at ready. `unparsed` rows are listed in both
// readyWorkflows and unparsed so the caller can name the reason.
function readyRequirement(workflows) {
  const out = { readyWorkflows: [], draftSkipWithoutReadyTrigger: [], unparsed: [] };
  if (!Array.isArray(workflows)) return out;
  for (const w of workflows) {
    if (!w || !w.prTrigger) continue;
    if (w.unparsed) {
      out.readyWorkflows.push(w.file);
      out.unparsed.push(w.file);
    } else if (Array.isArray(w.types) && w.types.includes('ready_for_review')) {
      out.readyWorkflows.push(w.file);
    } else if (w.draftReference) {
      out.draftSkipWithoutReadyTrigger.push(w.file);
    }
  }
  return out;
}

// --- Workflow shape reader (#5162) ---
//
// init's CI workflow review (bin/lib/init/ci-workflow-review.js) reads a whole
// workflow's shape from here, so every YAML-shape read stays in this one file:
// the filters under the PR triggers, push's branch filter, each job's id, its
// job-level `if:` text, its step-level `if:` count and job-level concurrency,
// whether any non-comment line of the job (its id line up to the next job's)
// reads the draft flag (`draftReference`, DRAFT_REF as the whole-file reader
// uses), and the workflow-level concurrency. Line-based like the readers above, no
// YAML library. It never guesses: a shape it cannot follow adds a reason string
// to `unparsed`, and the review reports that workflow as unparsed rather than
// judging it. The readers above are called, never changed.
//
// normalizeJobAnchors (#6452) gives init's modules a text the two readers can
// read when the jobs: region holds YAML anchors or aliases that cannot change
// what they read: it rewrites those lines, marks the jobs whose step list is
// not fully known (`partialStepJobs`), and is fatal for any anchor that could.
// readWorkflowShape itself still reports `anchor or alias in jobs:`.

const PR_FILTER_KEYS = Object.freeze(['branches', 'branches-ignore', 'paths', 'paths-ignore']);

// A push branch-filter item, optionally quoted with balanced quotes: BLOCK_ITEM
// widened with digits, the path characters `/`, `.`, `-` and GitHub's filter
// pattern characters `*`, `?`, `+`, `[`, `]`. A quoted item may lead with one
// `!` (a negation pattern); a bare `!x` is a YAML tag, not a pattern, so it
// stays unread. A plain item starts with a name or path character (a leading
// `*` is a YAML alias, `**` included, so only a quoted `'**'` means all; a
// leading `?`, `+`, `[` or `]` is YAML syntax or no pattern, and a `-` leads
// only when a pattern character follows it, since a lone `-` is a sequence
// entry), and inside a flow sequence (BRANCH_FLOW_ITEM) a plain `[` or `]` is
// YAML syntax, so it stays unread too.
const BRANCH_ITEM = /^(?:(['"])!?[A-Za-z0-9_*/.?+[\]-]+\1|(?:[A-Za-z0-9_/.]|-[A-Za-z0-9_*/.?+[\]-])[A-Za-z0-9_*/.?+[\]-]*)$/;
const BRANCH_FLOW_ITEM = /^(?:(['"])!?[A-Za-z0-9_*/.?+[\]-]+\1|(?:[A-Za-z0-9_/.]|-[A-Za-z0-9_*/.?+-])[A-Za-z0-9_*/.?+-]*)$/;
const BLOCK_SCALAR = /^[|>][-+0-9]*$/;
const PLAIN_KEY = /^[^\s#'"[\]{},&*!|>%@`-]\S*$/;
// Every `(.*)` below carries the `s` flag: a stray `\r` or U+2028 left in a
// line by split(/\r?\n/) must never turn a match into a null and a throw.
const JOB_ID = /^(?:([A-Za-z_][A-Za-z0-9_-]*)|'([A-Za-z_][A-Za-z0-9_-]*)'|"([A-Za-z_][A-Za-z0-9_-]*)")[ \t]*:(.*)$/s;
const DASH = /^ *-(?:[ \t]|$)/;

// The text after a top-level key line's colon (the key is a plain name, so the
// first colon is its separator).
const afterColon = (line) => line.slice(line.indexOf(':') + 1);

function emptyWorkflowShape() {
  return {
    name: null, prTrigger: false, types: [], typesDeclared: false, draftReference: false, prFilters: [], prFiltersByTrigger: {},
    pushTrigger: false, pushBranches: 'absent', pushBranchesIgnore: false, pushTags: false,
    jobs: [], concurrency: 'absent', unparsed: [],
  };
}

const leadSpaces = (line) => /^ */.exec(line)[0].length;
const isSkippable = (line) => { const t = line.trim(); return t === '' || t.startsWith('#'); };

// YAML 1.2's double-quoted single-character escapes (spec 5.7), by the
// character after the backslash; `\x`, `\u` and `\U` take 2, 4 and 8 hex digits.
const DQ_ESCAPES = Object.freeze({
  0: '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b',
  ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\u0085', _: String.fromCharCode(0xa0), L: String.fromCharCode(0x2028), P: String.fromCharCode(0x2029),
});
const DQ_HEX = Object.freeze({ x: 2, u: 4, U: 8 });

// A double-quoted scalar's inner text with every escape decoded, or null when an
// escape cannot be decoded (an unknown `\q`, short or non-hex digits, a code
// point past U+10FFFF, a trailing backslash). One linear pass.
function decodeDoubleQuoted(inner) {
  let out = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch !== '\\') { out += ch; continue; }
    const e = inner[++i];
    if (e === undefined) return null;
    if (Object.prototype.hasOwnProperty.call(DQ_ESCAPES, e)) { out += DQ_ESCAPES[e]; continue; }
    const n = Object.prototype.hasOwnProperty.call(DQ_HEX, e) ? DQ_HEX[e] : 0;
    const hex = inner.slice(i + 1, i + 1 + n);
    if (n === 0 || !/^[0-9A-Fa-f]+$/.test(hex) || hex.length !== n) return null;
    const cp = parseInt(hex, 16);
    if (cp > 0x10ffff) return null;
    out += String.fromCodePoint(cp);
    i += n;
  }
  return out;
}

// readQuotedScalar's answer when the value is not one quoted scalar.
const NOT_QUOTED = Symbol('not quoted');

// A quoted scalar whose text starts with `first` (its opening quote included),
// continuing on deeper lines from `k`. Only one quoted scalar spanning the whole
// value counts: text after the closing quote other than a comment, or a deeper
// line after it, returns NOT_QUOTED and the caller reads the value as plain text.
// Line breaks fold the YAML way: one break is a space, each empty line a newline,
// and a double-quoted escaped line break (`\` at a line's end) joins with nothing.
// A break drops the line's trailing whitespace, but never an escaped character's
// (`\ ` or `\<TAB>` before the break keeps its whitespace), so `first` arrives
// with its trailing whitespace intact.
// Escapes are undone: `''` in single quotes, decodeDoubleQuoted's set in double.
// A quote that never closes, or an escape that cannot be decoded, is unread.
function readQuotedScalar(lines, k, end, keyIndent, first) {
  const q = first[0];
  let body = '';
  let cur = first.slice(1);
  for (;;) {
    let close = -1;
    let escapedBreak = false;
    let kept = 0; // the end of the line's last escaped character
    for (let c = 0; c < cur.length; c++) {
      if (q === '"' && cur[c] === '\\') {
        if (c === cur.length - 1) { escapedBreak = true; break; }
        c++; // an escaped character never closes the quote
        kept = c + 1;
        continue;
      }
      if (cur[c] !== q) continue;
      if (q === "'" && cur[c + 1] === "'") { c++; continue; } // `''` is a quote, not the close
      close = c;
      break;
    }
    if (close >= 0) {
      body += cur.slice(0, close);
      const after = cur.slice(close + 1);
      if (after.trim() !== '' && !/^[ \t]+#/.test(after)) return NOT_QUOTED;
      for (let n = k; n < end; n++) {
        const t = lines[n].trim();
        if (t === '' || t.startsWith('#')) continue;
        if (leadSpaces(lines[n]) > keyIndent) return NOT_QUOTED;
        break;
      }
      if (q === "'") return { text: body.replace(/''/g, "'"), next: k, unread: false };
      const text = decodeDoubleQuoted(body);
      return text === null ? { text: '', next: k, unread: true } : { text, next: k, unread: false };
    }
    body += escapedBreak ? cur.slice(0, -1) : cur.slice(0, Math.max(kept, cur.trimEnd().length));
    let blanks = 0;
    while (k < end && lines[k].trim() === '') { blanks++; k++; }
    if (k >= end || leadSpaces(lines[k]) <= keyIndent) return { text: '', next: k, unread: true };
    body += blanks > 0 ? '\n'.repeat(blanks) : escapedBreak ? '' : ' ';
    cur = lines[k].trimStart();
    k++;
  }
}

// `{key, rest}` for a block-mapping entry's content (indentation and any `- `
// already removed), or null when the content is no `key:` entry. Hand-written
// and linear: a plain key ends at the first `:` followed by whitespace or the
// end of the line, and holds no whitespace.
function splitKey(content) {
  const q = content[0];
  let keyEnd;
  let key;
  if (q === "'" || q === '"') {
    let k = 1;
    while (k < content.length && content[k] !== q) k += q === '"' && content[k] === '\\' ? 2 : 1;
    if (k >= content.length) return null;
    key = content.slice(1, k);
    keyEnd = k + 1;
    while (keyEnd < content.length && (content[keyEnd] === ' ' || content[keyEnd] === '\t')) keyEnd++;
    if (content[keyEnd] !== ':') return null;
  } else {
    keyEnd = -1;
    for (let k = 0; k < content.length; k++) {
      if (content[k] === ':' && (k + 1 === content.length || content[k + 1] === ' ' || content[k + 1] === '\t')) { keyEnd = k; break; }
    }
    if (keyEnd < 0) return null;
    key = content.slice(0, keyEnd).trimEnd();
    if (!PLAIN_KEY.test(key)) return null;
  }
  const rest = content.slice(keyEnd + 1);
  if (rest !== '' && rest[0] !== ' ' && rest[0] !== '\t') return null;
  return { key, rest };
}

// The line with every quoted span replaced by `~` (column-preserving), quotes
// opening only after a non-word character as in stripCommentQuoteAware.
function blankQuotedSpans(s) {
  let out = '';
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (quote === '"' && ch === '\\') { out += '~~'; i++; continue; }
      if (ch === quote) { quote = null; out += ch; continue; }
      out += '~';
      continue;
    }
    if ((ch === "'" || ch === '"') && (i === 0 || !/[\p{L}\p{M}\p{N}_]/u.test(s[i - 1]))) quote = ch;
    out += ch;
  }
  return out;
}

// Whether one region line (comment-stripped, quoted spans blanked) carries an
// anchor or alias at a value start, or is a `<<:` merge key.
function hasAnchorOrAlias(line) {
  const s = blankQuotedSpans(stripCommentQuoteAware(line));
  if (/^[ \t]*(?:-[ \t]+)?<<[ \t]*:/.test(s)) return true;
  const values = [];
  const item = /^[ \t]*-[ \t]+(.*)$/s.exec(s);
  if (item) values.push(item[1]);
  const sep = /:[ \t]/.exec(s);
  if (sep) values.push(s.slice(sep.index + 1).trimStart());
  for (const v of values) {
    if (/^[&*][A-Za-z0-9_]/.test(v)) return true;
    if ((v[0] === '[' || v[0] === '{') && /[[{,][ \t]*[&*][A-Za-z0-9_]/.test(v)) return true;
  }
  return false;
}

// The value of an entry line, when it is a block-scalar indicator: the column
// its content must sit deeper than, else null.
function blockScalarColumn(line) {
  const ind = leadSpaces(line);
  let col = ind;
  let content = line.slice(ind);
  const item = /^-[ \t]+/.exec(content);
  if (item) {
    col = ind + item[0].length;
    content = content.slice(item[0].length);
    if (BLOCK_SCALAR.test(stripCommentQuoteAware(content))) return ind;
  }
  const kv = splitKey(content);
  return kv && BLOCK_SCALAR.test(stripCommentQuoteAware(kv.rest)) ? col : null;
}

// The region checks that run before any other read of a region (lines
// [start, end)): a tab in a line's indentation, then an anchor or alias.
// Block-scalar content is text, not YAML, so neither check reads it.
function regionReasons(lines, start, end, region) {
  let tab = false;
  let alias = false;
  let scalarCol = null;
  for (let i = start; i < end; i++) {
    const line = lines[i];
    if (line.trim() === '') continue;
    if (scalarCol !== null) {
      if (leadSpaces(line) > scalarCol) continue;
      scalarCol = null;
    }
    if (/^[ \t]*/.exec(line)[0].includes('\t')) { tab = true; continue; }
    if (line.trim().startsWith('#')) continue;
    if (hasAnchorOrAlias(line)) alias = true;
    scalarCol = blockScalarColumn(line);
  }
  const out = [];
  if (tab) out.push(`tab indentation in ${region}`);
  if (alias) out.push(`anchor or alias in ${region}`);
  return out;
}

// Job-level keys either reader reads: an anchor or alias on such a key's line,
// or on any line deeper under it, could change what is read.
const JOB_READ_KEYS = new Set(['if', 'name', 'needs', 'uses', 'strategy', 'steps', 'concurrency', 'defaults', 'timeout-minutes']);
// Step keys either reader reads: an anchor or alias on one leaves the job's step list not fully known.
const STEP_READ_KEYS = new Set(['if', 'run', 'uses', 'working-directory']);

// The `&name` / `*name` token at the start of `v` (anchored at the value start,
// as hasAnchorOrAlias tests it; the name runs to the next blank) as {kind, rest},
// or null.
function leadingAnchorToken(v) {
  if (!/^[&*][A-Za-z0-9_]/.test(v)) return null;
  let k = 1;
  while (k < v.length && v[k] !== ' ' && v[k] !== '\t') k++;
  return { kind: v[0], rest: v.slice(k).trimStart() };
}

// Whether one line (comment-stripped, quoted spans blanked; never called on
// block-scalar content) carries an anchor token and an alias token anywhere: a
// `&` or `*` at the start of the content or after whitespace, `[`, `{`, `,` or
// `:`, followed by a name character (anything but whitespace and `& * [ ] { } ,`,
// so `&-e` and `*.e` are tokens and `&&` is not). It follows libyaml's reading
// of where a node can start and of the anchor alphabet; it is not a YAML
// parser. Looser than hasAnchorOrAlias on purpose (a bare `&r` line, a tag
// before the anchor, an explicit key's `: &r` value line, an alias after a
// key's colon inside a flow map): over-detection only adds fatals. One linear
// scan.
function looseAnchorTokens(line) {
  const s = blankQuotedSpans(stripCommentQuoteAware(line));
  let anchor = false;
  let alias = false;
  for (let i = 0; i + 1 < s.length; i++) {
    const ch = s[i];
    if ((ch === '&' || ch === '*') && !/[\s&*[\]{},]/.test(s[i + 1]) && (i === 0 || ' \t[{,:'.includes(s[i - 1]))) {
      if (ch === '&') anchor = true;
      else alias = true;
    }
  }
  return { anchor, alias };
}
// Whether a line carries either token (a line with no `&` or `*` skips the scan).
const hasLooseToken = (line) => {
  if (!line.includes('&') && !line.includes('*')) return false;
  const t = looseAnchorTokens(line);
  return t.anchor || t.alias;
};

const isTokenStart = (s, p) => (s[p] === '&' || s[p] === '*') && p + 1 < s.length && !/[\s&*[\]{},]/.test(s[p + 1]);

// Flow content s[p..] (comment-stripped, quoted spans blanked) read on from
// `flow` ({depth, expect}: the open `[`/`{` depth, and whether the next
// non-blank character starts a node), which it updates in place so a flow
// collection's continuation lines read on from where the last line stopped (a
// line break is a blank). True when a looseAnchorTokens-shaped token sits at a
// flow node start: directly after `[`, `{`, `,` or a key's `:` (one followed by
// a blank, a flow indicator or the line's end, or right after a closing quote),
// blanks and a tag (`!!str *x`) between allowed. A token after any other
// character is inside a plain scalar (`--check *.py`, `make a &b`): text. The
// scan stops where the outermost collection closes and returns the index after
// that close; false when the line ends with the collection still open. One pass.
function flowNodeStartToken(s, p, flow) {
  for (let i = p; i < s.length; i++) {
    const ch = s[i];
    if (ch === ' ' || ch === '\t') continue;
    if (ch === '[' || ch === '{') { flow.depth++; flow.expect = true; continue; }
    if (ch === ']' || ch === '}') {
      flow.depth = Math.max(0, flow.depth - 1);
      flow.expect = false;
      if (flow.depth === 0) return i + 1;
      continue;
    }
    if (ch === ',') { flow.expect = true; continue; }
    if (ch === ':' && (i + 1 === s.length || ' \t,[]{}'.includes(s[i + 1]) || s[i - 1] === '"' || s[i - 1] === "'")) {
      flow.expect = true;
      continue;
    }
    if (!flow.expect) continue;
    if (isTokenStart(s, i)) return true;
    if (ch === '!') { while (i + 1 < s.length && !' \t,[]{}'.includes(s[i + 1])) i++; continue; }
    if (ch === '?' && (i + 1 === s.length || s[i + 1] === ' ' || s[i + 1] === '\t')) continue;
    flow.expect = false;
  }
  return false;
}

const isBlank = (c) => c === ' ' || c === '\t';
// A character that cannot start a plain scalar (flow indicators, anchors, tags,
// block-scalar and quote indicators, reserved characters, a comment).
const NOT_PLAIN_START = '[]{},&*!|>\'"%@`#';

// Block content s[p..] of a line (comment-stripped, quoted spans blanked; never
// block-scalar content) read as a node start: `- `, `? ` and `: ` markers, a tag
// (`!!str *x`), then the node — a looseAnchorTokens-shaped token is true; a
// `[`/`{` opens a tracked flow collection (flowNodeStartToken), which either
// stays open past the line (`flow.depth` > 0) or closes, after which the rest of
// the line is a node start again (`{k: 1}: *d`); a scalar ends the read, after
// at most one `key:` split (the first `:` followed by a blank or the line's end,
// the next node after it). A token-like run inside a plain or quoted scalar
// (`cat *.log`, `x &y`, `'*.md'`, `{ args: --check *.py }`) is no node start.
// Returns true, or { plainCol }: when the line's last node is a non-empty plain
// scalar and the line had no comment (`commented`), the column (`col0` is s[0]'s)
// of the key or the last `- `/`? ` marker that holds it — a later line deeper
// than that column continues the scalar — else null. Index-based and linear.
function blockNodeStart(s, p, flow, col0, commented) {
  let holder = null; // offset of the key or marker the next node belongs to
  let closedAt = null; // offset of a flow collection that just closed (a `:` after it makes it a key)
  let split = false;
  for (;;) {
    while (p < s.length && isBlank(s[p])) p++;
    if (p >= s.length) return { plainCol: null };
    const ch = s[p];
    if ('-?:'.includes(ch) && (p + 1 === s.length || isBlank(s[p + 1]))) {
      holder = ch === ':' && closedAt !== null ? closedAt : p;
      closedAt = null;
      p++;
      continue;
    }
    closedAt = null;
    let tagged = false;
    if (ch === '!') {
      while (p < s.length && !isBlank(s[p])) p++;
      while (p < s.length && isBlank(s[p])) p++;
      tagged = true;
    }
    if (isTokenStart(s, p)) return true;
    if (s[p] === '[' || s[p] === '{') {
      const at = p;
      const r = flowNodeStartToken(s, p, flow);
      if (r === true) return true;
      if (r === false) return { plainCol: null };
      p = r;
      closedAt = at;
      continue;
    }
    if (p >= s.length) return { plainCol: null };
    if (!split) {
      let k = p;
      while (k < s.length && !(s[k] === ':' && (k + 1 === s.length || isBlank(s[k + 1])))) k++;
      if (k < s.length) {
        split = true;
        holder = p;
        p = k + 1;
        continue;
      }
    }
    const plain = !tagged && !commented && !NOT_PLAIN_START.includes(s[p]);
    return { plainCol: plain ? col0 + (holder === null ? p : holder) : null };
  }
}

// Whether the jobs: region (lines [start, end)) holds a line, outside
// block-scalar content and whole-line comments, with a token at a node start
// (blockNodeStart). Three rules hold the flow-collection state:
//  1. a `[`/`{` opens a tracked collection only at a node start, never on a line
//     deeper than the column a non-empty plain scalar's line gave (that scalar's
//     continuation: text, never read; a whole-line comment ends it);
//  2. a collection still open at a line no deeper than the line that opened it,
//     or at the region's end, is something this gate cannot read: true, so the
//     state never carries from one job into the next — except a line whose
//     first character is `]` or `}`, which is flow content like any other (the
//     spec wants it deeper; GitHub's parser takes `os: [` … `]` with the `]` at
//     the key's indentation), and the line after it is judged by this rule again;
//  3. inside an open collection each line is flow content (flowNodeStartToken);
//     once it closes, the rest of that line is a node start again.
// Block-scalar content (blockScalarColumn, set on every line read outside an
// open collection) is never read. One linear pass.
function jobsHoldNodeStartToken(lines, start, end) {
  let scalarCol = null;
  let plainCol = null;
  let openIndent = 0;
  const flow = { depth: 0, expect: false };
  for (let i = start; i < end; i++) {
    const l = lines[i];
    if (l.trim() === '') continue;
    const ind = leadSpaces(l);
    let s;
    let r;
    if (flow.depth > 0) {
      if (l.trim().startsWith('#')) continue;
      const first = l.trim()[0];
      if (ind <= openIndent && first !== ']' && first !== '}') return true;
      s = blankQuotedSpans(stripCommentQuoteAware(l));
      const closed = flowNodeStartToken(s, 0, flow);
      if (closed === true) return true;
      if (closed === false) continue;
      r = blockNodeStart(s, closed, flow, ind, stripCommentQuoteAware(l) !== l.trim());
    } else {
      if (scalarCol !== null) {
        if (ind > scalarCol) continue;
        scalarCol = null;
      }
      if (l.trim().startsWith('#')) { plainCol = null; continue; }
      if (plainCol !== null) {
        if (ind > plainCol) continue;
        plainCol = null;
      }
      const stripped = stripCommentQuoteAware(l);
      s = blankQuotedSpans(stripped);
      r = blockNodeStart(s, 0, flow, ind, stripped !== l.trim());
    }
    if (r === true) return true;
    if (flow.depth > 0) {
      openIndent = ind;
      continue;
    }
    scalarCol = blockScalarColumn(l);
    plainCol = scalarCol === null ? r.plainCol : null;
  }
  return flow.depth > 0;
}

// The `{id}` of each `needs.{id}.outputs` in a line: the id runs as far as job-id
// characters go, so `needs.test-shard.outputs` names test-shard, never test.
function needsOutputsIds(line, into) {
  for (let at = line.indexOf('needs.'); at >= 0; at = line.indexOf('needs.', at + 1)) {
    let k = at + 6;
    while (k < line.length && /[A-Za-z0-9_-]/.test(line[k])) k++;
    if (k > at + 6 && line.startsWith('.outputs', k)) into.add(line.slice(at + 6, k));
  }
}

// Whether a job whose outputs some jobs: line reads as `needs.{id}.outputs`
// holds a literal `*` (lines [start, end) are the jobs: region): the `*` on a
// line that is neither block-scalar content nor a whole-line comment, with no
// quote or comment handling and no token shape; the `needs.` text on any line of
// the region but a whole-line comment, every block-scalar content line included
// (a `#`-led one too). A job is its
// id line up to the next line at the job-id column. One linear pass.
function gatingJobHoldsStar(lines, start, end) {
  const starJobs = new Set();
  const consulted = new Set();
  let jobIndent = null;
  let jobId = null;
  let scalarCol = null;
  for (let i = start + 1; i < end; i++) {
    const l = lines[i];
    if (l.trim() === '') continue;
    const inScalar = scalarCol !== null && leadSpaces(l) > scalarCol;
    if (!inScalar) scalarCol = null;
    if (!inScalar && l.trim().startsWith('#')) continue; // a `#`-led line inside a block scalar is content
    if (!inScalar) {
      const ind = leadSpaces(l);
      if (jobIndent === null) jobIndent = ind;
      if (ind <= jobIndent) {
        const m = JOB_ID.exec(l.slice(ind));
        jobId = m ? m[1] || m[2] || m[3] : null;
      }
      if (l.includes('*') && jobId !== null) starJobs.add(jobId);
      scalarCol = blockScalarColumn(l);
    }
    if (l.includes('needs.')) needsOutputsIds(l, consulted);
  }
  for (const id of consulted) if (starJobs.has(id)) return true;
  return false;
}

// A flagged jobs: line rewritten so it carries no anchor or alias: indentation
// and any leading `- ` kept, the trailing comment dropped. Null when the line
// has no rewrite (the caller treats it as fatal).
//   `- *x` → `- {}`; `- &x` → `-`; `- &x rest` → `- rest` (then judged as rest);
//   `<<: …` → `merged: {}`; `key: &x` → `key:`; `key: &x v` → `key: v`;
//   `key: *x` and `key: [ … ]` / `key: { … }` → `key: {}` (or `key: ${placeholder}`).
function rewriteAnchorLine(line, placeholder = '{}') {
  const pad = ' '.repeat(leadSpaces(line));
  let c = stripCommentQuoteAware(line.slice(pad.length));
  let dash = '';
  if (DASH.test(c)) { dash = '- '; c = c.slice(1).trimStart(); }
  const tok = leadingAnchorToken(c);
  if (tok && tok.kind === '*') return dash && tok.rest === '' ? `${pad}- {}` : null;
  if (tok) {
    if (!dash) return null;
    if (tok.rest === '') return `${pad}-`;
    c = tok.rest;
    if (!hasAnchorOrAlias(`${dash}${c}`)) return `${pad}${dash}${c}`;
  }
  if (/^<<[ \t]*:/.test(c)) return `${pad}${dash}merged: {}`;
  const kv = splitKey(c);
  if (kv === null) return dash && (c[0] === '[' || c[0] === '{') ? `${pad}- {}` : null;
  const head = c.slice(0, c.length - kv.rest.length);
  const v = kv.rest.trimStart();
  const vt = leadingAnchorToken(v);
  let nv;
  if (vt && vt.kind === '&') nv = vt.rest;
  else if (vt || v[0] === '[' || v[0] === '{') nv = placeholder;
  else return null;
  return `${pad}${dash}${head}${nv === '' ? '' : ` ${nv}`}`;
}

// The workflow text with its jobs: region's harmless anchors and aliases
// rewritten, so the two readers can read it (#6452): {fatal, text,
// partialStepJobs}. Only init's modules call this; the readers called on the
// raw text still report `anchor or alias in jobs:`. Lines outside jobs: are
// untouched. A text whose jobs: region holds no anchor or alias, has no jobs:
// key, or has a tab in its indentation comes back unchanged (the readers report
// their own reasons); a region with nothing hasAnchorOrAlias flags but a token
// at a node start, or a flow collection it cannot follow (jobsHoldNodeStartToken), is fatal instead. Positions are found by indentation as readJobs and
// walkSteps find them. Fatal (text null): a flagged job-id line or job-id
// column, a `<<:` at a job's key column, a flagged line of a JOB_READ_KEYS key
// or any flagged line deeper under one, a flagged line the walk cannot place,
// a line with no rewrite, a rewrite that drops the line's read of the draft
// flag (DRAFT_REF, as readJobs' draftReference reads it), a jobs: line with a
// token looseAnchorTokens finds but hasAnchorOrAlias does not flag (a form with
// no rewrite), a gating job that may import a draft-flag read, or a rewritten
// region regionReasons still flags.
// The draft-flag guarantee: for a job whose outputs a jobs: line reads as
// `needs.{id}.outputs` (a gating job), the normalised text never reports
// draftReference false when the real YAML reads the draft flag in that job.
// So it is fatal when the file reads the draft flag (DRAFT_REF on a non-comment
// line, block-scalar content included) and a gating job holds a literal `*`
// outside block-scalar content and whole-line comments (gatingJobHoldsStar).
// Sound with no anchor found or bounded: an alias is the only way a job reads
// something not written in its own lines, and an alias needs a `*` outside
// block-scalar content; a job with none reads exactly its own lines, which is
// what the readers scan. The cost: a gating job with any such `*` (an alias, or
// a glob in a `with:` value or a trailing comment), in a file that reads the
// draft flag anywhere, leaves the workflow unparsed, as before #6452. For any
// other job that holds an alias, draftReference is a lower bound: the alias may
// import a read the readers cannot see.
// Partial (the job's id in partialStepJobs, file order, deduped): an alias step
// item (rewritten `- name: aliased step`), a `<<:` at a step's key column, or a
// flagged STEP_READ_KEYS line. Every other flagged line is harmless and
// rewritten by rewriteAnchorLine; a step's `name:` whose value would become
// `{}` becomes the placeholder `aliased` instead, so a step's display name read
// through the normaliser may be that placeholder. One forward pass over jobs:,
// plus one for the gating-job check when the file reads the draft flag; never
// throws.
function normalizeJobAnchors(text) {
  const FATAL = { fatal: true, text: null, partialStepJobs: [] };
  if (typeof text !== 'string') return FATAL;
  try {
    const bom = text.charCodeAt(0) === 0xfeff ? '\ufeff' : '';
    const raw = text.slice(bom.length).split('\n');
    // The lines split(/\r?\n/) gives; raw keeps each line's own `\r` for the join.
    const lines = raw.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
    let start = -1;
    let end = lines.length;
    for (let i = 0; i < lines.length; i++) {
      const c = lines[i][0];
      if (c === undefined || c === ' ' || c === '\t' || c === '#' || lines[i].trim() === '') continue;
      if (start >= 0) { end = i; break; }
      if (/^(?:jobs|'jobs'|"jobs")[ \t]*:/.test(lines[i])) start = i;
    }
    const unchanged = { fatal: false, text, partialStepJobs: [] };
    if (start < 0) return unchanged;
    const reasons = regionReasons(lines, start, end, 'jobs:');
    if (reasons.includes('tab indentation in jobs:')) return unchanged;
    // Nothing the strict detector flags: unchanged, unless a token sits at a node start (a form
    // with no rewrite, as on a flagged region's unflagged line).
    if (!reasons.includes('anchor or alias in jobs:')) return jobsHoldNodeStartToken(lines, start, end) ? FATAL : unchanged;
    if (hasAnchorOrAlias(lines[start]) || hasLooseToken(lines[start])) return FATAL;
    // Whether a line reads the draft flag, judged as readJobs' draftReference judges it.
    const readsDraft = (l) => !l.trim().startsWith('#') && DRAFT_REF.test(stripCommentQuoteAware(l));
    // With no draft-flag read anywhere in the file, no alias can import one: skip the gating-job check.
    if (lines.some((l) => DRAFT_REF.test(l) && readsDraft(l)) && gatingJobHoldsStar(lines, start, end)) return FATAL;

    let jobIndent = null;
    let jobId = null;
    let keyIndent = null;
    let key = null; // the job-level key the next deeper line sits under
    let steps = null; // {stepIndent, keyCol} inside a block `steps:` list
    let lost = false; // a line the walk could not place: every later flagged line is fatal
    const lose = () => { lost = true; return 'fatal'; };

    // A step key line's verdict (its content comment-stripped, at the step's key column).
    const stepKey = (c) => {
      if (/^<<[ \t]*:/.test(c)) return 'partial';
      const kv = splitKey(c);
      if (kv === null) return lose();
      if (STEP_READ_KEYS.has(kv.key) && hasAnchorOrAlias(c)) return 'partial';
      return kv.key === 'name' ? 'step-name' : 'harmless';
    };
    // A line inside a step list (walkSteps' walk), or null when it ends the list.
    const stepLine = (line, ind, dash) => {
      if (steps.stepIndent === null) {
        if (ind < keyIndent || (ind === keyIndent && !dash)) return null;
        if (!dash) return lose();
        steps.stepIndent = ind;
      }
      if (ind < steps.stepIndent || (ind === steps.stepIndent && !dash)) return ind <= keyIndent ? null : lose();
      if (ind === steps.stepIndent) {
        let sp = ind + 1;
        while (sp < line.length && (line[sp] === ' ' || line[sp] === '\t')) sp++;
        const content = stripCommentQuoteAware(line.slice(sp));
        steps.keyCol = null;
        if (content === '') return 'harmless';
        const tok = leadingAnchorToken(content);
        if (tok && tok.kind === '*') return tok.rest === '' ? 'alias-step' : lose();
        if (tok && tok.rest === '') return 'harmless';
        steps.keyCol = tok ? ind + 2 : sp; // the key's column in the line as rewritten
        return stepKey(tok ? tok.rest : content);
      }
      if (steps.keyCol === null) steps.keyCol = ind;
      if (ind < steps.keyCol) return lose();
      if (ind > steps.keyCol || dash) return 'harmless';
      return stepKey(stripCommentQuoteAware(line.slice(ind)));
    };
    // A line's verdict, read only when the line is flagged: 'fatal', 'partial',
    // 'alias-step', 'step-name' (harmless, placeholder name) or 'harmless'.
    // Unflagged lines only move the position.
    const judge = (line, ind, dash) => {
      if (lost) return 'fatal';
      if (jobIndent === null) jobIndent = ind;
      if (steps !== null) {
        const v = stepLine(line, ind, dash);
        if (v !== null) return v;
        steps = null;
      }
      if (ind < jobIndent) return lose();
      if (ind === jobIndent) {
        key = null;
        keyIndent = null;
        const m = JOB_ID.exec(line.slice(ind));
        jobId = m ? m[1] || m[2] || m[3] : null;
        if (!m || stripCommentQuoteAware(m[4]) !== '') return lose();
        return 'fatal';
      }
      if (jobId === null) return lose();
      if (keyIndent === null) keyIndent = ind;
      if (ind < keyIndent) return lose();
      if (ind > keyIndent || dash) {
        if (key === null) return lose();
        if (JOB_READ_KEYS.has(key)) return 'fatal';
        return 'harmless';
      }
      const c = stripCommentQuoteAware(line.slice(ind));
      const kv = splitKey(c);
      if (kv === null) return lose();
      key = kv.key;
      if (key === '<<') return 'fatal';
      if (key === 'steps' && kv.rest.trim() === '') steps = { stepIndent: null, keyCol: null };
      if (JOB_READ_KEYS.has(key)) return 'fatal';
      return 'harmless';
    };

    const out = lines.slice();
    const rewritten = new Set();
    const partial = new Set(); // insertion order is file order
    let scalarCol = null;
    for (let i = start + 1; i < end; i++) {
      const line = lines[i];
      if (line.trim() === '') continue;
      if (scalarCol !== null) {
        if (leadSpaces(line) > scalarCol) continue;
        scalarCol = null;
      }
      if (isSkippable(line)) continue;
      const ind = leadSpaces(line);
      const verdict = judge(line, ind, DASH.test(line));
      if (hasAnchorOrAlias(line)) {
        if (verdict === 'fatal') return FATAL;
        const next = verdict === 'alias-step' ? `${' '.repeat(ind)}- name: aliased step`
          : rewriteAnchorLine(line, verdict === 'step-name' ? 'aliased' : '{}');
        // The catch-all would give the same verdict (the next read of a null throws), so no test can go red on this branch alone.
        if (next === null) return FATAL;
        if (readsDraft(line) && !readsDraft(next)) return FATAL;
        if (verdict === 'partial' || verdict === 'alias-step') partial.add(jobId);
        out[i] = next;
        rewritten.add(i);
      } else if (hasLooseToken(line)) {
        return FATAL; // a token form hasAnchorOrAlias misses: no rewrite, and the walk cannot judge it
      }
      scalarCol = blockScalarColumn(out[i]);
    }
    if (regionReasons(out, start, end, 'jobs:').includes('anchor or alias in jobs:')) return FATAL;
    const joined = raw.map((r, i) => (rewritten.has(i) ? out[i] + (r.endsWith('\r') ? '\r' : '') : r)).join('\n');
    return { fatal: false, text: bom + joined, partialStepJobs: [...partial] };
  } catch {
    return FATAL;
  }
}

// A scalar's text from its inline value plus every deeper line before `end`, as
// {text, next, unread}; `next` is the first unread line, and `text` is always ''
// when `unread` is set.
//   - block (`|`) and folded (`>`) text: the trimmed lines joined by one space,
//     kept as written (no quoting applies);
//   - one quoted scalar spanning the whole value: readQuotedScalar, where a
//     quote that never closes or an undecodable escape sets `unread`;
//   - anything else, two quoted scalars or text after a closing quote included:
//     plain text, its comment-stripped lines joined by one space, as written.
//     A plain value whose first character is `!` is a YAML tag, not text (the
//     BRANCH_ITEM rule): it also sets `tagged`, which a caller that must not
//     read a tag as text checks.
function readJoinedScalar(lines, i, end, keyIndent, inline) {
  const v = stripCommentQuoteAware(inline);
  if (BLOCK_SCALAR.test(v)) {
    const parts = [];
    for (; i < end; i++) {
      const t = lines[i].trim();
      if (t === '') continue;
      const deeper = leadSpaces(lines[i]) > keyIndent;
      if (t.startsWith('#')) {
        if (deeper) parts.push(t);
        continue;
      }
      if (!deeper) break;
      parts.push(t);
    }
    return { text: parts.join(' ').trim(), next: i, unread: false };
  }
  // The value starts on the key's line, or else on the first deeper line. Its
  // trailing whitespace stays for readQuotedScalar (an escaped `\ ` before a
  // line break); the plain path's comment strip trims it.
  let first = v === '' ? '' : inline.trimStart();
  if (first === '') {
    for (; i < end; i++) {
      const t = lines[i].trim();
      if (t === '' || t.startsWith('#')) continue;
      if (leadSpaces(lines[i]) > keyIndent) { first = lines[i].trimStart(); i++; }
      break;
    }
    if (first === '') return { text: '', next: i, unread: false };
  }
  if (first[0] === '"' || first[0] === "'") {
    const quoted = readQuotedScalar(lines, i, end, keyIndent, first);
    if (quoted !== NOT_QUOTED) return quoted;
  }
  const parts = [stripCommentQuoteAware(first)];
  for (; i < end; i++) {
    const t = lines[i].trim();
    if (t === '' || t.startsWith('#')) continue;
    if (leadSpaces(lines[i]) <= keyIndent) break;
    parts.push(stripCommentQuoteAware(t));
  }
  return { text: parts.join(' ').trim(), next: i, unread: false, tagged: first[0] === '!' };
}

// Whether a one-line flow mapping `v` is one whole mapping: its outer `{` closes
// at v's last character and at no earlier one. flowMappingEntries' `balanced`
// alone also passes `{a} {b}` (depth returns to 0 and reopens) and ignores any
// text after the close. Quotes are tracked the way flowMappingEntries tracks them.
function flowMapSpansValue(v) {
  if (v[0] !== '{') return false;
  let depth = 0;
  let quote = null;
  for (let i = 0; i < v.length; i++) {
    const ch = v[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return i === v.length - 1;
  }
  return false;
}

// A trigger value given inline: '' / null / ~ / {} read as no sub-keys, a
// one-line flow mapping spanning the whole value as its entries; anything else
// is unreadable.
function readInlineTriggerKeys(value, line) {
  const v = value.trim();
  if (v === '' || v === 'null' || v === '~') return new Map();
  if (!flowMapSpansValue(v)) return null;
  const map = flowMappingEntries(v);
  if (map.keyless > 0) return null; // a colon-less sub-key would be dropped, never read
  return new Map(map.entries.map((e) => [e.key, { rest: e.value, line }]));
}

// The sub-keys of the push, pull_request and pull_request_target triggers, as
// Map<trigger, Map<subKey, {rest, line}>> (`rest` is the raw text after the
// sub-key's colon, `line` its line index), or the reason 'on: block not read'.
// Twin: readPullRequestWorkflow's `on:` walk (above) reads the same scalar,
// flow-list, flow-mapping and block forms for `types:` only. This one reads only
// trigger sub-keys and fails toward `unparsed` on any shape it cannot follow.
// `end` is the on: region's end (the indentless `- ` sequence rule included).
function readTriggerKeys(lines, onIdx, end) {
  const NOT_READ = 'on: block not read';
  const WANTED = new Set(['push', 'pull_request', 'pull_request_target']);
  const out = new Map();
  const rest = stripCommentQuoteAware(afterColon(lines[onIdx]));
  if (rest !== '') {
    if (rest.startsWith('[')) {
      if (!rest.endsWith(']')) return NOT_READ;
      const names = readFlowItems(rest.slice(1, -1));
      if (names === null) return NOT_READ;
      for (const n of names) if (WANTED.has(n)) out.set(n, new Map());
      return out;
    }
    if (rest.startsWith('{')) {
      if (!flowMapSpansValue(rest)) return NOT_READ;
      const map = flowMappingEntries(rest);
      // A colon-less entry (`{push, pull_request}`, implicit null values) is in
      // no `entries`, so it would read as no triggers: fail closed.
      if (map.keyless > 0) return NOT_READ;
      for (const e of map.entries) {
        if (!WANTED.has(e.key)) continue;
        const sub = readInlineTriggerKeys(e.value, onIdx);
        if (sub === null) return NOT_READ;
        out.set(e.key, sub);
      }
      return out;
    }
    const name = stripQuotes(rest);
    if (!TYPE_ITEM.test(name)) return NOT_READ;
    if (WANTED.has(name)) out.set(name, new Map());
    return out;
  }
  let triggerIndent = null;
  let sequence = false;
  for (let j = onIdx + 1; j < end; j++) {
    const line = lines[j];
    if (isSkippable(line)) continue;
    const indent = leadSpaces(line);
    if (triggerIndent === null) {
      triggerIndent = indent;
      sequence = DASH.test(line);
    }
    if (indent > triggerIndent) continue; // a trigger's sub-block, read below from its key line
    if (indent < triggerIndent) return NOT_READ;
    if (sequence) {
      const li = /^ *-[ \t]*(.*)$/s.exec(line);
      if (!li) return NOT_READ;
      const item = stripCommentQuoteAware(li[1]);
      if (!BLOCK_ITEM.test(item)) return NOT_READ;
      if (WANTED.has(stripQuotes(item))) out.set(stripQuotes(item), new Map());
      continue;
    }
    if (DASH.test(line)) continue; // an indentless sequence value of the key above
    const kv = splitKey(line.slice(indent));
    if (!kv) return NOT_READ;
    if (!WANTED.has(kv.key)) continue;
    const inline = stripCommentQuoteAware(kv.rest);
    if (inline !== '') {
      const sub = readInlineTriggerKeys(inline, j);
      if (sub === null) return NOT_READ;
      out.set(kv.key, sub);
      continue;
    }
    const sub = new Map();
    let subIndent = null;
    for (let k = j + 1; k < end; k++) {
      const l = lines[k];
      if (isSkippable(l)) continue;
      const ind = leadSpaces(l);
      if (ind <= triggerIndent) break;
      if (subIndent === null) subIndent = ind;
      if (ind > subIndent) continue;
      if (ind < subIndent) return NOT_READ;
      if (DASH.test(l)) continue; // an indentless sequence value of the sub-key above
      const skv = splitKey(l.slice(ind));
      if (!skv) return NOT_READ;
      sub.set(skv.key, { rest: skv.rest, line: k });
    }
    out.set(kv.key, sub);
  }
  return out;
}

// push's `branches:` items, or null when they cannot be read: a one-line flow
// list, a scalar, or a block list read like readBlockTrigger's.
function readBranchItems(lines, entry, end) {
  const v = stripCommentQuoteAware(entry.rest);
  const items = [];
  if (v.startsWith('[')) {
    if (!v.endsWith(']')) return null;
    for (const raw of v.slice(1, -1).split(',')) {
      const it = raw.trim();
      if (it === '') continue;
      if (!BRANCH_FLOW_ITEM.test(it)) return null;
      items.push(stripQuotes(it));
    }
    return items;
  }
  if (v !== '') return BRANCH_ITEM.test(v) ? [stripQuotes(v)] : null;
  const ind = leadSpaces(lines[entry.line]);
  // An empty value inside a one-line flow mapping has no block list beneath it.
  const own = splitKey(lines[entry.line].slice(ind));
  if (!own || own.key !== 'branches') return null;
  for (let k = entry.line + 1; k < end; k++) {
    const l = lines[k];
    if (isSkippable(l)) continue;
    const im = /^ *-[ \t]+(.*)$/s.exec(l);
    if (leadSpaces(l) < ind || !im) break;
    const it = stripCommentQuoteAware(im[1]);
    if (!BRANCH_ITEM.test(it)) return null;
    items.push(stripQuotes(it));
  }
  return items.length > 0 ? items : null;
}

// A step list under `steps:` (key at `keyIndent`, items deeper or an
// indentless `- ` sequence at it): the number of `if:` keys at each step's key
// column, or null when the list's shape cannot be followed. Deeper lines (a
// `with:` child, a `run: |` script) are skipped. Step content at a key column
// that is no `key:` entry (a flow-mapping step `- {if: x}`, a stray scalar) is
// unreadable, never "a step with no if:".
function walkSteps(lines, i, end, keyIndent) {
  let stepIndent = null;
  let stepKeyCol = null;
  let count = 0;
  // The last key read in this step, so that a `- ` line at the key column can be
  // its indentless sequence value: 'key' when its value is empty and nothing has
  // been read under it yet, 'seq' once such a `- ` line has made its value a
  // sequence, null when its value is inline, or a deeper line made it a nested
  // node, or no key was read.
  let open = null;
  // Reads one step key: counts an `if:`, records whether its value is empty, and
  // returns false when the content is no `key:` entry.
  const readKey = (content) => {
    const kv = splitKey(content);
    if (kv === null) return false;
    if (kv.key === 'if') count++;
    open = stripCommentQuoteAware(kv.rest) === '' ? 'key' : null;
    return true;
  };
  for (; i < end; i++) {
    const line = lines[i];
    if (isSkippable(line)) continue;
    const ind = leadSpaces(line);
    const dash = DASH.test(line);
    if (stepIndent === null) {
      if (ind < keyIndent || (ind === keyIndent && !dash)) break;
      if (!dash) return null;
      stepIndent = ind;
    }
    if (ind < stepIndent || (ind === stepIndent && !dash)) {
      if (ind <= keyIndent) break;
      return null;
    }
    if (ind === stepIndent) {
      const after = line.slice(ind + 1);
      const sp = /^[ \t]*/.exec(after)[0].length;
      const content = after.slice(sp);
      if (content === '' || content.startsWith('#')) {
        stepKeyCol = null; // the item's keys start on the next line
        open = null;
      } else {
        stepKeyCol = ind + 1 + sp;
        if (!readKey(content)) return null;
      }
      continue;
    }
    if (stepKeyCol === null) stepKeyCol = ind;
    if (ind < stepKeyCol) return null;
    if (ind === stepKeyCol) {
      // A `- ` line at the key column is an indentless sequence value of the key
      // above when that key's value is empty (valid YAML). Before any key, after
      // a key with a scalar value, or after a deeper value, it is unreadable.
      if (dash) {
        if (open === null) return null;
        open = 'seq';
        continue;
      }
      if (!readKey(line.slice(ind))) return null;
    } else if (open === 'key') {
      open = null; // a deeper line: the empty key's value is a nested node
    }
  }
  return { count, next: i };
}

// The jobs under `jobs:` (region lines (jobsIdx, end)), in one forward pass with
// a persistent index: never a rescan from `jobs:` per job. `withRunsOn` adds each
// job's `runsOn`: its `runs-on:` value when a plain scalar written on the key's
// own line with no deeper line under it, as written (comment dropped), else null.
function readJobs(lines, jobsIdx, end, unparsed, withRunsOn = false) {
  const NOT_READ = 'jobs: not read';
  // Any shape this walk cannot follow drops every job read so far.
  const notRead = () => { unparsed.push(NOT_READ); return []; };
  const inline = stripCommentQuoteAware(afterColon(lines[jobsIdx]));
  if (inline !== '') return notRead();
  const jobs = [];
  const starts = []; // each job's id line index, for its draftReference span
  let jobIndent = null;
  let i = jobsIdx + 1;
  while (i < end) {
    const line = lines[i];
    if (isSkippable(line)) { i++; continue; }
    const ind = leadSpaces(line);
    if (jobIndent === null) jobIndent = ind;
    const m = ind === jobIndent ? JOB_ID.exec(line.slice(ind)) : null;
    if (!m || stripCommentQuoteAware(m[4]) !== '') return notRead();
    const job = { id: m[1] || m[2] || m[3], if: null, stepIfCount: 0, concurrency: false, draftReference: false };
    if (withRunsOn) job.runsOn = null;
    jobs.push(job);
    starts.push(i);
    i++;
    let keyIndent = null;
    // The last job key read, as walkSteps' `open`: 'key' (empty value, nothing
    // read under it yet), 'seq' (its value is an indentless sequence) or null.
    let open = null;
    while (i < end) {
      const l = lines[i];
      if (isSkippable(l)) { i++; continue; }
      const kind = leadSpaces(l);
      if (kind <= jobIndent) break;
      if (keyIndent === null) keyIndent = kind;
      if (kind < keyIndent) return notRead();
      if (kind > keyIndent) { // a deeper line of a key not read here
        if (open === 'key') open = null; // the empty key's value is a nested node
        i++;
        continue;
      }
      if (DASH.test(l)) {
        // An indentless sequence value of the key above when that key's value is
        // empty; before any key, after a key with a scalar value, or after a
        // deeper value, unreadable.
        if (open === null) return notRead();
        open = 'seq';
        i++;
        continue;
      }
      const kv = splitKey(l.slice(kind));
      if (!kv) return notRead();
      const value = stripCommentQuoteAware(kv.rest);
      open = value === '' ? 'key' : null;
      i++;
      if (kv.key === 'if') {
        const r = readJoinedScalar(lines, i, end, keyIndent, kv.rest);
        i = r.next;
        open = null; // its value, inline or on deeper lines, is read
        // empty, unread, or a bare `!` YAML tag (quoted '!x' and ${{ !x }} are text)
        if (r.text === '' || r.tagged) unparsed.push(`job ${job.id} if: not read`);
        else job.if = r.text;
      } else if (kv.key === 'concurrency') {
        job.concurrency = true;
      } else if (kv.key === 'runs-on' && withRunsOn) {
        let k = i;
        while (k < end && isSkippable(lines[k])) k++;
        const continued = k < end && leadSpaces(lines[k]) > keyIndent;
        const plain = value !== '' && !NOT_PLAIN_START.includes(value[0]) && !('-?:'.includes(value[0]) && (value.length === 1 || isBlank(value[1])));
        job.runsOn = plain && !continued ? value : null;
      } else if (kv.key === 'steps') {
        if (value === '') {
          const r = walkSteps(lines, i, end, keyIndent);
          if (r === null) return notRead();
          job.stepIfCount = r.count;
          i = r.next;
          open = null; // the step list, deeper or indentless, is read
        } else if (value !== '[]') {
          return notRead();
        }
      }
    }
  }
  if (jobs.length === 0) unparsed.push(NOT_READ);
  jobs.forEach((job, n) => {
    const to = n + 1 < starts.length ? starts[n + 1] : end;
    for (let k = starts[n]; k < to; k++) {
      if (!lines[k].trim().startsWith('#') && DRAFT_REF.test(stripCommentQuoteAware(lines[k]))) { job.draftReference = true; break; }
    }
  });
  return jobs;
}

// The workflow-level `concurrency:` (region lines [idx, end)) as one of
// 'no-cancel' | 'cancel-true' | 'cancel-false' | 'cancel-expression', or null
// after pushing the reason it could not be read.
function readConcurrency(lines, idx, end, unparsed) {
  // YAML 1.2's core schema reads true/True/TRUE and false/False/FALSE as booleans.
  const cancel = (raw) => {
    const v = stripCommentQuoteAware(raw);
    if (['true', 'True', 'TRUE'].includes(v)) return 'cancel-true';
    if (['false', 'False', 'FALSE'].includes(v)) return 'cancel-false';
    if (v.includes('${{')) return 'cancel-expression';
    unparsed.push('cancel-in-progress value not read');
    return null;
  };
  const inline = stripCommentQuoteAware(afterColon(lines[idx]));
  if (inline.startsWith('{')) {
    if (!flowMapSpansValue(inline)) { unparsed.push('concurrency not read'); return null; }
    const map = flowMappingEntries(inline);
    // A colon-less entry (`{group, cancel-in-progress}`) is in no `entries`: unread, never no-cancel.
    if (map.keyless > 0) { unparsed.push('concurrency not read'); return null; }
    const e = map.entries.find((x) => x.key === 'cancel-in-progress');
    return e ? cancel(e.value) : 'no-cancel';
  }
  if (inline !== '') return 'no-cancel';
  let subIndent = null;
  for (let k = idx + 1; k < end; k++) {
    const l = lines[k];
    if (isSkippable(l)) continue;
    const ind = leadSpaces(l);
    if (subIndent === null) subIndent = ind;
    if (ind < subIndent) { unparsed.push('concurrency not read'); return null; }
    if (ind > subIndent) continue;
    const kv = splitKey(l.slice(ind));
    if (kv && kv.key === 'cancel-in-progress') return cancel(kv.rest);
  }
  if (subIndent === null) { unparsed.push('concurrency not read'); return null; }
  return 'no-cancel';
}

// Never throws. Reasons in `unparsed` arrive in detection order, deduped.
// `opts.prTriggers` (#6452, opt-in so no existing caller sees a new field): also
// return `prTriggers`, the PR trigger names the on: block lists, in the order
// pull_request, pull_request_target — null when the on: block was not read.
// `opts.runsOn` (#6452, opt-in the same way): each job also carries `runsOn`
// (readJobs).
function readWorkflowShape(text, opts = {}) {
  const withTriggers = opts !== null && typeof opts === 'object' && opts.prTriggers === true;
  const withRunsOn = opts !== null && typeof opts === 'object' && opts.runsOn === true;
  const out = withTriggers ? { ...emptyWorkflowShape(), prTriggers: null } : emptyWorkflowShape();
  if (typeof text !== 'string' || !text) return { ...out, unparsed: ['no on: block'] };
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = text.split(/\r?\n/);
  const unparsed = [];

  // Top-level lines: col 0, not blank, not a comment. A region runs from its key
  // line to the line before the next top-level line; on:'s region also keeps an
  // indentless `- ` sequence (readPullRequestWorkflow's rule).
  const tops = [];
  for (let i = 0; i < lines.length; i++) {
    const c = lines[i][0];
    if (c !== undefined && c !== ' ' && c !== '\t' && c !== '#' && lines[i].trim() !== '') tops.push(i);
  }
  const region = (re, keepDash) => {
    const t = tops.findIndex((i) => re.test(lines[i]));
    if (t < 0) return null;
    let n = t + 1;
    while (keepDash && n < tops.length && /^-(?:[ \t]|$)/.test(lines[tops[n]])) n++;
    return { start: tops[t], end: n < tops.length ? tops[n] : lines.length };
  };
  const onR = region(/^(?:on|'on'|"on")[ \t]*:/, true);
  const jobsR = region(/^(?:jobs|'jobs'|"jobs")[ \t]*:/, false);
  const concR = region(/^(?:concurrency|'concurrency'|"concurrency")[ \t]*:/, false);
  const nameR = region(/^(?:name|'name'|"name")[ \t]*:/, false);
  // Pushes a region's tab and anchor-or-alias reasons; true when there are none,
  // so the region may be read.
  const regionClear = (r, label) => {
    const reasons = regionReasons(lines, r.start, r.end, label);
    unparsed.push(...reasons);
    return reasons.length === 0;
  };

  // A name: region with a tab or an anchor/alias leaves `name` null, never a
  // literal like '*n', and reports the region reason like the other regions. A
  // quoted name that never closes or holds an undecodable escape, or a plain
  // value led by `!` (a YAML tag), is `name: not read`; an empty name is simply
  // absent.
  if (nameR && regionClear(nameR, 'name:')) {
    const r = readJoinedScalar(lines, nameR.start + 1, nameR.end, 0, afterColon(lines[nameR.start]));
    if (r.unread || r.tagged) unparsed.push('name: not read');
    out.name = r.text === '' || r.tagged ? null : r.text;
  }

  if (!onR) {
    unparsed.push('no on: block');
  } else if (regionClear(onR, 'on:')) {
    const triggers = readTriggerKeys(lines, onR.start, onR.end);
    if (typeof triggers === 'string') {
      unparsed.push(triggers);
    } else {
      // prFilters merges both PR triggers' filter keys; prFiltersByTrigger keeps
      // each trigger's own, so a report can name the trigger carrying a filter.
      const filters = new Set();
      for (const t of ['pull_request', 'pull_request_target']) {
        const own = [...(triggers.get(t) || new Map()).keys()].filter((k) => PR_FILTER_KEYS.includes(k)).sort();
        for (const k of own) filters.add(k);
        if (own.length > 0) out.prFiltersByTrigger[t] = own;
      }
      out.prFilters = [...filters].sort();
      if (withTriggers) out.prTriggers = ['pull_request', 'pull_request_target'].filter((t) => triggers.has(t));
      const push = triggers.get('push');
      if (push) {
        out.pushTrigger = true;
        out.pushBranchesIgnore = push.has('branches-ignore');
        out.pushTags = push.has('tags') || push.has('tags-ignore');
        if (push.has('branches')) {
          const items = readBranchItems(lines, push.get('branches'), onR.end);
          if (items === null) unparsed.push('push branches not read');
          else out.pushBranches = items.length === 1 && items[0] === '**' ? 'all' : 'some';
        }
      }
    }
  }

  // readPullRequestWorkflow throws on a stray `\r` or U+2028 left on its `on:`
  // line; that read is unparsed here, never a throw out of this reader.
  let pr = null;
  try { pr = readPullRequestWorkflow(text); } catch {}
  if (pr === null) {
    unparsed.push('pull_request trigger not read');
  } else {
    out.prTrigger = pr.prTrigger;
    out.types = pr.types;
    out.typesDeclared = pr.typesDeclared;
    out.draftReference = pr.draftReference;
    if (pr.unparsed) unparsed.push('pull_request trigger not read');
  }

  if (!jobsR) {
    unparsed.push('no jobs: key');
  } else if (regionClear(jobsR, 'jobs:')) {
    out.jobs = readJobs(lines, jobsR.start, jobsR.end, unparsed, withRunsOn);
  }

  if (concR && regionClear(concR, 'concurrency:')) {
    const c = readConcurrency(lines, concR.start, concR.end, unparsed);
    if (c !== null) out.concurrency = c;
  }

  out.unparsed = [...new Set(unparsed)];
  return out;
}

// The repository's default branch — skills/_shared/integration-branch.md's
// rank-5 GitHub-default half, in code: gh's defaultBranchRef, else the local
// origin/HEAD symref (what a clone records), else null. Never throws.
//
// Accepted asymmetry (branch (3)/(4) below): resolveIntegrationBranch answers
// from policy.yml, else the local origin/HEAD symref; this function prefers
// gh's live defaultBranchRef first, THEN the same local origin/HEAD fallback.
// A stale local origin/HEAD (e.g. after a remote default-branch rename) can
// therefore make the two disagree online vs. offline — the mismatch fails
// toward `off`, never toward the stricter `merge-when-green`.
//
// `env` (optional) is the environment both children run in, `stderr` (optional) receives
// ghOptions' GitHub Enterprise note, and `homeDir` (optional, a function) is read only if gh's
// hosts.yml lookup falls through to the home directory.
function readDefaultBranch(repoRoot, env, homeDir, stderr) {
  const opts = { cwd: repoRoot, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, encoding: 'utf8', windowsHide: true, ...(env ? { env } : {}) };
  const ghDeps = injectedGhDeps({ env, stderr, homeDir });
  try {
    // windowsHide restated in the call: the windows-hide scan reads a bare
    // opts, never one wrapped in ghOptions (#4505's GH_HOST seam). The gh call
    // takes the shared gh-timeout-ms ladder (#4856); the local git fallback keeps 5000.
    const run = (args) => execFileSync('gh', args, ghOptions(args, { ...opts, timeout: sharedPrimitives.GH_TIMEOUT_MS, windowsHide: true }, ghDeps));
    const name = readRepoIdentity({ run, cwd: repoRoot, env, homeDir }).defaultBranch;
    if (name) return name;
  } catch {}
  try {
    const ref = execFileSync('git', ['rev-parse', '--abbrev-ref', 'origin/HEAD'], opts).trim();
    const name = ref.replace(/^origin\//, '');
    if (name) return name;
  } catch {}
  return null;
}

// The four-branch ladder — first match wins, no fall-through. `deps` lets tests
// inject each lookup; production callers pass nothing.
//   (1) integration-model resolves local-merge          -> off
//   (2) no PR-triggered CI under .github/workflows       -> off
//   (3) integration branch is the repo's default branch -> merge-when-green
//   (4) any other (non-default) integration branch       -> off
// Prose statement of record: skills/_shared/policy-schema-coverage.md's coverage block.
// integration-model per skills/_shared/integration-model.md; the branch pair
// per skills/_shared/integration-branch.md via the shared resolvers, never a
// hand-rolled detection. Any lookup failure resolves toward off.
// `deps.env`, `deps.homeDir` and `deps.stderr` (optional) are handed to the lookups this
// function owns, i.e. the ones the caller did not inject: all three to the integration-model
// lookup and the default-branch lookup, `env` alone to the integration-branch lookup. A key
// absent from deps is absent from what is handed on.
function deriveMergeVerification(repoRoot, deps = {}) {
  const injected = pickInjected(deps);
  const anyInjected = Object.keys(injected).length > 0;
  const integrationModel = deps.integrationModel
    || (anyInjected ? (r) => resolveIntegrationModel(r, injected) : resolveIntegrationModel);
  const readWorkflows = deps.readWorkflows || readWorkflowFiles;
  const integrationBranch = deps.integrationBranch
    || (deps.env ? (r) => resolveIntegrationBranch(r, undefined, { env: deps.env }) : resolveIntegrationBranch);
  const defaultBranch = deps.defaultBranch
    || (anyInjected ? (r) => readDefaultBranch(r, deps.env, deps.homeDir, deps.stderr) : readDefaultBranch);

  let model;
  try { model = integrationModel(repoRoot); } catch { return 'off'; }
  if (model === 'local-merge') return 'off';                       // (1)

  if (!hasPullRequestCi(repoRoot, { readWorkflows })) return 'off'; // (2)

  let target;
  let fallback;
  try {
    // #1688: resolveIntegrationBranch's policy-configured path can now
    // return an `origin/{name}` remote-tracking ref (preferRemoteTrackingRef,
    // worktree-reap.js). `fallback` below is always bare (readDefaultBranch
    // strips any `origin/` prefix itself), so `target` needs the same
    // normalization or a policy-configured integration branch that matches
    // the default branch silently reads as (4) instead of (3) below.
    target = bareIntegrationName(integrationBranch(repoRoot));
    fallback = defaultBranch(repoRoot);
  } catch {
    return 'off';
  }
  if (!target || !fallback) return 'off';
  return target === fallback ? 'merge-when-green' : 'off';         // (3) / (4)
}

// The one resolution path is bin/resolve-policy.js: explicit policy.yml value
// (ordinary enum validation) wins, an invalid value stays visible as
// `invalid: true` (never silently re-derived), and only an *absent* key reaches
// deriveMergeVerification. There is deliberately no in-process resolver twin
// here — the merge sites read the lever through the CLI (`--run … --values
// merge-verification`, _shared/pr-first-merge.md Step 2.5), so a second
// resolver would carry a second contract with no consumer.

// readDefaultBranch stays internal: deriveMergeVerification's callers inject
// `deps.defaultBranch` when they need a stand-in, and nothing imports the
// real lookup on its own.
module.exports = {
  workflowHasPullRequestTrigger, readWorkflowFiles, hasPullRequestCi,
  DEFAULT_PR_TYPES, readPullRequestWorkflow, readyRequirement,
  deriveMergeVerification, PR_TRIGGERS,
  readWorkflowShape, DRAFT_REF, PR_FILTER_KEYS, normalizeJobAnchors,
};
