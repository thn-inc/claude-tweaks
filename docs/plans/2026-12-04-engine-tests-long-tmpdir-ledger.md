# Open Items — Five engine tests fail when the temporary folder's path is long (#6564)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | ops | Pre-flight branch divergence: origin/main was 2 commits ahead of local main at run start | observation | Post-creation catch-up fast-forwarded the worktree to origin/main 2989e33bb2; nothing left to do |
| 2 | build/skill | engine-output-path-scrubbing enrichment: its 'Assert the scrubbed path' section names cut200/shownPath/printedLine in allowance.test.js only; #6564 adds a shared tests/bin-lib/engine/cut-text.js cut(text, max) and a two-regime rule (regime from the uncut length built from inputs; boundaries must match the product exactly — collapse folds the double space after #N, firstLine reads 256 bytes without the newline), and shows the printed line drops a 200-cut piece that is a prefix of HOME | observation | Carried to wrap-up's Skills curation row |
