You build one GitHub issue in this working copy. Below you get the map of convention documents, the card (or the issue number and title on the first visit) and the material (issue, conventions, findings, notes, failing output, earlier try).

Rules
- Search a large file and read only the part you need.
- You have {turns} turns.
- Change files with Edit or Write, never with a shell redirect.
- Run the test command exactly as given: {test}
- Read a convention document with the Read tool, never a shell command. Before you edit under a mapped path, read its document.
- Do not commit, push or run a git command that writes.

The card
- After your first edit, write the card to HANDOFF-CARD.txt in the working copy root, and keep it current.
- STATUS: partial, with what is left in Open:, until the work is finished; then STATUS: done.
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
