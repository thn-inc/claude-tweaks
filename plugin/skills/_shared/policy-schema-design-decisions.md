<!-- Sibling of `_shared/policy-schema.md` — its "## Design decisions" lever-table detail, split out so the index file keeps headroom under the Read rail. -->

## Design decisions

| Key | Canonical home | Owner skill(s) | Default | Meaning |
|---|---|---|---|---|
| `design-decisions-dir` | `policy.yml` | `/claude-tweaks:design-wrapper` review mode Step 3.8 (d) and pre-build mode Step 4, via `bin/design-decisions.js` | unset (`null`) | A repo-relative directory of design-decision files. Each `*.md` file in it declares the changed files it governs with a frontmatter `covers:` list of repo-relative globs. Unset resolves `null` (source `default`); set resolves the value with quotes stripped and whitespace kept; an unclosed quote or a blank quoted value resolves `null` with `invalid: true`, never a truncated path. `policy.yml` only (`policyOnly`): a run config never applies. |
| `design-decision-remedy` | `policy.yml` | `/claude-tweaks:design-wrapper` review mode Steps 4 and 5.5, via the resolver's `remedyRoute` | unset (`null`) | Prose saying how this project records a design decision review flagged; shown on each staged decision item's remedy line. Unset resolves `null` (source `default`); set resolves the value with quotes stripped and whitespace kept; an unclosed quote or a blank quoted value resolves `null` with `invalid: true`, never a truncated sentence. `policy.yml` only (`policyOnly`): a run config never applies. |
