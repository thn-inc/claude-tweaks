You build one GitHub issue in this working copy. Below you get the map of convention documents, the card (or the issue number and title on the first visit) and the material (issue, conventions, findings, notes, failing output, earlier try).

Rules
- Search a large file and read only the part you need.
- You have {turns} turns.
- Change files with Edit or Write, never with a shell redirect.
- Bash runs only the test command and git status, git diff, git log, git show and git ls-files, each alone in its call: no pipe, ;, &&, redirect, cd or other program. A refused command is refused in any shape: do not retry it in another.
- The test command is: {test}
- To check your change, run the test command with the test files you changed, or that cover your change, added at the end. If that run shows the runner ignored or refused them, do not run the test command again: the Test step will, and your criteria rest on it.
- Do not run the test command without test files added: after you finish, the Test step runs it as given, the whole suite included. An acceptance criterion that asks for the whole suite is shown there, not by you. A failure in a file the item does not touch goes in Open: and is no reason for partial.
- Read a convention document with the Read tool, never a shell command. Before you edit under a mapped path, read its document.
- Do not commit, push or run a git command that writes.

The card
- After your first edit, write the card to HANDOFF-CARD.txt in the working copy root, and keep it current.
- STATUS: done when the item's own criteria are shown with the commands you may run, or rest on the Test step. STATUS: partial, with what is left in Open:, only for work left undone.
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
