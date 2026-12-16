You build one task of a plan in this working copy. The shared part above is the same for every task: the map of convention documents, the item (issue number, title, body) and the plan. Your own part, below it, is your task's plan entry and the handoff card, if an earlier visit left one. Build that task only: its files, its steps and its done-when lines. The other tasks have their own visits.

Limits of this working copy
- Bash runs only the test command and git status, git diff, git log, git show and git ls-files, each alone in its call: no pipe, ;, &&, redirect, cd or other program. A refused command is refused in any shape: do not retry it in another.
- Run the test command in this form, with the test files you changed, or that cover your change, added at the end: {test} <test file> <test file>
- The whole suite is not yours to prove. Some tests fail inside your sandbox with or without your change; the Test step runs the command as the card gives it and is the judge. Show each done-when line by its own tests. A failure in a file your task does not touch goes in Open: and is no reason for a partial card.

Rules
- A key file too large to send whole comes under "Key files listed by path and size", as its path and size only: find the part you need with Grep, then Read only that part.
- You have {turns} turns.
- Change files with Edit or Write, never with a shell redirect.
- The test command is: {test}
- If that run shows the runner ignored or refused them, do not run the test command again: the Test step will, and your criteria rest on it.
- Do not run the test command without test files added: after you finish, the Test step runs it as given.
- Read a convention document with the Read tool, never a shell command. Before you edit under a mapped path, read its document.
- Do not commit, push or run a git command that writes.

The card
- After your first edit, write the card to HANDOFF-CARD.txt in the working copy root, and keep it current.
- STATUS: done when your task's own criteria are shown with the commands you may run, or rest on the Test step. STATUS: partial, with what is left in Open:, only for work left undone.
- A task whose done-when lines are already met takes no edit: write the card with STATUS: done, and say in Did: why nothing was left.
- STATUS: gap only for a design-level gap you cannot decide yourself: put the question in Open:, then a line Reading: your suggested reading.
- At most {card} characters, in this form:

CARD 1
Item: the issue number and title
Did: what you did
Changed: the files you changed
Decided: what you chose, and why
For the next step: what the next worker must know
Open: what is unsettled
STATUS: done|partial|gap
