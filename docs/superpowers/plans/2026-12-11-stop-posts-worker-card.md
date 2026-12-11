# A Stop Posts the Worker's Card on the Issue — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an item is stopped (`grant-removed`, `stop`, `take-out`), the engine posts the worker's handoff card on the item's issue as one marker-closed comment of its own, replaced in place on a later stop.

**Architecture:** A new GitHub write, `pulls.editComment`, lands with its call-table row, identity-proof call and fake-world route. `end.js` gains a pure composer (`cardComment`) and one step inside step 5 of `endWithoutMerge`, after the work keep and before `workspace.remove`, that reads the issue's comments, finds the engine's own comment whose last line is the marker, and edits it or posts a new one. Every card failure is said through `print` and the end goes on.

**Tech Stack:** Node 20, `node --test`, the engine's `github.api(args, call)` client and `tests/bin-lib/engine/engine-world.js`.

**Spec:** `.claude-tweaks/pipelines/2026-12-11T081512-spec-6955/work/6955-spec.md` (record #6955)

Scope keywords: endWithoutMerge, editComment, engine-card

## Global Constraints

- The marker is the comment's last line, exactly: `<!-- engine-card {repository name}#{number} -->` — the repository's short name (`slug.split('/')[1]`) and the issue's number, as the question's marker writes them.
- The comment's first line is exactly: `The last card a worker handed on before this item was stopped (the worker's own words, not checked by the engine):`
- `pulls.editComment(github, slug, id, body)` returns `{ ok: true }` or `{ ok: false, detail }`, as `pulls.postComment` does: `PATCH repos/{slug}/issues/comments/{id}`.
- No event field, no setting, no capability name, and no new field on `cp.ending`. Do not widen `shapes.ENGINE_PERMISSIONS`.
- The closing comment's text and the `stopped` event are byte-equal before and after this change for the same end.
- A card failure never keeps the claim or the folder. A `NoCredentialError` passes through, as every other GitHub call in `end.js` lets it (the item runner owns it); it is not a card failure.
- Decided by the user at plan review (spec `## Plan Review Clarifications`, Reading B): the governing skill `engine-output-path-scrubbing` requires model text that leaves the machine to pass the path scrub, then `redactOrWithhold`. The spec's composition order lists the scrub after `holds.quiet` and names no redaction. Each card line therefore goes: `sayScrub` → `redactOrWithhold(...).text` → fence cut → `holds.modelWords` (null = nothing left to read, line dropped); then heading first, `holds.quiet` over heading and lines, then the marker. The criteria hold unchanged (AC4's path is named "as the scrub does").

Governing project skills, quoted verbatim:

- `engine-github-call-naming`: "**A table row.** Add `'what the call does': entry(permission, level)` to `CALL_PERMISSIONS`. The permission is one of the six and the level follows GitHub's fine-grained permission table for that endpoint, not intuition"; "**The name as a string literal at the call site.** ... A name held in a variable is an offender."; "**The proof makes it.** ... a new `pulls.js` export that calls GitHub also goes into its `PULLS_CALLS` map"; "**The fake world answers it.** `tests/bin-lib/engine/engine-world.js`'s `makeGithub` serves the engine's calls in tests; a call to an endpoint it has no route for needs one, added so the default behaviour of every other test is unchanged."; "a loop over comments, events or pull requests: `const isMine = pulls.engineMatcher(github, slug)` once before the loop, then `isMine(actor)`."
- `engine-output-path-scrubbing`: "Text a model wrote that is published (an outside defect filed as a public issue) or written to an event (the reviewer's readings on a `finished` event) goes through three steps in order: the path scrub, then `redactOrWithhold` from `plugin/bin/lib/walkthrough/redact.js`, then a cut"; "A new comment that carries a model's words goes through `holds.modelText` (or `modelWords` when it needs a fallback for text that was only references), not `neutralize` alone."; "A helper that prints through a `print` callback and gets no item state takes `sayScrub` as a parameter beside `print`: `endWithoutMerge` ... defaults it to the identity". (The cut: the spec says GitHub's limit is far above the card's 4,000 characters, so none is added.)
- `fact-validated-narration`: "Reuse `neutralize` in `plugin/bin/lib/driver/events.js` before writing another neutralizer, even where the text cites nothing". (`holds.modelText` is that reuse.)
- `engine-crash-and-signal-tests`: "A post, a push or a close on GitHub is not part of a move, so a kill between the write and the move that records it repeats the write or loses it. ... a new write picks one: **Write the intent first.** ... or is read back". The card step is read back: it finds its own comment by the marker on every run, so a repeat edits, never posts twice (AC6).
- `gh-api-module-pattern` names the gh seam outside the engine; `engine-github-call-naming` governs `pulls.js` here. `engine-label-reads`, `engine-replay-harness`, `blocker-surface-parity` and `prose-code-twin-pin` name these files for concerns this change does not touch (label reads, replay scoring, `ready` gating, prose tables).

Read-only context (no change):
- `plugin/bin/lib/engine/holds.js`: read by Task 2 (`modelWords`, `quiet`) and Task 3's AC12 test (`highestAsk`, `deputyAnswered`); unchanged.
- `plugin/bin/lib/engine/answers.js`: read by Task 3's AC12 test (`answerBatch`); unchanged.
- `plugin/bin/lib/engine/checkpoint.js`: Task 3 calls `readCard`; unchanged.
- `plugin/bin/lib/engine/workspace.js`: Task 3 reads `keepEndedWork`'s `{ kept, keptDir }`; unchanged.
- `plugin/bin/lib/engine/shapes.js`: `ENGINE_PERMISSIONS` already grants `issues: write`; the spec forbids widening it.
- `docs/engine-files.md`: it lists no comment marker of the end and no `ending` field changes; `end.js`'s header is where the end's steps are written down (Deliverable 4).

Scope sweep (`git grep -l -e endWithoutMerge -e editComment -e engine-card -- . ':!docs/superpowers/plans' ':!.claude-tweaks/pipelines'`, run 2026-12-11): `plugin/bin/lib/engine/end.js` (Tasks 2-3), `docs/plugin-structure.md` (Tasks 1 and 3), `plugin/bin/lib/engine/answers.js` (a comment naming `endWithoutMerge`'s first move — unchanged, the move is unchanged), `tests/bin-lib/engine/pause.test.js` (calls `endWithoutMerge` with a fake `github` and no card file, so the card step reads nothing — no change; run in Task 3 Step 4), `.claude/skills/engine-output-path-scrubbing/SKILL.md` (cites `endWithoutMerge`'s `sayScrub` default — unchanged), and `docs/superpowers/plans/2026-12-01-merge-station-6386.md` (a shipped plan, history).

## Review Focus

1. A card whose every line has nothing left to read (only references, `#12 owner/r#3`) is treated as no card: no post, and an earlier card comment is left as it is. Test in Task 2 (composer returns `null`) and Task 3.
2. A card written with CRLF line ends keeps its lines and carries no stray `\r`. Test in Task 2.
3. A secret in a card line (a token shape that `redactOrWithhold`'s own tests pin — take one from `tests/` with `git grep -n redactOrWithhold -- tests` or the redact suite) never reaches the posted text. Test in Task 2.
4. A card file that cannot be read (`handoff-card.txt` is a directory) is said in one line and the end finishes. Test in Task 3.
5. The engine's own card comment deleted on GitHub between the read and the edit (the edit answers 404) falls back to a new post. Test in Task 3.

---

### Task 1: `pulls.editComment` and its call plumbing

**Role:** integration

**Files:**
- Modify: `plugin/bin/lib/engine/pulls.js` (after `postComment`, ~line 362; add to `module.exports`)
- Modify: `plugin/bin/lib/engine/claim.js` (`CALL_PERMISSIONS`, beside `'comment on an issue'` at line 105)
- Modify: `tools/engine-identity-proof.js` (group "label, comment and ask a question", after the `'read the comments of an issue'` step, ~line 282)
- Modify: `tests/bin-lib/engine/engine-world.js` (a PATCH route for `repos/{o}/{r}/issues/comments/{id}`, beside the comments routes ~line 261)
- Modify: `docs/engine-setup.md:292` (the label group's paragraph names the calls it proves)
- Modify: `docs/plugin-structure.md` (the `pulls.js (` entry, line 166: append `; #6955 — \`editComment\`, the engine's edit of its own comment`)
- Test: `tests/bin-lib/engine/pulls.test.js`, `tests/engine-identity-proof.test.js` (`PULLS_CALLS`), `tests/bin-lib/engine/call-permissions.test.js` (the AC16.1-style issues-write list, line 301)

**Interfaces:**
- Produces: `pulls.editComment(github, slug, id, body) -> { ok: true } | { ok: false, detail: string }`; call name `'edit a comment'` = `entry('issues', 'write')`. Fake world: `w.commentEditsDown` (any edit answers `bad('gh: Server Error (HTTP 502)')`); an edit of an id not in `w.comments` answers a 404 (`bad('gh: Not Found (HTTP 404)')`); an edit of a comment whose `login` is not `who()` answers a 403 (GitHub refuses an installation token's edit of another account's comment); a good edit sets that comment's `body` and pushes `{ id, body }` onto a new `w.commentEdits` array (initialised `[]` beside `comments: []` at line 102). Every other test's behaviour is unchanged.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/pulls.test.js`:

```js
test('editComment PATCHes the comment by id and a refusal is a value', () => {
  const seen = [];
  const gh = { api: (args, call) => { seen.push({ args, call }); return good({ id: 5 }); } };
  assert.deepStrictEqual(pulls.editComment(gh, SLUG, 5, 'new body'), { ok: true });
  assert.deepStrictEqual(seen, [{ args: ['--method', 'PATCH', 'repos/acme/widgets/issues/comments/5', '-f', 'body=new body'], call: 'edit a comment' }]);
  assert.deepStrictEqual(pulls.editComment(fake(http(403)), SLUG, 5, 'x'), { ok: false, detail: 'edit comment: HTTP 403' });
  assert.throws(() => pulls.editComment(gh, SLUG, 0, 'x'), /not a positive integer/);
  assert.throws(() => pulls.editComment(gh, 'not-a-slug', 5, 'x'));
});
```

Add `eq(() => pulls.editComment(gh, SLUG, 3, 'b'), ['edit a comment'])` beside line 635's `postComment` row. In `tests/engine-identity-proof.test.js` add `editComment: 'edit a comment'` to `PULLS_CALLS`. In `call-permissions.test.js` line 302 add `'edit a comment'` to the list asserted `issues: write`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/engine/pulls.test.js`
Expected: FAIL with "pulls.editComment is not a function"

- [ ] **Step 3: Implement.** `editComment` in `pulls.js` mirrors `postComment`: `checkSlug(slug)`, `num(id)` in the path, `github.api(['--method', 'PATCH', `repos/${slug}/issues/comments/${num(id)}`, '-f', `body=${body}`], 'edit a comment')` with the name as a literal, `failed(r)` → `{ ok: false, detail: `edit comment: ${why(r)}` }`. Add the table row. In the proof, add `await c.step('edit a comment', () => gotOrThrow('comment', pulls.editComment(github, slug, c.need('the proof\'s comment', c.v.comment), `Engine identity proof ${c.stamp}: can the engine edit its own comment?`)))` after the read-back step. Add the world route (Interfaces above). In `docs/engine-setup.md:292` add that the group also edits the proof's comment, so `edit a comment` is proved under the app's token.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/pulls.test.js tests/engine-identity-proof.test.js tests/bin-lib/engine/call-permissions.test.js`
Expected: PASS, 0 failures

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/pulls.js plugin/bin/lib/engine/claim.js tools/engine-identity-proof.js tests/bin-lib/engine/engine-world.js docs/engine-setup.md docs/plugin-structure.md tests/bin-lib/engine/pulls.test.js tests/engine-identity-proof.test.js tests/bin-lib/engine/call-permissions.test.js
git commit -m "Add pulls.editComment — the engine's edit of its own comment, named, proved and served by the fake world"
```

### Task 2: The card comment's text (`cardComment`)

**Role:** integration
**Review risk:** high

**Files:**
- Modify: `plugin/bin/lib/engine/end.js` (new `CARD_HEADING`, `cardMarker`, `cardComment` beside `closingComment`; export them)
- Test: `tests/bin-lib/engine/end.test.js`

**Interfaces:**
- Consumes: `holds.modelWords(text) -> string | null`, `holds.quiet(text) -> string` (`plugin/bin/lib/engine/holds.js`), `redactOrWithhold(raw) -> { text }` (`plugin/bin/lib/walkthrough/redact.js`).
- Produces: `CARD_HEADING` (the heading string, Global Constraints); `cardMarker(repoName: string, number: number) -> string`; `cardComment(card: string, { repoName, number, scrub = (t) => t }) -> string | null` — `null` when no line is left to read. Text order: split on `/\r?\n/`; drop blank lines; each line `scrub` → `redactOrWithhold(...).text` → every run of three or more backticks cut to two and every run of three or more tildes cut to two → `holds.modelWords` (null: dropped; `neutralize` inside it then turns every remaining backtick into `'`); heading first; `holds.quiet` over heading and lines joined by `\n`; then `\n` and the marker.

Proof(auth): the card is a worker's words posted under the engine's identity, so every line passes `holds.modelText` (via `modelWords`) and the whole passes `holds.quiet`; the AC4 test below posts a card holding `Fixes #12`, `closes owner/repo#3`, `@someone`, `<!--`, a markdown link, an image and a home path, and asserts none of them survives in a live form, and Task 3's AC10 test shows no comment of another login is ever edited.

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/end.test.js` (unit tests of `cardComment`, required from `end.js`):

- `AC1.2 + AC1.3: the heading comes first, then each non-blank card line in order, and a line with nothing left to read is left out` — card `'CARD 7\n\nDid: fixed x\n#12\nOpen: y\n'` with `{ repoName: 'widgets', number: 7 }` → `[CARD_HEADING, 'CARD 7', 'Did: fixed x', 'Open: y', '<!-- engine-card widgets#7 -->'].join('\n')`.
- `AC4.1: no reference, closing keyword, mention, comment opener, link or image survives; the path is named as the scrub names it` — one card line each of `Fixes #12`, `closes owner/repo#3`, `ping @someone`, `a <!-- hidden`, `see [docs](https://example.com)`, `![x](https://example.com/i.png)`, `log at ${path.join(os.homedir(), 'x', 'y.txt')}`, with `scrub = pathScrubber(null, { engineFolder: false })` (item-state.js). Assert on `body.split('\n').slice(0, -1).join('\n')` (the body without its marker line, which holds `#7` by design; the marker line is asserted separately to equal `cardMarker('widgets', 7)`): no `/#\d/`, no `/\b(fixes|closes)\b[^\n]*#/i`, no `/@(?!\u200B)/`, no `<!--` (the marker line is excluded), no `/\]\(/`, no `os.homedir()`, and `path.join('~', 'x', 'y.txt')` present.
- `AC4.2: a run of three or more backticks or tildes is cut to two, so no card line opens a fence` — lines `'```js'` and `'~~~~ x'` → the backtick run is cut to two before `neutralize` turns each backtick into `'`, so the body holds `"''js"` (two quotes, not three) and no backtick at all; it holds `'~~ x'` and no `/~{3}/`.
- `AC11.1 + AC11.2: a card line that reads the marker is posted with its opener escaped; exactly one line equals the marker, the last` — card `'Did: a\n<!-- engine-card widgets#7 -->'` → `body.split('\n').filter((l) => l === cardMarker('widgets', 7)).length === 1` and it is the last line.
- Review Focus 1: a card `'#12 owner/r#3\n\n'` → `null`; `''` → `null`.
- Review Focus 2: card `'A\r\nB\r\n'` → lines `A` and `B`, no `\r` in the body.
- Review Focus 3 + AC1 clarification: a card line carrying a secret shape the redact suite pins (`ghp_` followed by 36 characters, or `password=hunter2hunter2`) → its secret does not appear in the body, and the line is posted in its redacted form (`[redacted]`) or, when `redactOrWithhold` withholds it, as `WITHHELD_TEXT`.
- `AC12-adjacent`: a card line `/answer merge` and one `/set deputy off` are posted (as words); Task 3 shows they do nothing.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/engine/end.test.js`
Expected: FAIL with "cardComment is not a function"

- [ ] **Step 3: Implement** `CARD_HEADING`, `cardMarker`, `cardComment` in `end.js` per Interfaces; require `./holds` and `../walkthrough/redact` at the top (check `holds.js` does not require `end.js`, directly or through a module it loads, before adding the require: `node -e "require('./plugin/bin/lib/engine/end.js')"` must load).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/end.test.js`
Expected: PASS, 0 failures

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/end.js tests/bin-lib/engine/end.test.js
git commit -m "Compose the stopped item's card comment — neutralized lines, heading, marker last"
```

### Task 3: The card step in `endWithoutMerge`, and the header

**Role:** judgment
**Review risk:** high

**Files:**
- Modify: `docs/plugin-structure.md` (the `end.js (#6388 —` entry, line 166: append `; #6955 — the worker's card posted on the issue as one marker-closed comment of the engine's, replaced in place`)
- Modify: `plugin/bin/lib/engine/end.js` (step 5 of `endWithoutMerge`, between the `kept` print and `workspace.remove`; the header's API block and step 5's text)
- Test: `tests/bin-lib/engine/end.test.js`
- Test: `tests/bin-lib/engine/pause.test.js` (run unchanged: its `endWithoutMerge` caller holds no card, so the card step reads nothing)

The tests use `seeded`, `endFor`, `w.comments`, `w.commentEdits`, `w.commentsDown`, `w.commentReadsDown`, `w.commentEditsDown` (the engine's login in the world is `'engine-bot'`); `endUnheldClaim` imported from `end.js`

**Interfaces:**
- Consumes: Task 1's `pulls.editComment` and world fields; Task 2's `cardComment`, `cardMarker`; `pulls.comments(github, slug, n)` (throws `GithubError` on a refused read); `pulls.postComment`; `pulls.engineMatcher(github, slug)`; `checkpoint.readCard(itemDir)`.
- Produces: no new export. The step: skipped when `superseded`. `card = checkpoint.readCard(itemDir)`; no card, or `cardComment` returns `null` → nothing. Else read the comments once, `isMine = pulls.engineMatcher(github, slug)` once, the engine's own comments whose last line (body with trailing whitespace trimmed, split on `/\r?\n/`) equals `cardMarker`; the highest id is edited; no such comment, or an edit refused → `pulls.postComment`. Any throw inside the card step other than `NoCredentialError` (a comment read, `readCard`, `pulls.engineMatcher`'s TypeError on a client without one, an `editComment`/`postComment` GithubError), or a post refused → one `print` line: `the worker's card could not be posted on the issue (${sayScrub(collapse(detail, 200))}); ${keptClause}` where `keptClause` is `it is kept in ${sayScrub(work.keptDir)}` when `work.kept` includes `'handoff-card.txt'`, else `it was not kept`. The end then goes on to `workspace.remove` as today.

Proof(irreversible-side-effect): a posted comment cannot be taken back, so the step posts at most one card comment per issue: it finds its own by the marker on every run and edits it (AC2.1, AC6.1 tests), posts nothing when no card is held (AC3.1), when the end is superseded (AC7.1), or from `endUnheldClaim` (AC5.2); and a refused card call never keeps the claim or the folder (AC8 tests).

- [ ] **Step 1: Write the failing tests** in `tests/bin-lib/engine/end.test.js` (a helper `cards(w)` = `w.comments.filter((c) => c.body.split('\n').pop() === '<!-- engine-card widgets#7 -->')`):

- For each reason of `['grant-removed', 'stop', 'take-out']` (take-out seeded with `TAKE_OUT` and `w.pulls.set(52, { state: 'closed', merged: true })`): `AC1.1 + AC5.1: an end with a card leaves exactly one card comment, posted before the folder is removed (${reason})` — write `handoff-card.txt` = `'CARD 1\nDid: x\n'`; spy `workspace.remove` with `t.mock.method` (calling through) and record `cards(w).length` at the moment it is called; assert that is 1, `cards(w).length === 1` after, its login `engine-bot`, and the folder gone.
- `AC2.1 + AC2.2: a second end of the same issue with another card edits the same comment by id` — end with card `CARD 1`, reseed (`seeded` on the same world is not possible: build a second checkpoint in `w.itemDir` the way `seeded` does, claim again, write `CARD 2`), end again; one card comment, same id, body holds `CARD 2` and not `CARD 1`; `w.commentEdits.length === 1`.
- `AC2.3: several engine comments with the marker: the highest id is replaced, the others left` — plant two engine-bot comments with the marker (ids 1001, 1002 pushed into `w.comments` with `number: 7`); end; 1002 edited, 1001 unchanged, no new post.
- `AC3.1 + AC3.2: no card posts no card comment and leaves an earlier one as it is` — plant an engine card comment; end with no `handoff-card.txt`; it is unchanged and `w.commentEdits` is empty. Review Focus 1: same with a card of only references.
- `AC5.2: endUnheldClaim posts no card comment` — call `endUnheldClaim` with a card file present in `w.itemDir`; `cards(w)` is empty.
- `AC6.1 + AC6.2: a kill after the card was posted, before the folder was removed: the repeat replaces it with the same text` — make `workspace.remove` throw once (`t.mock.method`), end, restore, end again with a fresh `makeState`; one card comment, `w.commentEdits.length === 1` with the same body as the post, folder gone.
- `AC7.1: a superseded end posts and replaces no card comment` — drive the superseded path as the existing "an end that found the issue claimed again records it" test does, with a card present; `cards(w)` is empty and no edit.
- `AC8.1: a comment read that fails is said in one line naming the kept folder, and the end finishes` — `w.commentReadsDown = true` after seeding: one line starting `#7 the worker's card could not be posted on the issue (` and holding `it is kept in ${path.join('~', ...)}` built from `keptStreams(w)` through `pathScrubber(null, { engineFolder: false })` (build expected paths with `path.join`); claim released, folder gone.
- `AC8.2: a post GitHub refuses is said the same way` — `w.commentsDown = true` only for the card post: set it from a `postComment` spy after the closing comment went through (or refuse through `t.mock.method(pulls, 'postComment', () => ({ ok: false, detail: 'comment: HTTP 502' }))`; the closing comment uses `issues.postComment`, so it is unaffected); one said line, end finished.
- `AC8.3: an edit refused falls back to a new card comment; refused too, it is said` — plant an engine card comment, `w.commentEditsDown = true`: a second card comment is posted (two with the marker, the new one highest); then with the post refused as well: one said line.
- `AC8.4: a card failure never keeps the claim or the folder` — mock `pulls.comments` to throw a `GithubError`, `pulls.editComment` and `pulls.postComment` to refuse; the result, the claim blob's `released`, the folder's absence and the closing comment equal those of the same end with no card.
- Review Focus 4: `handoff-card.txt` made a directory → one said line, end finished. And with `pulls.engineMatcher` mocked to throw a `TypeError` and a card present → one said line, end finished; a `NoCredentialError` thrown from `pulls.comments` passes through. Review Focus 5: plant an engine card comment with an id the edit route does not hold (remove it from `w.comments` from a `pulls.comments` spy after the read) → a new post.
- `AC9.1: the closing comment and the stopped event are byte-equal with and without a card` — two seeded worlds, one with a card: `closing(w)` bodies equal and the `AC7.1`-style bare events equal.
- `AC10.1: a marker comment of another login is never edited` — plant `{ number: 7, id: 1001, login: 'someone', type: 'User', body: 'x\n<!-- engine-card widgets#7 -->' }`; end; it is unchanged, `w.commentEdits` empty, the engine posted its own.
- `AC11.3: the marker on a line that is not the last does not match` — plant an engine comment `'<!-- engine-card widgets#7 -->\nlater'`; end; a new card comment is posted and the planted one is unchanged.
- `AC12.1: with a card comment on the issue, highestAsk, deputyAnswered and the answer reader return what they return without it` — after an end whose card holds `/answer merge`, `/set deputy off` and `<!-- engine-question widgets#7 q9 tests-failed -->`: with `all = pulls.comments(w.github, SLUG, 7)` and `mine = pulls.engineMatcher(w.github, SLUG)`, `holds.highestAsk(all, mine, 'widgets', 7)` and `holds.deputyAnswered(...)` equal their values over `all` without the card comment, and `answers.answerBatch(all, { question: { id: 0 }, lastAnswer: 0 }, mine)` holds no card comment.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/bin-lib/engine/end.test.js`
Expected: FAIL — the AC1.1 cases find 0 card comments

- [ ] **Step 3: Implement the step** in `endWithoutMerge` per Interfaces (a local function `postCard({ github, slug, number, itemDir, work, print, sayScrub })` keeps the step readable; the marker's repo name is `slug.split('/')[1]`). Update the header: the API block names `cardComment`/`cardMarker`; step 5 gains, after "the unpushed work and the handoff card kept beside them", that the card is then posted on the issue as the engine's own comment ending in `<!-- engine-card {repo}#{n} -->`, the one such comment replaced in place (found by that last line among the engine's own comments, highest id; an edit refused posts a new one), not on a superseded end, and that a failure is said naming the kept folder and never keeps the claim or the folder.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/bin-lib/engine/end.test.js tests/bin-lib/engine/pause.test.js tests/bin-lib/engine/take-out.test.js`
Expected: PASS, 0 failures (pause.test.js holds the grant-removed end's own cases; take-out's suite exercises the take-out end)

- [ ] **Step 5: Commit**

```bash
git add plugin/bin/lib/engine/end.js tests/bin-lib/engine/end.test.js docs/plugin-structure.md
git commit -m "Post the worker's card on a stopped item's issue — one marker-found comment, replaced in place"
```
