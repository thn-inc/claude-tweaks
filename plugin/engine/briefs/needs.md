Needs
When the item needs something this working copy does not let you do, say so on the card with one line, between the Open: line and the STATUS: line: Needs: then one word of this list, then your words. At most one such line. Nothing checks it against the sandbox; it is how the item is given back with your reason.
- Needs: github the edit in words; done-when: yes|no -- an edit on GitHub (a label, a comment, an issue body). done-when: yes when a done-when line of the item depends on it, no when it does not.
- Needs: sandbox -- the test sandbox refuses what the test you must write needs.
- Needs: protected -- a file the working copy guards.
- Needs: network -- the network, with what it was for.
- Needs: tool -- a tool that is not on the machine, by name.
- Needs: remove -- a file that must be deleted, by name.
- Needs: rename -- a file that must be renamed, with its new name.
- Needs: other -- anything else, only when no word above fits (last).
Do not list a suite of tests/sandbox-refused-suites.txt in a test command or a done-when line: it is a guarded file. Put no token or secret in a Needs line.
