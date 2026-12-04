# Open Items — engine answers: the question's own description of an answer is accepted as its note (#6575)

| # | Phase | Item | Status | Resolution |
|---|-------|------|--------|------------|
| 1 | review | Low Correctness (gap-sweep, tiebreak-confirmed): a take-out description copied from the rendered issue page (backticks stripped) was accepted as the note — answers.js:49 | fixed | Fixed in 40158622a: DESCRIPTIONS also holds each text without backticks; the WORDS loop test now checks the rendered form (red with the fix reverted). |
| 2 | review | Low Test quality (3f, reproduced): placeholder strip at answers.js:78 pinned only for change — no take-out placeholder, placeholder-plus-text, CRLF or next-line copy cases | fixed | Fixed in 40158622a: four cases added to the placeholder test. |
| 3 | review | Info Test quality (3f, tiebreak-confirmed): held-item refusal test never showed a real answer after the refused copy (answers.js:378) | fixed | Fixed in 40158622a: the test now posts /answer stop after the refusal and asserts the item stops. |
