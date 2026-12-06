# Decisions layer — resolving the decision files a critic or a build reads

Read by design-wrapper `review` mode Step 3.8 (d)/(e) (`modes/review.md`) and `pre-build` mode Step 4 (`modes/pre-build.md`), only when they reach the decisions layer. Which files belong to the layer, and which one wins a conflict, is `../_shared/design-craft.md`'s **The two source classes** and **The authority rule**; this file says how to resolve them, what the resolver returns, what to do when it fails, and how a review critic is briefed with each part (#6749).

## Run the resolver

Resolve a session temp path for the changed-file list:

`node "${CLAUDE_PLUGIN_ROOT}/bin/session-tmp-resolve.js" CHANGED_LIST=design-decisions-changed.txt`

It prints `CHANGED_LIST="<session tmp dir>/design-decisions-changed.txt"`. Write the caller's resolved changed files there with the Write tool, one path per line, then run once:

`node "${CLAUDE_PLUGIN_ROOT}/bin/design-decisions.js" --root "{repo}" --changed-files "{CHANGED_LIST}"`

`{repo}` is the resolved absolute repository path; `{CHANGED_LIST}` is the printed path, substituted bare. Nothing is written to disk.

## Output

Exit 0 prints one JSON object, indented over many lines. An over-budget part's outline makes it as long as the layer is large; when the Bash tool saves a long output to a file instead of showing it, Read that file with offset/limit until the object is whole — never treat a saved output as a failure. It holds:

- `root` — the resolved repository root.
- `decisionsDir` — `{value, status, reason?, scanned, invalid}` for policy key `design-decisions-dir`. `status` is `unset`, `ok`, `missing`, `not-a-directory`, `outside-root`, `unreadable`, or `invalid` (a bad policy value — nothing scanned, never read as unset). Every `reason` reads `CODE: detail`.
- `remedyRoute` — `{value, invalid}` for policy key `design-decision-remedy`.
- `parts` — one entry per file to read: `role` (`design` for `DESIGN.md`, `sidecar` for `.impeccable/design.json`, `scoped` for a scoped decision file), `path` (absolute), `rel` (repo-relative), `bytes`, `lines`, `longestLine`, `delivery` (`full` or `excerpts`); a scoped part adds `covers` (its globs) and `matched` (the changed files they match); an `excerpts` part adds `excerpt: {frontmatter, sections, outline, longLines}` — 1-based inclusive line ranges for the frontmatter and for each section naming a changed file (by its repo path, or by its basename stem, case-insensitively — or, when that stem is a framework-generic name such as `+page` or `index`, or two characters or fewer, by its nearest directory that is not, skipping `(group)` and `[param]` segments), a section whose heading line itself names the file running through its subsections and one named only in its body text covering just its own lines, every heading with its range, and the line numbers over 2,000 characters inside those ranges. A file with no heading at all (the sidecar, or heading-less markdown) has an empty outline, and its sections are instead its whole length after the frontmatter in pages of at most 2,000 lines, each headed `no headings: lines {start}-{end}` with an empty `matchedBy`.
- `uncovered` — scoped files whose `covers:` is missing or does not parse, each `{rel, reason}`.
- `unreadable` — decision files that exist but could not be read, each `{role, rel, path, reason}`.
- `changedOutsideRoot` — changed files outside `root`, matched against nothing.
- `totals` — `{files, bytes}` over `parts`.

A part is `full` only when the Read tool can take it whole — at most the byte budget (Read's 25,000-token cap at 2.1 B/token), at most 2,000 lines, no line over 2,000 characters. Anything larger is `excerpts`.

## Failure handling

Never a stop: every failure degrades to a smaller layer and one log line per `../_shared/auto-decision-log.md`.

| Call | Failure | Next move | Log |
|---|---|---|---|
| resolver | exit 2 | fall back: resolve `DESIGN.md` (three-path lookup) and the sidecar by hand and send the fallback brief below; a plugin defect, so also surface it once in the run's output | `SCANNED {time} — {step}: decisions resolver exit 2 ({stderr first line}) — two-file layer, size unknown. Reversibility: n/a.` |
| resolver | exit 1 or any other non-zero | same fallback | same line with the exit code |
| resolver | exit 0, stdout not one JSON object | same fallback, reason `unparseable resolver output` | same line |
| fallback | needs the remedy route | read it once: `node "${CLAUDE_PLUGIN_ROOT}/bin/resolve-policy.js" design-decision-remedy` (no `--run`; the key is `policy.yml`-only) and use the envelope's `value` as `remedyRoute.value`; if that read fails, use the neutral route | on a failed read, append `; remedy route unread ({reason}) — neutral route` to the resolver-failure line |
| resolver | `remedyRoute.invalid: true` | read as unset | `SCANNED … design-decision-remedy invalid — neutral route` |
| resolver | `decisionsDir.status` not `ok`/`unset` | proceed with `DESIGN.md` and the sidecar; no scoped file | `SCANNED … design-decisions-dir {status}: {reason}` |
| resolver | an `unreadable` entry | send its unreadable sentence; it joins `decisions_layer.unreadable` | `SCANNED … decision file {rel} unreadable: {reason}` |
| resolver | a file in `uncovered` | never sent; it joins `decisions_layer.uncovered` | none (the summary line names it) |

## Critic brief

One entry per part, in `parts` order, then one per `unreadable` entry, each with its absolute `path`:

- **Two-file full layer** (`DESIGN.md` and the sidecar, whichever exist and are `full`): the absolute paths, then "Read these files first, before judging — DESIGN.md, then .impeccable/design.json when both are listed."
- **Full scoped part:** `{path} — a scoped decision file; it speaks only for the changed files its covers: globs match: {covers} (matched here: {matched}). Read it after DESIGN.md and the sidecar; where it and DESIGN.md conflict, DESIGN.md wins.`
- **Excerpts part** (any role), this block, filled from its `excerpt`:

```
{path} — PARTIAL: this file is over the Read tool's single-read limit; what follows is an excerpt, not the whole file.
Read these line ranges with Read's offset/limit: {start}-{end} (frontmatter), {start}-{end} ({heading}), …
Outline (every heading with its lines): {heading} {start}-{end}; …
Lines over 2,000 characters, which Read truncates: {N}, … — read each whole with Bash: sed -n '{N}p' '{path}' | cut -c1-20000, then cut -c20001-40000, and so on.
Before claiming this file is silent on anything, Grep the whole file — the ranges above are not all of it.
```

  Omit the long-lines line when `longLines` is empty, and the frontmatter range when `frontmatter` is null. `{path}` in the `sed` command is single-quoted, with any `'` in it written `'\''`: a scoped file's name is the project's, and inside double quotes a `$(…)` or a backtick in it would run.
- **Unreadable entry** (from `unreadable`, never in `parts`): `{path} exists but could not be read ({reason}) — make no claim that it is silent.`
- **Fallback** (resolver failed): the two-file instructed read plus `Their size is unknown: Grep a file whole before claiming it is silent on anything.`

## Remedy line

A critic `decisions` finding's remedy is `record it in {file} — {route}`; review mode Step 4 composes it into the finding's `remedy`, and Step 5.5 writes it as the staged item's `Remedy:` line. `{file}` is the finding's decision file, repo-relative, exactly as the resolver reported it (`rel`): match the row's `Path` to a part by its absolute `path` or its repo-relative `rel` to take its `rel` and `role` (in the fallback, `DESIGN.md` is `design` and the sidecar is `sidecar`). `{route}` is the resolver's `remedyRoute.value` (policy key `design-decision-remedy`) when it is a non-empty string; otherwise the neutral default for `{file}`'s role:

| `{file}`'s role | Neutral `{route}` |
|---|---|
| `design` (`DESIGN.md`) or `sidecar` | `edit it by hand, or run /impeccable:impeccable document` |
| `scoped` | `edit it by hand` — upstream's `document` verb cannot edit a scoped file |

`remedyRoute.invalid: true` reads as unset and logs the failure table's `SCANNED` line. The absence-nudge keeps `/claude-tweaks:design-wrapper explore`. No route makes the wrapper write a decision file.
