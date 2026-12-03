# Open Items — The engine's Review worker sometimes replies in prose instead of its JSON (#6483)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling — a parsed Review reply is JSON.parse-d twice (the suffix case three times), kept as is: ratify or reverse at the Review Console (staged/sdd-ruling-1.md) | accepted | Ratified at the Review Console (auto-resolved at unattended): the double JSON.parse of a reply capped at 64 KiB is kept; the final reviewer judged it negligible |
| 2 | review | Ownability (low) findings.js:44 — jsonText comment did not say why only the first line-starting { is tried or that two candidates must fail | fixed | Comment extended in b65a7f99d |
| 3 | review | Test quality (low) findings.js:49 — column-0 candidate rule not pinned (a trimStart mutant passed) | fixed | Indented-object fixture added in b65a7f99d; red under the trimStart mutant |
| 4 | review | Test quality (low) review.test.js:233 — no test for a broken json fence followed by a valid bare object | fixed | Broken-fence fixture added in b65a7f99d; red under a fence-fallback mutant |
| 5 | review | Test quality (low) review.test.js:245 — two-objects fixture did not isolate two valid candidates | fixed | Two-valid-objects fixture added in b65a7f99d; red under a last-candidate mutant |
| 6 | review | Test quality (low) findings.js:47 — whole-text parse is behaviourally redundant | accepted | Not fixed: deliberate fast path documented as rule order; no behaviour to pin |
| 7 | review | Test quality (low) review.test.js:233 — one test carries many assertions | accepted | Not fixed: the file's house style; each assertion carries its .why message |
| 8 | review | Convention (low) findings.js:52 — suffix check could reuse parseJson | accepted | Not fixed: parseJson returns null on failure and cannot tell it from a valid JSON null; false positive |
| 9 | review | Test quality (info) review.test.js:253 — braces-in-prose case discriminates the line-start rule | accepted | Observation only; no action |
