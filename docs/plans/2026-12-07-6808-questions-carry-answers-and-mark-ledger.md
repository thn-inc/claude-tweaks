# Open Items — Questions carry their answers and the mark (#6808)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | build | SDD ruling (procedural) carried as audit, not staged: per-task review tiers set by the controller from the plan's Review risk lines (Capable for tasks 2, 3, 5; Standard for 1, 4, 6) because plan-audit --task-markers could not parse the plan's tasks | observation | — |
| 2 | build | SDD parked — question.answerRows orders rows by WORDS key order while the Accept comment prints ACCEPT_OFFERS order; Ruling: keep answerRows per the spec's API, Accept calls it per word so AC6 holds; upheld by the final review | observation | — |
| 3 | build | Final review observation (outside this spec): a hold rule passed in the description (the third-trip-back ranRule #6809 will pass) goes into question.rule without s.scrub/quiet while the comment line is scrubbed; no caller passes rule today — for #6809 to scrub when it starts passing one | observation | — |
