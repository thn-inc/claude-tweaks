# Open Items — engine answers: the question's own description of an answer is accepted as its note (#6575)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | review | Low Correctness (gap-sweep, tiebreak-confirmed): a take-out description copied from the rendered issue page (backticks stripped) was accepted as the note — answers.js:49 | fixed | Fixed in 40158622a: DESCRIPTIONS also holds each text without backticks; the WORDS loop test now checks the rendered form (red with the fix reverted). |
| 2 | review | Low Test quality (3f, reproduced): placeholder strip at answers.js:78 pinned only for change — no take-out placeholder, placeholder-plus-text, CRLF or next-line copy cases | fixed | Fixed in 40158622a: four cases added to the placeholder test. |
| 3 | review | Info Test quality (3f, tiebreak-confirmed): held-item refusal test never showed a real answer after the refused copy (answers.js:378) | fixed | Fixed in 40158622a: the test now posts /answer stop after the refusal and asserts the item stops. |
| 4 | wrap-up | Reflect (fresh start): question layout could set each answer's usage apart from its description, stopping the copy at its source | deferred | Defer-reason: tangential — digest #6418 comment 7420318618 |
| 5 | wrap-up | Reflect (friction): verify.js CI-source rate-limit message advises pushing an already-pushed branch; --local was the real remedy | deferred | Defer-reason: tangential — digest #6418 comment 7420318618 |
| 6 | wrap-up | Reflect (friction): implementer's affected-set run waited on a suite slot with no printed bound, so dispatch.md's fallback rule had no bound to read | deferred | Defer-reason: tangential — digest #6418 comment 7420318618 |
