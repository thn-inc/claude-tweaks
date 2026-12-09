# Dispatch Step 3 — Shipped-Candidate Exclusion Report

Referenced by `skills/dispatch/SKILL.md` Step 3 (refs #1984).

Read this run's session-scoped
`dispatch-exclusions.json` (`bin/lib/dispatch/exclusions.js`'s `readExclusions`), filtered to `reason: 'shipped'` entries (`records: [number], detail: {pr,
signals}` each). Non-empty: render one line per entry — `#{number} excluded — already shipped by
merged PR #{pr} ({signals}); a Close proposal is staged in this firing's run dir for approval.` —
same convention as the reports above.
