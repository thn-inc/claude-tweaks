# Changelog

Every version this plugin has shipped, newest first, plus a handful of numbers
this repo documented but never shipped — the tag-coverage note below explains
which. "Shipped" means a value the `version` field in `.claude-plugin/plugin.json`
held at the tip of `main` — the marketplace catalog entry is `sha`-pinned and
re-pinned to a new release commit on every release (`docs/decisions/0015-*`),
but a resolved install is a per-version cached snapshot that never moves once
made, so every distinct value the plugin ever reported is a build someone
installed back when the catalog pointed there and could still be running today.

Which versions those are is now **recorded as annotated git tags**, not a tracked
file. `## v6.128.0` and every entry below it predate the migration to
release-please and keep their pre-migration `## vX.Y.Z — {summary}` heading form
unchanged. Nearly every one of them has a matching `v{version}` tag from the
one-time retro-tag backfill that ran against this repo's pre-migration history
(`docs/decisions/0018-release-please-engine.md`) — the 15 exceptions are entries
that never actually shipped: 13 documented-but-never-committed version
reservations and 2 builds their own heading says never reached `main`'s tip, all
excluded rather than tagged. Entries release-please generates are inserted above
`## v6.128.0`, each with its own release-please-created tag. A
`git rev-list --first-parent` reconstruction of this history was tried before the
tag-based approach and found unstable, not merely lossy — a branch that merges
`main` into itself and is then pushed as `main` moves everything `main` carried
since the fork point onto the merge's second parent, where the walk never looks,
so versions *left* the reconstructed set as later merges landed (#144, `[IL-95]`).
A tag doesn't have this failure mode: it's anchored directly to its commit and
needs no walk at all.

Three conventions follow from how this repo works, and all are visible below:

- **A `###` subsection labelled "branch-numbered vX.Y.Z"** is work that was
  developed and written up under one number but reached users under another,
  because a concurrent worktree session claimed the number first (`[IL-12]`).
  `main`'s tip never reported the branch number, so the entry lives under the
  build that actually carried it. The original write-up is kept verbatim.
  Only three entries are genuinely of this kind — v6.3.0, v6.5.0 and v6.25.0.
  Thirteen more carried the label until v6.45.0 and did not deserve it.
- **A `###` subsection labelled "also carried in this build"** documents work that
  reached users under a version whose own entry describes something else. The record
  landed on `main` without bumping, so the build that carried it was already numbered
  for other work, and the release step that would have written it up never ran
  (`[IL-12]`). These are backfilled after the fact — labelled, rather than folded into
  the surrounding entry, so nothing here is mistaken for a contemporaneous release
  note. Distinct from the branch-numbered case above: there the write-up existed and
  the number moved; here the number was right and the write-up was missing.
- **Entries from v1.0.0 (2026-02-20) through v5.29.0 are reconstructed** from
  commit history rather than written at release time — the changelog step was
  not part of the release convention until v6.41.0, and 103 of the first 145
  releases went undocumented (`[IL-94]`). They are summaries of what each version
  contained, not contemporaneous release notes, and they are thinner than the
  entries written since.

<!-- release-please boundary: `## v6.128.0`, directly below, and everything below it predate the 2026-09-21 migration to release-please and keep their `## vX.Y.Z — {summary}` heading form; every entry release-please generates is inserted directly below this comment, above `## v6.128.0`. -->

## [6.200.0](https://github.com/thn-inc/claude-tweaks/compare/v6.199.0...v6.200.0) (2026-12-21)


### Features

* Plan visit: an over-long task title costs no try ([#7203](https://github.com/thn-inc/claude-tweaks/issues/7203)) ([b16886a](https://github.com/thn-inc/claude-tweaks/commit/b16886af3fb13649895fffd30fbec8d058e4e09f))


### Bug Fixes

* Replay: a Plan try whose worker died is not run, not held ([#7210](https://github.com/thn-inc/claude-tweaks/issues/7210)) ([68e253e](https://github.com/thn-inc/claude-tweaks/commit/68e253e222cdf443fa47e625cbd536756e7e2d96))
* Replay: an item failure on a red base takes the trip a green base gives ([#7212](https://github.com/thn-inc/claude-tweaks/issues/7212)) ([bc7b344](https://github.com/thn-inc/claude-tweaks/commit/bc7b3444cdbd4f683506755ac9716bd98462b3e7))

## [6.199.0](https://github.com/thn-inc/claude-tweaks/compare/v6.198.0...v6.199.0) (2026-12-16)


### Features

* Medium plan visit reads key files instead of receiving them whole ([#7198](https://github.com/thn-inc/claude-tweaks/issues/7198)) ([3f989a2](https://github.com/thn-inc/claude-tweaks/commit/3f989a2014e22b1f77ab96b8ce3fddff736a5574))
* Plan and task visits list a key file too large to send… ([#7195](https://github.com/thn-inc/claude-tweaks/issues/7195)) ([1ee8ff2](https://github.com/thn-inc/claude-tweaks/commit/1ee8ff2c51bd01420ac916b37dd387b7e8a85fdb))

### Highlights
* The engine's medium route takes items that name large files: the planner and task workers get such a file as its path and size and read only the part they need, instead of the item being sent to a session.

## [6.198.0](https://github.com/thn-inc/claude-tweaks/compare/v6.197.0...v6.198.0) (2026-12-15)


### Features

* Acceptance comment on the medium route ([#7025](https://github.com/thn-inc/claude-tweaks/issues/7025)) ([b8f8544](https://github.com/thn-inc/claude-tweaks/commit/b8f8544c79cab6c1b553ac183b6dd8e441158da3))
* Edit left for the maintainer ([#7019](https://github.com/thn-inc/claude-tweaks/issues/7019)) ([bfb256d](https://github.com/thn-inc/claude-tweaks/commit/bfb256dbac4208b11a1171df9b51ce570d3ebdb1))
* Engine closes the parent of an order ([#7027](https://github.com/thn-inc/claude-tweaks/issues/7027)) ([1f59959](https://github.com/thn-inc/claude-tweaks/commit/1f59959cb792c1791828b456c524d5041a365953))
* Engine comment on the setting pull request ([#7030](https://github.com/thn-inc/claude-tweaks/issues/7030)) ([675433c](https://github.com/thn-inc/claude-tweaks/commit/675433cd63b6883e2647b61a6c1dc4c26f10329e))
* Engine sandbox check in claude-tweaks ([#7004](https://github.com/thn-inc/claude-tweaks/issues/7004)) ([3061b69](https://github.com/thn-inc/claude-tweaks/commit/3061b69cf4d9ae843a326d7b13a5911c52bc8678))
* Engine status shows what waits for a pull ([#7028](https://github.com/thn-inc/claude-tweaks/issues/7028)) ([2875457](https://github.com/thn-inc/claude-tweaks/commit/2875457dea7778df1424b54d193517ff0629c2c1))
* Failing tests run on the fix pull request ([#7002](https://github.com/thn-inc/claude-tweaks/issues/7002)) ([ce38af4](https://github.com/thn-inc/claude-tweaks/commit/ce38af4d3347c242bb914dc02225524e98f8eb4f))
* Give back act ([#7017](https://github.com/thn-inc/claude-tweaks/issues/7017)) ([0a09f3b](https://github.com/thn-inc/claude-tweaks/commit/0a09f3be05f4ca64e3360f7728ff491944622ba5))
* Giving back on a Needs line ([#7018](https://github.com/thn-inc/claude-tweaks/issues/7018)) ([01342a9](https://github.com/thn-inc/claude-tweaks/commit/01342a95e8b638f42afbe5f0fd37cbda1890687f))
* Issue for a failing base ([#7001](https://github.com/thn-inc/claude-tweaks/issues/7001)) ([1f0547f](https://github.com/thn-inc/claude-tweaks/commit/1f0547f31930c321564cdeee8441eb0356cc11b6))
* New door reasons behind the setting line ([#7015](https://github.com/thn-inc/claude-tweaks/issues/7015)) ([6a3cb28](https://github.com/thn-inc/claude-tweaks/commit/6a3cb2805a2815b49967857bdd028ccb2419bc6c))
* One task a visit ([#7023](https://github.com/thn-inc/claude-tweaks/issues/7023)) ([774e583](https://github.com/thn-inc/claude-tweaks/commit/774e5838a5f8702e27af517d5cad4484b49c2c26))
* Plan check and the planner split ([#7022](https://github.com/thn-inc/claude-tweaks/issues/7022)) ([c3ff636](https://github.com/thn-inc/claude-tweaks/commit/c3ff636a8985935874a2affece9e19a8e96ed3c3))
* Planner visit and its plan ([#7021](https://github.com/thn-inc/claude-tweaks/issues/7021)) ([449f2d7](https://github.com/thn-inc/claude-tweaks/commit/449f2d78730b27f7e8fac42be9d567920b0a20de))
* Queue calls the door ([#7013](https://github.com/thn-inc/claude-tweaks/issues/7013)) ([3c79c64](https://github.com/thn-inc/claude-tweaks/commit/3c79c64dfd8eeb622c94efed8c8e53efce53ae3f))
* Report by route and for the door ([#7029](https://github.com/thn-inc/claude-tweaks/issues/7029)) ([#7029](https://github.com/thn-inc/claude-tweaks/issues/7029)) ([ff7b0db](https://github.com/thn-inc/claude-tweaks/commit/ff7b0db236a6b1dae9b0bd7939fda2b68c138342))
* Review reads sized to the plan ([#7024](https://github.com/thn-inc/claude-tweaks/issues/7024)) ([d4eb685](https://github.com/thn-inc/claude-tweaks/commit/d4eb685c2baa8e0e880b82f9d1d577b167b27b93))
* Routes as data and the size of every visit ([#7014](https://github.com/thn-inc/claude-tweaks/issues/7014)) ([6d08e4c](https://github.com/thn-inc/claude-tweaks/commit/6d08e4c8a93ccd93f192f3a0a055d00979f133b4))


### Bug Fixes

* Session queue's door believes a write-access given-back comment ([#7116](https://github.com/thn-inc/claude-tweaks/issues/7116)) ([6f87372](https://github.com/thn-inc/claude-tweaks/commit/6f87372de03250855e7f2d9d5e4f8edaa11886d1))

## [6.197.0](https://github.com/thn-inc/claude-tweaks/compare/v6.196.0...v6.197.0) (2026-12-13)


### Features

* Engine check command ([#7003](https://github.com/thn-inc/claude-tweaks/issues/7003)) ([bda7a7c](https://github.com/thn-inc/claude-tweaks/commit/bda7a7ca5bfe7f217d68067bd5eddd750cb1b3c4))
* Failing base detection and no visit ([#7000](https://github.com/thn-inc/claude-tweaks/issues/7000)) ([d45228b](https://github.com/thn-inc/claude-tweaks/commit/d45228bf3360f532a9fd0ccb5f6a7b857f3921f9))
* Limits table and the builder's Needs line ([#7016](https://github.com/thn-inc/claude-tweaks/issues/7016)) ([ff49aa7](https://github.com/thn-inc/claude-tweaks/commit/ff49aa7d06937916c68231aca46247bd0674bede))
* One stamp for each route ([#7009](https://github.com/thn-inc/claude-tweaks/issues/7009)) ([26bac46](https://github.com/thn-inc/claude-tweaks/commit/26bac460f194cc488fab01cce983d41afbbce326))
* Parts of an order ([#7026](https://github.com/thn-inc/claude-tweaks/issues/7026)) ([d0e4812](https://github.com/thn-inc/claude-tweaks/commit/d0e48126172c98defbf6ee8444640cd204a8eca2))
* session lane baseline for a medium item ([#7006](https://github.com/thn-inc/claude-tweaks/issues/7006)) ([756263d](https://github.com/thn-inc/claude-tweaks/commit/756263d45e432bd2e5c151860528f66a9ab1aaa6))
* twelve medium items for the replay set ([#7007](https://github.com/thn-inc/claude-tweaks/issues/7007)) ([f5923a8](https://github.com/thn-inc/claude-tweaks/commit/f5923a8140e1d3b028d8468cda6f42faf364fae9))


### Bug Fixes

* Engine stops on every start after a red base that named no failing test ([#7101](https://github.com/thn-inc/claude-tweaks/issues/7101)) ([0144c55](https://github.com/thn-inc/claude-tweaks/commit/0144c55dddf0d25542ce7ba3165830636866fef7))
* Sandbox check tests on Windows paths ([#7087](https://github.com/thn-inc/claude-tweaks/issues/7087)) ([c7e1e27](https://github.com/thn-inc/claude-tweaks/commit/c7e1e272cf5029564fb2469ef7af03bf11a49306))

### Highlights
* When main fails its tests on the engine's machine, the engine now tells whether main or the machine changed (or says it cannot tell yet), stops all work in that repository without asking anything, retests main after every merge and every hour, and carries on by itself once a base passes.

## [6.196.0](https://github.com/thn-inc/claude-tweaks/compare/v6.195.0...v6.196.0) (2026-12-12)


### Features

* brief wording on Bash and the whole suite ([#7005](https://github.com/thn-inc/claude-tweaks/issues/7005)) ([c637128](https://github.com/thn-inc/claude-tweaks/commit/c637128243ae78cc016cefe439cfea371eb8c98a))
* claim carries its release ([#7010](https://github.com/thn-inc/claude-tweaks/issues/7010)) ([d9349de](https://github.com/thn-inc/claude-tweaks/commit/d9349dee7a7c3149666b1b4ba452701b28b59329))
* door as one function ([#7012](https://github.com/thn-inc/claude-tweaks/issues/7012)) ([3d9912b](https://github.com/thn-inc/claude-tweaks/commit/3d9912b12c005a8af6640065c9e2f9bdf8bc2b5c))
* event example for a failing base ([#6998](https://github.com/thn-inc/claude-tweaks/issues/6998)) ([9443b21](https://github.com/thn-inc/claude-tweaks/commit/9443b21519372b84233466b6848b9cecdd1e658e))
* event examples for the medium route ([#7020](https://github.com/thn-inc/claude-tweaks/issues/7020)) ([84a5e9d](https://github.com/thn-inc/claude-tweaks/commit/84a5e9d0055ec7daca376eef06f3df85871aeb9a))
* guarded lists name the same paths ([#7011](https://github.com/thn-inc/claude-tweaks/issues/7011)) ([5497d7e](https://github.com/thn-inc/claude-tweaks/commit/5497d7e8fa0235e74d9470b42276d6ff48a3fb59))
* queue takes the failing-base issue ([#6999](https://github.com/thn-inc/claude-tweaks/issues/6999)) ([45f3c57](https://github.com/thn-inc/claude-tweaks/commit/45f3c57775c7161ccbc3983bdcc2f4bd43c8e0f8))
* Run the suite in CI under the engine's macOS test sandbox ([#6946](https://github.com/thn-inc/claude-tweaks/issues/6946)) ([696ce22](https://github.com/thn-inc/claude-tweaks/commit/696ce22cd3e5239397167228c5dacb911903d04c))
* score with a pass for each item ([#7008](https://github.com/thn-inc/claude-tweaks/issues/7008)) ([b545c6a](https://github.com/thn-inc/claude-tweaks/commit/b545c6a60325f60a1a41f969a718e97bd4927040))


### Bug Fixes

* Make end.test.js's refusal-line tests pass at the… ([#6988](https://github.com/thn-inc/claude-tweaks/issues/6988)) ([e23036c](https://github.com/thn-inc/claude-tweaks/commit/e23036c179b9963291f4f549c2be3579858c83ac))

### Highlights
* Run the test suite under the engine's macOS test sandbox on every pull request, so a change that breaks the engine's Test step fails at its own pull request.
* Fix the engine's "card could not be posted" line so a long kept-folder path stays whole and the error detail is shortened instead, which unblocks engine items whose base tests failed on that line.

## [6.195.0](https://github.com/thn-inc/claude-tweaks/compare/v6.194.0...v6.195.0) (2026-12-11)


### Features

* A stop posts the worker's card on the issue ([#6955](https://github.com/thn-inc/claude-tweaks/issues/6955)) ([d345440](https://github.com/thn-inc/claude-tweaks/commit/d345440ae091f0e1844a7b67d87bb1198b12fb80))
* Branches up to date in the engine ([#6957](https://github.com/thn-inc/claude-tweaks/issues/6957)) ([07672a2](https://github.com/thn-inc/claude-tweaks/commit/07672a293daa0b44fa12572838b65dbbf258dd22))
* Held questions carry the worker's card and the item's… ([#6954](https://github.com/thn-inc/claude-tweaks/issues/6954)) ([c7e7f36](https://github.com/thn-inc/claude-tweaks/commit/c7e7f367988a27cf3af563d42ebe2f67fa4a2e39))
* The count's mark in the engine ([#6953](https://github.com/thn-inc/claude-tweaks/issues/6953)) ([6634269](https://github.com/thn-inc/claude-tweaks/commit/6634269c36059a59d6773aaad4aa33726b8b415b))
* The deputy's drafts level ([#6956](https://github.com/thn-inc/claude-tweaks/issues/6956)) ([fae71fa](https://github.com/thn-inc/claude-tweaks/commit/fae71fab05512617613149141753ad1cc5887ddb))


### Bug Fixes

* Make the ps-dependent tests pass under the engine's test… ([#6945](https://github.com/thn-inc/claude-tweaks/issues/6945)) ([3cdb9b8](https://github.com/thn-inc/claude-tweaks/commit/3cdb9b80554e0364ed5f50aad095606a93fdf5d7))

### Highlights
* Added an engine setting, off by default, that brings an item's branch up to date with main before a worker's visit when it does not conflict, and a count of visits that started behind main.
* Added a setting line that marks the moment from which the engine counts the questions that reached you and the items merged.
* Added a drafts level for the deputy: it writes its suggested answer into the question for you to send, and the engine records what you did with each draft and what became of the item. To move from answers to drafts while an older engine still runs here, post /set deputy off first.
* Added the worker's own card to the issue of a stopped item, as a comment the engine posts and keeps up to date.
* Added the worker's own account and the item's title to every question the engine asks, on the issue and on its events.

## [6.194.0](https://github.com/thn-inc/claude-tweaks/compare/v6.193.0...v6.194.0) (2026-12-10)


### Features

* Command names and the weights table ([#6855](https://github.com/thn-inc/claude-tweaks/issues/6855)) ([9509324](https://github.com/thn-inc/claude-tweaks/commit/95093242f134351374ed8c3371b77252397f2469))
* Hook holds heavy runs ([#6859](https://github.com/thn-inc/claude-tweaks/issues/6859)) ([d11db4c](https://github.com/thn-inc/claude-tweaks/commit/d11db4c1974d5f91beb9d904cde524391e4afaa5))
* Hook records heavy runs ([#6858](https://github.com/thn-inc/claude-tweaks/issues/6858)) ([a0f99e6](https://github.com/thn-inc/claude-tweaks/commit/a0f99e62571b6cb69d921e8cce1440594d2e88bf))
* Lane files and mode ([#6854](https://github.com/thn-inc/claude-tweaks/issues/6854)) ([91a0045](https://github.com/thn-inc/claude-tweaks/commit/91a0045e28e6ba2f73b27a2fbbf959897aa27f14))
* Lane queue and state ([#6856](https://github.com/thn-inc/claude-tweaks/issues/6856)) ([0869305](https://github.com/thn-inc/claude-tweaks/commit/086930571216bfdae29c12c8abc89206912ad7ad))
* Lane readout script ([#6865](https://github.com/thn-inc/claude-tweaks/issues/6865)) ([223b3f0](https://github.com/thn-inc/claude-tweaks/commit/223b3f08348addae8b3ed0e14f8e5b202ff256d7))
* Lane replay script ([#6864](https://github.com/thn-inc/claude-tweaks/issues/6864)) ([132ec1e](https://github.com/thn-inc/claude-tweaks/commit/132ec1ebc465f0357076764b4c8a3e4837d97662))
* Lane views ([#6862](https://github.com/thn-inc/claude-tweaks/issues/6862)) ([8297176](https://github.com/thn-inc/claude-tweaks/commit/8297176ac3b1a6c65b709c2f61b52c273b9e329f))
* Queue pull waits for the lane ([#6861](https://github.com/thn-inc/claude-tweaks/issues/6861)) ([a5ca451](https://github.com/thn-inc/claude-tweaks/commit/a5ca451d73760ceaeeb70ca7cd1942f2193c4e58))
* Skill text for every mode ([#6863](https://github.com/thn-inc/claude-tweaks/issues/6863)) ([1288382](https://github.com/thn-inc/claude-tweaks/commit/1288382a9dfde3980118e0622b54a4e462d3433c))
* Test path and gate take the lane ([#6860](https://github.com/thn-inc/claude-tweaks/issues/6860)) ([5cac160](https://github.com/thn-inc/claude-tweaks/commit/5cac160db11ceb736285262acdac7cdd465a1223))
* Watcher ([#6857](https://github.com/thn-inc/claude-tweaks/issues/6857)) ([2b57723](https://github.com/thn-inc/claude-tweaks/commit/2b5772368953ec7776b3263637058b2dc94d0718))


### Bug Fixes

* Always ask the needs-human merge question through… ([#6911](https://github.com/thn-inc/claude-tweaks/issues/6911)) ([bc7528f](https://github.com/thn-inc/claude-tweaks/commit/bc7528f3a53636ab9d581f96b6d852aac8f39ce0))
* engine: a stopped item's staged-only work is deleted with… ([#6898](https://github.com/thn-inc/claude-tweaks/issues/6898)) ([39a9705](https://github.com/thn-inc/claude-tweaks/commit/39a970567511a0cf7b6005ebe3420a31e9348a07))
* Lane queue and state: reap puts back an entry the watcher… ([#6915](https://github.com/thn-inc/claude-tweaks/issues/6915)) ([b48e27c](https://github.com/thn-inc/claude-tweaks/commit/b48e27c8c7bafcb81c1e2ecb8346d89e3b439234))
* The deputy cuts a failing line before it scrubs machine… ([#6925](https://github.com/thn-inc/claude-tweaks/issues/6925)) ([9b30a0e](https://github.com/thn-inc/claude-tweaks/commit/9b30a0ece2fdc23e96f3608af33dff87f9fd8da8))

### Highlights
* Reworded the test-slot documentation so it stays accurate whether a machine's heavy-run lane is off, recording or holding.
* Added a holding mode for the machine lane, in which a heavy command waits a bounded time for room on the machine before it starts and always starts after that wait.
* Added a recording mode for the machine lane, in which the plugin learns which commands are heavy and measures their runs without delaying or changing any call.
* Let declared test runs and the verify gate share the machine's heavy-run lane, so on a machine whose lane holds, suites of repositories without their own limit no longer wait one at a time for a slot.
* Added a maintainer replay that tests, on a quiet machine, whether holding heavy runs in the machine lane would have been faster than today.
* Keeps the file name in the failing lines the engine's deputy records when the engine's folder path is long.
* Keep a stopped engine item's unpushed changes and handoff card on the machine instead of deleting them with its folder.
* Let a dispatch drain wait up to three minutes for a congested machine to clear before it picks its next record, when the machine's lane is set to hold heavy runs.
* Added a one-line machine lane summary, a fuller list of running and waiting heavy runs, and a per-repository table of which commands the lane treats as heavy.
* A flow run whose merge check needs a human now always asks the merge question through the question tool, so it reaches the hub instead of waiting unseen in the run's own tab.
* Added a machine-wide queue for heavy local runs and a `ct-lane state` command that reports whether the machine is congested.
* Added a background measurer that records how long each heavy local run took and how much CPU it used.
* Added a maintainer readout that reports how much of each day the machine lane saw and whether holding heavy runs paid off.
* Taught the machine-wide lane to recognise heavy commands and their weight from what their runs cost, with no list to keep.
* Added `ct-lane mode`, a person's switch for a machine-wide lane for heavy local runs, which ships switched off.

## [6.193.0](https://github.com/thn-inc/claude-tweaks/compare/v6.192.0...v6.193.0) (2026-12-08)


### Features

* An engine says its version and what it knows ([#6807](https://github.com/thn-inc/claude-tweaks/issues/6807)) ([7b058cd](https://github.com/thn-inc/claude-tweaks/commit/7b058cdf3eac41ff57819b855a9cc423c5257c4f))
* Guard the engine's own code and count label changes only… ([#6812](https://github.com/thn-inc/claude-tweaks/issues/6812)) ([fcb5a84](https://github.com/thn-inc/claude-tweaks/commit/fcb5a84fb42982001f6f5a3bddb60cc72db239c5))
* Hook routing for typed test runs ([#6630](https://github.com/thn-inc/claude-tweaks/issues/6630)) ([ff86ad4](https://github.com/thn-inc/claude-tweaks/commit/ff86ad407bf86f67aa35dcab6fa8b79a03fbd103))
* Keep the owner's captures: a person's stub capture is… ([#6797](https://github.com/thn-inc/claude-tweaks/issues/6797)) ([eb72ad8](https://github.com/thn-inc/claude-tweaks/commit/eb72ad886e691a2ac3b9fd07910b181b1fdcd32f))
* Lane probes ([#6853](https://github.com/thn-inc/claude-tweaks/issues/6853)) ([c397502](https://github.com/thn-inc/claude-tweaks/commit/c397502c224245f8bac9b450195605ad405b51a8))
* One new visit after an acceptance ([#6810](https://github.com/thn-inc/claude-tweaks/issues/6810)) ([3a57ed6](https://github.com/thn-inc/claude-tweaks/commit/3a57ed6b17f2b3f22b1a6fcff58e42a988ca397e))
* Questions carry their answers and the mark ([#6808](https://github.com/thn-inc/claude-tweaks/issues/6808)) ([381accd](https://github.com/thn-inc/claude-tweaks/commit/381accdf14e9f666fc4eaaa3b659d00469d41459))
* Read answers every half minute while a worker runs ([#6806](https://github.com/thn-inc/claude-tweaks/issues/6806)) ([26ac3f5](https://github.com/thn-inc/claude-tweaks/commit/26ac3f5696fb174f565c4ed75bd5cc4aa694f153))
* Skill text uses the read path for named states ([#6728](https://github.com/thn-inc/claude-tweaks/issues/6728)) ([c302c5a](https://github.com/thn-inc/claude-tweaks/commit/c302c5a585bbd2b45b7379a1f375b7d522f1b34a))
* The answer Run again ([#6809](https://github.com/thn-inc/claude-tweaks/issues/6809)) ([415da09](https://github.com/thn-inc/claude-tweaks/commit/415da0992333bc7260b323c8f06b22c3ba609f84))
* The deputy ([#6815](https://github.com/thn-inc/claude-tweaks/issues/6815)) ([a2bc229](https://github.com/thn-inc/claude-tweaks/commit/a2bc2299b77483a4537183d44d27bcef75f56cb6))
* The Engine settings issue and its typed lines ([#6811](https://github.com/thn-inc/claude-tweaks/issues/6811)) ([71b7173](https://github.com/thn-inc/claude-tweaks/commit/71b717342b9defa47504cc0bc956ca251b82e0cc))
* The engine's line: set aside and priority first ([#6816](https://github.com/thn-inc/claude-tweaks/issues/6816)) ([5e40ae7](https://github.com/thn-inc/claude-tweaks/commit/5e40ae741112ba020b5b419aefce2ca7f7ecbc77))
* The measure in the engine report ([#6814](https://github.com/thn-inc/claude-tweaks/issues/6814)) ([ef26394](https://github.com/thn-inc/claude-tweaks/commit/ef26394f8f1160c860b6d6b873f6e6dc8400cc2c))
* The stand-in Clean accepts ([#6813](https://github.com/thn-inc/claude-tweaks/issues/6813)) ([a2890d3](https://github.com/thn-inc/claude-tweaks/commit/a2890d3719a4bea016149cb77490166c863a7fa2))


### Bug Fixes

* bin/hooks.sh: shell-form hook registration adds two… ([#6700](https://github.com/thn-inc/claude-tweaks/issues/6700)) ([0fcda08](https://github.com/thn-inc/claude-tweaks/commit/0fcda08bb84e66876ae980be240a6395cc95b355))
* Recovery line names the repository for the release hook… ([#6786](https://github.com/thn-inc/claude-tweaks/issues/6786)) ([6383c1d](https://github.com/thn-inc/claude-tweaks/commit/6383c1de0d66bd7c2f46e4ea3d105fe57f0a33f3))

### Highlights
* Added the deputy, an optional model stand-in that answers "run again" or "change" with a quoted cause on a few kinds of held engine item, within a daily points limit.
* Measured how Claude Code hooks and the operating system behave for heavy local runs, ahead of a machine-wide lane for them; no user-visible change.
* Added routing of declared test commands through `ct-test-run` in the plugin's Bash hook, with a logged reason for every test call left as typed.
* Added a stand-ins measure to the engine report: questions that reach the maintainer per merged item by kind and by who answered, with spend split by cause, over the first 30 merged items after switching Clean accepts on and the 30 before. The engine loop also publishes each reading as a new `measured` event in `events.jsonl`; this is a new event kind, so readers that check event kinds need to accept it.
* Added the stand-in "Clean accepts", off until switched on: it accepts a merged item for the maintainer when the engine marked the acceptance as needing no reading, within a daily limit, and lists each answer in the engine report.
* Added a set-aside label that keeps a small item out of the engine's line, an off-by-default switch to take high-priority items first, and a published view of each engine's line for the hub.
* The engine now keeps an "Engine settings" issue in each repository and reads the maintainer's typed `/set` lines on it, the switches for the coming stand-ins and the order of the line.
* The engine now always asks the maintainer before merging a change to its own code or its project card, and counts a grant label only from the last change a repository admin made to it.
* Added a "Run again" answer for engine holds caused by failing tests, red CI or a CI run that never started: the engine runs that step again on the branch brought up to date with main, with no worker and no trip counted.
* The engine now reads answers every half minute, also while it builds or tests another item, and carries out a merge, an acceptance, a stop or a take-out right away.
* An engine item now gets one change after its merge, and stays open to Change and Take out for 7 days after it is accepted.
* Engine questions now say which answers they take and what each does, the usual answer, whether the change needs reading, and why no stand-in answered, both on the issue and in the engine's events.
* Engines now say, once a minute when they have nothing else to say, which version they run and what they know, so the hub can show each machine's last word.
* The release skill's recovery line for a still-running release hook names the repository explicitly, so it reads the right repository in a fork layout.
* Kept a person's captured ideas parked until they run /claude-tweaks:specify on them instead of shaping them automatically; an existing backlog parks its unstaged records once with the command in the One-time step section.
* Changed the plugin's skill steps to read issues, pull requests and their checks through the plugin's own read commands instead of typed `gh` calls.
* Run the per-tool-call hooks as node directly instead of through a shell, which cuts a shell process from every tool call and ends the MSYS kernel-token leak on Windows.

## [6.192.0](https://github.com/thn-inc/claude-tweaks/compare/v6.191.0...v6.192.0) (2026-12-07)


### Features

* verify.js CI source: a draft PR reads as a missing or… ([#5173](https://github.com/thn-inc/claude-tweaks/issues/5173)) ([610323a](https://github.com/thn-inc/claude-tweaks/commit/610323a99bc7bdfe97634a55e7afe2974fc5a75d))


### Bug Fixes

* pr-checks.js: reports pending from a cancelled draft-PR… ([#6659](https://github.com/thn-inc/claude-tweaks/issues/6659)) ([4edcc26](https://github.com/thn-inc/claude-tweaks/commit/4edcc26590b5541a063cb663d7085db431b90697))

### Highlights
* Stop reporting a pull request's checks as pending when a cancelled draft-time matrix job, listed under its unexpanded name, was superseded by the ready run's passing jobs.
* Take a CI verdict for a pull request that sat in draft: a skipped job no longer hides a finished run at the same commit, the reason names the draft or the cancelled run, and the opt-in `"draftPr": "mark-ready"` marks the pull request ready, or re-runs its cancelled ready run, to get that verdict.

## [6.191.0](https://github.com/thn-inc/claude-tweaks/compare/v6.190.0...v6.191.0) (2026-12-06)


### Features

* design-wrapper review: the decisions layer has no scope… ([#6749](https://github.com/thn-inc/claude-tweaks/issues/6749)) ([e71f848](https://github.com/thn-inc/claude-tweaks/commit/e71f8485fc0baad02ff968b9bd4818253b7c6b91)), closes [#6397](https://github.com/thn-inc/claude-tweaks/issues/6397) [#5895](https://github.com/thn-inc/claude-tweaks/issues/5895)
* Read path and hook ask the agent ([#6727](https://github.com/thn-inc/claude-tweaks/issues/6727)) ([3aceb36](https://github.com/thn-inc/claude-tweaks/commit/3aceb365b21441feefa55aac09c16a6f3b940960))

### Highlights
* Added a gate on GitHub reads: scripted reads and `gh` reads typed by hand now ask the machine's agent first, and read GitHub directly when no agent answers.
* Let design review read a large or split design-decisions layer: scoped decision files, read-budget excerpts for critics, a project-chosen remedy route, and a "no record needed" resolution.

## [6.190.0](https://github.com/thn-inc/claude-tweaks/compare/v6.189.0...v6.190.0) (2026-12-06)


### Features

* Container lifecycle on a Mac ([#6646](https://github.com/thn-inc/claude-tweaks/issues/6646)) ([0488695](https://github.com/thn-inc/claude-tweaks/commit/0488695951eb317026d0eb1488abef1d2f88b215))
* Cut the GitHub API calls each session makes: conditional… ([#6658](https://github.com/thn-inc/claude-tweaks/issues/6658)) ([3bc3a97](https://github.com/thn-inc/claude-tweaks/commit/3bc3a97fef40802317228245ab3bf4db9e1fb7e5))
* Process-start counter ([#6628](https://github.com/thn-inc/claude-tweaks/issues/6628)) ([be891b1](https://github.com/thn-inc/claude-tweaks/commit/be891b1d32dc764967b383d59b61bb26774b8806))
* Run totals and not-routed lines ([#6631](https://github.com/thn-inc/claude-tweaks/issues/6631)) ([2051582](https://github.com/thn-inc/claude-tweaks/commit/2051582a70fff593d8851e0b86bb6d83a3f2e618))
* Test path and ct-test-run ([#6629](https://github.com/thn-inc/claude-tweaks/issues/6629)) ([9a06209](https://github.com/thn-inc/claude-tweaks/commit/9a06209f6bb2ed8de7690f0eaf645fe1cbbd19b1))


### Bug Fixes

* init: step-09 publishes the local branch name without… ([#6697](https://github.com/thn-inc/claude-tweaks/issues/6697)) ([d8cd7b9](https://github.com/thn-inc/claude-tweaks/commit/d8cd7b9ca6de7e3edf8d18263f83f88b38aa6d8f))
* The Build worker cannot run tests on a repository whose… ([#6705](https://github.com/thn-inc/claude-tweaks/issues/6705)) ([8a44e28](https://github.com/thn-inc/claude-tweaks/commit/8a44e285c76611e2ce5fcbb886df22e537481af3))

### Highlights
* Added internal tooling that sets up and maintains a shared Linux test container on a developer Mac; the installed plugin is unchanged.
* On a repository whose tests need installed packages, the engine's Build worker can now run its tests too, not only the Test step.
* Changed internal test infrastructure only: CI now runs the test suite inside a pinned Linux image; the installed plugin is unchanged.
* Skill steps that dispatch agents or run tools now have to say up front what happens when each call fails, so those gaps are found while planning instead of in review.
* Added a count of the processes each test run and test file starts to the local test-cost log.
* Added test-run totals to each pipeline run's timing file, and a once-a-day notice when test commands are typed that the repository's declaration does not cover.
* Offer to rename the local branch to the owner's default branch (for example `master` to `main`) before `/claude-tweaks:init` creates a GitHub repository.
* Added `ct-test-run`, which runs a declared test command through the suite-slot queue with a bounded worker count and records what the run cost.
* Each session spends far fewer GitHub API requests (unchanged answers are served from a cache and cost nothing), so more sessions can run before the shared GitHub rate limit runs out.

## [6.189.0](https://github.com/thn-inc/claude-tweaks/compare/v6.188.0...v6.189.0) (2026-12-05)


### Features

* Check cost in the verify report ([#6627](https://github.com/thn-inc/claude-tweaks/issues/6627)) ([103367d](https://github.com/thn-inc/claude-tweaks/commit/103367dd1cdd6b627a26db0433334057e5063ddd))
* init: never proposes a verify-scope.json `ci` block when… ([#6452](https://github.com/thn-inc/claude-tweaks/issues/6452)) ([c38a570](https://github.com/thn-inc/claude-tweaks/commit/c38a570e3da585c08e32f7f760491d2604fb45cb))
* Take the CI verdict for conflict resolutions, type… ([#6656](https://github.com/thn-inc/claude-tweaks/issues/6656)) ([dd54a97](https://github.com/thn-inc/claude-tweaks/commit/dd54a97ec4470e281073b1f4f9fba2386a8b9c9a))
* Test-runs declaration ([#6626](https://github.com/thn-inc/claude-tweaks/issues/6626)) ([491264e](https://github.com/thn-inc/claude-tweaks/commit/491264ede0e1f0eb4d52757062115a4306d320ad))


### Bug Fixes

* A worker that cannot log in spends the item's tries… ([#6668](https://github.com/thn-inc/claude-tweaks/issues/6668)) ([7d2b23e](https://github.com/thn-inc/claude-tweaks/commit/7d2b23ed1808b1320bc6d4917a23b99b1a464265))
* Keep the local run-dir path out of the PR body's Resume… ([#6421](https://github.com/thn-inc/claude-tweaks/issues/6421)) ([5a161a0](https://github.com/thn-inc/claude-tweaks/commit/5a161a04c3791d905e935f28d3c455a29dfce3c1))
* Run engine workers on the primary account with… ([#6672](https://github.com/thn-inc/claude-tweaks/issues/6672)) ([2f6b4c8](https://github.com/thn-inc/claude-tweaks/commit/2f6b4c87b98e2f885368e85527df08be52729d63))

### Highlights
* Init now proposes taking a suite's verdict from the pull request CI job that already runs it, offers to keep those suites off your machine, and reports CI jobs that change detection or a draft check can skip.
* Changed internal test tooling only: macOS-only tests now run as their own suite; the installed plugin is unchanged.
* A worker that cannot log in now makes the engine wait for its account instead of spending the item's tries and holding it.
* The engine now runs workers on the primary account with `CLAUDE_CONFIG_DIR` unset, so they use its live login instead of a stale one.
* Added a `testRuns` key to the verify declaration, where a repository names the commands and files that make up its test runs.
* Verification takes the verdict from CI for conflict resolutions, type checks and lint, and no longer starts a whole local suite when a CI read fails for a passing reason, so far fewer test runs land on the developer machine.
* Pull requests opened by `/claude-tweaks:flow` no longer show the local folder path of the machine that ran them.
* Added the CPU each verify check used to the verify report, and a local log of test-run cost that later reports read.

## [6.188.0](https://github.com/thn-inc/claude-tweaks/compare/v6.187.0...v6.188.0) (2026-12-05)


### Features

* Give short test runs a quick lane in the suite-slot queue ([#5761](https://github.com/thn-inc/claude-tweaks/issues/5761)) ([200b1d0](https://github.com/thn-inc/claude-tweaks/commit/200b1d01648c3645c2dd937a74ba93df3e930f89))


### Bug Fixes

* engine: a merge answer brings the item up to date with… ([#6614](https://github.com/thn-inc/claude-tweaks/issues/6614)) ([c7bb080](https://github.com/thn-inc/claude-tweaks/commit/c7bb080ab553f3b968d42ee21db3fd1b1c3d347f))

### Highlights
* Short test runs now start without waiting behind long ones: runs of a few test files get their own lane in the machine-wide test queue.
* Changed three internal test files to keep their scratch files out of the repository checkout; the installed plugin is unchanged.
* After a merge answer brings an engine item up to date with main, the engine compares later Test failures with the main the item now contains.

## [6.187.0](https://github.com/thn-inc/claude-tweaks/compare/v6.186.0...v6.187.0) (2026-12-05)


### Features

* engine Test step: a failure that main shows in the same… ([#6572](https://github.com/thn-inc/claude-tweaks/issues/6572)) ([e240fe1](https://github.com/thn-inc/claude-tweaks/commit/e240fe1d4b6ab5828b2ff47276015c4cef7fb578))
* Give the engine's Test step the repository's dependencies ([#6478](https://github.com/thn-inc/claude-tweaks/issues/6478)) ([0630711](https://github.com/thn-inc/claude-tweaks/commit/0630711273393656b733369962cf675423e93e84))
* verify.js CI source: take a CI job skipped as not needed… ([#6607](https://github.com/thn-inc/claude-tweaks/issues/6607)) ([aeab601](https://github.com/thn-inc/claude-tweaks/commit/aeab601cb5993ae4f8024c77176b462e0c5016a2))


### Bug Fixes

* engine answers: an answer left on the issue is carried… ([#6573](https://github.com/thn-inc/claude-tweaks/issues/6573)) ([f3c6be4](https://github.com/thn-inc/claude-tweaks/commit/f3c6be491870af25cbf9c74b079d449000ca13fb))
* engine answers: the question's own description of an… ([#6575](https://github.com/thn-inc/claude-tweaks/issues/6575)) ([7f639b2](https://github.com/thn-inc/claude-tweaks/commit/7f639b2cb4ede06973bd6ee843209176d05c4486))
* engine Build brief: the worker is not told what Bash runs… ([#6583](https://github.com/thn-inc/claude-tweaks/issues/6583)) ([5653b71](https://github.com/thn-inc/claude-tweaks/commit/5653b71cbc4da0ef669ecee876a3e3b222ef036e))
* engine check fails on a private repository whose plan… ([#6619](https://github.com/thn-inc/claude-tweaks/issues/6619)) ([66befa3](https://github.com/thn-inc/claude-tweaks/commit/66befa396c6385f97c959a35e8ed15dd407622af))
* engine holds: a question's marker repeats when an item is… ([#6574](https://github.com/thn-inc/claude-tweaks/issues/6574)) ([f593594](https://github.com/thn-inc/claude-tweaks/commit/f593594e2ac96f38d8df86ada78b1fd26d73612f))
* engine Test step: the worker is handed the last 20,000… ([#6582](https://github.com/thn-inc/claude-tweaks/issues/6582)) ([8de126e](https://github.com/thn-inc/claude-tweaks/commit/8de126e9bacb16b3b031a62e70efce44e8893b0d))
* Five engine tests fail when the temporary folder's path… ([#6564](https://github.com/thn-inc/claude-tweaks/issues/6564)) ([864412c](https://github.com/thn-inc/claude-tweaks/commit/864412cbb34e2ea22cc41095da565c67aa0d5953))
* Four tests assume the temporary folder has no… ([#6570](https://github.com/thn-inc/claude-tweaks/issues/6570)) ([f0958d2](https://github.com/thn-inc/claude-tweaks/commit/f0958d248f3d95f7ebc0a6ad1761aa641f940ece))
* Lost-cwd trail seed may count the engine folder's… ([#6577](https://github.com/thn-inc/claude-tweaks/issues/6577)) ([6f9811a](https://github.com/thn-inc/claude-tweaks/commit/6f9811a56404e6eb9987e192a0dc96ded81711b7))
* Make engine status report the running loop's account-pick… ([#6561](https://github.com/thn-inc/claude-tweaks/issues/6561)) ([73d4171](https://github.com/thn-inc/claude-tweaks/commit/73d41713b3d9879c763e551299a38e63026adf8a))
* The engine refuses every GitHub token file on Windows, so… ([#6560](https://github.com/thn-inc/claude-tweaks/issues/6560)) ([628d416](https://github.com/thn-inc/claude-tweaks/commit/628d416b01f2a75bccf2a5f9c8e3e73bb301eb25))

### Highlights
* `engine check` passes on a private repository whose owner's plan has no branch rules, instead of failing on a rules read GitHub refuses.
* verify.js no longer runs a suite on your machine when the project's CI skipped it as not needed for the change, once the project sets `"ciSkipped": "not-needed"` in `.claude-tweaks/verify-scope.json`; a skipped CI job is now reported as skipped (and as skipped on a draft) instead of as a missing job.
* Stop sending an engine item back to Build when main's own tests fail on the machine: the engine now tests the base the same way, waits for the setup to be fixed instead of counting a trip, and brings the item up to date with main before it tests it again.
* The engine can now install a repository's dependencies, from the npm registry only, before its Test step, so a pnpm workspace tested with Vitest can switch the engine on.
* The engine now hands a Build worker the failing tests from a failed test run, instead of only the last 20,000 characters of the run's output.
* Fix `engine status` and `engine check` so they report how the running engine picks accounts instead of guessing from the terminal's own PATH.
* Post a new question for every engine hold when an item is admitted again, instead of silently reusing an earlier admission's question and its old answers.
* Told the engine's Build worker which commands it may run and that the Test step runs the tests after it, so a finished change no longer stops as partial
* Carry out the newest /answer when several wait on an engine question, and tell each older one that a later answer replaced it.
* Fixed the pipeline shadow guard denying a command inside an engine worker because the engine folder's own .claude-tweaks segment counted toward the lost-cwd trail.
* Stop `engine status` on Windows from reporting every GitHub token file as readable by other users.
* Refuse an `/answer change` or `/answer take-out` whose note is only the question's own description of that answer, or the `<note>` placeholder, so a line copied from the question is no longer handed to Build as an instruction.
* Fixed four tests that failed when the temporary folder sat under a `.claude-tweaks` folder, which made the engine's Test step fail every item.
* Fixed five engine tests that failed when the temporary folder's path was long, which made the engine's Test step fail every item on such a machine.

## [6.186.0](https://github.com/thn-inc/claude-tweaks/compare/v6.185.0...v6.186.0) (2026-12-04)


### Features

* Start each engine worker step under the account a cc… ([#6556](https://github.com/thn-inc/claude-tweaks/issues/6556)) ([b0decb3](https://github.com/thn-inc/claude-tweaks/commit/b0decb3670b2d1e9a66fcce6706fea590f2f2574))

### Highlights
* Start each engine worker step under the account cc-router would pick for a launch, so the engine no longer waits for one account's reset while another account has room.

## [6.185.0](https://github.com/thn-inc/claude-tweaks/compare/v6.184.0...v6.185.0) (2026-12-03)


### Features

* Draw the route from the process data, and fail when the… ([#6522](https://github.com/thn-inc/claude-tweaks/issues/6522)) ([1f8db6d](https://github.com/thn-inc/claude-tweaks/commit/1f8db6df1ca7289cb386895eb8d6debef4e4ed42))

## [6.184.0](https://github.com/thn-inc/claude-tweaks/compare/v6.183.0...v6.184.0) (2026-12-03)


### Features

* Prove the engine's identity with a real token and write… ([#6459](https://github.com/thn-inc/claude-tweaks/issues/6459)) ([1fc35c4](https://github.com/thn-inc/claude-tweaks/commit/1fc35c40729debe9af98a48c4c65550bedae44bb))
* Read the engine's GitHub token from the hub's token file… ([#6457](https://github.com/thn-inc/claude-tweaks/issues/6457)) ([2d6fcca](https://github.com/thn-inc/claude-tweaks/commit/2d6fcca0ed8a933ef16269c2a5fcc57513230eaa))
* Show the engine's identity in engine check and prove a… ([#6458](https://github.com/thn-inc/claude-tweaks/issues/6458)) ([9b03b9c](https://github.com/thn-inc/claude-tweaks/commit/9b03b9c04c6c166011318627433df2f380dadce2))
* The engine baseline still counts no records: v6 drain… ([#6500](https://github.com/thn-inc/claude-tweaks/issues/6500)) ([20e46c9](https://github.com/thn-inc/claude-tweaks/commit/20e46c9439c0c0c1690b4585de053c9ce236da7d))


### Bug Fixes

* Check each filed part against the design session's… ([#6399](https://github.com/thn-inc/claude-tweaks/issues/6399)) ([d5eb361](https://github.com/thn-inc/claude-tweaks/commit/d5eb361c6d43ded369f7eac18303f55d0d4b741f))
* Run ledgers kept at wrap-up for open human rows reach… ([#5637](https://github.com/thn-inc/claude-tweaks/issues/5637)) ([0a67a18](https://github.com/thn-inc/claude-tweaks/commit/0a67a187c9e06d611549c66e19eae964e81bb52f))
* The engine baseline counts no records: a session-lane… ([#6488](https://github.com/thn-inc/claude-tweaks/issues/6488)) ([4b78b54](https://github.com/thn-inc/claude-tweaks/commit/4b78b541aad4fa19ae776d413fd142e70e9775e9))
* The engine's Review worker sometimes replies in prose… ([#6483](https://github.com/thn-inc/claude-tweaks/issues/6483)) ([ba5b658](https://github.com/thn-inc/claude-tweaks/commit/ba5b658afa9a23bac7b6c13ab7ec2ac372691518))
* The engine's sandboxed test command still fails 30 tests… ([#6489](https://github.com/thn-inc/claude-tweaks/issues/6489)) ([9a9c836](https://github.com/thn-inc/claude-tweaks/commit/9a9c836cafa8b3de27a0a7e5778384fcf547d5d4))

### Highlights
* Added a proof that the engine can do everything it needs on GitHub as the Dispatch app's bot, and a setup guide for both ways of giving the engine its identity.
* Added a scoring harness and a stamp test so a change to the engine's briefs, process data or convention documents cannot ship without being scored on past items.
* Added an identity check to `engine check` and made the engine's loop refuse to start work on a machine where a test command could read the engine's GitHub token.
* The engine's v6 baseline now counts records built in shared /dispatch sessions, splitting a session's tokens between its runs by working folder.
* Added a way for the engine to act on GitHub as the Dispatch app's bot, reading a short-lived token for each repository before every call and waiting, with the reason, when there is none.
* Finished pipeline runs no longer leave their open-items ledger behind in docs/plans after the PR merges, even when a human settled the ledger's last items after wrap-up.
* Fixed the engine baseline counting no records when a session-lane run's session also opened an ad-hoc standalone run.
* The engine's Review step no longer loses a review to a reply written as prose around its JSON.
* Parts filed from a design session are checked against its storyboard before filing, so their builds no longer stop on questions the storyboard already answers.
* Fixed the engine's sandboxed test command failing this repository's suite on an unchanged commit.

## [6.183.0](https://github.com/thn-inc/claude-tweaks/compare/v6.182.0...v6.183.0) (2026-12-02)


### Features

* Ask for acceptance and carry out the three answers ([#6387](https://github.com/thn-inc/claude-tweaks/issues/6387)) ([b633987](https://github.com/thn-inc/claude-tweaks/commit/b63398793164323bae334c2631abaa6b448efec9))
* Check each blocker's kind against the drafted parts… ([#6404](https://github.com/thn-inc/claude-tweaks/issues/6404)) ([5201e6f](https://github.com/thn-inc/claude-tweaks/commit/5201e6fba31518046bbd449beba25fa3e84c3923))
* Launch a sandboxed worker and count its tokens ([#6383](https://github.com/thn-inc/claude-tweaks/issues/6383)) ([c02462c](https://github.com/thn-inc/claude-tweaks/commit/c02462ce13185d52302c284e2c3f0a44de3d96a4))
* Merge on six facts and ask every hold on the issue ([#6386](https://github.com/thn-inc/claude-tweaks/issues/6386)) ([7a1005b](https://github.com/thn-inc/claude-tweaks/commit/7a1005b6e856a2c0f0cac94be20a8fe2668b3767))
* Refuse to run the loop under a fixed token of a login… ([#6455](https://github.com/thn-inc/claude-tweaks/issues/6455)) ([27d8e3a](https://github.com/thn-inc/claude-tweaks/commit/27d8e3abc16128ed4ab72dcee77b4801126945ad))
* Report the measure and its guards ([#6394](https://github.com/thn-inc/claude-tweaks/issues/6394)) ([c0beb5f](https://github.com/thn-inc/claude-tweaks/commit/c0beb5f3b79d57e9c13ef851dd8980bd31836f1b))
* Review an item and keep its findings ([#6385](https://github.com/thn-inc/claude-tweaks/issues/6385)) ([3b75f2c](https://github.com/thn-inc/claude-tweaks/commit/3b75f2c051a727f237990ba21dc36d1c16cb6518))
* Run one named item from Schedule through Test ([#6384](https://github.com/thn-inc/claude-tweaks/issues/6384)) ([484b916](https://github.com/thn-inc/claude-tweaks/commit/484b9165b7213a3c552fca037a0630d1169b7586))
* Run the loop ([#6393](https://github.com/thn-inc/claude-tweaks/issues/6393)) ([3b66c09](https://github.com/thn-inc/claude-tweaks/commit/3b66c09f8ccb97fc97a12f82d4a21ead9a55879f))
* Ship the shapes of the engine's hub credential with… ([#6456](https://github.com/thn-inc/claude-tweaks/issues/6456)) ([8f8433a](https://github.com/thn-inc/claude-tweaks/commit/8f8433af0f925b476a7fe4e45f00286b9e1672ce))
* Show the engine's status and pause or stop it ([#6388](https://github.com/thn-inc/claude-tweaks/issues/6388)) ([e1d71ab](https://github.com/thn-inc/claude-tweaks/commit/e1d71ab7bb898f7b94ca968018270704a5aa86d8))
* Write a blockers table at design step 8 and show the… ([#6403](https://github.com/thn-inc/claude-tweaks/issues/6403)) ([1588167](https://github.com/thn-inc/claude-tweaks/commit/15881672cfac6fb4666b759cfc531e9759f4ad6e))


### Bug Fixes

* The engine's sandboxed test command fails this… ([#6453](https://github.com/thn-inc/claude-tweaks/issues/6453)) ([70f5935](https://github.com/thn-inc/claude-tweaks/commit/70f5935b70975ea14e83cae2d66159e6a5c39240))

### Highlights
* Stopped the engine's loop from taking work in a repository where its fixed token belongs to a login with admin rights.
* Added the end-of-period comparison with the old merge check, and, only when the maintainer answers keep, removal of the v6 driver in two releases.
* Added `engine run`, the loop that takes small granted items by itself, one at a time per repository, and keeps itself replaceable by a new plugin version.
* Added the engine's Accept step, which asks for acceptance on the merged issue and carries out accept, change and take-out answers.
* Added the file shapes the engine, the Dispatch hub and cc-router's agent share for the engine's hub credential, each with an example and a validator: `github-identity.json`, `github-token.json` (the token file), `github-token-report.json` (the agent's report) and `repositories.json`.
* Lets the engine's Test step pass on this repository: git under the test command no longer stops on the home directory's `.gitconfig`, and the suites that need loopback are left to PR CI.
* Added the engine's Merge station, which merges only on six checkable facts and asks every hold as one question on the issue.
* Added `engine status`, `engine check`, `engine pause` and `engine resume` so the maintainer can see what the engine holds and stop it.
* Added the engine's Review step, which reads the diff with a fresh read-only worker, records its findings and routes each one by code.
* Removed the unchecked option from the engine's one-item command, so a hand run now waits for the account's allowance file like the loop does.
* Added `engine report`, which works out the engine's cost per merged item against the v6 baseline and prints the guards beside it.
* Added `engine once`, which takes one named small item from Schedule through Build and Test using code and a fresh sandboxed worker per step.
* Added this repository's engine project card, its worker convention documents and the v6 baseline, with the engine switched off.
* Added a check that compares each blocker between an order's parts with the parts about to be filed, and asks once about any that look wrong before a record is created.
* Added a sandboxed worker launcher for the engine, with a token tally kept as the worker runs and a proof that a worker and a test command cannot reach GitHub or a credential.
* Added a blockers table to design sessions, so every blocker between an order's parts has a stated reason and the longest chain of serial builds is shown before the parts are approved.

## [6.182.0](https://github.com/thn-inc/claude-tweaks/compare/v6.181.0...v6.182.0) (2026-11-30)


### Features

* Fix the engine's file shapes as tested examples ([#6382](https://github.com/thn-inc/claude-tweaks/issues/6382)) ([c04c5fb](https://github.com/thn-inc/claude-tweaks/commit/c04c5fbe362ed8f8b6f810a9aa0d5f519395613e))

### Highlights
* Added the engine's shared file shapes as tested example files, with validators, so later parts and other repositories can build against fixed contracts.

## [6.181.0](https://github.com/thn-inc/claude-tweaks/compare/v6.180.0...v6.181.0) (2026-11-28)


### Features

* Add `/claude-tweaks:design`: evidence, frame… ([#6352](https://github.com/thn-inc/claude-tweaks/issues/6352)) ([6aea2dd](https://github.com/thn-inc/claude-tweaks/commit/6aea2ddfe1452b9fd6ba1db0c78e0d8c436a0e65))
* Finish `/claude-tweaks:design`: parts and estimate… ([#6353](https://github.com/thn-inc/claude-tweaks/issues/6353)) ([4d73812](https://github.com/thn-inc/claude-tweaks/commit/4d73812bc8ce7da8bc591c42da63d6c38c5fd483))
* Let the design skill's readers use the top model tier… ([#6351](https://github.com/thn-inc/claude-tweaks/issues/6351)) ([014fe65](https://github.com/thn-inc/claude-tweaks/commit/014fe653bfae383019a2c6391fde7e67427865d3))
* Record each role's model and effort in the run manifest ([#6010](https://github.com/thn-inc/claude-tweaks/issues/6010)) ([dad29e7](https://github.com/thn-inc/claude-tweaks/commit/dad29e7198a2f98da4708be1ca1a26b2aa8f17dc))


### Bug Fixes

* A pull_request workflow run not yet created still leaves… ([#3468](https://github.com/thn-inc/claude-tweaks/issues/3468)) ([b70f1b1](https://github.com/thn-inc/claude-tweaks/commit/b70f1b1961264a8db699e91878634f91701c9b45))
* Merge-verification classifies a cancelled or… ([#3467](https://github.com/thn-inc/claude-tweaks/issues/3467)) ([421b19b](https://github.com/thn-inc/claude-tweaks/commit/421b19be564691fbc6d019ef67aa6df4ee5e7686))
* Parse the three Blocked by forms in one module and keep… ([#6374](https://github.com/thn-inc/claude-tweaks/issues/6374)) ([ecc2740](https://github.com/thn-inc/claude-tweaks/commit/ecc2740a384d62aa425a49160de3dd7c3b7a0112))
* Plan-review needs-human stops have no answer path, no… ([#5053](https://github.com/thn-inc/claude-tweaks/issues/5053)) ([afaaec5](https://github.com/thn-inc/claude-tweaks/commit/afaaec5920a146a31affe77700d9e9277dcd0896))
* Read the left-for blocker line under Original request, and make the steps after the ready gate agree ([#6378](https://github.com/thn-inc/claude-tweaks/issues/6378)) ([efb21a0](https://github.com/thn-inc/claude-tweaks/commit/efb21a0268e037cae4a38235594c5c4e9e70fed2)), closes [#6374](https://github.com/thn-inc/claude-tweaks/issues/6374)
* Windows regression: 1 test file(s) newly failing after… ([#6332](https://github.com/thn-inc/claude-tweaks/issues/6332)) ([e62d71c](https://github.com/thn-inc/claude-tweaks/commit/e62d71c7b0de9263c230013f5da4cf71b609b68b))

### Highlights
* A shaped design part that waits on another repository's part no longer comes out ready, and bare drain no longer re-shapes it on every run.
* A design part that waits on another repository's part can no longer be marked ready, counted unblocked or dispatched before that part is filed.
* `/claude-tweaks:design` now ends by listing the parts of an order with an estimate, taking approval, and filing the parts as written. `/claude-tweaks:specify` files an approved parts list without deriving its own.
* Stop a dispatch retry from adopting the branch of a pull request you closed yourself — it now stops and asks instead of building on rejected work.
* New skill `/claude-tweaks:design`: a design session that gathers evidence first, tests a cheap picture of the result against five fresh readers, and ends with a pre-mortem and a builder check.
* The model resolver has one named exception that lets the design skill's readers use the top model tier, with a limit of its own.
* Every pipeline run now records the model and reasoning effort each of its roles actually ran at in its run manifest.

## [6.180.0](https://github.com/thn-inc/claude-tweaks/compare/v6.179.0...v6.180.0) (2026-11-26)


### Features

* Bundle a run's to-be-filed follow-up proposals that… ([#6283](https://github.com/thn-inc/claude-tweaks/issues/6283)) ([bbd1ed0](https://github.com/thn-inc/claude-tweaks/commit/bbd1ed018ab333ad4d327095dde9877b2c6fd4e8))
* Close dead runs in report-only mode, show only orphaned… ([#3977](https://github.com/thn-inc/claude-tweaks/issues/3977)) ([6860817](https://github.com/thn-inc/claude-tweaks/commit/68608178fa207fe6226f8463be69169c42115801))
* Count only no-work fail/exit launches toward drive.js… ([#6321](https://github.com/thn-inc/claude-tweaks/issues/6321)) ([ab982ed](https://github.com/thn-inc/claude-tweaks/commit/ab982eda627f7759e47cb20b30239200df44a558))
* Decide /flow's double whole-branch review from measured… ([#3381](https://github.com/thn-inc/claude-tweaks/issues/3381)) ([db5a082](https://github.com/thn-inc/claude-tweaks/commit/db5a08247e46bb1483bfd626e6bfb4e6d7478cc2))
* End a drive.js --budget run when workers cannot launch… ([#6118](https://github.com/thn-inc/claude-tweaks/issues/6118)) ([f3ec6ef](https://github.com/thn-inc/claude-tweaks/commit/f3ec6efcc1faf68c438ae946323c466484f21568))
* Give drive.js --budget the drain-overlap hold, with its… ([#6117](https://github.com/thn-inc/claude-tweaks/issues/6117)) ([0c840c8](https://github.com/thn-inc/claude-tweaks/commit/0c840c892f4cc7d3f04d9aacac50c25c7223f87a))
* Let dispatch's session drain leave driver-routable… ([#6119](https://github.com/thn-inc/claude-tweaks/issues/6119)) ([7b6db33](https://github.com/thn-inc/claude-tweaks/commit/7b6db33f98a3583b80154e1febb104a2ed7a6206))
* Re-check open follow-ups whose Key Files a run changed… ([#6284](https://github.com/thn-inc/claude-tweaks/issues/6284)) ([f709706](https://github.com/thn-inc/claude-tweaks/commit/f709706f509c72a4480ebb37fded952bc18a0fab))
* Record a run's tokens by model, list-price cost and… ([#6009](https://github.com/thn-inc/claude-tweaks/issues/6009)) ([5c8d9e8](https://github.com/thn-inc/claude-tweaks/commit/5c8d9e8678fc6bc1e3f26055e79abbeeef8247dd))
* Ship the express lane on by default — express-lane… ([#4591](https://github.com/thn-inc/claude-tweaks/issues/4591)) ([d8a948b](https://github.com/thn-inc/claude-tweaks/commit/d8a948bd9fbcaa8b1b1b029671b6218650183fe6))
* test: the QA pass stamp has no bookkeeping-only… ([#5643](https://github.com/thn-inc/claude-tweaks/issues/5643)) ([0441a96](https://github.com/thn-inc/claude-tweaks/commit/0441a96b52907452f5327ae22df26004e251d989))
* verify.js: a wholly operational record still runs every… ([#6102](https://github.com/thn-inc/claude-tweaks/issues/6102)) ([6b6b796](https://github.com/thn-inc/claude-tweaks/commit/6b6b796d4858f1a79934380f4ddf9ff7bdb764c4))
* verify.js: CI-sourced verdicts fall back to a local run… ([#5234](https://github.com/thn-inc/claude-tweaks/issues/5234)) ([4ee54f4](https://github.com/thn-inc/claude-tweaks/commit/4ee54f4f25838698adbd27c287affb27694a617e))


### Bug Fixes

* A CI-answered verify run waits minutes in the full slot… ([#5368](https://github.com/thn-inc/claude-tweaks/issues/5368)) ([ba42370](https://github.com/thn-inc/claude-tweaks/commit/ba42370257961cac921375b3814aaa157239dd9e))
* A per-task implementer blocks on a verify.js slot a… ([#5257](https://github.com/thn-inc/claude-tweaks/issues/5257)) ([913ed40](https://github.com/thn-inc/claude-tweaks/commit/913ed4018b13f835b7b71ae429e5d4462cd80ac2))
* build: Working Directory Discipline tells dispatchers to… ([#4442](https://github.com/thn-inc/claude-tweaks/issues/4442)) ([55ea7ab](https://github.com/thn-inc/claude-tweaks/commit/55ea7abf23a0b15f21d641909b9a1847aa8f07f8))
* reconcile: pruneResidueFailures drops an escalated entry… ([#4209](https://github.com/thn-inc/claude-tweaks/issues/4209)) ([44818b6](https://github.com/thn-inc/claude-tweaks/commit/44818b6a202471fea30335a7995f5810da5b89a6))
* review: effort size proxy counts prose, plan and run-dir… ([#5148](https://github.com/thn-inc/claude-tweaks/issues/5148)) ([2dca780](https://github.com/thn-inc/claude-tweaks/commit/2dca780c1564001abb3729080e047387f525930c))
* specify: one session-wide shaped-body temp file lets a… ([#4746](https://github.com/thn-inc/claude-tweaks/issues/4746)) ([0384548](https://github.com/thn-inc/claude-tweaks/commit/038454835d6f376c13fc6b47e6ad45a9f6004b26))
* verify.js CI source: one transient gh timeout drops every… ([#5437](https://github.com/thn-inc/claude-tweaks/issues/5437)) ([0614127](https://github.com/thn-inc/claude-tweaks/commit/0614127246b31aac43d47cb42cea3365c456a58e))
* verify.js waits out its CI window on a HEAD that was… ([#5800](https://github.com/thn-inc/claude-tweaks/issues/5800)) ([278860c](https://github.com/thn-inc/claude-tweaks/commit/278860c43467ce0b6768941f8583474212eb0595))
* Windows regression: 1 test file(s) newly failing after… ([#3995](https://github.com/thn-inc/claude-tweaks/issues/3995)) ([c023614](https://github.com/thn-inc/claude-tweaks/commit/c023614fc6142dd6a83623547691c97ab78dd53c))
* Windows regression: 1 test file(s) newly failing after… ([#6181](https://github.com/thn-inc/claude-tweaks/issues/6181)) ([1bb94cf](https://github.com/thn-inc/claude-tweaks/commit/1bb94cfdba9d447c93bfe573df119984791489b2))
* Windows regression: 1 test file(s) newly failing after… ([#6239](https://github.com/thn-inc/claude-tweaks/issues/6239)) ([eb4c79d](https://github.com/thn-inc/claude-tweaks/commit/eb4c79dc4a14b83260ff47c6ec2bb8a6c89c371d))
* Windows: the core.longpaths breadcrumb lands in a… ([#4284](https://github.com/thn-inc/claude-tweaks/issues/4284)) ([03c1d27](https://github.com/thn-inc/claude-tweaks/commit/03c1d27279fac94b326db80614ec5fa31f0f94a7))
* wrap-up: a created standalone run dir halted at "Stop and… ([#4312](https://github.com/thn-inc/claude-tweaks/issues/4312)) ([4dfbf3e](https://github.com/thn-inc/claude-tweaks/commit/4dfbf3e9bd7dbce638ab23c8f07c5d968dab08c9))
* wrap-up: Branch finish merges on a console.json merge… ([#5833](https://github.com/thn-inc/claude-tweaks/issues/5833)) ([a3b6e0b](https://github.com/thn-inc/claude-tweaks/commit/a3b6e0bdfc68115e060708df7008712db08fc240))

### Highlights
* A project can now leave driver-ready records to a scheduled `drive.js --budget` job, so dispatch sessions no longer pick them up.
* Shaping several records in one session (including sweeps) can no longer write one record's body onto another.
* Internal: friction events no longer count command output that merely quotes a refusal.
* Every pipeline run now records its token use by model, its list-price cost and its minutes in its run manifest when it closes.
* Internal: timing breakdowns count a dispatched agent's worktree-isolation refusal as a guard-refusal turn, like the session one.
* An unattended run no longer merges a PR whose merge check asked for a human, even when the check finished after the Review Console resolved.
* A budget-driven driver run no longer stops early, or deletes an escalation comment, when two records in a row fail on their own work.
* Reconcile no longer forgets a stuck run directory's escalation when GitHub is briefly unreachable.
* Windows: the `core.longpaths` breadcrumb no longer lands in an unrelated pipeline run's `events.jsonl` after an ad-hoc EnterWorktree.
* A budget-driven driver run now stops when workers cannot launch, instead of escalating every remaining record out of the driver lane.
* Fix Windows-only failures in the comment-trust jq tests caused by native jq's CRLF output.
* A budget-driven driver run now holds a merge that overlaps a PR the same run opened earlier, as a dispatch drain does.
* A standalone wrap-up paused at the Review Console can be resumed later with `/claude-tweaks:wrap-up resume`.
* Wrap-up now proposes closing or narrowing open follow-up records that a run's changes appear to have resolved, with the evidence quoted, for a human to approve.
* The Review Console now files a run's follow-up findings that touch the same files as one record with a checklist per finding, instead of one record each.
* A pipeline's QA step no longer re-runs browser stories after a commit that only touched bookkeeping files such as the run ledger: the QA pass stamp now treats that commit the way the test runner's stamp already does.
* The express lane is now on by default: small, low-risk records that already carry an `auto:merge` grant build, test and merge in one agent. Set `express-lane: false` in `.claude-tweaks/policy.yml` to turn it off.
* A declaration can list small test suites under `subsetLaneSuites`, so a verification whose only local suite is one of them no longer waits behind whole-suite runs for a full-lane slot.
* A fast-lane, low-size record that touches up to three implementation files now builds from a one-task plan instead of the full planning path.
* Follow-up records filed from ledger rulings, residue sweeps, visual reviews, reflections and CLAUDE.md budget checks now list the files they touch, so related follow-ups can be grouped and built together.
* Take CI-sourced verification verdicts even when the only uncommitted files are bookkeeping or generated paths the scope declaration already marks as running no checks.
* Decided from measured data whether the build's final branch review and the review step overlap enough to merge them, and recorded the result.
* The Review Console no longer asks you to ratify SDD rulings that only record build procedure; those are logged for audit instead.
* On a project whose verify-scope declaration takes suites from CI but has no impact map, the first scoped verification in a new worktree now checks only what the branch changed since the integration branch, so a branch of non-code files runs no test suite.
* Review sizes a change by its code, not by the pipeline's own spec, plan, ledger and lockfile files, so small changes no longer get the heaviest reviews.
* Records filed from a review follow-up now list the files the finding names under Key Files, so a one-file fix takes the micro-plan fast path and shows up in dispatch's file-overlap checks.
* Stop a scoped verification at once when HEAD has not been pushed, instead of running the whole suite locally while CI could answer after a push.
* Records filed by `/claude-tweaks:capture` reach `/claude-tweaks:flow` with their ceremony already decided, so runs skip redundant ceremony checks. The `ceremony:*` label now decides lane eligibility for these records too: a capture judged `standard` leaves the driver lane by default, and one judged `fast-lane` becomes eligible for the express lane.
* Slice the review lens and subagent composed bundles down to the sections their prompts cite, so each child loads less.
* A build's per-task implementers no longer stop and wait for a human ruling when another session's test run holds the machine's test slot; they run their focused tests and carry on.
* No user-facing change. Maintainer-side: the post-merge Windows check now closes its own regression records once their test files pass again on main, so already-fixed records stop reaching the build queue.
* Build, test and tidy no longer tell their helper agents to use a `cd … &&` command form that the worktree guard refuses, which removes repeated refused-and-retried commands in worktree runs.
* A run-ledger commit after build's scoped verification no longer re-runs the impact-selected test suite: the test step re-stamps the new commit without running anything.
* Closes out four stale-ledger findings whose ledgers were already cleaned up.
* `tools/test-impact.js fetch` no longer replaces a fresher, clean local test-impact map with an older CI map.
* Fewer refused Bash calls in worktree builds: implementer and reviewer agents dispatched by /claude-tweaks:build are now told the harness shell constraint up front.
* High-effort reviews no longer dispatch debate judges for unrelated findings that only sit near each other.
* Retry a timed-out GitHub read up to three times before a CI-sourced verification falls back to running the suite locally.
* Review no longer runs its lens reviewers on a pipeline run that changed only its own bookkeeping files.
* Stop the wrap-up fact pack from printing its whole content into the session; it now prints one summary line and keeps the facts in its file.
* Added a dry-run report of runs that could be closed automatically, trimmed the unfinished-runs banner to runs that really need attention, and made sessions archive their own scratch run when they end.
* No user-facing change. Fixes a test that failed on Windows checkouts only.

## [6.179.0](https://github.com/thn-inc/claude-tweaks/compare/v6.178.0...v6.179.0) (2026-11-24)


### Features

* Floor map, emission 4/8: Replanning ([#6148](https://github.com/thn-inc/claude-tweaks/issues/6148)) ([c30ea2e](https://github.com/thn-inc/claude-tweaks/commit/c30ea2e2b6093f52287fb1c2114bccac0eb6d891))
* Floor map, emission 5/8: The driver's outcomes with… ([#6149](https://github.com/thn-inc/claude-tweaks/issues/6149)) ([15af9f6](https://github.com/thn-inc/claude-tweaks/commit/15af9f65f8d3a4e0b87ee9ddfec74bc14f43c50f))
* Floor map, emission 6/8: Outcomes at the label-protocol… ([#6150](https://github.com/thn-inc/claude-tweaks/issues/6150)) ([37af35e](https://github.com/thn-inc/claude-tweaks/commit/37af35eba64789459973f5f0e859bbcff816a613))
* Floor map, emission 7/8: Hold state, and blocker… ([#6151](https://github.com/thn-inc/claude-tweaks/issues/6151)) ([c6f7915](https://github.com/thn-inc/claude-tweaks/commit/c6f7915151a818b6e2da31342c1af57fd6f99988))
* Floor map, emission 8/8: Retire the old outcomes and… ([#6152](https://github.com/thn-inc/claude-tweaks/issues/6152)) ([1debf2f](https://github.com/thn-inc/claude-tweaks/commit/1debf2fdbcd1360498d1bfa32ff30f8aef45a0e7))
* flow: a context-cap handoff taken before the automatic… ([#4664](https://github.com/thn-inc/claude-tweaks/issues/4664)) ([41705ae](https://github.com/thn-inc/claude-tweaks/commit/41705ae577919c329b37497a1b701dbe17b57f7c))
* Merge green learned-skills PRs at the end of every… ([#6112](https://github.com/thn-inc/claude-tweaks/issues/6112)) ([5f12cd9](https://github.com/thn-inc/claude-tweaks/commit/5f12cd9ae6aafcb317e830d6c29308f1805122f7))
* Rebuild a conflicting learned-skills PR on the… ([#6113](https://github.com/thn-inc/claude-tweaks/issues/6113)) ([3d20db4](https://github.com/thn-inc/claude-tweaks/commit/3d20db4ae6f7e63e097201d32f6857983ef287d0))
* Run review lenses as lean headless workers behind… ([#6003](https://github.com/thn-inc/claude-tweaks/issues/6003)) ([4ea5175](https://github.com/thn-inc/claude-tweaks/commit/4ea5175749629badaedd24bdd6d1a5a0343f8fb1))


### Bug Fixes

* Console backfill can file a twin for a same-claim pair… ([#4162](https://github.com/thn-inc/claude-tweaks/issues/4162)) ([73e4cc8](https://github.com/thn-inc/claude-tweaks/commit/73e4cc86c3be66473799683028a1fafa9b8ab59f))
* github-pr-scan item 4 wrongly treats the closed and… ([#3905](https://github.com/thn-inc/claude-tweaks/issues/3905)) ([7d692fb](https://github.com/thn-inc/claude-tweaks/commit/7d692fb65446141228a4748330b2ca3c199c64ab))
* Pipeline shadow guard misses a run dir made through a… ([#4452](https://github.com/thn-inc/claude-tweaks/issues/4452)) ([8cd8d63](https://github.com/thn-inc/claude-tweaks/commit/8cd8d6361dfa22703c19bfa13b53189fd0adf9e2))
* reconcile: isClosedSlugStuck should also cover state-less… ([#4191](https://github.com/thn-inc/claude-tweaks/issues/4191)) ([8cac682](https://github.com/thn-inc/claude-tweaks/commit/8cac682022758d47e93dfa61887c01c91c886f3e))
* Refuse to ready or merge a pipeline PR while its run is… ([#6143](https://github.com/thn-inc/claude-tweaks/issues/6143)) ([88cdbe8](https://github.com/thn-inc/claude-tweaks/commit/88cdbe82f593f9daf4cabb335449f9755e910904))
* Subagent Scratch rule never forbids deleting outside the… ([#4472](https://github.com/thn-inc/claude-tweaks/issues/4472)) ([0ed54f0](https://github.com/thn-inc/claude-tweaks/commit/0ed54f0a756d5ce09565d91b4dbf8b8626220137))
* Write gate misses a command after a compound keyword or… ([#4244](https://github.com/thn-inc/claude-tweaks/issues/4244)) ([bd90a77](https://github.com/thn-inc/claude-tweaks/commit/bd90a77ce47bdb662e832e65a4a96e040c07f9a3))
* Write gate misses a quoted '(x' redirect target and a cd… ([#4460](https://github.com/thn-inc/claude-tweaks/issues/4460)) ([feaf9e3](https://github.com/thn-inc/claude-tweaks/commit/feaf9e34c004f23c253af0e1271f8a5b75874290))
* Write gate misses the command after a backslash-newline… ([#4245](https://github.com/thn-inc/claude-tweaks/issues/4245)) ([5b12c69](https://github.com/thn-inc/claude-tweaks/commit/5b12c69de0342d574603e190fea7a6757a9d6b2e))

### Highlights
* The worktree write guard now catches file writes and git commits placed inside if, for, while and case blocks.
* Test-suite hook denials stay out of every friction and guard-cost count, from one shared rule instead of three copies.
* Improved test coverage for the worktree write guard's handling of commands split across lines with a trailing backslash.
* Reconcile now archives abandoned multi-spec run directories whose records are all closed.
* Console backfill no longer files a duplicate record when a crash and a plugin upgrade both land between two passes over a same-claim pair.
* Tidy's GitHub scan now describes its merged and closed PR queries correctly and finds stale branches from abandoned PRs more reliably.
* The session-start notice about unreviewed console items now asks you to review and acknowledge them, instead of telling Claude to do it on its own.
* The worktree-always guard now catches a write to a quoted name starting with `(` and a `cd` written with a glued redirect.
* The pipeline shadow guard now catches a copy into an existing run directory.
* An express-lane merge made from `/claude-tweaks:flow` or `/claude-tweaks:dispatch #N` now gets its sampled review right away instead of waiting for the next scheduled drain.
* A current-branch wrap-up no longer closes the issue of a spec that failed or never ran in a multi-spec run.
* Review no longer drops a lens agent's BLOCKED or NEEDS_CONTEXT reason silently. It asks once more, then reports the lens as single-read coverage.
* Retired the returned, skipped and abandoned outcomes from station events and published the event contract.
* Reconcile's stuck-run record now says how to clear a run whose pull request was closed without merging.
* Keep `/flow`'s automatic stories step when a context handoff happens before it runs.
* Dispatched review agents are told never to delete anything outside their own scratch directory.
* Wrote held and released station events for hold labels and stopped appending unchanged blocker snapshots.
* Wrap-up now repairs learned-skill update PRs that conflict because two runs added to the same spot, instead of leaving them for a person to fold by hand.
* The PR scan and `/claude-tweaks:tidy` now merge learned-skill update PRs that wrap-up left behind, when `learned-skills-auto-merge` is on.
* Wrote a replanned station event when the stations of a claimed record change.
* Another session can no longer mark a pipeline's draft PR ready or merge it while its build is still running, and a merge that lands mid-build is reported instead of being treated as shipped.
* Made the release and authorize transitions write an outcome, actor and reason, plus a decided event for authorize.
* Review can run its lens reviewers as lightweight headless workers with `review-lens-dispatch: worker`, including when review runs inside a dispatched agent.
* Wrap-up now merges its learned-skill update PRs once CI passes (when `learned-skills-auto-merge` is on), so they no longer pile up waiting for a person.
* Made driver exits write an outcome with actor and reason code into the station-event file.
* Internal: record-body and PR-body section readers no longer treat a heading-shaped line inside a fenced code block as a section boundary.

## [6.178.0](https://github.com/thn-inc/claude-tweaks/compare/v6.177.0...v6.178.0) (2026-11-24)


### Features

* Floor map, emission 1/8: Capture pass: transition code… ([#6145](https://github.com/thn-inc/claude-tweaks/issues/6145)) ([f73173b](https://github.com/thn-inc/claude-tweaks/commit/f73173baec802206534a2b362ccca41c727ab483))
* Floor map, emission 2/8: Vocabulary and validation ([#6146](https://github.com/thn-inc/claude-tweaks/issues/6146)) ([8d21732](https://github.com/thn-inc/claude-tweaks/commit/8d217321dd5b1527624c6d1db1839d9558cccd98))
* Floor map, emission 3/8: The plan at the claim ([#6147](https://github.com/thn-inc/claude-tweaks/issues/6147)) ([4e7336a](https://github.com/thn-inc/claude-tweaks/commit/4e7336a46ccf3b8801acd62b33957806ab00ee0b))
* Launch the driver implementer at the record's profile… ([#5997](https://github.com/thn-inc/claude-tweaks/issues/5997)) ([5b5fd17](https://github.com/thn-inc/claude-tweaks/commit/5b5fd176d69a8a123ad49fb9a96521efed3b3fab))
* Let a protected path require the driver's reviewer… ([#6019](https://github.com/thn-inc/claude-tweaks/issues/6019)) ([b8811c2](https://github.com/thn-inc/claude-tweaks/commit/b8811c277a6ba3879f57c652177c09612c30e93b))
* Make the protected-path list a policy value a project… ([#6020](https://github.com/thn-inc/claude-tweaks/issues/6020)) ([5ead712](https://github.com/thn-inc/claude-tweaks/commit/5ead71250c116b591eae0b7bcd153f09341ccfeb))
* Replay task and whole-branch reviewers, and measure what… ([#5992](https://github.com/thn-inc/claude-tweaks/issues/5992)) ([a8f33fe](https://github.com/thn-inc/claude-tweaks/commit/a8f33fe0a54a281b3d3f61a3852ba63714382b3b))
* Start an implementer at the lowest effort its record… ([#6002](https://github.com/thn-inc/claude-tweaks/issues/6002)) ([4bda1e9](https://github.com/thn-inc/claude-tweaks/commit/4bda1e9318228f4a9ba7b59a546db7910a2862d7))
* Take the standard lane's implementer profile from the… ([#5999](https://github.com/thn-inc/claude-tweaks/issues/5999)) ([6deea95](https://github.com/thn-inc/claude-tweaks/commit/6deea95a083dec9504d1ed8af1d033c582996ddf))


### Bug Fixes

* Arm record-less tidy housekeeping PRs… ([#5208](https://github.com/thn-inc/claude-tweaks/issues/5208)) ([c98bd97](https://github.com/thn-inc/claude-tweaks/commit/c98bd9725ae8d97c4fd1a41b6bd8a950a9f01f88))
* Let a resumed learned-skills land recognise edits a… ([#6110](https://github.com/thn-inc/claude-tweaks/issues/6110)) ([497a4f4](https://github.com/thn-inc/claude-tweaks/commit/497a4f41d497aba70156ca3a512cba502b296834))
* Pick flow's context-handoff branch from the caller, not… ([#5270](https://github.com/thn-inc/claude-tweaks/issues/5270)) ([0779ffd](https://github.com/thn-inc/claude-tweaks/commit/0779ffdad989c013baa0723490b562b4e988f236))
* Tell the driver implementer its Bash runs only the… ([#6161](https://github.com/thn-inc/claude-tweaks/issues/6161)) ([7d33c5d](https://github.com/thn-inc/claude-tweaks/commit/7d33c5d66b946b9025b9f96e991269c7bcc11659))
* Treat a dispatch blocker as landed only when its closing… ([#6142](https://github.com/thn-inc/claude-tweaks/issues/6142)) ([a75ee03](https://github.com/thn-inc/claude-tweaks/commit/a75ee032804afbd1c7c69555d5a3702b12c54986))
* Two reconcile tests need gh credentials, so the driver's… ([#6162](https://github.com/thn-inc/claude-tweaks/issues/6162)) ([4d84b1e](https://github.com/thn-inc/claude-tweaks/commit/4d84b1e5cd7f25fdd73fda510bdbe1f103ca70b8))

### Highlights
* Driver-built records no longer fall back to the slow path because the worker misread a refused test command as Bash being switched off.
* Wrote the plan as a planned station event when a record is claimed, once per record and run.
* Made implementers start at a lower reasoning effort when the record's risk allows it, and raise the effort before moving to a larger model when an attempt fails.
* Dispatch no longer builds a record whose blocker was closed by a merge that carried no implementation.
* A human resuming a dispatched pipeline run no longer gets stranded with a dispatcher-only handoff block when the session crosses its context cap.
* Added the station-event vocabulary and validation for plans, reasons, actors and holds, with legacy outcomes still accepted.
* The dispatch queue pull no longer reuses a cached group order after a change to a setting that decides how records are grouped.
* Add a `learned-skills-auto-merge` setting that lets wrap-up's learned-skill update PRs merge on their own once CI passes; it is on by default only at `autonomy: unattended`.
* Documented which code performs each station transition, the confirmed station order, and the starting lists the plan can begin from.
* Tidy's housekeeping PRs now arm for auto-merge when you have opted in, instead of always being left unarmed.
* Made the pipeline driver start small records on the cheapest model and retry a failed attempt once on the next model up, before handing the record to the full pipeline.
* Maintainer tooling only, nothing ships: the review replay can replay task and whole-branch reviewers, and measure how much of what task reviews catch the whole-branch review would have caught on its own.
* Fix a resumed wrap-up so it recognises learned-skill edits whose PR already merged, instead of opening a duplicate PR or staging them again.
* Made each build pick its implementer model from the record's size and file count through one shared rule, and move a stuck task to the next model up once.

## [6.177.0](https://github.com/thn-inc/claude-tweaks/compare/v6.176.0...v6.177.0) (2026-11-23)


### Features

* Admit driver records by risk and ceremony with the… ([#6018](https://github.com/thn-inc/claude-tweaks/issues/6018)) ([4e1bdbd](https://github.com/thn-inc/claude-tweaks/commit/4e1bdbdaf35bbbc7175cd2140a51075ebaee4f40))
* Answer a record held for a planning question with an… ([#6059](https://github.com/thn-inc/claude-tweaks/issues/6059)) ([f19f8e5](https://github.com/thn-inc/claude-tweaks/commit/f19f8e580ac3f26f43e65b5a02b25da5ce0201b3))
* Choose review lenses per run in code from the diff's… ([#6001](https://github.com/thn-inc/claude-tweaks/issues/6001)) ([eb00cc2](https://github.com/thn-inc/claude-tweaks/commit/eb00cc2db6480ed93e077dbac958e162c4c7ad8f))
* Launch the driver implementer at the record's profile… ([#5997](https://github.com/thn-inc/claude-tweaks/issues/5997)) ([4e556aa](https://github.com/thn-inc/claude-tweaks/commit/4e556aaa4086f63a30fdad434f5df9650c90191f))
* List the agent's planning calls in the acceptance… ([#6054](https://github.com/thn-inc/claude-tweaks/issues/6054)) ([d6996c1](https://github.com/thn-inc/claude-tweaks/commit/d6996c1718e465722a19e4b31eeda1b18ee04480))
* Plan and review in /specify's shaping mode under… ([#6056](https://github.com/thn-inc/claude-tweaks/issues/6056)) ([639b48d](https://github.com/thn-inc/claude-tweaks/commit/639b48d5fd7831676c3988ef6da64b4a716226d7))
* Plan each sub-issue in /specify's decomposition mode… ([#6057](https://github.com/thn-inc/claude-tweaks/issues/6057)) ([095ae02](https://github.com/thn-inc/claude-tweaks/commit/095ae02420f217cf36457ceff6985b0df8e16916))
* Replay archived lens reviewers on any model and effort… ([#5991](https://github.com/thn-inc/claude-tweaks/issues/5991)) ([ba36160](https://github.com/thn-inc/claude-tweaks/commit/ba36160166f14e7c664218b130229a2773997f00))
* Reuse a valid specify-time plan in /build and skip Spec… ([#6060](https://github.com/thn-inc/claude-tweaks/issues/6060)) ([0df6b5e](https://github.com/thn-inc/claude-tweaks/commit/0df6b5e9e419cdfb09c9b94170f15b724dda06ff))
* Settle plan-review detail questions in code and ask only… ([#6051](https://github.com/thn-inc/claude-tweaks/issues/6051)) ([ffbf60b](https://github.com/thn-inc/claude-tweaks/commit/ffbf60bd943d576c60b119299b2cc4626ee2675f))
* Store a reviewed plan on refs/claude-tweaks/plans/{n}… ([#6052](https://github.com/thn-inc/claude-tweaks/issues/6052)) ([54f4990](https://github.com/thn-inc/claude-tweaks/commit/54f499079bb43ad331f4bf4a3ce008da8db9ee00))
* Take the standard lane's implementer profile from the… ([#5999](https://github.com/thn-inc/claude-tweaks/issues/5999)) ([6b97395](https://github.com/thn-inc/claude-tweaks/commit/6b97395f0526c00ae08dddc34e8446907b729c3c))
* Tell specify which records a plan-less lane will take ([#6053](https://github.com/thn-inc/claude-tweaks/issues/6053)) ([2e0b297](https://github.com/thn-inc/claude-tweaks/commit/2e0b297e10929750a69e2de1fa951a2214dad3ec))

### Highlights
* Cloud sessions without the gh CLI know whether they can resolve a decision comment, instead of stopping at an undocumented gap.
* Review can pick its lens reviewers per run from what the diff changed and how often each lens has found something in this repository, when `review-lens-selection: adaptive` is set.
* Made each build pick its implementer model from the record's size and file count through one shared rule, and move a stuck task to the next model up once.
* Made the pipeline driver start small records on the cheapest model and retry a failed attempt once on the next model up, before handing the record to the full pipeline.
* Maintainer tooling only, nothing ships: the review replay can replay archived lens reviewers on any model and effort, and score each arm's findings against what the review confirmed.
* A record held for a planning question is finished by running /claude-tweaks:specify on it: it asks just those questions and marks the record ready.
* With `plan-at-specify: on`, a build reuses the plan specify already wrote and reviewed, skipping its own plan step when nothing has changed.
* With `plan-at-specify: on`, decomposing a design doc also plans and reviews each sub-issue.
* Internal: reconcile deletes a closed record's stored plan.
* With `plan-at-specify: on`, /claude-tweaks:specify writes and reviews the plan while you're there, asks only questions that need you, and stores the plan for the build.
* The acceptance packet lists every planning call the agent made for you, so you can check them when you accept the work.
* Plan review can stop asking about low-level details: with `planning-decisions: asked-classes` it settles them itself, records each call, and asks only design-level, hard-to-undo or contradictory questions.
* Internal: a check that tells specify which records will never need a written plan.
* Internal: a store that keeps a reviewed plan beside its record and says whether it is still valid.
* The pipeline driver can be set to take records above low risk or outside the fast-lane ceremony, with its reviewer on, and always leaves them for a human to merge.

## [6.176.0](https://github.com/thn-inc/claude-tweaks/compare/v6.175.0...v6.176.0) (2026-11-22)


### Features

* Add a factory policy layer below the repository's… ([#6006](https://github.com/thn-inc/claude-tweaks/issues/6006)) ([483adc1](https://github.com/thn-inc/claude-tweaks/commit/483adc1d58d370d20e8dc54512884ae94f061994))
* Decide a deferred item's route in code ([#5930](https://github.com/thn-inc/claude-tweaks/issues/5930)) ([60b511b](https://github.com/thn-inc/claude-tweaks/commit/60b511b4fa6ee872b61da400d47fdd0d86e73436)), closes [#5931](https://github.com/thn-inc/claude-tweaks/issues/5931) [#5932](https://github.com/thn-inc/claude-tweaks/issues/5932) [#5933](https://github.com/thn-inc/claude-tweaks/issues/5933)
* Keep driver-routable records out of dispatch's fast-lane… ([#6011](https://github.com/thn-inc/claude-tweaks/issues/6011)) ([fe1c307](https://github.com/thn-inc/claude-tweaks/commit/fe1c307e8d318d19c49ea02b34c67a29462387b9))
* Let a review-replay arm set its effort, and refuse to… ([#5990](https://github.com/thn-inc/claude-tweaks/issues/5990)) ([2601ef2](https://github.com/thn-inc/claude-tweaks/commit/2601ef2d8d3dc989e83dc9b303f111c6b7f707e1))
* Pick an implementer's work profile from its record in code ([#5996](https://github.com/thn-inc/claude-tweaks/issues/5996)) ([c06b835](https://github.com/thn-inc/claude-tweaks/commit/c06b835c849a5c191cd7963df0caee14fcd70cc5))
* Set a launched agent's effort from its resolved profile ([#5941](https://github.com/thn-inc/claude-tweaks/issues/5941)) ([d7aa780](https://github.com/thn-inc/claude-tweaks/commit/d7aa7806053ff87a47fcd0aca25b930b246afdee)), closes [#5942](https://github.com/thn-inc/claude-tweaks/issues/5942)
* Show in the cost report whether admitted records ever… ([#6012](https://github.com/thn-inc/claude-tweaks/issues/6012)) ([702b7c2](https://github.com/thn-inc/claude-tweaks/commit/702b7c2b40938183df5b3a84ad7df30585cb08dc))


### Bug Fixes

* /specify near-duplicate check appends single-signal… ([#4702](https://github.com/thn-inc/claude-tweaks/issues/4702)) ([f6310ae](https://github.com/thn-inc/claude-tweaks/commit/f6310aed920a90a5b62d35be3c045140f4f0d57a)), closes [#4703](https://github.com/thn-inc/claude-tweaks/issues/4703)

### Highlights
* Transcript usage is read by one shared reader, so the cost report, review replay and timing figures agree.
* Stop /specify from listing unrelated single-signal near-duplicates as Related records, while keeping deep-overlap duplicates.
* Recommend a runnable next step after /specify when the shaped record is still blocked.
* Added a factory policy layer, set by an environment variable or a user-level file, that supplies policy values to every repository that does not set them itself.
* Records the pipeline driver can build now reach it as their own dispatch group instead of being folded into a fast-lane bundle.
* Added a setting that picks a build's implementer model from the record's size and file count, so small, narrow changes run on the cheapest model and no record defaults to the most expensive one.
* Maintainer tooling only, nothing ships: the review replay can run an arm at a chosen effort and refuses to score a replay agent that did not run at it.
* Added a policy setting that makes a launched agent run at the effort its work profile names, instead of an effort that depended on which model the session was using.
* Made pipeline driver workers launch at the effort their role's work profile names when the project sets `model-effort: profile`.
* The maintainer cost report now shows whether admitted records ever reached the pipeline driver, not only how many were admitted.
* Added a command that decides in code whether a deferred finding becomes a record or a digest entry, matching today's rule.
* Moved the choice between filing a deferred finding and adding it to the digest from skill prose into one command that every pipeline step calls.
* Added a policy setting that sends chosen kinds of agent-noticed follow-up work to the digest instead of filing each as a new record.
* Added two optional limits on follow-up work a pipeline run files: each record must name its evidence, and a run can file only a set number of records.

## [6.175.0](https://github.com/thn-inc/claude-tweaks/compare/v6.174.0...v6.175.0) (2026-11-20)


### Features

* specify: the Risk flags multiSelect question has no way… ([#5954](https://github.com/thn-inc/claude-tweaks/issues/5954)) ([e2c39d5](https://github.com/thn-inc/claude-tweaks/commit/e2c39d576d69b8cae5c0eff09ce1f5874ef675a5))
* Stop the driver worker running the whole test suite ([#5915](https://github.com/thn-inc/claude-tweaks/issues/5915)) ([d5346c1](https://github.com/thn-inc/claude-tweaks/commit/d5346c1c99056b72f56bd2172d720bd6a609fa5b)), closes [#5917](https://github.com/thn-inc/claude-tweaks/issues/5917)


### Bug Fixes

* Keep the station-event log from dirtying a project's main… ([#5957](https://github.com/thn-inc/claude-tweaks/issues/5957)) ([3ff22a3](https://github.com/thn-inc/claude-tweaks/commit/3ff22a37e0514aa9b0ddf1b2111e336bba5ba2ba))
* Refresh the test-impact map when drift makes it stop… ([#5947](https://github.com/thn-inc/claude-tweaks/issues/5947)) ([2257937](https://github.com/thn-inc/claude-tweaks/commit/225793727bec167daa70a876f9e4483401e7705d))

### Highlights
* Added a maintainer report of what the pipeline costs per session type, model and merged pull request, and how much follow-up work it files.
* Added three quality measures to the maintainer cost report so a cheaper pipeline can be checked against the quality of its output.
* Added a maintainer report of what each kind of pipeline review found, by model tier and by review lens.
* Station events no longer leave an untracked file in a project's main checkout, so archiving no longer stalls in a project that has not re-run /claude-tweaks:init.
* Shortened pipeline driver runs by having the worker run only the tests for the files it changed.
* Made every pipeline driver worker launch on a model set by policy instead of the account's default.
* Specify's risk-flag question now gives a recommendation and a one-line reason for every flag, including when it asks about several flags in one question.
* Scoped test runs refresh the test-impact map as soon as it stops paying for itself, so a typical change re-runs far fewer test files.

## [6.174.0](https://github.com/thn-inc/claude-tweaks/compare/v6.173.1...v6.174.0) (2026-11-19)


### Features

* Run the full suite on GitHub's macOS runner and add a… ([#5881](https://github.com/thn-inc/claude-tweaks/issues/5881)) ([d64ba3c](https://github.com/thn-inc/claude-tweaks/commit/d64ba3cc1501b147eab76250ee8e36d9fd24909f)), closes [#5882](https://github.com/thn-inc/claude-tweaks/issues/5882) [#5883](https://github.com/thn-inc/claude-tweaks/issues/5883)


### Bug Fixes

* A per-run config or an arbitrary --run directory can… ([#5830](https://github.com/thn-inc/claude-tweaks/issues/5830)) ([f45a030](https://github.com/thn-inc/claude-tweaks/commit/f45a03067f5e158c6466ee3b0e451a7057b3ee30)), closes [#5863](https://github.com/thn-inc/claude-tweaks/issues/5863) [#5865](https://github.com/thn-inc/claude-tweaks/issues/5865) [#5879](https://github.com/thn-inc/claude-tweaks/issues/5879)

### Highlights
* Releases now stop while any open record carries the `release-block` label, naming each blocking record; closing the record or removing the label lifts the block.
* A per-run config can no longer switch off the human-acceptance park gate, and the park and queue-pull commands now refuse a --run directory that is not a pipeline run directory.
* `/claude-tweaks:dispatch` no longer excludes every record that names a file when the remote's default branch cannot be determined.
* A gh-absent `/claude-tweaks:dispatch` queue pull no longer caches a queue order computed without a dependency it could not read.

## [6.173.1](https://github.com/thn-inc/claude-tweaks/compare/v6.173.0...v6.173.1) (2026-11-18)


### Bug Fixes

* Fail closed when the MCP verified-open-deps file omits an… ([#5408](https://github.com/thn-inc/claude-tweaks/issues/5408)) ([e97c8ab](https://github.com/thn-inc/claude-tweaks/commit/e97c8ab6390db6dff021ae0937dffa4a7201603d)), closes [#5722](https://github.com/thn-inc/claude-tweaks/issues/5722)

### Highlights
* Dispatch no longer treats a dependency as closed on a gh-absent firing just because the agent left it out of the verified-open list.
* Dispatch no longer excludes a record as already shipped when it was shaped or granted after the mentioning PR merged.

## [6.173.0](https://github.com/thn-inc/claude-tweaks/compare/v6.172.0...v6.173.0) (2026-11-17)


### Features

* Add a ci-health skill that audits where CI time goes and… ([#5757](https://github.com/thn-inc/claude-tweaks/issues/5757)) ([a17143a](https://github.com/thn-inc/claude-tweaks/commit/a17143a39050065eef2900773b8abb6a225df3fc))


### Bug Fixes

* Queue pull prints one fetch failure twice (claim fetch… ([#5304](https://github.com/thn-inc/claude-tweaks/issues/5304)) ([63a4fb1](https://github.com/thn-inc/claude-tweaks/commit/63a4fb1ea63440bde010a1341c0d3655a2169364)), closes [#5305](https://github.com/thn-inc/claude-tweaks/issues/5305) [#5306](https://github.com/thn-inc/claude-tweaks/issues/5306) [#5307](https://github.com/thn-inc/claude-tweaks/issues/5307) [#5309](https://github.com/thn-inc/claude-tweaks/issues/5309) [#5310](https://github.com/thn-inc/claude-tweaks/issues/5310) [#5311](https://github.com/thn-inc/claude-tweaks/issues/5311) [#5312](https://github.com/thn-inc/claude-tweaks/issues/5312) [#5313](https://github.com/thn-inc/claude-tweaks/issues/5313) [#5314](https://github.com/thn-inc/claude-tweaks/issues/5314) [#5315](https://github.com/thn-inc/claude-tweaks/issues/5315) [#5316](https://github.com/thn-inc/claude-tweaks/issues/5316) [#5317](https://github.com/thn-inc/claude-tweaks/issues/5317) [#5409](https://github.com/thn-inc/claude-tweaks/issues/5409)
* Route every gh call's timeout through GH_TIMEOUT_MS ([#4856](https://github.com/thn-inc/claude-tweaks/issues/4856)) ([4b43e18](https://github.com/thn-inc/claude-tweaks/commit/4b43e182edd28a4f544a3588ec4b0bc8ef03faa2)), closes [#5050](https://github.com/thn-inc/claude-tweaks/issues/5050)

### Highlights
* The gh-timeout-ms setting now applies to the wrap-up engine, the residue sweep and the integration-model probe, and the residue sweep can no longer hang on a stalled gh call.
* A raised `gh-timeout-ms` or `git-timeout-ms` now also reaches the flow preflight, release preflight, wrap-up pack and console-resolve reads, so they no longer give up after 30 s on a slow host.
* Fixed a /claude-tweaks:dispatch queue pull failure case: prints one fetch failure twice (claim fetch AUTO line, foreign-states Warning).
* Fixed a /claude-tweaks:dispatch queue pull failure case: with no integration-branch key and a failing git remote show, target-missing excludes every named-target candidate.
* /claude-tweaks:dispatch queue pull: when the linked-PR GraphQL call fails, the Warning now says the shipped-candidate exclusion was skipped too, not only the open-PR exclusion.
* Fixed a /claude-tweaks:dispatch queue pull failure case: silently reads a non-array MCP queue or dep-freshness file as empty.
* Fixed a /claude-tweaks:dispatch queue pull failure case: one failed native-blockers GraphQL call disables both the blocked and unlanded-blocker passes.
* Fixed a /claude-tweaks:dispatch queue pull failure case: a failed dep-freshness search fails open with no Warning.
* Fixed a /claude-tweaks:dispatch queue pull failure case: a failed per-dependency issue view drops the blocked exclusion silently, making a blocked record dispatchable.
* Fixed a /claude-tweaks:dispatch queue pull failure case: a failed cross-PR open-PR list fails open with no Warning.
* Fixed a /claude-tweaks:dispatch queue pull failure case: a failed shipped-PR view fails open with no Warning.
* Fixed a /claude-tweaks:dispatch queue pull failure case: reuses a prior pull's session files when a later fetch returns empty, and writes the stale groups back.
* Fixed a /claude-tweaks:dispatch queue pull failure case: one queue record with string labels crashes eligibility and blocks every other candidate.
* Fixed a /claude-tweaks:dispatch queue pull failure case: stages the target-missing Close proposal under a random extensionless name instead of .md.
* `/claude-tweaks:dispatch` keeps a target-missing Close proposal's command intact when the target path contains a quote or shell syntax.
* Dispatch no longer reuses a previous queue pull's data when a step of the current pull fails.
* Add `/claude-tweaks:ci-health`, a report-only sweep that splits recent CI jobs into waiting, setup and running time, judges them against a stack-neutral checklist, and files deduplicated findings.

## [6.172.0](https://github.com/thn-inc/claude-tweaks/compare/v6.171.0...v6.172.0) (2026-11-17)


### Features

* Acceptance target resolution and the local pre-merge park ([#4615](https://github.com/thn-inc/claude-tweaks/issues/4615)) ([#5710](https://github.com/thn-inc/claude-tweaks/issues/5710)) ([c8a37ab](https://github.com/thn-inc/claude-tweaks/commit/c8a37ab9b4e000493eac22aac12232a64ab3840d))
* Archive the spec header on the run branch before merge… ([#3976](https://github.com/thn-inc/claude-tweaks/issues/3976)) ([413ad43](https://github.com/thn-inc/claude-tweaks/commit/413ad43455f6c254423da7d3eaf5a08518f42bca))
* Build a record named in a typed dispatch command without… ([#5584](https://github.com/thn-inc/claude-tweaks/issues/5584)) ([#5625](https://github.com/thn-inc/claude-tweaks/issues/5625)) ([3930b3a](https://github.com/thn-inc/claude-tweaks/commit/3930b3a7389bf459e057579782601ed0748e1bdd))
* Diff tripwire ([#4619](https://github.com/thn-inc/claude-tweaks/issues/4619)) ([e989bb9](https://github.com/thn-inc/claude-tweaks/commit/e989bb910aa2c6f732d11442491b35bd7d6d77b9))
* Guard direct multi-file node --test runs and steer them… ([#5547](https://github.com/thn-inc/claude-tweaks/issues/5547)) ([6cb97fc](https://github.com/thn-inc/claude-tweaks/commit/6cb97fc99a8927a6d2c088662c54047e2d8dd52b))
* Run the review lens fan-out as a plugin workflow, behind… ([#5599](https://github.com/thn-inc/claude-tweaks/issues/5599)) ([#5819](https://github.com/thn-inc/claude-tweaks/issues/5819)) ([ecd6469](https://github.com/thn-inc/claude-tweaks/commit/ecd6469c0e1ac73461c570195f1452df95d95d03))
* Upstream filing: automatic into owned repos, held for… ([#4621](https://github.com/thn-inc/claude-tweaks/issues/4621)) ([d368735](https://github.com/thn-inc/claude-tweaks/commit/d3687351e773322776964466804c4d7203516e52))


### Bug Fixes

* A typed dispatch command builds a record that carries… ([#5734](https://github.com/thn-inc/claude-tweaks/issues/5734)) ([#5788](https://github.com/thn-inc/claude-tweaks/issues/5788)) ([29f84ab](https://github.com/thn-inc/claude-tweaks/commit/29f84ab8b2723ff27e13da718275e53b573ab034))
* console-resolve: design-decision items auto-resolve as… ([#4038](https://github.com/thn-inc/claude-tweaks/issues/4038)) ([b34ec52](https://github.com/thn-inc/claude-tweaks/commit/b34ec5264bc2fcdbafc8089519a4c8d6395e8ff4))
* dispatch: a merged group's worktree can be deleted while… ([#4960](https://github.com/thn-inc/claude-tweaks/issues/4960)) ([1b5af3c](https://github.com/thn-inc/claude-tweaks/commit/1b5af3c18be39a1f4f61e7facd2efe2112f9ab07))
* policy resolution in worktrees: gitignored policy.yml is… ([#4492](https://github.com/thn-inc/claude-tweaks/issues/4492)) ([12a781f](https://github.com/thn-inc/claude-tweaks/commit/12a781ff0715cd276759a232757e630809d183fc)), closes [#4494](https://github.com/thn-inc/claude-tweaks/issues/4494) [#4499](https://github.com/thn-inc/claude-tweaks/issues/4499)
* pr-first: an armed merge never runs the closing-links… ([#4251](https://github.com/thn-inc/claude-tweaks/issues/4251)) ([36a4495](https://github.com/thn-inc/claude-tweaks/commit/36a449523405a48e2afa62d47a2bd56c519d9167))
* verify.js baseline adjudication calls a SIGTERM-killed… ([#4424](https://github.com/thn-inc/claude-tweaks/issues/4424)) ([3f9d5d0](https://github.com/thn-inc/claude-tweaks/commit/3f9d5d0fa2125c54e3ba50716655f46e2f66d4b7))
* wait-for.js never reports a child whose transcript quotes… ([#5706](https://github.com/thn-inc/claude-tweaks/issues/5706)) ([b284e82](https://github.com/thn-inc/claude-tweaks/commit/b284e8298052e09a369d864f1ac1009977c1b396))
* Windows regression: 1 test file(s) newly failing after… ([#5689](https://github.com/thn-inc/claude-tweaks/issues/5689)) ([717e699](https://github.com/thn-inc/claude-tweaks/commit/717e699fd8d0238cbaee76cf8c56972de7d4f132))
* Windows regression: six test files failing on main with… ([#5694](https://github.com/thn-inc/claude-tweaks/issues/5694)) ([e3f9474](https://github.com/thn-inc/claude-tweaks/commit/e3f947486de2816a618c7b08f70efa4678eff318))
* Windows regression: tests failing after 4fb2fad30 (not… ([#5490](https://github.com/thn-inc/claude-tweaks/issues/5490)) ([40f6a34](https://github.com/thn-inc/claude-tweaks/commit/40f6a344bb5d46fd0d52ab2601f997d6a945e482))

### Highlights
* Added a diff tripwire that switches a run to local acceptance when the code touches migrations, auth, public contracts or irreversible actions nobody flagged.
* verify.js starts fewer git processes on each run.
* Even out the PR test gate's four shards so one slow shard no longer sets a roughly 3-minute wait.
* Removed unused commands, flags and legacy code paths from the health sweep tools.
* Added an optional way for `/claude-tweaks:review` to run its lens reviewers through one workflow script; it is off by default and falls back to the present dispatch where the Workflow tool is not available.
* A dispatch run across several records no longer loses its working directory when one record's PR merges.
* No behavior change: reopening a record that an auto-merged pr-first run left open already shipped. This adds tests for it and removes an outdated caveat from the merge procedure.
* The unresolved-origin hint of the gated CLIs now says `--repo [host/]owner/name`, so a GitHub Enterprise user is told the host-qualified form.
* Added a command that reads review lens replies, pairs them and logs the result in one call; nothing uses it until the workflow review path ships.
* Fixed a leftover merge grant letting a record built from a typed dispatch command merge without review.
* Dispatched agents now wait on child agents, CI checks and background processes with one blocking command instead of repeated sleep calls.
* Documented more of the shell commands a worktree session's guard refuses, with the form that works for each, and added a maintainer replay that checks no harmless command is refused by the plugin's own gates.
* `/claude-tweaks:review` now has its pairing command write the per-finding reproduction lines to the decision log itself, in one fixed form, instead of the reviewing session typing them.
* Pipelines running in a worktree now read the main checkout's `.claude-tweaks/policy.yml` when the project keeps that file out of git, so draft PRs target the configured integration branch instead of the GitHub default.
* Covered by #4492: worktree pipelines now read the main checkout's gitignored policy file.
* Design-decision findings at the unattended Review Console now wait for a person instead of being marked as an applied patch.
* A test file that was killed under load and then passes on its own no longer fails the run's verification gate.
* Maintainer-side: the post-merge Windows check stops reporting failures in six test files. If a fix lands in shipped code under `plugin/`, the PR states its user-visible effect.
* Typing a dispatch command that names a record, in a session a person launched, now builds it even without a build grant; runs started by a routine, a hub, a schedule or a message from another session still need the grant, and nothing merges without a merge grant.
* Added acceptance-target resolution so work flagged as risky, or marked for local trial, stops before merge with its pull request open until you accept it locally.
* Removed an unused review-coordination command and two unused entry shims.
* Removed an unused claim-listing helper and stopped carrying an unread legacy key in multi-spec run manifests.

## [6.171.0](https://github.com/thn-inc/claude-tweaks/compare/v6.170.0...v6.171.0) (2026-11-16)


### Features

* Add wait-for.js: a foreground command that blocks until… ([#5602](https://github.com/thn-inc/claude-tweaks/issues/5602)) ([#5615](https://github.com/thn-inc/claude-tweaks/issues/5615)) ([51a0426](https://github.com/thn-inc/claude-tweaks/commit/51a042653bb0e75afcdd89028900be6a103f7750))
* Control mode: carry undecidable console items into the… ([#4620](https://github.com/thn-inc/claude-tweaks/issues/4620)) ([4b764b7](https://github.com/thn-inc/claude-tweaks/commit/4b764b7a0cbcac7b847c36dabafabf2dee56537e))
* Gate journeys, visual-review and design-wrapper before… ([#5605](https://github.com/thn-inc/claude-tweaks/issues/5605)) ([#5617](https://github.com/thn-inc/claude-tweaks/issues/5617)) ([b3517f6](https://github.com/thn-inc/claude-tweaks/commit/b3517f66029a2a860e3875dcc6209caee62ea746))
* Keep a bounded number of releases in CHANGELOG.md, set… ([#5563](https://github.com/thn-inc/claude-tweaks/issues/5563)) ([03a7190](https://github.com/thn-inc/claude-tweaks/commit/03a71901a10080ca7ccc89e2caefc482197407b7))
* Rewrite /demo as /claude-tweaks:accept ([#4613](https://github.com/thn-inc/claude-tweaks/issues/4613)) ([#5579](https://github.com/thn-inc/claude-tweaks/issues/5579)) ([58f1c31](https://github.com/thn-inc/claude-tweaks/commit/58f1c31b54d32051eb18c1a494b7ba7be56ce575))
* Route driver-admitted singletons from… ([#5232](https://github.com/thn-inc/claude-tweaks/issues/5232)) ([77535d7](https://github.com/thn-inc/claude-tweaks/commit/77535d7959e6875720dc38b78dfbd732939628b0))


### Bug Fixes

* Give the adopted-branch collision check a CLI so worktree… ([#5589](https://github.com/thn-inc/claude-tweaks/issues/5589)) ([#5612](https://github.com/thn-inc/claude-tweaks/issues/5612)) ([57c0f74](https://github.com/thn-inc/claude-tweaks/commit/57c0f740990246e96d0cc06daa6a1d4669b4d77b))
* Normalize issue state and label shape in the health issue… ([#5528](https://github.com/thn-inc/claude-tweaks/issues/5528)) ([ee78b56](https://github.com/thn-inc/claude-tweaks/commit/ee78b568f1da8d978f971b0afdba261dfa8c5215)), closes [#5529](https://github.com/thn-inc/claude-tweaks/issues/5529)
* Provenance and trust read an Origin: line from any issue… ([#4577](https://github.com/thn-inc/claude-tweaks/issues/4577)) ([#5627](https://github.com/thn-inc/claude-tweaks/issues/5627)) ([8f3d450](https://github.com/thn-inc/claude-tweaks/commit/8f3d450cba47496af1983fc8756612e64307e29b))
* Report stranded spec-shell dirs, ship a command that… ([#3975](https://github.com/thn-inc/claude-tweaks/issues/3975)) ([#5665](https://github.com/thn-inc/claude-tweaks/issues/5665)) ([ed21754](https://github.com/thn-inc/claude-tweaks/commit/ed217542d84d05c59811164e9242aeec19e3d043))
* Review Console: unattended filing ignores the tiebreak's… ([#4679](https://github.com/thn-inc/claude-tweaks/issues/4679)) ([#5592](https://github.com/thn-inc/claude-tweaks/issues/5592)) ([2b9548b](https://github.com/thn-inc/claude-tweaks/commit/2b9548b090c7b56d53c7d69f35f6fea4fe1dcfe6))
* tidy step-7-5: the housekeeping PR merges immediately… ([#4467](https://github.com/thn-inc/claude-tweaks/issues/4467)) ([f9b6587](https://github.com/thn-inc/claude-tweaks/commit/f9b6587de022f5fb825ac32de454691db54aa59c))
* Windows regression: 1 test file(s) newly failing after… ([#4790](https://github.com/thn-inc/claude-tweaks/issues/4790)) ([01b30f7](https://github.com/thn-inc/claude-tweaks/commit/01b30f7386f965dadb1b11fc8ce2134b4ee94019))
* Windows regression: 1 test file(s) newly failing after… ([#4828](https://github.com/thn-inc/claude-tweaks/issues/4828)) ([8fef772](https://github.com/thn-inc/claude-tweaks/commit/8fef7722b41addd3e65371990b4ac8a6e8f88731))
* Windows regression: 3 test file(s) newly failing after… ([#5666](https://github.com/thn-inc/claude-tweaks/issues/5666)) ([af2bade](https://github.com/thn-inc/claude-tweaks/commit/af2bade1eb98282bd91b16a131da62529cd99de0))
* Wrap-up: Phase 4's execution-step commit and push still… ([#3813](https://github.com/thn-inc/claude-tweaks/issues/3813)) ([#4641](https://github.com/thn-inc/claude-tweaks/issues/4641)) ([bbadf4b](https://github.com/thn-inc/claude-tweaks/commit/bbadf4be2176f2e7acf6f0fb982638d07bc09bd0))
* Write gate misses a write behind a NAME=value, env or… ([#4448](https://github.com/thn-inc/claude-tweaks/issues/4448)) ([c4f9ed6](https://github.com/thn-inc/claude-tweaks/commit/c4f9ed6faef86da8f529ffb9731815941e44c2ca))

### Highlights
* Added a command that archives stranded run spec headers through one housekeeping pull request, and made reconcile report them instead of ignoring them.
* Fixed three tests that failed only on a Windows checkout and added a check that catches their most common cause; no user-visible change.
* Added a command that lets an agent block until a child agent, a pull request's checks or a background process finishes, instead of polling with sleep.
* `/claude-tweaks:review` now picks the tiebreak judge's model tier from the finding's severity: `info` findings are judged at the Standard tier, and every other severity stays on Capable. A finding the Standard judge raises to `medium` or higher is judged again at Capable.
* Added `/claude-tweaks:accept`, an acceptance step that walks you through a finished feature's packet and takes your verdict, and kept `/claude-tweaks:demo` as a deprecated alias.
* Trust tracking no longer takes a record's origin from text quoted out of another record.
* Improved the maintainer tool that counts refused shell commands: it now says which guard refused each one and whether the command only reads.
* Builds, reviews and pipeline runs now check whether a change has any user-facing surface before loading the journey, visual-review and design skills, and skip the load when it has none.
* Added an opt-in route from the dispatch skill to the pipeline driver, so an eligible singleton in a drain is built by the driver instead of an express agent.
* A new policy key, `changelog-max-releases`, keeps only the newest releases in `CHANGELOG.md` and links to the rest. It is off by default.
* Unattended runs no longer flood the backlog with unverified review findings. A finding the review tiebreak recommended dropping goes to the digest, and one it recommended filing arrives as a task an agent can verify and build, not one that needs a human brainstorm.
* Fixed the health sweeps skipping a finding whose issue had been closed, and ignoring wontfix labels, when the issue list came straight from GitHub.
* Changed the code-health status gate to stop with a clear error when it has no trustworthy local sweep data, where it used to pass silently.
* Maintainer-side only: the review and tiebreak replay scripts become one tested tool, `tools/review-replay.js`. Nothing in the shipped plugin changes.
* Moved three reference-only documents out of the installed plugin and removed leftover pointer sections from the shared skill files.
* Capture and feedback now judge whether an idea still needs definition from one shared rubric, which also treats incidental implementation sub-decisions as clear.
* The worktree-always guard now blocks a write into the main checkout behind a NAME=value, env, sudo or similar command prefix.
* Tidy's housekeeping PRs now wait for their checks and can no longer close an issue by accident.
* Every pipeline run now gets a `timing.json` when it closes, including dispatched runs and runs closed without a wrap-up, so cost reports cover all runs from this release on. Runs closed earlier are not backfilled.
* Moved two maintainer-only test parsers out of the installed plugin.
* Trust tracking now ignores provenance lines written by people outside the repository.
* Dispatched agents now receive the foreground-wait rule once in each prompt instead of twice.
* Maintainer-side only: recorded what Claude Code's Workflow tool does for a plugin-shipped workflow, as a reference document. Nothing in the shipped plugin changes.
* `/claude-tweaks:review` now settles unconfirmed findings with one judge per group of up to eight findings instead of one judge per finding, which cuts the step's token cost substantially.
* Changed spec-header checks to find a run's header at either its live or archived location, with no change to existing runs.
* Made the end-of-run review console optional in control mode, resolving what policy can and carrying anything that needs you into the acceptance packet.
* Removed the old bare-SHA verification stamp that was written alongside the JSON stamp for one release.
* Stopped two more kinds of harmless shell command from being refused in a worktree session: a git command pointed at the directory it is already in, and a command that prints the previous command's exit status.
* Run timing now counts agents started by a workflow script, with their tokens, alongside agents started by a direct dispatch.
* Fixed the branch-collision check at the start of a build so it runs as one plain command and is no longer refused and retried in a worktree session.
* Wrap-up's final cleanup and commit now land in the merged PR instead of on an already-merged branch.
* Reworded the project's maturity statement: designs may be replaced outright, as long as a run in flight on the previous release keeps working.

## [6.170.0](https://github.com/thn-inc/claude-tweaks/compare/v6.169.0...v6.170.0) (2026-11-15)


### Features

* drive.js --budget N: the driver picks its own records ([#5229](https://github.com/thn-inc/claude-tweaks/issues/5229)) ([f1459d5](https://github.com/thn-inc/claude-tweaks/commit/f1459d5d25f9cc5ec080390aec0eeedbb865c522))
* Driver lane bounds as policy values, with the reviewer… ([#5224](https://github.com/thn-inc/claude-tweaks/issues/5224)) ([ba45c5a](https://github.com/thn-inc/claude-tweaks/commit/ba45c5a090b25fd85e518336602e03bb9a4fc60e))
* Judgment workers: merge-check verdict and acceptance… ([#5228](https://github.com/thn-inc/claude-tweaks/issues/5228)) ([4df8aa9](https://github.com/thn-inc/claude-tweaks/commit/4df8aa9c08949786a728ddd420791ab14a732520))


### Bug Fixes

* bin/claude-tweaks-statusline.js: re-spawns node + 3… ([#5266](https://github.com/thn-inc/claude-tweaks/issues/5266)) ([4fb2fad](https://github.com/thn-inc/claude-tweaks/commit/4fb2fad303ea383fa8416940882e96fc32abe101)), closes [#5294](https://github.com/thn-inc/claude-tweaks/issues/5294)
* Driver: the plain path's test step judges a tree it never… ([#5454](https://github.com/thn-inc/claude-tweaks/issues/5454)) ([c045aa2](https://github.com/thn-inc/claude-tweaks/commit/c045aa2bb96add1c25c3a31616fe1e86a73a8253))
* Express-lane runs record no spec: in config.yml and no… ([#5347](https://github.com/thn-inc/claude-tweaks/issues/5347)) ([1ecde9d](https://github.com/thn-inc/claude-tweaks/commit/1ecde9d538a3dbd07db22e691041198084af1105))
* Hooks fail open for the whole session when node is not on… ([#5392](https://github.com/thn-inc/claude-tweaks/issues/5392)) ([6a8a696](https://github.com/thn-inc/claude-tweaks/commit/6a8a696a3ae35727f781a11754fb168b1d008655)), closes [#5393](https://github.com/thn-inc/claude-tweaks/issues/5393)
* Wrap-up's learned-skill edits block the run's own… ([#5290](https://github.com/thn-inc/claude-tweaks/issues/5290)) ([c38bf1d](https://github.com/thn-inc/claude-tweaks/commit/c38bf1d6bedb94f20ec65e151faa9d866809f9da))
* Write gate reads &lt;&lt; inside ${…} or a same-line $(… &lt;&lt;EOF)… ([#4246](https://github.com/thn-inc/claude-tweaks/issues/4246)) ([22b363a](https://github.com/thn-inc/claude-tweaks/commit/22b363a7af2595df973ff6dd1dc80279f26938e2))

### Highlights
* Added read-only judgment workers to the pipeline driver, so a driven record with merge authority gets its merge-check verdict and its acceptance brief without any model holding merge rights.
* The worktree write guard no longer misses commands that follow text it wrongly took for the start of a heredoc.
* The pipeline driver now refuses to push when its branch no longer points at the commit it checked, so a branch switch during a worker run cannot ship a branch without its latest commit.
* Express-lane runs record which issue they are for, so merging one with wrap-up merge mode binds it without a manual check.
* Added a `--budget` option to the pipeline driver so it can pick and drive its own records without a Claude session.
* The status line starts one git process per refresh instead of up to three shell-wrapped ones, and shows exactly what it showed before — except on Windows in a repo owned by another account, which git refuses to open, where it can now show the GitHub link.
* Tool calls start faster, because the claude-tweaks hooks stop re-asking git the same question several times on every call. What the hooks allow or deny does not change.
* The pipeline driver now stops a record when its test run leaves a tracked file changed, instead of reporting green tests for bytes that are never committed.
* claude-tweaks hooks now find node even when it's missing from the session's PATH, and when it can't be found they warn the session, and block edits in worktree-always projects, instead of silently switching every guard off.
* Reconcile's residue-error line now shows why a GitHub call failed instead of a cut-off echo of the command.
* Made the pipeline driver's size, Key File and diff-line limits configurable policy values, with the reviewer required for anything beyond the express limits.
* Stop wrap-up's learned-skill edits from blocking a record's own auto-merge — they now open their own PR for a human to review.

## [6.169.0](https://github.com/thn-inc/claude-tweaks/compare/v6.168.0...v6.169.0) (2026-11-14)


### Features

* Driver merge step: mark ready, read the checks, merge… ([#5226](https://github.com/thn-inc/claude-tweaks/issues/5226)) ([27b8bef](https://github.com/thn-inc/claude-tweaks/commit/27b8befd1fcd0f6c3a4c628817f43a4004c59b9c))
* Record CI wall time at the merge gate ([#5160](https://github.com/thn-inc/claude-tweaks/issues/5160)) ([8cda921](https://github.com/thn-inc/claude-tweaks/commit/8cda921c281544db5c20f980bf71a3d3c90d5dda)), closes [#5161](https://github.com/thn-inc/claude-tweaks/issues/5161) [#5162](https://github.com/thn-inc/claude-tweaks/issues/5162)
* Run the impact-selected subset on a plain local npm… ([#5319](https://github.com/thn-inc/claude-tweaks/issues/5319)) ([1b89593](https://github.com/thn-inc/claude-tweaks/commit/1b89593324b6d662455c21f485b17a32bfdb2f6f)), closes [#5369](https://github.com/thn-inc/claude-tweaks/issues/5369) [#5370](https://github.com/thn-inc/claude-tweaks/issues/5370)

### Highlights
* Made wrap-up, phase exit, dispatch prompts and the release tip check read policy without starting an extra process each time.
* The pipeline driver now stops a record when a worker moves the branch itself, instead of keeping commits the worker was never allowed to make.
* The pipeline driver now stops a record when code it runs hides a file's changes from git with an index flag, so such hidden changes can no longer pass its test and evidence runs. A worktree whose git config sets `core.ignoreStat` is refused up front.
* Recorded how long a pull request's CI took at the merge gate, so a growing CI suite now shows up in run timing instead of going unnoticed.
* Added a reporting-only check to harness-health that shows workflow run duration trends, superseded and cancelled runs, and Actions budget headroom, and reports quietly when billing cannot be read.
* Added an init review of a project's existing pull request CI workflows that flags draft-skipping jobs, path filters, missing cancel-in-progress concurrency and push triggers gated only at step level.
* A project can now keep CI-declared test suites off the developer machine: with `"localRuns": "on-request"` in its verify declaration, `verify.js` takes those suites from the PR's CI job and runs them locally only with `--local`.
* Pipelines now push before verifying and take CI-declared test suites from the PR's CI job, so a project that sets `"localRuns": "on-request"` no longer runs those suites on the developer machine unless asked (`/claude-tweaks:test full`). Every project also gets two changes without the key: `/claude-tweaks:release` now runs the whole suite on the developer machine before the version bump, and build's Final Verification now runs the scoped invocation for any project with a verify-scope declaration.
* Added a merge step to the pipeline driver: once the judgment step that feeds it is wired in, a run on a record carrying `auto:merge` marks its pull request ready, waits for the checks and merges it.

## [6.168.0](https://github.com/thn-inc/claude-tweaks/compare/v6.167.0...v6.168.0) (2026-11-14)


### Features

* Check spec deliverables that target the PR body against… ([#5340](https://github.com/thn-inc/claude-tweaks/issues/5340)) ([79cd571](https://github.com/thn-inc/claude-tweaks/commit/79cd5710d803946af6d845e8f430fbc9c8ef84f0))
* Cut /claude-tweaks:dispatch over to the queue-pull CLI ([#5230](https://github.com/thn-inc/claude-tweaks/issues/5230)) ([83a3794](https://github.com/thn-inc/claude-tweaks/commit/83a37940e0cc0c119a33d89e8224fc8a8428893f))
* Driver reviewer step: one read-only reviewer whose… ([#5222](https://github.com/thn-inc/claude-tweaks/issues/5222)) ([d3962cd](https://github.com/thn-inc/claude-tweaks/commit/d3962cda8a666087572408060b2011d202729c15))
* Turn on the worker read block and re-open only the test… ([#5268](https://github.com/thn-inc/claude-tweaks/issues/5268)) ([eb764f7](https://github.com/thn-inc/claude-tweaks/commit/eb764f723fc7cf899932f3a3d3309481ae590a14))


### Bug Fixes

* drive.js: worker-authored tests run outside the sandbox… ([#5267](https://github.com/thn-inc/claude-tweaks/issues/5267)) ([266feaa](https://github.com/thn-inc/claude-tweaks/commit/266feaa10ec90f88dadf797487b69dea83bddc80))
* Keep a partial Current-State outcome out of review's… ([#5359](https://github.com/thn-inc/claude-tweaks/issues/5359)) ([5387a66](https://github.com/thn-inc/claude-tweaks/commit/5387a66d1d7714c2ae895edc659b63dcbfc18b11))
* Keep both PR-body delimiter forms through an MCP… ([#5358](https://github.com/thn-inc/claude-tweaks/issues/5358)) ([82989d4](https://github.com/thn-inc/claude-tweaks/commit/82989d4c4aff9ffc190816d45e4fc20a9a55c8c3))
* Keep the verb in driver commit titles: strip a closing… ([#5269](https://github.com/thn-inc/claude-tweaks/issues/5269)) ([3503ec8](https://github.com/thn-inc/claude-tweaks/commit/3503ec8f45c92855552d1a05d5defdab03dc7355))
* Remove www. and bare github.com issue URLs from driver… ([#5352](https://github.com/thn-inc/claude-tweaks/issues/5352)) ([04a19db](https://github.com/thn-inc/claude-tweaks/commit/04a19db59b6fbaabad39390693595ab474a9b4fe))

### Highlights
* Added a single evidence-based reviewer to the pipeline driver, which accepts a finding only when it comes with a test that fails.
* Switched `/claude-tweaks:dispatch` to select its queue with a command instead of by reading and running an embedded script.
* A review whose change does not reach the outcome its record named no longer shows as a clean pass.
* Driver commit titles, PR bodies and event lines no longer keep issue or PR references from worker text that GitHub would link: www. and bare github.com URLs, and owner/repo/issues/N or /pull/N paths after any host or none.
* The pipeline driver's implementer worker can no longer read your home directory; only the test command's own toolchain stays readable.
* PR descriptions edited without the GitHub CLI keep the hidden markers other tools use to find a run's PR.
* Review now checks deliverables that belong in the PR description against the PR itself, instead of searching the code for them.
* The pipeline driver no longer passes its credential environment variables to worker-written test code. Credentials stored in the keychain, the git credential helper or files under HOME are still reachable; this is best-effort containment, not a sandbox.
* Commit titles written by the pipeline driver keep their leading verb, such as Fix or Resolve.

## [6.167.0](https://github.com/thn-inc/claude-tweaks/compare/v6.166.0...v6.167.0) (2026-11-13)


### Features

* drive.js — a named record from admission to a green draft PR ([#5218](https://github.com/thn-inc/claude-tweaks/issues/5218)) ([01a50fa](https://github.com/thn-inc/claude-tweaks/commit/01a50fabe0bcc2fd10b2b5e75d0df691f7354ed3))
* Driver settle for standalone runs, ceilings, and the… ([#5219](https://github.com/thn-inc/claude-tweaks/issues/5219)) ([37c2b02](https://github.com/thn-inc/claude-tweaks/commit/37c2b02b56c1637cc3e2288369bdebfe1df1964f))
* Queue pull as a module and CLI, alongside the embedded… ([#5227](https://github.com/thn-inc/claude-tweaks/issues/5227)) ([61ec592](https://github.com/thn-inc/claude-tweaks/commit/61ec59285c112cbd8c5953855af108d63a03883b))
* Record the walkthrough automatically and keep secrets… ([#4612](https://github.com/thn-inc/claude-tweaks/issues/4612)) ([a8ad4e8](https://github.com/thn-inc/claude-tweaks/commit/a8ad4e81a90d535c7a9e1703353a59b588e0c8f8))
* Risk flags at intent time ([#4618](https://github.com/thn-inc/claude-tweaks/issues/4618)) ([4e5330c](https://github.com/thn-inc/claude-tweaks/commit/4e5330c63c3e5578400b708db0654346ffe50c17))


### Bug Fixes

* Artifact-overwrite check: attribute only the run's own… ([#4845](https://github.com/thn-inc/claude-tweaks/issues/4845)) ([7a2152c](https://github.com/thn-inc/claude-tweaks/commit/7a2152c9caca54c297b3188d711429f109b1634e))
* Console backfill keeps reproduction coordination notes… ([#4198](https://github.com/thn-inc/claude-tweaks/issues/4198)) ([94b5fcf](https://github.com/thn-inc/claude-tweaks/commit/94b5fcf521f7f344a7ca027e058c840785420ba6))
* context-gauge.js writes a handoff for a top-level run… ([#5253](https://github.com/thn-inc/claude-tweaks/issues/5253)) ([afc4712](https://github.com/thn-inc/claude-tweaks/commit/afc4712b159883c0fb101003b08d46ec12e2df8d))
* Decide how a dispatch first call whose prompt never… ([#5255](https://github.com/thn-inc/claude-tweaks/issues/5255)) ([eac4947](https://github.com/thn-inc/claude-tweaks/commit/eac4947701ffa762876dd4f9e37ef6a7da077f35))
* drive.js reports CI before the pushed commit's tests have… ([#5277](https://github.com/thn-inc/claude-tweaks/issues/5277)) ([e735e23](https://github.com/thn-inc/claude-tweaks/commit/e735e235e452b56b282c6f2d0f8c0ff403118366))
* Merge mode cannot tear down a dispatch-parked run… ([#5293](https://github.com/thn-inc/claude-tweaks/issues/5293)) ([8e2539a](https://github.com/thn-inc/claude-tweaks/commit/8e2539a594f99f84678f0f9e0be0775c05886241))
* plan review: a record with no Closed rule can stop on… ([#4958](https://github.com/thn-inc/claude-tweaks/issues/4958)) ([f3b29df](https://github.com/thn-inc/claude-tweaks/commit/f3b29df0a602cfcb3a3100b72fcc2a3205522af8))
* release-preflight: releasePr picks a human PR by title… ([#3931](https://github.com/thn-inc/claude-tweaks/issues/3931)) ([54a3c45](https://github.com/thn-inc/claude-tweaks/commit/54a3c459d8d9ea8ae3fb230773c21f17ffec6d77))
* review: a visual-review or design-wrapper result that… ([#5280](https://github.com/thn-inc/claude-tweaks/issues/5280)) ([08943b4](https://github.com/thn-inc/claude-tweaks/commit/08943b4df43b7bcc2fb570e8144d9ffee6faf913))
* Skip a fenced "## Original request" heading when… ([#4351](https://github.com/thn-inc/claude-tweaks/issues/4351)) ([20e09a1](https://github.com/thn-inc/claude-tweaks/commit/20e09a14f41942d6b00eb86d447d8a606a25fd7d))
* Windows regression: 1 test file(s) newly failing after… ([#5338](https://github.com/thn-inc/claude-tweaks/issues/5338)) ([599dd39](https://github.com/thn-inc/claude-tweaks/commit/599dd390a3d4567e59b48054b0fddbcdbb72abc3))

### Highlights
* Added risk-flag classification when you shape work, so changes touching migrations, auth, public contracts or irreversible actions require a specific proof and a local check before merge.
* Wait longer for visual and design review agents while they are still working, and route any findings they return after the wait to the Review Console instead of dropping them.
* Plan review no longer stops a build round after round. Once a record's plan-review question has been answered, later reviews stop only for a gap that contradicts an acceptance criterion or a recorded decision, and settle the rest themselves, listed at the Review Console.
* Session start checks that git is installed with a PATH lookup instead of starting a shell and git on every session.
* Added standalone settle behavior to the pipeline driver: a stopped run now releases its claim and cleans up or labels the record by fixed rules, and a usage page explains how to run it.
* Merging a parked pull request from a later session now also removes its worktree and branches.
* A dispatch firing now stops and tells you why when it cannot render a Task prompt, instead of quietly retrying the same record on every later firing.
* Added an automatic walkthrough recording to the acceptance packet. The GIF stays in the run's local directory and is linked, never embedded or uploaded, with secret-shaped text redacted. The public demo-evidence screenshot route and its CLI are retired.
* Stop the multi-spec artifact-overwrite check from flagging a run's edit to a journey that a catch-up merge brought in from upstream.
* Settle 7 small deferred findings in docs.
* A record that quotes an "Original request" heading inside a code block can no longer hide an unresolved placeholder from the shape gate.
* Release preflight now finds the real release-please PR by its branch rather than its title, and reads CI status correctly on GitHub Enterprise.
* Console backfill no longer files a reproduction step's coordination note as a finding, and finding claims no longer end in a stray connective.
* Added `drive.js`, a command that takes a named record from admission to a green draft pull request without a model carrying the steps.
* The pipeline's context gauge no longer hands wrap-up to a fresh agent in a run a human started, where the wrap-up console needs that session.

## [6.166.0](https://github.com/thn-inc/claude-tweaks/compare/v6.165.0...v6.166.0) (2026-11-12)


### Features

* Driver lane admission and the express-driver policy keys ([#5216](https://github.com/thn-inc/claude-tweaks/issues/5216)) ([59df73a](https://github.com/thn-inc/claude-tweaks/commit/59df73add2e02c90288b51d0d33d6804966398b8))
* Headless worker launcher with per-role rights ([#5217](https://github.com/thn-inc/claude-tweaks/issues/5217)) ([d7409c5](https://github.com/thn-inc/claude-tweaks/commit/d7409c5eda8bd161ee70b2f43a454377cad21e7b))
* Probe Grep and Glob for the implementer worker where it has no shell ([#5239](https://github.com/thn-inc/claude-tweaks/issues/5239)) ([e882af4](https://github.com/thn-inc/claude-tweaks/commit/e882af4a03507962a8d04bbca5f61a7d31849124))

### Highlights
* Added the admission rules and settings the upcoming pipeline driver uses to decide which records it may take on.
* Records a Grep and Glob containment probe for the driver's headless implementer worker in its module header; the implementer's tool list is unchanged until Linux and Windows hosts are probed.
* Settle 3 small deferred findings in policy.
* Added the headless worker launcher the upcoming pipeline driver uses, with narrow per-role permissions.

## [6.165.0](https://github.com/thn-inc/claude-tweaks/compare/v6.164.0...v6.165.0) (2026-11-11)


### Features

* Ship the machine-wide full-suite slot lock to consumer… ([#5119](https://github.com/thn-inc/claude-tweaks/issues/5119)) ([f0d68d5](https://github.com/thn-inc/claude-tweaks/commit/f0d68d551b651b434bee6dcc800bc04fb796d480))


### Bug Fixes

* A scoped verify at the integration tip runs zero suites… ([#4638](https://github.com/thn-inc/claude-tweaks/issues/4638)) ([fd77f3b](https://github.com/thn-inc/claude-tweaks/commit/fd77f3b1965a8297e3988238a103411cb89b1721))
* issue-branch-tracking.js: the generated track-issue-fixes… ([#5152](https://github.com/thn-inc/claude-tweaks/issues/5152)) ([18c73c6](https://github.com/thn-inc/claude-tweaks/commit/18c73c625ba597b42ab7e9369715b0a857064db9))
* pr-first-merge Step 2.5: checks are read right after gh… ([#5153](https://github.com/thn-inc/claude-tweaks/issues/5153)) ([8e1a10b](https://github.com/thn-inc/claude-tweaks/commit/8e1a10b79c6075a7f3df0c51b5ccbab642852734))
* Test-impact selection never fires: .claude/skills/**… ([#4321](https://github.com/thn-inc/claude-tweaks/issues/4321)) ([828bb7e](https://github.com/thn-inc/claude-tweaks/commit/828bb7e175243b8786349c44f537d8f123b8d7e9))
* verify.js baseline adjudication: concurrency=4 per-file… ([#5150](https://github.com/thn-inc/claude-tweaks/issues/5150)) ([73691c5](https://github.com/thn-inc/claude-tweaks/commit/73691c54ead049d851a6a471249edc850be51c7f))

### Highlights
* A verification run whose changed files map to tests can no longer report the tree as verified without running them.
* Pipeline test runs pick only the affected tests far more often, cutting several minutes from most builds.
* Baseline adjudication now reruns failing files one at a time unless the project declares otherwise, never fans out when failures look like timeouts, and reuses one scratch checkout per slot instead of creating a new one each run.
* Make the pr-first merge gate wait for the CI run that marking a PR ready starts, and refuse to merge a PR whose CI skips drafts but never runs on ready. Document a supported "CI skips draft PRs" setup.
* Parallel pipeline sessions on one machine now queue their test suites and baseline reruns behind a shared slot instead of running them all at once; a project sets how many may run together in verify-scope.json.
* Stop the generated issue-tracking workflow from starting a billed runner on pushes that reference no issue, and from running at all on the plugin's bookkeeping branches. Re-run `/claude-tweaks:init` to pick up the new file.

## [6.164.0](https://github.com/thn-inc/claude-tweaks/compare/v6.163.0...v6.164.0) (2026-11-09)


### Features

* Take the full-suite verification from the PR's CI run… ([#4347](https://github.com/thn-inc/claude-tweaks/issues/4347)) ([dc88ac4](https://github.com/thn-inc/claude-tweaks/commit/dc88ac4e1a489abf3cf66b1a489fb6f9da3332b3))

### Highlights
* Projects can point final test verification at their CI run, so a pipeline waits a few minutes for CI instead of running the whole suite on a busy local machine.

## [6.163.0](https://github.com/thn-inc/claude-tweaks/compare/v6.162.1...v6.163.0) (2026-11-09)


### Features

* Cut redundant local full-suite runs in pipelines… ([#5117](https://github.com/thn-inc/claude-tweaks/issues/5117)) ([2dc5e6d](https://github.com/thn-inc/claude-tweaks/commit/2dc5e6dd62db89a002f2d70ff215b4c9362e0877))
* Render a per-session segment file in the statusline ([#5126](https://github.com/thn-inc/claude-tweaks/issues/5126)) ([bf3ed43](https://github.com/thn-inc/claude-tweaks/commit/bf3ed434892b9f84eff444c04886cac91142b37b))


### Bug Fixes

* Refuse controls inside a session segment's OSC 8 link ([#5129](https://github.com/thn-inc/claude-tweaks/issues/5129)) ([dde61cb](https://github.com/thn-inc/claude-tweaks/commit/dde61cb9686e4be9161a0cb91d8e8c410fe0fe3c))

### Highlights
* Pipelines now run the full test suite once per branch instead of once per plan task plus a worktree baseline run, which cuts local CPU and memory load when several sessions run in parallel.

## [6.162.1](https://github.com/thn-inc/claude-tweaks/compare/v6.162.0...v6.162.1) (2026-11-05)


### Bug Fixes

* Host-qualify the origin-derived repo slug so a GHE… ([#4794](https://github.com/thn-inc/claude-tweaks/issues/4794)) ([fb75da2](https://github.com/thn-inc/claude-tweaks/commit/fb75da2c63da7192bc5e8c94e366457728e24f69))
* Replace post-merge.js hand-rolled takeClaim with a… ([#4797](https://github.com/thn-inc/claude-tweaks/issues/4797)) ([bf3ac1e](https://github.com/thn-inc/claude-tweaks/commit/bf3ac1ef8cddc4393537edf08c4db7d2f9738ffe))

### Highlights
* Reconcile and claim-store `gh` calls now reach the right host when your origin is a GitHub Enterprise server.
* Two background post-merge passes can no longer run the same parent-close step at once when one of them stalls.

## [6.162.0](https://github.com/thn-inc/claude-tweaks/compare/v6.161.0...v6.162.0) (2026-11-04)


### Features

* Give the open-items ledger a sanctioned append/settle CLI ([#4439](https://github.com/thn-inc/claude-tweaks/issues/4439)) ([027c337](https://github.com/thn-inc/claude-tweaks/commit/027c337e69d6bc76fd83d299000157e447f6a94d))


### Bug Fixes

* Surface a partial Step 4.0b parent-close instead of… ([#4798](https://github.com/thn-inc/claude-tweaks/issues/4798)) ([f156150](https://github.com/thn-inc/claude-tweaks/commit/f1561500bfe301c998668ace20519557da729702))
* Windows: the guard-rewrite normalizer declines a native… ([#4292](https://github.com/thn-inc/claude-tweaks/issues/4292)) ([81fbb3c](https://github.com/thn-inc/claude-tweaks/commit/81fbb3c09d164775b5f278fc637b102102520aa3))

### Highlights
* Queued test-suite runs now take their slot in the order they arrived, so a run no longer starves behind newer arrivals.
* Windows: the Bash-command normalizer now drops a redundant leading `cd "<cwd>" &&` on a backslash-spelled cwd, and inlines `${CLAUDE_PLUGIN_ROOT}` forward-slashed (`D:/…`). Whether Claude Code's Windows worktree guard accepts the inlined root has not been tested in a live Windows session.
* Pipeline phases record and settle open-items ledger rows through one safe command instead of hand-edited table lines.
* A cross-repository native blocker no longer causes a false stop or a false landed verdict in the blocker-landing check.

## [6.161.0](https://github.com/thn-inc/claude-tweaks/compare/v6.160.3...v6.161.0) (2026-11-03)


### Features

* Acceptance packet: schema, canonical marker comment, new… ([#4611](https://github.com/thn-inc/claude-tweaks/issues/4611)) ([1df0b20](https://github.com/thn-inc/claude-tweaks/commit/1df0b2049fde4b27b5315d0d8890ad03e21179bc))
* archive-run: commits the archive move on the current… ([#3721](https://github.com/thn-inc/claude-tweaks/issues/3721)) ([dc02e27](https://github.com/thn-inc/claude-tweaks/commit/dc02e270013c9ce0bb5d7ac4bdb78272822dcaa1))


### Bug Fixes

* A bundled merge under-reports in a release: only its… ([#4634](https://github.com/thn-inc/claude-tweaks/issues/4634)) ([48bcbda](https://github.com/thn-inc/claude-tweaks/commit/48bcbda814b63c8223f2b653af39a7442b0d413f))
* Align the shared fence rule with CommonMark indentation… ([#4350](https://github.com/thn-inc/claude-tweaks/issues/4350)) ([336a14d](https://github.com/thn-inc/claude-tweaks/commit/336a14de0610b195c384cbad25669fbfe66abba5))
* Anchor the declined-learning store at the main checkout… ([#4360](https://github.com/thn-inc/claude-tweaks/issues/4360)) ([2e1039b](https://github.com/thn-inc/claude-tweaks/commit/2e1039b15e280f774c877a8e8b3c1148f9a69ab6))
* claim-targets: a permission-denied claim read or write… ([#4899](https://github.com/thn-inc/claude-tweaks/issues/4899)) ([a8d1067](https://github.com/thn-inc/claude-tweaks/commit/a8d1067f14eab4e1e27557628749dc26743a98cc))
* dispatch: shipped-candidate exclusion treats an API-first… ([#4432](https://github.com/thn-inc/claude-tweaks/issues/4432)) ([5edceca](https://github.com/thn-inc/claude-tweaks/commit/5edceca8c3e7b0a6498fd25cb51b3c3019ab14f3))
* engine-verify.js: acceptance-labeling's gated/resolved… ([#3508](https://github.com/thn-inc/claude-tweaks/issues/3508)) ([6df94c4](https://github.com/thn-inc/claude-tweaks/commit/6df94c407158fc51fb679e3b9ca5c9bbd61cb295))
* Gate origin-derived --repo/--hostname hosts on a positive… ([#4933](https://github.com/thn-inc/claude-tweaks/issues/4933)) ([d255552](https://github.com/thn-inc/claude-tweaks/commit/d255552fa7b949c988b6d18a3de33bebbaaeb84c)), closes [#4951](https://github.com/thn-inc/claude-tweaks/issues/4951)
* Leave a verification stamp on /test's bookkeeping-only… ([#4395](https://github.com/thn-inc/claude-tweaks/issues/4395)) ([138846c](https://github.com/thn-inc/claude-tweaks/commit/138846c314a84f7d6d280d74f17df812918374d0))
* pr-scan fixed limits truncate results here ([#4820](https://github.com/thn-inc/claude-tweaks/issues/4820)) ([3ebed67](https://github.com/thn-inc/claude-tweaks/commit/3ebed678f0a22fb21be9d433031c732d6ccf9c9c))
* pr-scan item 10 drops claims on API errors ([#4818](https://github.com/thn-inc/claude-tweaks/issues/4818)) ([02f25d8](https://github.com/thn-inc/claude-tweaks/commit/02f25d8c94c8428cc9a53331305400771c25a517))
* pr-scan item 4 wrongly calls PR states exclusive ([#4819](https://github.com/thn-inc/claude-tweaks/issues/4819)) ([3999088](https://github.com/thn-inc/claude-tweaks/commit/399908890881259c72a1e937dcd021a656deba11))
* Quote --stack-stderr on the review-routing-line call: raw… ([#4637](https://github.com/thn-inc/claude-tweaks/issues/4637)) ([b2fb48d](https://github.com/thn-inc/claude-tweaks/commit/b2fb48d5a574d455ace3703bedc834a8ef096152))
* Ratifying a deferral SDD ruling at the Review Console… ([#3942](https://github.com/thn-inc/claude-tweaks/issues/3942)) ([1bf23b3](https://github.com/thn-inc/claude-tweaks/commit/1bf23b338c9ad8c0928193348d6695a45f9a5017))
* Reference-repair hold fails open when the agent-written… ([#4636](https://github.com/thn-inc/claude-tweaks/issues/4636)) ([8975c05](https://github.com/thn-inc/claude-tweaks/commit/8975c0538469d11e06fc227465f2b7ad96723252))
* Resolve escaped-blank, line-continuation and `$word\ >`… ([#4294](https://github.com/thn-inc/claude-tweaks/issues/4294)) ([7a749d8](https://github.com/thn-inc/claude-tweaks/commit/7a749d83b57f833c5f767fd521662dc82e6a6c57))
* The merge-provenance own-work filter drops shipping work… ([#4639](https://github.com/thn-inc/claude-tweaks/issues/4639)) ([bc95c8a](https://github.com/thn-inc/claude-tweaks/commit/bc95c8a9f775a7d97f8204ba7b182f1e064cfdfb))
* Windows regression: 1 test file(s) newly failing after… ([#3982](https://github.com/thn-inc/claude-tweaks/issues/3982)) ([31d8c81](https://github.com/thn-inc/claude-tweaks/commit/31d8c81e7f7006547f22b320f519a0a1fde71196)), closes [#4164](https://github.com/thn-inc/claude-tweaks/issues/4164)
* Windows: shadow-dup-proposal reads a staged symlink… ([#4355](https://github.com/thn-inc/claude-tweaks/issues/4355)) ([a9b1f9b](https://github.com/thn-inc/claude-tweaks/commit/a9b1f9b4bc0a1ba5da353954e62686616e3aea8b))
* Windows: tests expect native paths where git prints… ([#4289](https://github.com/thn-inc/claude-tweaks/issues/4289)) ([da6186a](https://github.com/thn-inc/claude-tweaks/commit/da6186a2f7409148ad2246dc4d9085ca0bee43a4))
* Windows: tests pin POSIX-literal absolute fixture paths… ([#4286](https://github.com/thn-inc/claude-tweaks/issues/4286)) ([242eca7](https://github.com/thn-inc/claude-tweaks/commit/242eca7b4f9fc7969ebe187045d7f0c85a988628))

### Highlights
* Settle 12 small deferred findings in dispatch.
* A dispatched record stopped by an unlanded blocker no longer accrues failed attempts toward `bot:blocked`, and dispatch no longer selects such a record until its blocker lands.
* A pipeline run no longer stalls at the review test gate after build commits its own ledger: the test step's bookkeeping-only skip now leaves a verification stamp for the new commit. The review test gate also always ends: a project with no verification commands proceeds on a logged decision, and a stamp that still does not verify HEAD after one re-run stops the review and names the cause, instead of re-running the tests again.
* Internal: post-merge reads closing-links results directly, removing its unreadable-envelope failure mode.
* Settle 3 small deferred findings in reflect.
* A record whose unclosed code fence hides later sections is now told to close that fence, instead of to add sections it already has; release-note repair reads fences exactly as the shape gate does.
* Settle 4 small deferred findings in hooks.
* Dispatch no longer treats a record as already shipped when a pipeline merged only part of it and released the record to finish the rest.
* The close procedure for a decomposed feature's parent now comments and closes in the same repository it read from, so a checkout with more than one remote no longer writes to the wrong one.
* Declining a reflect or feedback insight from a worktree now sticks: the decline is remembered after the worktree is cleaned up, so the same insight is not proposed again.
* The release gate reviews every merged change in the release, including work that reached main through a merge commit.
* A review-routing line can no longer be broken by a quote in git error output.
* On Windows, the Review Console no longer quotes a file from outside the repository into a filed record when a staged copy is a symlink.
* Settle 15 small deferred findings in tests.
* A claim read or write that GitHub refuses for permissions now stops the run and says which token access to fix, instead of counting as a failed attempt to retry.
* A release now lists every record in a bundled merge, carries each one's own release note, and leaves out notes that say there is no user-visible change.
* Fix a Windows-only failure in the reconcile archival test caused by path separators.
* Replaced the verification brief with an acceptance packet that lists what changed, how to test it, what could not be tested and where confidence is lowest, with every claim tied to evidence.

## [6.160.3](https://github.com/thn-inc/claude-tweaks/compare/v6.160.2...v6.160.3) (2026-11-02)


### Bug Fixes

* Background post-merge summary counts a failed-close run… ([#4897](https://github.com/thn-inc/claude-tweaks/issues/4897)) ([d334af3](https://github.com/thn-inc/claude-tweaks/commit/d334af38e64fa730bc30e99cd8b0ee30a2653ecb))
* claim-targets: a network blip while bootstrapping the… ([#4756](https://github.com/thn-inc/claude-tweaks/issues/4756)) ([d226f78](https://github.com/thn-inc/claude-tweaks/commit/d226f7857a1428d24c1469a8f3d413a0714cedc3))
* flow artifact-overwrite check: flags a spec's own review… ([#4593](https://github.com/thn-inc/claude-tweaks/issues/4593)) ([ee19b75](https://github.com/thn-inc/claude-tweaks/commit/ee19b75b6ee990bde21fd9458bcce6eca14a000e))
* pr-early-open logs "reopened PR" after a gh exit 0… ([#4833](https://github.com/thn-inc/claude-tweaks/issues/4833)) ([1d19076](https://github.com/thn-inc/claude-tweaks/commit/1d190761f5e9f868ca0d6359b901d1a5ff17e99e))
* Review Console never settles an aggregate reproduction… ([#4581](https://github.com/thn-inc/claude-tweaks/issues/4581)) ([90395fb](https://github.com/thn-inc/claude-tweaks/commit/90395fb9199bf68a998d18a687996c6a78c4e9fa))
* tidy/SKILL.md: run plan-retention.js through… ([#4803](https://github.com/thn-inc/claude-tweaks/issues/4803)) ([d5c6a1d](https://github.com/thn-inc/claude-tweaks/commit/d5c6a1d709db116506edbdfa26e573a2e93f6081))

### Highlights
* Settle 5 small deferred findings in wrap-up.
* Sub-issue lookups now work on GitHub Enterprise Server repositories instead of silently querying github.com.
* No user-visible change.
* A hooks.js command that crashes now exits non-zero with the error on stderr, instead of exiting 0 and looking like success; harness hook events still never fail a session.
* No user-visible change.
* No user-visible change.
* No user-visible change — an internal refactor of how the Review Console and the decision-log writer share their finding-location grammar.
* Projects that rely on a user-scope install of claude-tweaks can now tell /init not to declare it in their committed settings, so re-running /init no longer adds it back.
* SessionStart no longer reports a background post-merge run as clean when its closes failed, and it names the records that need a hand fix.
* Settle 7 small deferred findings in review.
* Tidy's plan-pruning re-check now runs correctly in projects that use the plugin.
* Review findings can no longer be logged together on one line, so they no longer wait at the end of a run for you to acknowledge them.
* Stop the early draft-PR step from reporting a reopened PR that GitHub never reopened. It now opens a fresh draft instead.
* A multi-spec `/claude-tweaks:flow` run no longer stops at the artifact-overwrite gate when a spec's own review fix edits a story or journey file that the same spec added earlier in the run.
* Settle 3 small deferred findings in _shared.
* A network blip while the plugin creates the claims branch is now retried on a later run instead of stopping the record as if the branch could never be created.

## [6.160.2](https://github.com/thn-inc/claude-tweaks/compare/v6.160.1...v6.160.2) (2026-11-02)


### Bug Fixes

* Digest rollover drops live entries from clustering… ([#4848](https://github.com/thn-inc/claude-tweaks/issues/4848)) ([57b2c1d](https://github.com/thn-inc/claude-tweaks/commit/57b2c1d6a4dd0719e3603c7128036605770d7e32))
* Gate the gh host seam's GH_HOST injection on a positive… ([#4854](https://github.com/thn-inc/claude-tweaks/issues/4854)) ([dd67916](https://github.com/thn-inc/claude-tweaks/commit/dd6791663e532beefea55083d1232d0e64cbac09))
* Granted records with a stale open PR are stuck: resume… ([#4849](https://github.com/thn-inc/claude-tweaks/issues/4849)) ([cb2bb53](https://github.com/thn-inc/claude-tweaks/commit/cb2bb53a750afe0fcb7b08785398f708ac755fa9))
* Keep tidy's open-parent [parent-gate] rows when the gh… ([#4801](https://github.com/thn-inc/claude-tweaks/issues/4801)) ([7ab8660](https://github.com/thn-inc/claude-tweaks/commit/7ab86605b7aeec8638d5e00ac5a2834d72b6c3d1))
* Merge mode's MERGED-PR next step may dead-end: does… ([#4692](https://github.com/thn-inc/claude-tweaks/issues/4692)) ([d8aa771](https://github.com/thn-inc/claude-tweaks/commit/d8aa7716bc7dac3e2e6fb8bbf67c7e61e29dd656))

### Highlights
* Stop dispatched agents from killing processes by name, which could take down other sessions' dev servers, and scope dev-server teardown to the server's own listening process.
* Tidy's parent-gate report no longer goes empty when the GitHub token cannot read the current user.
* Settle 3 small deferred findings in flow.
* Fix `/claude-tweaks:wrap-up #N merge` on an already-merged PR: it now finishes the post-merge work itself, including for an archived run, instead of pointing at `cleanup-only`, which could not find that run.
* With `GH_ENTERPRISE_TOKEN` or `GITHUB_ENTERPRISE_TOKEN` set, the plugin no longer points its gh calls (`GH_HOST`) at a non-GitHub git host such as a self-hosted GitLab or Gitea origin, so the token is not sent there. `GH_HOST` is now set only for a `*.ghe.com` origin or a host listed in gh's `hosts.yml`.
* A mistyped flag on a claude-tweaks run-management command now fails with exit 1 and an error on stderr, instead of printing usage and exiting 0 as if it had succeeded.
* No user-visible change.
* Show and restart granted work stuck behind a stale open pull request, whatever its branch is called.
* Keep open low-priority findings tracked when the digest issue fills up and rolls over.
* Internal: a test now guards the sweep's rule against taking a resume run id from the PR body.

## [6.160.1](https://github.com/thn-inc/claude-tweaks/compare/v6.160.0...v6.160.1) (2026-11-01)


### Bug Fixes

* Reject a malformed --run-id in pr-resume-line.js before… ([#4782](https://github.com/thn-inc/claude-tweaks/issues/4782)) ([b0d7f64](https://github.com/thn-inc/claude-tweaks/commit/b0d7f6406bab568e1780d5c260a5c772a3b35796))
* Release workflow renderer interpolates the branch… ([#4714](https://github.com/thn-inc/claude-tweaks/issues/4714)) ([2a25ffc](https://github.com/thn-inc/claude-tweaks/commit/2a25ffc34419d393ef2837e5a633b74e00595923))
* Tolerate a failed identity probe when closing a… ([#4770](https://github.com/thn-inc/claude-tweaks/issues/4770)) ([5135595](https://github.com/thn-inc/claude-tweaks/commit/51355951f02a649808435bb170ab9507cba20a88))
* Two findings at paths holding a space can share a… ([#4632](https://github.com/thn-inc/claude-tweaks/issues/4632)) ([3b03a31](https://github.com/thn-inc/claude-tweaks/commit/3b03a3177f0a461c99c89c53608d9688cbcd2c25))
* Windows regression: 1 test file(s) newly failing after… ([#4738](https://github.com/thn-inc/claude-tweaks/issues/4738)) ([29232fd](https://github.com/thn-inc/claude-tweaks/commit/29232fde5656a834d4da423e33193d7d0e085a62))
* wrap-up engine-verify: acceptance-labeling finds parents… ([#4551](https://github.com/thn-inc/claude-tweaks/issues/4551)) ([acc97e1](https://github.com/thn-inc/claude-tweaks/commit/acc97e1517ec09815c55a4aff06e8aeb3953929a))

### Highlights
* Close a below-floor parent after its last child merges even when the token cannot read the account's identity.
* When `gh` hangs during a pipeline run, hooked tool calls no longer each wait up to 15 s for forge detection. The hook now re-probes at most once a minute until `gh` recovers.
* No user-facing change; this restores the Windows test suite.
* pr-resume-line.js now rejects a malformed --run-id instead of passing it to the Resume check.
* Return a refused review follow-up's ledger item to open instead of leaving it settled against a proposal that will never be filed.
* Fix review findings in two files whose paths contain spaces settling against each other's verdict instead of their own.
* Fix `/claude-tweaks:init`'s release-please workflow so an unusual integration-branch name can no longer break the file or inject a GitHub Actions expression.
* Fix wrap-up's acceptance-labeling check falsely failing sub-issues in projects that link records with `Parent: #N` body lines instead of native sub-issue links.

## [6.160.0](https://github.com/thn-inc/claude-tweaks/compare/v6.159.0...v6.160.0) (2026-11-01)


### Features

* flow: a closed blocker is treated as satisfied even when… ([#4553](https://github.com/thn-inc/claude-tweaks/issues/4553)) ([0ca6355](https://github.com/thn-inc/claude-tweaks/commit/0ca63550d12e9e7bf1223106dc1c49be8dbb194d))
* flow/build/review: say what to do when the run is hosted… ([#4555](https://github.com/thn-inc/claude-tweaks/issues/4555)) ([7e570e7](https://github.com/thn-inc/claude-tweaks/commit/7e570e7f464e173e34c566342262f46526b81dfb))
* Point /tidy's Resume open PR offer at dispatch resume… ([#4673](https://github.com/thn-inc/claude-tweaks/issues/4673)) ([9023991](https://github.com/thn-inc/claude-tweaks/commit/9023991d45d6b6d4a4b289558eb6de6c83edd9d9))


### Bug Fixes

* bin/ gh calls: GitHub Enterprise host dropped again… ([#4505](https://github.com/thn-inc/claude-tweaks/issues/4505)) ([3083d7b](https://github.com/thn-inc/claude-tweaks/commit/3083d7b9d5a831387a282090d46c4f8894505790))
* build dispatch: size:low → Fast puts a cheapest-tier… ([#4559](https://github.com/thn-inc/claude-tweaks/issues/4559)) ([6a4ad44](https://github.com/thn-inc/claude-tweaks/commit/6a4ad44664fb4d2306cf6c8781e4fb22efca6c7c))
* build: a fixed wait budget abandoned a live implementer… ([#4557](https://github.com/thn-inc/claude-tweaks/issues/4557)) ([afac7a8](https://github.com/thn-inc/claude-tweaks/commit/afac7a84de408ebf75d2be95c7c52a7a9b96321f))
* dispatch resume: name close-run when the conflicting… ([#4729](https://github.com/thn-inc/claude-tweaks/issues/4729)) ([5a6fd17](https://github.com/thn-inc/claude-tweaks/commit/5a6fd17425138a03b2bc0527cacf31db3ca31212))
* hooks.js archive-run ignores unknown flags such as… ([#4773](https://github.com/thn-inc/claude-tweaks/issues/4773)) ([c1495d0](https://github.com/thn-inc/claude-tweaks/commit/c1495d02639c74a2ee5a288c7fdd57b4ac2e7bbf))
* Make every hooks.js verb refuse an undeclared flag… ([#4777](https://github.com/thn-inc/claude-tweaks/issues/4777)) ([7fff4f7](https://github.com/thn-inc/claude-tweaks/commit/7fff4f768a8bc7e33a9eb1b2eae5b07b5ecb5edb))
* plan-audit: --task-markers reads '**Review risk:** high… ([#4640](https://github.com/thn-inc/claude-tweaks/issues/4640)) ([277ed30](https://github.com/thn-inc/claude-tweaks/commit/277ed30e2db95d7c3c0fad6377f09ac562cd8e6d))
* policy-schema detectIntegrationModel: ignores… ([#4578](https://github.com/thn-inc/claude-tweaks/issues/4578)) ([55c4a81](https://github.com/thn-inc/claude-tweaks/commit/55c4a8123f916bfc6c1c1c5c15afc8b60111a7c9))

### Highlights
* A mistyped flag on any plugin run-management command now stops with a usage message instead of running the command as if the flag were absent.
* Tidy now suggests the one-command dispatch resume for a stalled build whose run directory is already gone.
* Fix plan-audit's task markers silently ignoring `**Review risk:** high` when a reason follows the value on the same line, and warn about unrecognized marker values instead of dropping them quietly.
* Review fixes for v6.158.0. The near-duplicate refusal fence's `deep` output is now exercised by a test. CI runs the zsh shell cases. The fix-now-to-`Defer-reason` derivation lives once, in `_shared/deferral-gate.md`. The local-merge worktree reads take the run directory as an argument, so a quote in its path cannot break them.
* Keep waiting on a dispatched implementer that is still committing or changing files at the 20-minute wait bound, instead of stopping the build as blocked — up to 60 minutes, then stop as before.
* No user-visible change.
* Forge detection for `integration-model` now honours `gh-timeout-ms`, retries once on a timeout, and reports a degraded detection instead of silently resolving `local-merge` on a slow GitHub host.
* Stop flow and build cleanly, with a resume command, when they run in a host that cannot dispatch subagents, and flag reviews whose independence was lost.
* Closing and gating a decomposed feature's parent now runs on tested code instead of instructions an agent re-composes each run, so edge cases like long sub-issue lists and cancelled sub-issues behave the same every time.
* An unrecognized flag passed to the run-archiving command, such as `--dry-run`, now stops with a usage message instead of archiving the run anyway.
* Retrying dispatch resume in the same session after a crash mid-resume now names the close-run command that clears the leftover run, instead of telling you to wait for a run that will never end.
* On GitHub Enterprise remotes, the PR checklist, merge-subject, wrap-up verification and wrap-up probes now talk to your enterprise host without exporting `GH_HOST` by hand.
* Stop `/flow` before it builds when a closed blocker's merge never reached the integration branch.
* Protect the shared git stash during builds: `/build` now snapshots the stash before each implementer task and restores any entry the implementer dropped, and the stash warning hook now fires on `git stash drop` and `git stash clear`.
* No user-visible change.

## [6.159.0](https://github.com/thn-inc/claude-tweaks/compare/v6.158.1...v6.159.0) (2026-10-31)


### Features

* Close below-floor parents when an armed PR merges after… ([#4599](https://github.com/thn-inc/claude-tweaks/issues/4599)) ([2d33307](https://github.com/thn-inc/claude-tweaks/commit/2d33307ce2d480d0caf40f13820d89acfa918bdc))
* flow materialize / specify: absence-grep acceptance… ([#4579](https://github.com/thn-inc/claude-tweaks/issues/4579)) ([7c8e2e8](https://github.com/thn-inc/claude-tweaks/commit/7c8e2e8f8f068ab8b800e5dc29a66b7bd51ae3a3))


### Bug Fixes

* Backstop hand-closed above-floor parents that carry no… ([#4600](https://github.com/thn-inc/claude-tweaks/issues/4600)) ([0baad51](https://github.com/thn-inc/claude-tweaks/commit/0baad513dff29666441ffe59028a441671179767))

### Highlights
* No user-visible change.
* Tidy again flags a decomposed feature whose parent was closed by hand without a demo sign-off.
* Fewer refused Bash calls after a /flow context handoff: the continuation agent is now told the worktree shell constraint up front.
* Absence acceptance criteria that search the whole repo now exclude the pipeline run directory, so a `/flow` build no longer needs a Review Console ruling when its own committed spec quotes the removed name.
* /claude-tweaks:tidy computes plan-retention routing with a deterministic helper instead of per-plan prose arithmetic, so large plan archives route consistently.
* No user-visible change.
* No user-visible change.
* Specs for state-classifying features now state up front that unlisted states are refused, so plan review stops escalating each newly found state to a human.
* Decomposed work below the review floor now closes its parent even when the last piece merges through auto-merge after the session ends.

## [6.158.1](https://github.com/thn-inc/claude-tweaks/compare/v6.158.0...v6.158.1) (2026-10-31)


### Bug Fixes

* claim-targets: a missing claims-registry branch is… ([#4495](https://github.com/thn-inc/claude-tweaks/issues/4495)) ([4b0d124](https://github.com/thn-inc/claude-tweaks/commit/4b0d12438c6158fd2b297aee7022609cd331793f))
* friction-events.js unions every main-checkout session's… ([#4704](https://github.com/thn-inc/claude-tweaks/issues/4704)) ([ba69ced](https://github.com/thn-inc/claude-tweaks/commit/ba69ced992d524663f37d4a5631fd30325949458))
* pr-first-merge: Fixes lines in the squash commit message… ([#4549](https://github.com/thn-inc/claude-tweaks/issues/4549)) ([22d287f](https://github.com/thn-inc/claude-tweaks/commit/22d287f46cf2c473782deceea59a6b0c73ca76cc)), closes [#4550](https://github.com/thn-inc/claude-tweaks/issues/4550) [#4556](https://github.com/thn-inc/claude-tweaks/issues/4556)
* wrap-up Section C step 2's worktree-mirror fallback… ([#4740](https://github.com/thn-inc/claude-tweaks/issues/4740)) ([281847b](https://github.com/thn-inc/claude-tweaks/commit/281847b09d5cc1ef61909852bda886f76c4ea24b))

### Highlights
* Fix `/wrap-up`'s close-out failing loudly under zsh when it has no record to close, instead of skipping quietly.
* Stop the Friction lens from counting other sessions' denials and questions as the current run's friction.
* Records a run PR fixes now close when the PR merges into an integration branch that is not the repo's default branch, where GitHub would otherwise leave them open.
* The first pipeline run in a new repository no longer reports a false "someone else is building this" claim conflict. The claim branch is now created automatically.
* No user-visible change.

## [6.158.0](https://github.com/thn-inc/claude-tweaks/compare/v6.157.2...v6.158.0) (2026-10-31)


### Features

* Add a dispatch resume form for a build that stalled with… ([#4588](https://github.com/thn-inc/claude-tweaks/issues/4588)) ([8b610e3](https://github.com/thn-inc/claude-tweaks/commit/8b610e3ec4bcdda0acdffbe91f76de451270b65b))
* Add control-mode policy keys ([#4609](https://github.com/thn-inc/claude-tweaks/issues/4609)) ([4981b83](https://github.com/thn-inc/claude-tweaks/commit/4981b83946c449897cb5083849fa8af181dc20ab)), closes [#4610](https://github.com/thn-inc/claude-tweaks/issues/4610)
* Catch the run branch up with the integration branch… ([#4343](https://github.com/thn-inc/claude-tweaks/issues/4343)) ([8951db9](https://github.com/thn-inc/claude-tweaks/commit/8951db93259d76090e761d5842f510c8b1c7b1b0))
* Give the below-floor parent close an MCP transport path… ([#4602](https://github.com/thn-inc/claude-tweaks/issues/4602)) ([6a95692](https://github.com/thn-inc/claude-tweaks/commit/6a956920a9fd8e545e608a809cf1202c6064f092))
* Page tidy's acceptance-gap closed fetch past the… ([#4598](https://github.com/thn-inc/claude-tweaks/issues/4598)) ([302f0cb](https://github.com/thn-inc/claude-tweaks/commit/302f0cb2025e5fe9df632deb4f56270544016aee))


### Bug Fixes

* Console backfill records a truncated path for a finding… ([#4631](https://github.com/thn-inc/claude-tweaks/issues/4631)) ([94339d0](https://github.com/thn-inc/claude-tweaks/commit/94339d00caf4a5f29695c30c39074b0046c390a9))
* shell-scanner-bash-differential: bounded bash driver… ([#4716](https://github.com/thn-inc/claude-tweaks/issues/4716)) ([f9dfd85](https://github.com/thn-inc/claude-tweaks/commit/f9dfd856f61b51abc268bd06e61113de6a29245c))
* Windows regression: 2 test file(s) newly failing after… ([#4385](https://github.com/thn-inc/claude-tweaks/issues/4385)) ([dc6d92d](https://github.com/thn-inc/claude-tweaks/commit/dc6d92d11b8e89303ce37de40330f0a604009de4)), closes [#4554](https://github.com/thn-inc/claude-tweaks/issues/4554)
* Write gate assumes a case arm always runs, so a cd in an… ([#4486](https://github.com/thn-inc/claude-tweaks/issues/4486)) ([ab2f509](https://github.com/thn-inc/claude-tweaks/commit/ab2f50978eb2dce272c92d55a516866996207ba9))

### Highlights
* No user-visible change: fixes two Windows-only test failures where a double-quoted Windows path in a test command never matched the delete-only push exemption.
* Internal maintenance — settles below-floor digest findings in `run-liveness`; no user-facing change.
* `/claude-tweaks:specify` now ranks likely duplicates by how much they actually overlap, so a duplicate with a differently worded title is no longer buried in the related-records list.
* A pipeline run whose branch fell behind main during the build now merges main in before its final test run, so the full suite runs once instead of twice.
* You can restart a dispatched build that stalled partway with one command, and it continues on its existing pull request.
* Backfilled review findings in files whose paths contain characters such as `@` or brackets now name the right file.
* Cloud Routines without the `gh` CLI now close a decomposed feature's parent once its last low-risk sub-issue merges, the same as local sessions.
* Maintainer-only: the shell-scanner differential recipe's bash driver now stops a fuzz shape that keeps forking, so no case can leave processes running after its verdict returns.
* The worktree write gate no longer assumes a `case` arm runs when no pattern may match.
* Tidy's acceptance-gap scan stays complete on repos that close more than 1000 undisposed issues a month.
* Added opt-in policy keys for control mode, acceptance target, the dev deploy declaration, owned owners, trusted authors, and per-category risk path globs, all defaulting to today's behavior.

## [6.157.2](https://github.com/thn-inc/claude-tweaks/compare/v6.157.1...v6.157.2) (2026-10-31)


### Bug Fixes

* wrap-up merge mode cannot resolve a pending-review run… ([#4677](https://github.com/thn-inc/claude-tweaks/issues/4677)) ([273a29a](https://github.com/thn-inc/claude-tweaks/commit/273a29a9255a48cced688f5f1e1b472fa472ade0))

### Highlights
* `/claude-tweaks:wrap-up #N merge` can merge a PR whose pipeline run wrap-up already archived, instead of stopping with "no pipeline run directory resolved".
* No user-visible change.

## [6.157.1](https://github.com/thn-inc/claude-tweaks/compare/v6.157.0...v6.157.1) (2026-10-31)


### Bug Fixes

* closing-tally.js has no Resolve-lane field, so a refine… ([#4566](https://github.com/thn-inc/claude-tweaks/issues/4566)) ([2be4220](https://github.com/thn-inc/claude-tweaks/commit/2be422069a9d2bb2964ad06db86afffe840cc9a8))
* Rebind the run PR body when a resumed run reuses a… ([#4580](https://github.com/thn-inc/claude-tweaks/issues/4580)) ([a9192e0](https://github.com/thn-inc/claude-tweaks/commit/a9192e004e8199467fcb051693560eb1d49607bb))
* Review Console: a contested-pair partner re-staged after… ([#4583](https://github.com/thn-inc/claude-tweaks/issues/4583)) ([fed1736](https://github.com/thn-inc/claude-tweaks/commit/fed17360e564e97df8a88da8768703ee50859aba))
* Treat a renumbered journey step and an extended Origin… ([#4590](https://github.com/thn-inc/claude-tweaks/issues/4590)) ([3813a59](https://github.com/thn-inc/claude-tweaks/commit/3813a598d57b9ec1cc318c91632f22483d67534e))

### Highlights
* Closing a below-floor parent after a merge now relies on the same tested code that settles the merge's closing links.
* /tidy and the gh-absent claim path decide whether a stale claim's run still has an open PR with the same code /flow uses.
* Skill authors get an explicit rule for keeping untrusted text out of shell and paste commands, and review now looks for it.
* A multi-spec `/claude-tweaks:flow` run no longer stops at the artifact-overwrite gate when a later spec inserts a journey step that renumbers an earlier spec's steps, or adds itself to a journey's Origin line.
* The closing tally from `/claude-tweaks:backlog refine #N` now counts resolved decisions instead of leaving them unclassified.
* No user-visible change — documentation accuracy fix.
* A re-flagged review finding that a later contested-pair verdict covers is now settled at the Review Console.
* A resumed run that reuses a still-open draft PR now rebinds the PR body to the new run, so the phase checklist updates at every phase exit instead of being refused until a manual rewrite.

## [6.157.0](https://github.com/thn-inc/claude-tweaks/compare/v6.156.3...v6.157.0) (2026-10-30)


### Features

* Catch up with the integration branch before the… ([#4304](https://github.com/thn-inc/claude-tweaks/issues/4304)) ([cb8763b](https://github.com/thn-inc/claude-tweaks/commit/cb8763b7e569a27b1de809888160b93733c76876))


### Bug Fixes

* Below-floor decomposition parents are never closed: the… ([#4466](https://github.com/thn-inc/claude-tweaks/issues/4466)) ([4508def](https://github.com/thn-inc/claude-tweaks/commit/4508defcaf30ef39411d6cb20b5294bfd6c627aa)), closes [#4469](https://github.com/thn-inc/claude-tweaks/issues/4469)
* calibration-report: the "last N runs" window sorts run… ([#4464](https://github.com/thn-inc/claude-tweaks/issues/4464)) ([fae7a76](https://github.com/thn-inc/claude-tweaks/commit/fae7a76ba07ab63f36b14e63e047d93283424d71))
* checkResumeFreshness reads an unreadable worktree path as… ([#4435](https://github.com/thn-inc/claude-tweaks/issues/4435)) ([e245c30](https://github.com/thn-inc/claude-tweaks/commit/e245c300a49c201ed5e2cd3b4ae39b197e67c884))
* Claim step re-claims a TTL-expired claim whose run still… ([#4423](https://github.com/thn-inc/claude-tweaks/issues/4423)) ([9d59ce0](https://github.com/thn-inc/claude-tweaks/commit/9d59ce045e0d40f85260d8b14540aa080c7940ca)), closes [#4465](https://github.com/thn-inc/claude-tweaks/issues/4465) [#4468](https://github.com/thn-inc/claude-tweaks/issues/4468)
* Hold needs-human-decision SDD rulings for a human at the… ([#4587](https://github.com/thn-inc/claude-tweaks/issues/4587)) ([53638f0](https://github.com/thn-inc/claude-tweaks/commit/53638f039beb394aa4d9849e954e542b64304d81))
* Make the merge gate and near-duplicate Current State… ([#4369](https://github.com/thn-inc/claude-tweaks/issues/4369)) ([f86eb8b](https://github.com/thn-inc/claude-tweaks/commit/f86eb8b14d5b00be964c8f3969e78c1f3959853b))
* Match a record section heading only when it starts its… ([#4367](https://github.com/thn-inc/claude-tweaks/issues/4367)) ([84e3352](https://github.com/thn-inc/claude-tweaks/commit/84e33527b384ce3438a614a20a4ce5f89338e96f))
* Read a record's Premise-check, Verified-as-of and… ([#4368](https://github.com/thn-inc/claude-tweaks/issues/4368)) ([76bf9df](https://github.com/thn-inc/claude-tweaks/commit/76bf9dfffe5379313e9cf97458c86a1c8f9bda9e))
* reconcile archive-merged strands tracked work/ specs when… ([#4387](https://github.com/thn-inc/claude-tweaks/issues/4387)) ([74c1662](https://github.com/thn-inc/claude-tweaks/commit/74c1662d4957d65ab06371b180a5801812e25af2))
* Release disposition roster and review staging disagree on… ([#4484](https://github.com/thn-inc/claude-tweaks/issues/4484)) ([f0b6f24](https://github.com/thn-inc/claude-tweaks/commit/f0b6f24cbf505ae964c069b7a54784cdd8dbe20c)), closes [#4488](https://github.com/thn-inc/claude-tweaks/issues/4488)
* Review Console files every staged reference repair under… ([#4585](https://github.com/thn-inc/claude-tweaks/issues/4585)) ([6531fef](https://github.com/thn-inc/claude-tweaks/commit/6531feff376b6f2b77d47a689375f7d986b542ba))
* Review Console leaves debate-settled findings keep-staged… ([#4563](https://github.com/thn-inc/claude-tweaks/issues/4563)) ([729a5ae](https://github.com/thn-inc/claude-tweaks/commit/729a5ae5e03223e9c28e2db1da25e21f95141daa))
* Review Console settles nothing for a finding whose path… ([#4582](https://github.com/thn-inc/claude-tweaks/issues/4582)) ([844e0d7](https://github.com/thn-inc/claude-tweaks/commit/844e0d7eb989d907fa6cc7c5d77067dea1507835))
* Windows regression: 1 test file(s) newly failing after… ([#4287](https://github.com/thn-inc/claude-tweaks/issues/4287)) ([7cf500f](https://github.com/thn-inc/claude-tweaks/commit/7cf500f633642789fe2cc3daf46546d2461a444c)), closes [#4299](https://github.com/thn-inc/claude-tweaks/issues/4299) [#4301](https://github.com/thn-inc/claude-tweaks/issues/4301)
* Write gate misreads cp/mv value-taking options… ([#4449](https://github.com/thn-inc/claude-tweaks/issues/4449)) ([d1be775](https://github.com/thn-inc/claude-tweaks/commit/d1be775ae07f17b802a7ab89f2fa064897a36f73))
* Write gate reads a case compound that starts a pipeline… ([#4481](https://github.com/thn-inc/claude-tweaks/issues/4481)) ([fbffbd0](https://github.com/thn-inc/claude-tweaks/commit/fbffbd0e3c255a0fe74d996e87022cb9b84c5dfc))

### Highlights
* Review findings in files whose paths contain characters such as `@` or brackets are now settled at the Review Console like any other.
* Broken-reference repairs found at wrap-up now show in the Review Console's Reference repairs section instead of waiting for you as unreviewed items.
* No user-visible change.
* Review findings that a cross-lens debate already settled no longer wait at the end of a run for you to acknowledge them.
* Code-health's scale-readiness and experiment-cleanup screens raise fewer false candidates for non-database pools, module-scope clients and comment-like text inside strings.
* A record that only mentions a required section heading in passing no longer passes the shape gate as if it had that section.
* Reflect's friction report now counts worktree-guard refusals hit by dispatched agents, not just by the main session.
* A command quoted inside a code block in a work record can no longer be picked up and run as that record's own premise check.
* No user-visible change: fixes a Windows-only test failure.
* Build plans now carry any project-skill rule that governs the files they touch, so subagents implementing a task see it.
* Build: operational fixes for schema, env and shared-constant changes no longer land after the final verification, so /test stops re-running the full suite on those builds.
* Reconcile no longer half-archives a merged run while the main checkout is behind, so its spec file is never left stranded.
* No user-visible change.
* The worktree-always guard now reads cp and mv backup-suffix options correctly.
* No user-visible change.
* Resuming an interrupted pipeline run no longer treats a worktree path it cannot read as deleted, so it waits instead of resuming over a possibly live run.
* No user-visible change.
* Long builds now pick up overlapping changes from main before the final review, so conflicts surface during the build instead of at merge.
* Records that quote code or markdown in their Deliverables or Current State no longer confuse merge-order checks or duplicate detection.
* the calibration read-out in /claude-tweaks:tidy now reflects your most recent runs.
* No user-visible change — documentation accuracy fix.
* The worktree-always guard now blocks a write into the main checkout that follows a piped case statement whose arm changes directory.

## [6.156.3](https://github.com/thn-inc/claude-tweaks/compare/v6.156.2...v6.156.3) (2026-10-27)


### Bug Fixes

* Write gate misses writes after a conditional or pipelined… ([#4303](https://github.com/thn-inc/claude-tweaks/issues/4303)) ([4d81a3e](https://github.com/thn-inc/claude-tweaks/commit/4d81a3e0c34ccfbdc74ebd5be3dcc5c99a3ca1be))

### Highlights
* The worktree-always guard now blocks writes into the main checkout that follow a conditional or piped cd, an assignment-prefixed cd, a bundled -t or perl -0pi flag, or a >& redirect.

## [6.156.2](https://github.com/thn-inc/claude-tweaks/compare/v6.156.1...v6.156.2) (2026-10-27)


### Bug Fixes

* run-tests-isolation slot-wait test fails when the suite… ([#4336](https://github.com/thn-inc/claude-tweaks/issues/4336)) ([07e544d](https://github.com/thn-inc/claude-tweaks/commit/07e544d10b772e53a1d415dd327ec1fda3d4db09)), closes [#4419](https://github.com/thn-inc/claude-tweaks/issues/4419) [#4420](https://github.com/thn-inc/claude-tweaks/issues/4420) [#4421](https://github.com/thn-inc/claude-tweaks/issues/4421)
* Windows: residue pipeline-runs probe reports its subject… ([#4430](https://github.com/thn-inc/claude-tweaks/issues/4430)) ([eda1b15](https://github.com/thn-inc/claude-tweaks/commit/eda1b151b016440a215ae96c72419d60a72abc6a))
* Windows: test PATH stand-ins (sh stubs, git/node… ([#4285](https://github.com/thn-inc/claude-tweaks/issues/4285)) ([dd46c48](https://github.com/thn-inc/claude-tweaks/commit/dd46c48dba64228b9caafed4299aa26d93175e8c)), closes [#4290](https://github.com/thn-inc/claude-tweaks/issues/4290) [#4396](https://github.com/thn-inc/claude-tweaks/issues/4396)
* Windows: test-environment one-offs — HOME/USERPROFILE… ([#4291](https://github.com/thn-inc/claude-tweaks/issues/4291)) ([4fc576f](https://github.com/thn-inc/claude-tweaks/commit/4fc576ff3aa0c1070f990606cd2b3417c0c7a516))

### Highlights
* Changes to the committed verify-scope declaration are now checked against the previous release's reader, so a new rule shape cannot break verification for installed builds.
* No user-visible change.
* Fixed: on Windows, the residue sweep now reports a leftover pipeline run directory with `/` separators, like every other residue finding.
* No user-visible change.
* No user-visible change: fixes Windows-only test failures.
* No user-visible change: fixes Windows-only failures caused by test-environment assumptions (home dir, `/tmp`, MSYS env rewriting, path length, global git config, file-name characters, jq line endings).

## [6.156.1](https://github.com/thn-inc/claude-tweaks/compare/v6.156.0...v6.156.1) (2026-10-26)


### Bug Fixes

* Fix latent Windows path producers found by the [#2767](https://github.com/thn-inc/claude-tweaks/issues/2767)… ([#3315](https://github.com/thn-inc/claude-tweaks/issues/3315)) ([f5c33d2](https://github.com/thn-inc/claude-tweaks/commit/f5c33d2c0e9667ba91189fba49d4d857b8b40976))
* Select tests changed between the map's commit and the… ([#4132](https://github.com/thn-inc/claude-tweaks/issues/4132)) ([df4b7c6](https://github.com/thn-inc/claude-tweaks/commit/df4b7c60d839c304c01ab40c87dc1dc66fb6c882))

### Highlights
* Fixes several tools mis-handling Windows paths and PATH separators.
* No user-visible change.
* Test-impact maps record whether they were traced from a clean tree, and an interrupted trace cleans up after itself.
* Test-impact selection no longer misses a test whose reads changed after the map was traced.

## [6.156.0](https://github.com/thn-inc/claude-tweaks/compare/v6.155.1...v6.156.0) (2026-10-26)


### Features

* Apply reflect observation and convention findings at the… ([#4168](https://github.com/thn-inc/claude-tweaks/issues/4168)) ([0430206](https://github.com/thn-inc/claude-tweaks/commit/04302060ef03ee5bcc486900ff9390707cdc1fcb))
* Express lane: build eligible trivial records in one… ([#4025](https://github.com/thn-inc/claude-tweaks/issues/4025)) ([1f652d8](https://github.com/thn-inc/claude-tweaks/commit/1f652d83d8908088d9fa3c4b2b211608c08264aa))


### Bug Fixes

* _shared/pr-first-merge.md park comment writes its body to… ([#4173](https://github.com/thn-inc/claude-tweaks/issues/4173)) ([c778d04](https://github.com/thn-inc/claude-tweaks/commit/c778d0490e1b8cfd272cd08828017355bc30a504))
* Bound the shell-scanner differential recipe so a real… ([#4391](https://github.com/thn-inc/claude-tweaks/issues/4391)) ([87fc4da](https://github.com/thn-inc/claude-tweaks/commit/87fc4da07a1a088dece7c88ce9645a66e9d720a7))
* Inline component skills that end on an "Output ONLY these… ([#4117](https://github.com/thn-inc/claude-tweaks/issues/4117)) ([a149e80](https://github.com/thn-inc/claude-tweaks/commit/a149e80dfa15ec15351f20b390d06c6b85849fe3))
* Re-surface a Queue-writes item whose execution failed… ([#4170](https://github.com/thn-inc/claude-tweaks/issues/4170)) ([aea50e8](https://github.com/thn-inc/claude-tweaks/commit/aea50e8e50b451ced26b33f75a593f41ce2d1150))
* refreshOwnerBlock resolves the owner pid (up to 8 ps… ([#4150](https://github.com/thn-inc/claude-tweaks/issues/4150)) ([4f437c5](https://github.com/thn-inc/claude-tweaks/commit/4f437c57bc2e20d69ff5a9326fde720761a9c16a))
* release --as anchor still requires exact HEAD == origin… ([#4139](https://github.com/thn-inc/claude-tweaks/issues/4139)) ([2aecb2a](https://github.com/thn-inc/claude-tweaks/commit/2aecb2a0bdb8a042bca820447ea2b240b10c3511))
* release Step 0 run-dir adoption guard is an inline node… ([#4151](https://github.com/thn-inc/claude-tweaks/issues/4151)) ([e9ef982](https://github.com/thn-inc/claude-tweaks/commit/e9ef982b90843914dd6e791f1b730874f90096fb))
* specify: refuse digest containers passed by explicit… ([#4142](https://github.com/thn-inc/claude-tweaks/issues/4142)) ([3c6fdaa](https://github.com/thn-inc/claude-tweaks/commit/3c6fdaab66473f7abc2515610cc0ef130119ad8e))
* Windows: release bootstrap and release-local write guards… ([#4282](https://github.com/thn-inc/claude-tweaks/issues/4282)) ([99b4c2e](https://github.com/thn-inc/claude-tweaks/commit/99b4c2e3db5a7f70564df587732d575096a67a07))
* Windows: tests and two display-ID producers compare… ([#4288](https://github.com/thn-inc/claude-tweaks/issues/4288)) ([915237d](https://github.com/thn-inc/claude-tweaks/commit/915237d809756faa476246e83c1a4eacdafd0c5a))
* wrap-up review-console: skip test:true gate-denial events… ([#4186](https://github.com/thn-inc/claude-tweaks/issues/4186)) ([19f3f49](https://github.com/thn-inc/claude-tweaks/commit/19f3f49277b045161cd39ce399a1b1528dccad29))

### Highlights
* Test-impact maps can be traced on Windows as well as on POSIX, and a large subset no longer overflows the Windows command line.
* Windows: residue evidence lines and the local release CLI's plan-claim paths now print with `/`, as on other platforms. Everything else in this record is test-only.
* Maintainer-only: the shell-scanner differential recipe now bounds every real-bash run, so a write shape can no longer leave a process filling the disk after the run ends.
* The test-impact tracer follows more of what a test reads, so subsets miss less.

## [6.155.1](https://github.com/thn-inc/claude-tweaks/compare/v6.155.0...v6.155.1) (2026-10-25)


### Bug Fixes

* Shipped-candidate detector reads a PR's own filed… ([#4314](https://github.com/thn-inc/claude-tweaks/issues/4314)) ([da3a174](https://github.com/thn-inc/claude-tweaks/commit/da3a174e7cfbdc9934e211ffaa3b9884203aaa06))
* Skip fenced code blocks when the shared section parsers… ([#4169](https://github.com/thn-inc/claude-tweaks/issues/4169)) ([8fe0d7b](https://github.com/thn-inc/claude-tweaks/commit/8fe0d7b4e1dacf64fedc367e9e2116e044694ba5))
* Windows: worktree and write guards fail open when a Bash… ([#4281](https://github.com/thn-inc/claude-tweaks/issues/4281)) ([1961010](https://github.com/thn-inc/claude-tweaks/commit/1961010a1851e11afabfe52422651a19361586e2))

### Highlights
* Records that quote a markdown document no longer have the quoted headings mistaken for their own sections.
* No user-visible change.
* Pipelines spend far fewer turns on bookkeeping: tools log the decisions they make, and each phase exit is a single step.
* Close-out's in-place PR update survives a re-run from another checkout without merging an unverified head.
* Windows: the worktree-isolation, shadow run-dir, policy.yml and worktree-teardown guards now deny a Bash command that names a quoted native path (`"D:\…"`). Before this fix, such a command passed unchecked.
* Dispatch no longer mistakes a follow-up record filed during a PR's build for work that PR already shipped, so those records get built instead of excluded with a false close proposal.
* No user-visible change: run-owner liveness is judged one way across hooks and run cleanup.

## [6.155.0](https://github.com/thn-inc/claude-tweaks/compare/v6.154.1...v6.155.0) (2026-10-25)


### Features

* dispatch close-out: offer an update-from-main path for a… ([#4273](https://github.com/thn-inc/claude-tweaks/issues/4273)) ([7b22a02](https://github.com/thn-inc/claude-tweaks/commit/7b22a02e3a73642d478def85506f52303779b10f))


### Bug Fixes

* Carry the staged finding title and body when the Review… ([#4136](https://github.com/thn-inc/claude-tweaks/issues/4136)) ([629a546](https://github.com/thn-inc/claude-tweaks/commit/629a546749088e4b7f2a049a05bcde3d998e68fc))
* Keep a PR-rendered console with a failed finding filing… ([#4172](https://github.com/thn-inc/claude-tweaks/issues/4172)) ([2a6235d](https://github.com/thn-inc/claude-tweaks/commit/2a6235d7a826c0171e3a60744e866cb3d3c5febf))
* release Step 3 records the reviewed tip with a second… ([#4157](https://github.com/thn-inc/claude-tweaks/issues/4157)) ([45e4b7c](https://github.com/thn-inc/claude-tweaks/commit/45e4b7c5e85ad236b28b596daeb5e743cec413e4))
* resolve-policy --values: warn on stderr when a requested… ([#4141](https://github.com/thn-inc/claude-tweaks/issues/4141)) ([3d473da](https://github.com/thn-inc/claude-tweaks/commit/3d473da61d88c3beff3f988292a71bcf80475685))
* Surface can't-tell tiebreak findings on the fast-lane… ([#4171](https://github.com/thn-inc/claude-tweaks/issues/4171)) ([f105fae](https://github.com/thn-inc/claude-tweaks/commit/f105fae1c74dd8e93723e5e8745d3be340dc83cd))

### Highlights
* Backlog records filed from can't-tell review findings now carry the finding's claim and title instead of only its location.
* An invalid value in `.claude-tweaks/policy.yml` or a run config now produces a warning when a skill reads it, instead of silently falling back to the default.
* Closing out a parked PR that has fallen behind or conflicts with main can now update it in place, re-verified, instead of stopping.
* No user-visible change.
* Can't-tell review findings are no longer lost when a run merges through the fast-lane auto-merge path.
* A review finding whose filing failed on a PR-rendered console now blocks archival until someone handles it.
* No user-visible change: the release skill's pre-merge tip check now runs as tested code instead of step-by-step instructions.
* A release can no longer record a reviewed tip that differs from the tree its test gate ran on.

## [6.154.1](https://github.com/thn-inc/claude-tweaks/compare/v6.154.0...v6.154.1) (2026-10-25)


### Bug Fixes

* ceremony-derive isDocsPath: treat docs/plans/*.html… ([#4187](https://github.com/thn-inc/claude-tweaks/issues/4187)) ([8099b55](https://github.com/thn-inc/claude-tweaks/commit/8099b55fd9ea8ff36e50da769879496fa371fc4b))
* Explicit-list dispatch drops the first-named record when… ([#4219](https://github.com/thn-inc/claude-tweaks/issues/4219)) ([cd9ad93](https://github.com/thn-inc/claude-tweaks/commit/cd9ad9353184869604ba3c70aafca6b653a56929))
* pr-first: rewriting Fixes #N to Refs #N before merge does… ([#4199](https://github.com/thn-inc/claude-tweaks/issues/4199)) ([71d8059](https://github.com/thn-inc/claude-tweaks/commit/71d8059a59f68d7d87f470e658ed86fd49de8e5a))
* reconcile: background archive-run commit lands on a… ([#4178](https://github.com/thn-inc/claude-tweaks/issues/4178)) ([8e864ba](https://github.com/thn-inc/claude-tweaks/commit/8e864ba5f201aaa6a5f0c8b56ffd809f6efa004b))
* reconcile: make --dry-run write nothing, and record why… ([#4180](https://github.com/thn-inc/claude-tweaks/issues/4180)) ([ff0fc67](https://github.com/thn-inc/claude-tweaks/commit/ff0fc67ab73cc75878ec88df0074bb0464c1c06d))
* reconcile: sweep main-checkout ad-hoc session dirs by… ([#4179](https://github.com/thn-inc/claude-tweaks/issues/4179)) ([272aa63](https://github.com/thn-inc/claude-tweaks/commit/272aa63aa935a8a3213bfafeddee5ef2e51b32ce))
* release disposition has no route for design-decision-*… ([#4156](https://github.com/thn-inc/claude-tweaks/issues/4156)) ([b89606b](https://github.com/thn-inc/claude-tweaks/commit/b89606b40d47c93040c69e33ea75302312adb9b7))
* release disposition reads an unreadable staged/ as empty… ([#4155](https://github.com/thn-inc/claude-tweaks/issues/4155)) ([2b0af99](https://github.com/thn-inc/claude-tweaks/commit/2b0af99850c4f5c252b18a7f676da78733d3f8e5))
* research source-registry: split the `; echo exit=$?`… ([#4190](https://github.com/thn-inc/claude-tweaks/issues/4190)) ([5871d69](https://github.com/thn-inc/claude-tweaks/commit/5871d691bb6dd6a1ae363d1e3a1a7c4e1953264d))
* Resolve a redirect glued to a word that holds a quoted… ([#4210](https://github.com/thn-inc/claude-tweaks/issues/4210)) ([b4a2f59](https://github.com/thn-inc/claude-tweaks/commit/b4a2f59db6e620215a354cf8f9cdf5b678eb2fd5))
* run-tests --files-from subset lane skips the ownership… ([#4159](https://github.com/thn-inc/claude-tweaks/issues/4159)) ([420e142](https://github.com/thn-inc/claude-tweaks/commit/420e1427ac46dfd4fd11c47cf9695ded5e510692))
* stories/refine.md 5a: resolve story URL against the run… ([#4184](https://github.com/thn-inc/claude-tweaks/issues/4184)) ([9938abd](https://github.com/thn-inc/claude-tweaks/commit/9938abda5c4be4000e91b22821f6d1b945b47ec9))
* test-impact tracer drops a read whose trace write fails… ([#4158](https://github.com/thn-inc/claude-tweaks/issues/4158)) ([4535906](https://github.com/thn-inc/claude-tweaks/commit/4535906dfd01298ff60cf892bd9d6383accb1e28))
* Windows regression: 1 test file(s) newly failing after… ([#4296](https://github.com/thn-inc/claude-tweaks/issues/4296)) ([ebf7148](https://github.com/thn-inc/claude-tweaks/commit/ebf7148263bfb33dd656366219836f55f67170ab))
* Windows regression: 2 test file(s) newly failing after… ([#4228](https://github.com/thn-inc/claude-tweaks/issues/4228)) ([ea9bd53](https://github.com/thn-inc/claude-tweaks/commit/ea9bd53dc9055780ba3824dabfb37e3c3fb68a58))
* Windows: [#3064](https://github.com/thn-inc/claude-tweaks/issues/3064) stale-worktree test expects a native path… ([#4222](https://github.com/thn-inc/claude-tweaks/issues/4222)) ([cd9f6b8](https://github.com/thn-inc/claude-tweaks/commit/cd9f6b87815d059d37c10b23970a2bfc020eb454))
* worktree-always write gate misses writes inside heredocs… ([#4149](https://github.com/thn-inc/claude-tweaks/issues/4149)) ([2a21fbe](https://github.com/thn-inc/claude-tweaks/commit/2a21fbee9d45aae8b4f8c9356cd0ab27f50934bd))

### Highlights
* No user-visible change.
* A release run no longer archives review findings it could not read.
* `/claude-tweaks:research` source checks no longer get refused in worktree sessions.
* Maintainer-facing: the scheduled perf workflow has been proven on a real runner.
* Releases whose review staged a design decision now archive normally instead of leaving the run open.
* Reconcile's run-dir archival commit now always lands on the main checkout, even when the reconcile process inherits a `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` or `GIT_COMMON_DIR` that names a linked worktree.
* The worktree-always guard again blocks writes into the main checkout that a heredoc runs through a non-shell executor or a later pipe.
* Running `hooks.js` with an unknown or missing subcommand now prints the full list of valid subcommands, and names like `constructor` or `__proto__` are rejected with exit 1 instead of silently exiting 0.
* `/claude-tweaks:stories` refine now validates stories against the current run's app URL instead of an origin left over from an earlier run.
* Reconcile now cleans up the ad-hoc session directories a denial leaves in the main checkout, instead of escalating them as stuck runs.
* No user-visible change: fixes a Windows-only failure in the verification runner's own tests.
* Fix Windows-only failures in two reconcile tests added by #4032, which depended on a `#!/bin/sh` `gh` stub that Windows cannot spawn.
* No user-visible change.
* No user-visible change.
* `reconcile --dry-run` no longer writes the cache or GitHub, and failed escalations now say why.
* No user-visible change.
* A multi-record pipeline run no longer closes a record it deliberately left open when its PR merges.
* Records that only add docs and a diagram now get the lighter wrap-up ceremony.
* Naming records in `/claude-tweaks:dispatch #A,#B,...` now builds them in the order you named them, and any left for a later firing by the batch cap are listed in the report.
* The worktree-always gate now sees a redirect glued to a word that holds a quoted span (`echo "hi">x`), which it previously let through.
* Pipeline agents stop tripping the worktree guard, removing thousands of wasted retry turns.
* No user-visible change.
* Impact-selected test runs no longer skip a test whose file reads could not be recorded while the map was built.
* No user-visible change: the test runner's subset lane hardens its shared temp directory the same way the full lane does.
* No user-visible change.
* Reconcile finishes in seconds instead of about a minute.

## [6.154.0](https://github.com/thn-inc/claude-tweaks/compare/v6.153.0...v6.154.0) (2026-10-25)


### Features

* give every Review Console item a final outcome and backfill the console backlog ([#3992](https://github.com/thn-inc/claude-tweaks/issues/3992)) ([6510874](https://github.com/thn-inc/claude-tweaks/commit/6510874174729159ee6f724f746a5c5dd208843a)), closes [#3816](https://github.com/thn-inc/claude-tweaks/issues/3816) [#3946](https://github.com/thn-inc/claude-tweaks/issues/3946) [#3949](https://github.com/thn-inc/claude-tweaks/issues/3949) [#3950](https://github.com/thn-inc/claude-tweaks/issues/3950)


### Bug Fixes

* compose-pr-body.js: parseArgs accepts inherited object… ([#4021](https://github.com/thn-inc/claude-tweaks/issues/4021)) ([8c725c7](https://github.com/thn-inc/claude-tweaks/commit/8c725c7b56f18fa5f5a1025d415e8a3ae11f126b))
* compose-subject renders the record's "Filed by" footer as… ([#4014](https://github.com/thn-inc/claude-tweaks/issues/4014)) ([9908c65](https://github.com/thn-inc/claude-tweaks/commit/9908c65a477f539f289092d7bf802efcf1c70746))
* reconcile: archiving an escalated stuck dir drops its… ([#4202](https://github.com/thn-inc/claude-tweaks/issues/4202)) ([04078e6](https://github.com/thn-inc/claude-tweaks/commit/04078e6240839551d0459bbdd32bff6e5a1f68ac))
* reflect's integration-branch probe reads a failed fetch… ([#4069](https://github.com/thn-inc/claude-tweaks/issues/4069)) ([bddfa50](https://github.com/thn-inc/claude-tweaks/commit/bddfa50bbacec82a8887edb0684b6a5095c13b74))
* staged-patch gitEnv leaks env-injected git config… ([#3997](https://github.com/thn-inc/claude-tweaks/issues/3997)) ([d36f5f6](https://github.com/thn-inc/claude-tweaks/commit/d36f5f6a54367f74e589527555a81ab403ba3058))
* Windows regression: 1 test file(s) newly failing after… ([#4177](https://github.com/thn-inc/claude-tweaks/issues/4177)) ([42aacbb](https://github.com/thn-inc/claude-tweaks/commit/42aacbbbd5a6c76731d011189fc0d31b1677d9ed))
* worktree-always redirect scan misses a redirect glued to… ([#4015](https://github.com/thn-inc/claude-tweaks/issues/4015)) ([5d66bf3](https://github.com/thn-inc/claude-tweaks/commit/5d66bf378f00ed495a4b18013350d53be8f0b3bb))

### Highlights
* Maintainer-facing: timing budgets run on a schedule again, and the session-failures lock wait is covered by the regular suite.
* The worktree-always gate now sees a redirect glued to a word (`echo foo>x`), which it previously let through.
* Maintainer-only: a project skill for splitting a shared lib module without leaving stale location claims behind.
* Each run reports where its turns went, and the Review Console flags runs that blow their efficiency budget.
* No user-visible change.
* Reconcile's consolidated stuck-runs record now closes by itself once every listed run directory has been archived.
* No user-visible change: fixed the Windows-only failures in the verification runner's own tests, so post-merge Windows checks report real regressions again.
* Merge commits composed from agent-filed records no longer include the record's "Filed by" footer.
* No user-visible change.
* No user-visible change.
* No user-visible change.
* The reflect skill no longer files a duplicate record when it could not reach the integration branch to check.
* SessionStart reconcile no longer loads the wrap-up pack module it does not use.

## [6.153.0](https://github.com/thn-inc/claude-tweaks/compare/v6.152.0...v6.153.0) (2026-10-24)


### Features

* Add a run-liveness verdict module and an owner block in… ([#3973](https://github.com/thn-inc/claude-tweaks/issues/3973)) ([673bd63](https://github.com/thn-inc/claude-tweaks/commit/673bd6371834c4081af53e2386b3b33af26bb240))
* Select local tests by traced file reads instead of… ([#4024](https://github.com/thn-inc/claude-tweaks/issues/4024)) ([3f5124d](https://github.com/thn-inc/claude-tweaks/commit/3f5124d8219b2b793a1170d3dbed3cf10faef422))


### Bug Fixes

* archive-run guard does not cover the dispatch bundle… ([#3740](https://github.com/thn-inc/claude-tweaks/issues/3740)) ([18a9fa1](https://github.com/thn-inc/claude-tweaks/commit/18a9fa1c8c1e42272de1c52ea6fcc6e7a1e01941))
* delete-ledger and finish-console: test the unattributable… ([#3686](https://github.com/thn-inc/claude-tweaks/issues/3686)) ([8d62aea](https://github.com/thn-inc/claude-tweaks/commit/8d62aea9f0cc7eee1a1147961e0a69d6b5788c7f)), closes [#3742](https://github.com/thn-inc/claude-tweaks/issues/3742) [#3776](https://github.com/thn-inc/claude-tweaks/issues/3776)
* release: a finished release's run dir stays clean and… ([#3898](https://github.com/thn-inc/claude-tweaks/issues/3898)) ([5dfd550](https://github.com/thn-inc/claude-tweaks/commit/5dfd55005a947796e5d6c6095f33ecaf705bd08a)), closes [#4012](https://github.com/thn-inc/claude-tweaks/issues/4012) [#4041](https://github.com/thn-inc/claude-tweaks/issues/4041)
* verification-brief: under pr-first with the merge left… ([#4039](https://github.com/thn-inc/claude-tweaks/issues/4039)) ([71a3e0d](https://github.com/thn-inc/claude-tweaks/commit/71a3e0d871734f10ffa9e0ff3347ad725c514f24))
* Windows regression filer quotes a pre-existing failure… ([#3723](https://github.com/thn-inc/claude-tweaks/issues/3723)) ([bf79456](https://github.com/thn-inc/claude-tweaks/commit/bf79456c6a07c3389d656791dc787c39c75898ed))
* worktree-always PreToolUse hook false-positives on… ([#3989](https://github.com/thn-inc/claude-tweaks/issues/3989)) ([7fc7655](https://github.com/thn-inc/claude-tweaks/commit/7fc7655ff6369facdf321b20bbdcd9ca6513ade0))

### Highlights
* Show why an SDD ruling row was held when its staged file could not be read: the Review Console now names it `sdd-ruling-unreadable` (no path, rejected path, missing file, or failed read) instead of folding it into `sdd-ruling-unclassified`.
* Fix demo evidence screenshots getting stranded on an already-merged branch when wrap-up's
* Builds run only the tests a change can affect, so most verify steps take seconds instead of about eight minutes; CI still runs the full suite before merge.
* No user-visible change — the unattended Review Console's withhold checks now fail closed if their inputs are ever missing.
* Keep `/tidy` and `/dispatch close-out` agreeing on when a PR's acceptance labeling has landed: one shared definition instead of two hand-kept copies.
* Release runs no longer leave their run directory behind for the next release to reuse, and every staged review finding is filed or declined before the run closes.
* Cleaning up a finished bundle run no longer hides staged proposals nobody approved when the run never showed its review console.
* Added a per-run liveness record so claude-tweaks can tell a running session's run from an abandoned one, with no change to how runs behave yet.
* Windows regression issues now quote the tests that newly fail and flag likely renames of tests that were already failing.
* No user-visible change.
* Internal hardening: the `worktree-always` write gate no longer mistakes a numeric comparison (`x.length > 0`) inside a heredoc-embedded script for a real shell redirect.
* No user-visible change.
* `delete-ledger` now says when a worktree holds only inherited ledgers, instead of reporting a bare "not found".

## [6.152.0](https://github.com/thn-inc/claude-tweaks/compare/v6.151.1...v6.152.0) (2026-10-24)


### Features

* bin/verify.js pass stamp: reads dirty when a check… ([#2987](https://github.com/thn-inc/claude-tweaks/issues/2987)) ([18b8f49](https://github.com/thn-inc/claude-tweaks/commit/18b8f4912f074b9b118df0b570a494de55c845b3)), closes [#3002](https://github.com/thn-inc/claude-tweaks/issues/3002)
* Plan and review should enumerate failure branches of a… ([#3965](https://github.com/thn-inc/claude-tweaks/issues/3965)) ([af27439](https://github.com/thn-inc/claude-tweaks/commit/af27439f1980e61d1afb6a9f5cf29cf83ef36653))
* Review lens dispatch has no documented path for a… ([#3817](https://github.com/thn-inc/claude-tweaks/issues/3817)) ([f007f1c](https://github.com/thn-inc/claude-tweaks/commit/f007f1c32b1b74e1f4958dfe28eed687430bfbfa)), closes [#3926](https://github.com/thn-inc/claude-tweaks/issues/3926) [#3945](https://github.com/thn-inc/claude-tweaks/issues/3945) [#3947](https://github.com/thn-inc/claude-tweaks/issues/3947)


### Bug Fixes

* _shared/pr-run-comments.md: the Find step's gh --jq shape… ([#3936](https://github.com/thn-inc/claude-tweaks/issues/3936)) ([9d81321](https://github.com/thn-inc/claude-tweaks/commit/9d8132196681b60abc888fbb10cfa0aa142b1824))
* Guard tidy's Arm ready PR on acceptance labeling… ([#3877](https://github.com/thn-inc/claude-tweaks/issues/3877)) ([c008a8d](https://github.com/thn-inc/claude-tweaks/commit/c008a8d9a7d02361aadc104aae6519a85fbed7b0))
* Keep a run's ledger off main when its PR is merged… ([#3812](https://github.com/thn-inc/claude-tweaks/issues/3812)) ([a6117a5](https://github.com/thn-inc/claude-tweaks/commit/a6117a575dd163afaece3c5af6daf20b4a70f1dd))
* qa-agent: replace the old backend's `set viewport` call… ([#3843](https://github.com/thn-inc/claude-tweaks/issues/3843)) ([d47cd98](https://github.com/thn-inc/claude-tweaks/commit/d47cd98d535a558a9249de26a15f0952f481cd1c))
* review: Step 2.5 record-label read writes… ([#3744](https://github.com/thn-inc/claude-tweaks/issues/3744)) ([4f3376b](https://github.com/thn-inc/claude-tweaks/commit/4f3376b06b839be84724076551ca28cc6a3d0ea9))
* SDD deferral rulings skip the fix-now test and are… ([#3880](https://github.com/thn-inc/claude-tweaks/issues/3880)) ([35e253b](https://github.com/thn-inc/claude-tweaks/commit/35e253bade574391a2495cbd91dc860d84d0a2bc))
* verify.js --stamp-suite: a failing chunk with preExisting… ([#4040](https://github.com/thn-inc/claude-tweaks/issues/4040)) ([0028844](https://github.com/thn-inc/claude-tweaks/commit/002884405ae04d59b10c9d96e9623e0abaafec91))
* wrap-up-engine.js plan reads its git facts from the main… ([#3925](https://github.com/thn-inc/claude-tweaks/issues/3925)) ([104e97d](https://github.com/thn-inc/claude-tweaks/commit/104e97d31c24e9e8367e9763a797e2bc1dd70499))

### Highlights
* A failing chunk in a chunked `verify.js --stamp-suite` run no longer crashes or leaves the suite marked as verified.
* No user-visible change.
* No user-visible change.
* A fix that adds an early guard now has to show that the checks after it are still tested.
* No user-visible change.
* Wrap-up's curation plan now judges the worktree's own diff, so the references and journeys rows no longer open or close on another branch's changes.
* Review's effort derivation no longer fails in worktree-isolated sessions.
* The browse skill documents the viewport command the Playwright CLI actually supports.
* No user-visible change.
* No user-visible change.
* Reflect no longer files a record for a gap that is already fixed on the main branch.
* Verification can now earn a passing stamp when a check regenerates a declared generated file, instead of forcing a second run.
* No user-visible change.
* No user-visible change.
* No user-visible change beyond the generated CLAUDE.md citing a path that resolves for the consumer.
* Shaping and review now check that a fail-closed rule written in skill prose says what happens on empty, unreadable and malformed input.
* `issues/record.js` split into cohesive sub-modules for maintainability; no behavior change.
* Subagent-driven builds now fix a deferred review finding that qualifies for an immediate fix instead of handing it to the console as a follow-up.
* Wrap-up ledgers no longer reach main when a run's PR is merged before the run finishes.
* None - internal conformance test only.
* No user-facing change.
* QA stories in the legacy format now set the browser viewport with the command the Playwright CLI actually supports.
* No user-visible change — agent harness reliability fix.
* `/tidy` no longer arms auto-merge on a record-linked PR whose acceptance labeling never landed.
* No user-visible change.
* Review lens agents no longer trip the worktree guard when they write a throwaway probe file.
* Closed a gap in the worktree-isolated Bash guidance where a documented skill's own canonical one-liner collided with the harness's compound-command refusal.
* No user-facing change.
* Marker-comment trust checks written as jq in skill prose now work on the GitHub REST and MCP transports, not just the `gh` CLI.
* Scheduled routines now default to Claude Sonnet 5.5 (claude-sonnet-5-5). Existing routines report Drifted in /claude-tweaks:routine status until you run /claude-tweaks:routine update on each.
* A review run by a dispatched agent now names its single-reader fallback at every effort tier, and the review summary and PR verdict comment show a coverage caveat whenever a lens fell back to one reader.

## [6.151.1](https://github.com/thn-inc/claude-tweaks/compare/v6.151.0...v6.151.1) (2026-10-22)


### Bug Fixes

* A nested `claude -p` inside a pipeline session marks the… ([#3845](https://github.com/thn-inc/claude-tweaks/issues/3845)) ([cdb9ebd](https://github.com/thn-inc/claude-tweaks/commit/cdb9ebd39eb27361c88cb94312efeb69e3f6f20e))
* classifyOwnership and findRunsByWorktreePath still… ([#3836](https://github.com/thn-inc/claude-tweaks/issues/3836)) ([5c7722f](https://github.com/thn-inc/claude-tweaks/commit/5c7722f246d20628a8f8f7d8453e473e06748a8d))
* Dispatch retry collides with the remote branch its own… ([#3887](https://github.com/thn-inc/claude-tweaks/issues/3887)) ([354119f](https://github.com/thn-inc/claude-tweaks/commit/354119ff36509ffa23a8b8ef670753ae507a5ca2))
* Hooks: match git worktree porcelain paths against native… ([#3811](https://github.com/thn-inc/claude-tweaks/issues/3811)) ([02e419a](https://github.com/thn-inc/claude-tweaks/commit/02e419a6b83b9ab8891f82982cbb41f9768cca42))
* log-decision.js rejects the "enum (note)" reversibility… ([#3870](https://github.com/thn-inc/claude-tweaks/issues/3870)) ([c5f3a4a](https://github.com/thn-inc/claude-tweaks/commit/c5f3a4a679e572172b46750d5889cffb83b64120))
* pr-first-merge Step 4.2 logs to the run dir after… ([#3866](https://github.com/thn-inc/claude-tweaks/issues/3866)) ([25e4f55](https://github.com/thn-inc/claude-tweaks/commit/25e4f55244e9a3e4268749fa5e2d2a183b17031a))
* reconcile does not expand an explicit checks subset with… ([#3630](https://github.com/thn-inc/claude-tweaks/issues/3630)) ([c31b0e0](https://github.com/thn-inc/claude-tweaks/commit/c31b0e07c5cfe9944b44b3197850e621d41ddc12))
* resolve-run-dir --spec-slug matches by substring, so… ([#3865](https://github.com/thn-inc/claude-tweaks/issues/3865)) ([92ac6e1](https://github.com/thn-inc/claude-tweaks/commit/92ac6e1e8ce5ad8a68a4ff39c68f7db474eaabda))
* Stop flipLedgerRow dropping a duplicate-numbered ledger… ([#3834](https://github.com/thn-inc/claude-tweaks/issues/3834)) ([d7f5e52](https://github.com/thn-inc/claude-tweaks/commit/d7f5e525ad5a7f57116283d67c77821cf228c9a3))
* Test suite overloads the dev machine — unbounded… ([#3969](https://github.com/thn-inc/claude-tweaks/issues/3969)) ([4d25f56](https://github.com/thn-inc/claude-tweaks/commit/4d25f5610ee462f39eec3cf43cf636e5557944b9))
* verify.js baseline adjudication blames a branch for… ([#3810](https://github.com/thn-inc/claude-tweaks/issues/3810)) ([63180ed](https://github.com/thn-inc/claude-tweaks/commit/63180ed6f835b66edb8f5d68c824287e9d6d39a3))
* Windows regression: 1 test file(s) newly failing after… ([#3797](https://github.com/thn-inc/claude-tweaks/issues/3797)) ([1d3934f](https://github.com/thn-inc/claude-tweaks/commit/1d3934f5c29e265359881048310b5f8a0254d47e)), closes [#3802](https://github.com/thn-inc/claude-tweaks/issues/3802)
* Windows regression: 1 test file(s) newly failing after… ([#3857](https://github.com/thn-inc/claude-tweaks/issues/3857)) ([100e11c](https://github.com/thn-inc/claude-tweaks/commit/100e11c1141b1d0a86c94eb0481db12405653354)), closes [#3871](https://github.com/thn-inc/claude-tweaks/issues/3871) [#3886](https://github.com/thn-inc/claude-tweaks/issues/3886)
* Windows regression: 1 test file(s) newly failing after… ([#3890](https://github.com/thn-inc/claude-tweaks/issues/3890)) ([b49538b](https://github.com/thn-inc/claude-tweaks/commit/b49538bff138d701742645c6eede0b5c79557455)), closes [#3894](https://github.com/thn-inc/claude-tweaks/issues/3894)
* wrap-up Section D reads the detached flag as the "fourth… ([#3657](https://github.com/thn-inc/claude-tweaks/issues/3657)) ([4338865](https://github.com/thn-inc/claude-tweaks/commit/4338865198e64832d1285484f1e9e112fc35c41c))

### Highlights
* Session start no longer launches npx to check for playwright-cli, and no longer probes brew/apt/winget unless node or git is missing, so starting a Claude session is faster, especially on a busy machine.
* Ledger readers outside wrap-up resolve this run's ledger through one command instead of per-skill instructions.
* Fix worktree detection in claude-tweaks hooks on Windows, so a session that enters a worktree, or is denied by a gate, is recorded against the right worktree.
* Running a nested Claude Code command from inside a pipeline session no longer marks the running pipeline as interrupted.
* Re-entering a record's run no longer picks up a different record whose number starts with the same digits.
* Worktree ownership checks and the friction report now also recognise a worktree path typed with different letter case on macOS.
* A merged run's directory no longer reappears under .claude-tweaks/pipelines after it has been archived.
* Internal hardening: the shadow-sweep run-dir check uses the shared path-containment helper.
* The staging-time warning for an unmapped Review Console prefix now prints only where it is true: every producer's id either maps to a console section or is exempt with a stated reason.
* Fixed reconcile so naming `archive` in an explicit check list also refreshes the integration branch it needs, instead of silently skipping asynchronously merged pull requests.
* Pipeline verification no longer blames a branch for a test that was already failing where the branch started.
* Fix: resolving a ledger item at the Review Console can no longer silently drop a second row that shares its number.
* The ledger-reader conformance test now catches reintroduced ledger globs however they are spelled.
* No user-visible change.
* Decision-log entries can carry a short reversibility note, such as "low (divergence persists)", as the skill templates already show.
* Test suite: a conformance check fails any wall-clock timing budget placed under `tests/` and points at `perf/`, so timing budgets can no longer flake the default `npm test` run.
* Skill argument hints list only the flags a person types; producer-only flags live in each skill's Input table.
* Internal: skill fences that name session-tmp files stay correct when the temp directory path contains a space.
* Fix dispatched records failing on every retry because their first failed attempt left a branch behind on origin.
* Fix a Windows-only failure in the review-console header conformance test caused by CRLF line endings.
* No user-visible change.
* Fix a Windows-only failure in the routine fleet security-hardening test caused by CRLF line endings.
* Fix a Windows-only failure in the display CI-reader test that spliced an unescaped Windows path into a script.
* No user-visible change.
* The multi-spec review-console re-entry checks eligibility through a `hooks.js` verb instead of an inline script.
* Pipeline cleanup fully stops its test server even when your project path contains spaces.
* Ledger readers outside wrap-up no longer pick up another run's ledger inherited from the integration branch.

## [6.151.0](https://github.com/thn-inc/claude-tweaks/compare/v6.150.1...v6.151.0) (2026-10-21)


### Features

* Add a security-hardening vertical row to the routine fleet ([#3276](https://github.com/thn-inc/claude-tweaks/issues/3276)) ([259be05](https://github.com/thn-inc/claude-tweaks/commit/259be052140a89cf43e735ed30887cb55245c25d))
* add the session-hub phase 2 plugin side — statusline cost segment and typed-skill UserPromptSubmit ledger ([#3862](https://github.com/thn-inc/claude-tweaks/issues/3862)) ([32377b6](https://github.com/thn-inc/claude-tweaks/commit/32377b60a8bcfd396b452c504de7628422807d14))
* Forward per-task implementer and review tiers for marked… ([#3378](https://github.com/thn-inc/claude-tweaks/issues/3378)) ([b0620af](https://github.com/thn-inc/claude-tweaks/commit/b0620afac1f1c730c982bd981368a1ca65b8821b))
* Group identical fan-out rows in the skill load delta table ([#3456](https://github.com/thn-inc/claude-tweaks/issues/3456)) ([25df6bc](https://github.com/thn-inc/claude-tweaks/commit/25df6bc55b4f606550c12a5a02a41253d89d1606))
* Let agent-trust-scope judges honor an accepted-risk ADR… ([#3312](https://github.com/thn-inc/claude-tweaks/issues/3312)) ([d92ed71](https://github.com/thn-inc/claude-tweaks/commit/d92ed7131006dce3939c40f04ef4e6c8287492b2))


### Bug Fixes

* Digest dedup trusts a materiality-fingerprint marker from… ([#3766](https://github.com/thn-inc/claude-tweaks/issues/3766)) ([a865b2f](https://github.com/thn-inc/claude-tweaks/commit/a865b2ffab392860f6fe8d55aacb1c330291be47))
* flow multi-spec: ephemeral-server.txt is written per… ([#3656](https://github.com/thn-inc/claude-tweaks/issues/3656)) ([b2fbd0e](https://github.com/thn-inc/claude-tweaks/commit/b2fbd0e97ead964cfc3fdcdbd9cccbe9d5e45f5f))
* flow worktree-merge closes every run before the multi-run… ([#3809](https://github.com/thn-inc/claude-tweaks/issues/3809)) ([3820a30](https://github.com/thn-inc/claude-tweaks/commit/3820a300972f6ffca8deb60dd0816a98cdf88208))
* friction-events: worktree-isolation refusals of… ([#3301](https://github.com/thn-inc/claude-tweaks/issues/3301)) ([d41c5c4](https://github.com/thn-inc/claude-tweaks/commit/d41c5c4c19c05b2db7005c7a44f99117ff094fa1))
* plan-audit Check A accepts a regular file as a… ([#3493](https://github.com/thn-inc/claude-tweaks/issues/3493)) ([73151a3](https://github.com/thn-inc/claude-tweaks/commit/73151a3396f7acc8eacb252051b9d936eb7f7162))
* Re-entry banner uses the # sigil under work-backend… ([#3554](https://github.com/thn-inc/claude-tweaks/issues/3554)) ([f6d2517](https://github.com/thn-inc/claude-tweaks/commit/f6d2517de820dc050ffac4f39a0a6d3bc7b3d769))
* Resumed /build with a valid plan skips Common Steps… ([#3666](https://github.com/thn-inc/claude-tweaks/issues/3666)) ([cb7c605](https://github.com/thn-inc/claude-tweaks/commit/cb7c60519e5e607dceec7e6281aa91372cebcc33))
* verify report.js git calls omit windowsHide, and the… ([#3854](https://github.com/thn-inc/claude-tweaks/issues/3854)) ([70dc35c](https://github.com/thn-inc/claude-tweaks/commit/70dc35ca6e4c9c1b73cd60133fb5ecab99cff237))

### Highlights
* No user-visible change.
* Added optional per-task role and review-risk markers to build plans so mechanical tasks run on cheaper model tiers while high-risk tasks keep a top-tier review.
* Friction logging now also covers worktree-isolation refusals of file edits, not just shell commands.
* No user-visible change.
* No user-facing change. This produces an internal comparison of Claude Code's `/prompt-audit` against claude-tweaks' own harness-health audit.
* Build: SDD ruling and build-deviation carry-forwards now stage through one CLI call, so a failed staging can no longer leave a ledger row pointing at a file that was never written.
* Agent-trust-scope sweeps and reviews stop re-reporting a dimension your project has formally accepted in an ADR, and show it as an accepted risk instead.
* plan-audit no longer accepts a regular file as the parent directory of a planned new file.

## [6.150.1](https://github.com/thn-inc/claude-tweaks/compare/v6.150.0...v6.150.1) (2026-10-21)


### Bug Fixes

* Catch a skipped acceptance-labeling step before a… ([#3783](https://github.com/thn-inc/claude-tweaks/issues/3783)) ([45cdc65](https://github.com/thn-inc/claude-tweaks/commit/45cdc6508e797c94e3f89b8e2fa268025cbd7e24))
* Make flow's resume-to-merge row workable for an… ([#3784](https://github.com/thn-inc/claude-tweaks/issues/3784)) ([4b3e6fa](https://github.com/thn-inc/claude-tweaks/commit/4b3e6fa7f5098b0ec912ad0b112521d67933231e))

### Highlights
* A pipeline run that skips acceptance labeling is now caught before its PR merges, so a record never closes without its demo label or Try it walkthrough.
* When an unattended run parks its PR, the summary's recommended next step now merges it in the same session when you say go ahead, and resolves a conflict with main itself when it safely can.
* Trimmed skill descriptions that no longer help newer models pick the right skill.

## [6.150.0](https://github.com/thn-inc/claude-tweaks/compare/v6.149.0...v6.150.0) (2026-10-21)


### Features

* test: QA report.json is written only by agent prose, so… ([#3328](https://github.com/thn-inc/claude-tweaks/issues/3328)) ([e137804](https://github.com/thn-inc/claude-tweaks/commit/e137804fc60fd07360144a28c13840b857316294))
* tidy Step 7.5: skip the scratch worktree when every… ([#3339](https://github.com/thn-inc/claude-tweaks/issues/3339)) ([22314f5](https://github.com/thn-inc/claude-tweaks/commit/22314f5e720e0ce1c1a58b23ce5d876d9d9cdbe1))
* wrap-up: dispose three deferred digest findings (ledger… ([#3595](https://github.com/thn-inc/claude-tweaks/issues/3595)) ([4dea52a](https://github.com/thn-inc/claude-tweaks/commit/4dea52a99956a818ca3d22e7b670368f891a9e27)), closes [#3599](https://github.com/thn-inc/claude-tweaks/issues/3599) [#3602](https://github.com/thn-inc/claude-tweaks/issues/3602) [#3695](https://github.com/thn-inc/claude-tweaks/issues/3695) [#3696](https://github.com/thn-inc/claude-tweaks/issues/3696) [#3698](https://github.com/thn-inc/claude-tweaks/issues/3698) [#3699](https://github.com/thn-inc/claude-tweaks/issues/3699)


### Bug Fixes

* /build's folded-verification SKIP line says "surfaced for… ([#3767](https://github.com/thn-inc/claude-tweaks/issues/3767)) ([82492a7](https://github.com/thn-inc/claude-tweaks/commit/82492a7617da07f68ff7ebaa1f9d732f7810e929))
* /review Step 6.7's QA re-run omits --source review, so a… ([#3771](https://github.com/thn-inc/claude-tweaks/issues/3771)) ([c68d7de](https://github.com/thn-inc/claude-tweaks/commit/c68d7dedede74ea9a6851ef6562dbc1c765fb3c8))
* check-sibling-sessions --record "#N" silently skips the… ([#3768](https://github.com/thn-inc/claude-tweaks/issues/3768)) ([36fff7a](https://github.com/thn-inc/claude-tweaks/commit/36fff7a2f9e668d37e16bf30f0305af08772292f))
* Give tidy's release Backfill findings a routing row in… ([#3291](https://github.com/thn-inc/claude-tweaks/issues/3291)) ([b4f4cf8](https://github.com/thn-inc/claude-tweaks/commit/b4f4cf875f04c14f972fc63c013fef659aedddc3))
* local-merge auto-merge closes the run before the merge… ([#3762](https://github.com/thn-inc/claude-tweaks/issues/3762)) ([f5b03f5](https://github.com/thn-inc/claude-tweaks/commit/f5b03f592afa5bf906111db40961dee44f2a87de))
* Review Console keeps an unconfirmed finding pending after… ([#3772](https://github.com/thn-inc/claude-tweaks/issues/3772)) ([560ecb2](https://github.com/thn-inc/claude-tweaks/commit/560ecb2690bc8da8f76be7b8d25b66a5cdc0e0d6))
* Route github-pr-scan current-pr item 3 and repo-wide item… ([#3658](https://github.com/thn-inc/claude-tweaks/issues/3658)) ([8da6efd](https://github.com/thn-inc/claude-tweaks/commit/8da6efddc7ebe131a18598c68dc0e495f641a6e1))
* Teardown gate's assigned-run deny can miss a mis-cased… ([#3769](https://github.com/thn-inc/claude-tweaks/issues/3769)) ([b9a42b2](https://github.com/thn-inc/claude-tweaks/commit/b9a42b240e9e54dbf3053e874bc24b665d19ba5a))
* verify.js --cwd into another checkout writes the invoking… ([#3799](https://github.com/thn-inc/claude-tweaks/issues/3799)) ([ada71fd](https://github.com/thn-inc/claude-tweaks/commit/ada71fdb08de464cd84447ce07040fea5795bba2))
* Widen the claim-log-only class so degraded Step 2.8 mints… ([#3665](https://github.com/thn-inc/claude-tweaks/issues/3665)) ([f872d39](https://github.com/thn-inc/claude-tweaks/commit/f872d392e1b101a928085181124ea358aa5f6015))
* Windows CRLF: ten skill-prose tests read governed… ([#3670](https://github.com/thn-inc/claude-tweaks/issues/3670)) ([b07e3f7](https://github.com/thn-inc/claude-tweaks/commit/b07e3f7ee23f6d2b1ea4e4db0dfef80b528c577b))

### Highlights
* Fixed ten skill-prose tests that failed only on Windows checkouts because of line endings.
* `/claude-tweaks:tidy` now states how it routes release tag/CHANGELOG mismatches at each aggressiveness level, and never auto-tags released history.
* The Current PR dashboard row and the tidy PR scan show a partly reported CI run as pending, not passing.
* Runner-owned flaky retry for jest refuses any log that does not end the way a normal jest run does, closing the class of crashes the enumerated failure list cannot name in advance.
* A local-merge auto-merge that cannot complete now leaves its run protected and assigned to its worktree, instead of closing it before the failure was known.
* No user-visible change; internal cleanup of transcript readers.
* Pointing `verify.js --cwd` at a different repository is now refused, instead of quietly recording a pass for the checkout you ran it from.
* When /build can't run a verification step the plan asked for, /review now lists it in its summary instead of the skip appearing only at the end-of-run console.
* Worktree-removal protection now also holds on macOS when the path is typed with different letter case.
* A standalone /review no longer shows /test's own next-step suggestions in the middle of its report after re-running QA stories.
* The end-of-run Review Console and the session-start reminder no longer list review findings the run already confirmed, or staged items whose files are gone, as waiting for a human.
* Review's reproduction-pair handling gains a cheap ground-truth check for mechanically-falsifiable "code is missing" disagreements, reducing false BLOCKED verdicts reaching the Review Console.
* A run that hit a degraded Step 2.8 claim path no longer absorbs other sessions' hook events or gets misread as an in-flight run at preflight.
* QA runs now always leave a machine-written report.json.
* Made the worktree Bash refusal catalog a single current-state table instead of a chain of dated addenda.
* Friction logging now warns when Claude Code changes the refusal wording it depends on.
* Let /claude-tweaks:tidy skip its scratch worktree when every approved action is a GitHub write.
* Wrap-up now removes a run's open-items ledger before the PR merges, shares one closing-keyword pattern, and states which config a multi-spec ceremony downgrade updates.
* The sibling-session check now catches a live worktree when the record is written as #N.
* No user-visible change.

## [6.149.0](https://github.com/thn-inc/claude-tweaks/compare/v6.148.0...v6.149.0) (2026-10-20)


### Features

* Add a Capable plan review before Task 1 of a Spec Mode… ([#3377](https://github.com/thn-inc/claude-tweaks/issues/3377)) ([a7b41a7](https://github.com/thn-inc/claude-tweaks/commit/a7b41a727d09cac4d42b594b7c45fabc42aa70eb))
* Add a pre-scale hardening skill for AI-coded apps ([#2622](https://github.com/thn-inc/claude-tweaks/issues/2622)) ([5350b58](https://github.com/thn-inc/claude-tweaks/commit/5350b58b753247e24fe7e843ce30bda89e51290a))
* Extend [#2719](https://github.com/thn-inc/claude-tweaks/issues/2719)'s concurrent-grant-divergence logging to… ([#3324](https://github.com/thn-inc/claude-tweaks/issues/3324)) ([8039e91](https://github.com/thn-inc/claude-tweaks/commit/8039e9166af5c8f93719327259bfd151d91880c9))
* Report "N new, M fixed" from verify baseline adjudication ([#3313](https://github.com/thn-inc/claude-tweaks/issues/3313)) ([ef35bd8](https://github.com/thn-inc/claude-tweaks/commit/ef35bd81aab6267b7ccbe3d40dd28e2994d669a0))


### Bug Fixes

* archive-run archives a closed run with no rendered… ([#3668](https://github.com/thn-inc/claude-tweaks/issues/3668)) ([2704823](https://github.com/thn-inc/claude-tweaks/commit/2704823dced4fd62bd473c171eecf6b4682008a9))
* blast-radius isTestPath classifies shipped skill prose… ([#3680](https://github.com/thn-inc/claude-tweaks/issues/3680)) ([5f3bdfa](https://github.com/thn-inc/claude-tweaks/commit/5f3bdfa5527496b21d02fd14f4702ed262aa7f3b))
* candidates-dead-code.js loads with circular-dependency… ([#3478](https://github.com/thn-inc/claude-tweaks/issues/3478)) ([eedbe27](https://github.com/thn-inc/claude-tweaks/commit/eedbe27bfa5295f0ecd2fd04da7a586ee85d515a))
* friction-events.js reads decisions.md local-time claim… ([#3641](https://github.com/thn-inc/claude-tweaks/issues/3641)) ([2cfc616](https://github.com/thn-inc/claude-tweaks/commit/2cfc616847b060efd64c25b4f363d28dca242496))
* git-command: empty -C and omitted -C resolve to different… ([#3314](https://github.com/thn-inc/claude-tweaks/issues/3314)) ([2cf9a96](https://github.com/thn-inc/claude-tweaks/commit/2cf9a961b7f618a6a894393a3c1f682fa5d75717))
* mcp-transport.md doesn't document that… ([#3691](https://github.com/thn-inc/claude-tweaks/issues/3691)) ([0e30886](https://github.com/thn-inc/claude-tweaks/commit/0e30886489c2de6d7b965d39a5c8030f7bd03339))
* parked low-confidence review findings and reflect lessons ([#3789](https://github.com/thn-inc/claude-tweaks/issues/3789)) ([12c39e0](https://github.com/thn-inc/claude-tweaks/commit/12c39e008b5ffc52a339aaac968050f43cc14fd3))
* phase-timing's locateTranscripts ignores… ([#3458](https://github.com/thn-inc/claude-tweaks/issues/3458)) ([4f4c795](https://github.com/thn-inc/claude-tweaks/commit/4f4c795ea43ee536f7e871ba0cc7e9f638cb24b6))
* pr-first-merge Step 2.5: route a DIRTY PR with an empty… ([#3607](https://github.com/thn-inc/claude-tweaks/issues/3607)) ([92ed778](https://github.com/thn-inc/claude-tweaks/commit/92ed778ea4c953966c993df212091ca308726630))
* Quote the runner-printed file path in the flaky-retry… ([#3676](https://github.com/thn-inc/claude-tweaks/issues/3676)) ([df51fb4](https://github.com/thn-inc/claude-tweaks/commit/df51fb46bf2ab92299f5cadc9236945f99b2b512))
* Review lens dispatch tells agents to use a shell shape… ([#3675](https://github.com/thn-inc/claude-tweaks/issues/3675)) ([727f00f](https://github.com/thn-inc/claude-tweaks/commit/727f00f7fc1de0699bdc7d7e06c8bcbdc58e86a0)), closes [#3760](https://github.com/thn-inc/claude-tweaks/issues/3760)
* review: the pre-dispatch untracked-file baseline cannot… ([#3302](https://github.com/thn-inc/claude-tweaks/issues/3302)) ([fee9ac6](https://github.com/thn-inc/claude-tweaks/commit/fee9ac600959a3f85c4cef645f6e4b70da57b786))
* Structurally-stuck escalation record never names [#3503](https://github.com/thn-inc/claude-tweaks/issues/3503)'s… ([#3705](https://github.com/thn-inc/claude-tweaks/issues/3705)) ([44b59b5](https://github.com/thn-inc/claude-tweaks/commit/44b59b5eaa651505e44c599c20875c6542d0012f))
* SubagentStop's immediate-after-async-signal exemption… ([#3589](https://github.com/thn-inc/claude-tweaks/issues/3589)) ([287c031](https://github.com/thn-inc/claude-tweaks/commit/287c0316575a915cccbebd6eccfd69c71ba613b6))
* test: pipeline QA story selection reads only post-stamp… ([#3048](https://github.com/thn-inc/claude-tweaks/issues/3048)) ([bc28963](https://github.com/thn-inc/claude-tweaks/commit/bc28963e5c406b4a6cf7f1a0b4fdb270ca9c68ea))
* verify.js stamps the HEAD it reads after the checks… ([#3757](https://github.com/thn-inc/claude-tweaks/issues/3757)) ([47e5873](https://github.com/thn-inc/claude-tweaks/commit/47e58733697a52a6ef4da1b6d491e6e683f63360))
* visual-decide stop leaves no server-stopped marker when… ([#3265](https://github.com/thn-inc/claude-tweaks/issues/3265)) ([5d4bac7](https://github.com/thn-inc/claude-tweaks/commit/5d4bac7964c58db47f67412904a170e22a424f9b))
* Windows regression: 3 test file(s) newly failing after… ([#3563](https://github.com/thn-inc/claude-tweaks/issues/3563)) ([fa8286f](https://github.com/thn-inc/claude-tweaks/commit/fa8286fc8703dd61adf2ccdf9f7ec01bb55baf26))
* Windows: specify-ceremony-tally-prose.test.js reads the… ([#3587](https://github.com/thn-inc/claude-tweaks/issues/3587)) ([160e7c4](https://github.com/thn-inc/claude-tweaks/commit/160e7c4b37fb7a9d5368def4c6ff19d501b461fe))
* wrap-up Dispatch-claim branch matches every human-run… ([#3711](https://github.com/thn-inc/claude-tweaks/issues/3711)) ([a34fe8b](https://github.com/thn-inc/claude-tweaks/commit/a34fe8bb9773dcc73df7f65cb742e3eee5f71912))
* wrap-up Section D kills the recorded pid without… ([#3664](https://github.com/thn-inc/claude-tweaks/issues/3664)) ([904c37b](https://github.com/thn-inc/claude-tweaks/commit/904c37ba942ca243583552d94a40e6e4bf99d0b4))

### Highlights
* Approving a wrap-up Review Console no longer half-applies when a ledger row can't be updated; it stops and names the row before writing anything.
* Fixed a module load-order hazard when the code-health dead-code check is loaded directly.
* Spec shaping now corrects a mandated decision-log line whose status word breaks the decision-log contract, and builds now side with the project contract over conflicting spec wording.
* A run directory stuck because its merged PR left a record open is now named in reconcile's stuck-runs issue, with the step that clears it.
* Review lens agents stop tripping the worktree-isolation Bash guard on their own scratch files.
* A verification pass is no longer credited to a commit that landed while the tests were still running.
* verify.js's "could not resolve a base" message no longer claims there was no usable stamp when --ignore-stamp skipped it.
* Review context bundles no longer carry full copies of large changed files, which cuts the tokens each lens agent spends on prose-heavy diffs.
* No user-visible change.
* Verification reports how many known-failing tests now pass, alongside new failures.
* The Review Console no longer stops to ask under an `unattended` autonomy ceiling: the plugin now blocks that question and resolves the console automatically.
* A dispatched review whose nested reader overruns its wait no longer loses its final report to a late wake-up.
* A human-run `/flow` under `local-merge`, including one resuming a dispatched run, now merges when its authorization allows it, instead of stopping at `ready-to-merge` for a dispatcher that does not exist.
* Added a top-tier plan review before the first build task that catches spec gaps and undecided behaviour early, and stops the build for a human decision when the spec cannot answer.
* Select pipeline QA stories against the run's full branch diff, so a build's own UI changes are never skipped because a verification stamp was written before them.
* A reversed SDD ruling on the PR-hosted Review Console is now reported as reversed in the PR reply comment, and the console resolves.
* Fixed a /specify ceremony-tally test that failed on Windows because of line endings and a backslash plugin path.
* Phase timing now finds session transcripts when Claude Code runs with a custom config directory.
* Every remaining plugin git path reader handles non-ASCII paths the same way as the --name-only/--name-status readers.
* Runner-owned flaky retry no longer passes an unquoted, runner-printed file path to the shell.
* The worktree guard's own-working-directory removal check and its commit-location check treat a path typed with different letter casing the same as the correctly-cased one.
* Dispatch's MCP transport path now gets a correct oldest-first ranking tie-break instead of a silent array-order fallback.
* Added `/code-health focus=scale-readiness`. It flags N+1 and unpaginated queries, slow work done inline on requests, missing caching, connection-pool, and monitoring setup, and lists a load test for you to run before launch.
* A run whose draft PR conflicts with the base branch now reaches the conflict handling at the merge decision instead of waiting out a 15-minute CI watch.
* Review's untracked-file sweep now works in worktree-isolated sessions: its baseline is captured automatically.
* Cleaning up a finished run no longer hides staged proposals nobody approved when the run never showed its review console.
* Subagent replies sent right after a queued-command completion notice are no longer graded as missing their status line.
* Fixed the auto-merge blast-radius check so edits to a skill named `test` count as production changes, not test changes.
* Fixes the worktree guard seeing different targets for `git -C ''` and plain `git` on Windows.
* Pipeline cleanup no longer signals a corrupted pid and no longer forgets a test server it failed to stop.
* Fix visual-decide `stop` sometimes leaving a cleanly stopped server reported as crashed on Windows.
* Fixed: the reflect Friction lens no longer reports a frictionless run when the machine's timezone is ahead of UTC.
* Fixed premise checks never running on Windows, so harness-health findings and builds there now detect work that is already done.

## [6.148.0](https://github.com/thn-inc/claude-tweaks/compare/v6.147.1...v6.148.0) (2026-10-20)


### Features

* _shared/git-discipline.md phase-exit push: does not… ([#2986](https://github.com/thn-inc/claude-tweaks/issues/2986)) ([998eeab](https://github.com/thn-inc/claude-tweaks/commit/998eeabb8236f4e43d11258dfb388e7de0845d32))
* build: an AC met only by a scratch check leaves no… ([#3079](https://github.com/thn-inc/claude-tweaks/issues/3079)) ([b60f6b0](https://github.com/thn-inc/claude-tweaks/commit/b60f6b0e899181b432b666bfbdb0827181627668))
* Extend sdd-ruling-* ratify/reverse to the PR-hosted and… ([#3513](https://github.com/thn-inc/claude-tweaks/issues/3513)) ([c653bbf](https://github.com/thn-inc/claude-tweaks/commit/c653bbf5e076fd0c1e975b1ee6f6bcac4ce18f66))
* Extend the load model citation grammar with plugin-root… ([#3457](https://github.com/thn-inc/claude-tweaks/issues/3457)) ([1342144](https://github.com/thn-inc/claude-tweaks/commit/1342144b14b89e1dfb66d8bdfb31a4c030c8aa05))
* flow-preflight's pr probe omits mergeable state, so a… ([#3014](https://github.com/thn-inc/claude-tweaks/issues/3014)) ([90de4e0](https://github.com/thn-inc/claude-tweaks/commit/90de4e05e837ff0423ca6b7b058dd5100c1ab3c9))
* Let verify.js combine --scope with --baseline… ([#3511](https://github.com/thn-inc/claude-tweaks/issues/3511)) ([2bf0283](https://github.com/thn-inc/claude-tweaks/commit/2bf02838b5080107e7a9d5c8a0af06f14b7c44fb))
* PR-check gate: demote checks already red on the… ([#3258](https://github.com/thn-inc/claude-tweaks/issues/3258)) ([66d9e6c](https://github.com/thn-inc/claude-tweaks/commit/66d9e6c2751ad4062c940155ce84c35e31151c6b))
* Restore flaky retry for jest/vitest suites via… ([#3480](https://github.com/thn-inc/claude-tweaks/issues/3480)) ([8152113](https://github.com/thn-inc/claude-tweaks/commit/8152113b3ba117d42a44dba92bf3c1e00de4713a))
* review Step 6.7: an auto-applied fix wave changes the UI… ([#3047](https://github.com/thn-inc/claude-tweaks/issues/3047)) ([684104a](https://github.com/thn-inc/claude-tweaks/commit/684104a7be55fc4fa80728e221e096c43497a27f))


### Bug Fixes

* /feedback: check a quoted Bash refusal against plugin/bin… ([#3338](https://github.com/thn-inc/claude-tweaks/issues/3338)) ([79b8409](https://github.com/thn-inc/claude-tweaks/commit/79b84093f00e61f9a7bfc58b4a7d9631bbf35ba8))
* backlog refine re-refuses records a human already resolved ([#3597](https://github.com/thn-inc/claude-tweaks/issues/3597)) ([6495f06](https://github.com/thn-inc/claude-tweaks/commit/6495f069c2249dfd21f1b1b21cc610c4e42e87a7))
* build: review minors are carried into the ledger as… ([#3004](https://github.com/thn-inc/claude-tweaks/issues/3004)) ([8a173ed](https://github.com/thn-inc/claude-tweaks/commit/8a173ed14ccce0e52acfa31d198dff6c36603a53))
* Check same-run staged patches stacked, not only alone, at… ([#3290](https://github.com/thn-inc/claude-tweaks/issues/3290)) ([4faf391](https://github.com/thn-inc/claude-tweaks/commit/4faf3915574f65632352b2f524b2d515237822df))
* check-artifact-overwrite: pass a content-preserving… ([#3341](https://github.com/thn-inc/claude-tweaks/issues/3341)) ([467ac60](https://github.com/thn-inc/claude-tweaks/commit/467ac60805ea8884cc28e695850536ed2f4650a8))
* Display-only CI readers still classify the rollup alone… ([#3469](https://github.com/thn-inc/claude-tweaks/issues/3469)) ([8a6114e](https://github.com/thn-inc/claude-tweaks/commit/8a6114ed79fbaf9ea14224722fa3ee243a336af4))
* Fix wrap-up-engine plan reading repo facts from the main… ([#3431](https://github.com/thn-inc/claude-tweaks/issues/3431)) ([255ec75](https://github.com/thn-inc/claude-tweaks/commit/255ec7594e74b5acee06aaccc6288eea0d9cdff7))
* flow Step 3 (Manifesto) and Step 1.8 (ledger creation)… ([#3289](https://github.com/thn-inc/claude-tweaks/issues/3289)) ([a2a493e](https://github.com/thn-inc/claude-tweaks/commit/a2a493ef215272b36d52ad7a90020880e5632fd2))
* flow-preflight classifies a self-minted run dir as case 3… ([#3515](https://github.com/thn-inc/claude-tweaks/issues/3515)) ([a7e0ca0](https://github.com/thn-inc/claude-tweaks/commit/a7e0ca0ae4b840a612cd3683e4c4edbda3e12722))
* flow: a freshly claimed run dir absorbs other sessions'… ([#3363](https://github.com/thn-inc/claude-tweaks/issues/3363)) ([c73608b](https://github.com/thn-inc/claude-tweaks/commit/c73608b3baa1084b0d5c18a0831373d158957858))
* friction-events.js reads decisions.md local times as UTC… ([#3442](https://github.com/thn-inc/claude-tweaks/issues/3442)) ([4dbf60b](https://github.com/thn-inc/claude-tweaks/commit/4dbf60b8dc01edd95bd22af81df7d43b8feb4476))
* friction-main-checkout-denial-coverage '[#2543](https://github.com/thn-inc/claude-tweaks/issues/2543) control'… ([#3575](https://github.com/thn-inc/claude-tweaks/issues/3575)) ([36c1166](https://github.com/thn-inc/claude-tweaks/commit/36c1166e3a6369e7a703cb8c90704584db3f1f6c))
* Impeccable resolve() can report upgrade-required for a… ([#3541](https://github.com/thn-inc/claude-tweaks/issues/3541)) ([d966538](https://github.com/thn-inc/claude-tweaks/commit/d966538ca16e6d70dbdde553e2d8c33c0edb3781)), closes [#3543](https://github.com/thn-inc/claude-tweaks/issues/3543) [#3585](https://github.com/thn-inc/claude-tweaks/issues/3585)
* Make ledger rows pipe-safe — a `|` in an Item or… ([#3512](https://github.com/thn-inc/claude-tweaks/issues/3512)) ([aa161a9](https://github.com/thn-inc/claude-tweaks/commit/aa161a91c84e6de6fd8b0a6f87dcd6a075453f99))
* Normalize StatusContext entries in the pr-first merge… ([#3257](https://github.com/thn-inc/claude-tweaks/issues/3257)) ([ee9b260](https://github.com/thn-inc/claude-tweaks/commit/ee9b260d7847c2171f3477f674ef87af0e82baaf))
* Post-merge reconcile reports a console-never-rendered run… ([#3297](https://github.com/thn-inc/claude-tweaks/issues/3297)) ([cf09383](https://github.com/thn-inc/claude-tweaks/commit/cf09383fee5de6f80a6a899e9b6effbdc96db1bb))
* pr-first-merge Step 3 misses the 'Protected branch rules… ([#3269](https://github.com/thn-inc/claude-tweaks/issues/3269)) ([5225cef](https://github.com/thn-inc/claude-tweaks/commit/5225cefa5f15396ee74f127e0a26b0855817abf4))
* reconcile: the 18 s budget starves `reap` (dispatched… ([#3026](https://github.com/thn-inc/claude-tweaks/issues/3026)) ([cdf6627](https://github.com/thn-inc/claude-tweaks/commit/cdf6627d9c1698454f2476398bfe08c6570a7e05))
* Reconciler archives a run whose PR merged before all of… ([#3503](https://github.com/thn-inc/claude-tweaks/issues/3503)) ([6db633c](https://github.com/thn-inc/claude-tweaks/commit/6db633c048ef8c01345655e91840e5de83623e38))
* review: a fix's re-verify rebuilds the app under the… ([#3021](https://github.com/thn-inc/claude-tweaks/issues/3021)) ([7301ac2](https://github.com/thn-inc/claude-tweaks/commit/7301ac289aefc0a89897ff589542974a1ebd4082))
* review: categorise-reproduction splits a reproduced… ([#3326](https://github.com/thn-inc/claude-tweaks/issues/3326)) ([aaab528](https://github.com/thn-inc/claude-tweaks/commit/aaab5285f661fff1f852b4c50a78ac2d31b128dd))
* review/step3-lens-dispatch: medium+ lens dispatch has no… ([#3078](https://github.com/thn-inc/claude-tweaks/issues/3078)) ([3647622](https://github.com/thn-inc/claude-tweaks/commit/3647622540e8e980153fd819b0a95090911a8e4e)), closes [#3266](https://github.com/thn-inc/claude-tweaks/issues/3266)
* Route build's SDD final-review capture through… ([#3496](https://github.com/thn-inc/claude-tweaks/issues/3496)) ([dfafc03](https://github.com/thn-inc/claude-tweaks/commit/dfafc03a540100260eacc9517467b092e8716708))
* Run config never carries the integration-model pin… ([#3350](https://github.com/thn-inc/claude-tweaks/issues/3350)) ([f103f2d](https://github.com/thn-inc/claude-tweaks/commit/f103f2d170c45b605b50ad7be8a27bfd89e062ad))
* Stale-superpowers notice names no remedy for a record… ([#3631](https://github.com/thn-inc/claude-tweaks/issues/3631)) ([805c088](https://github.com/thn-inc/claude-tweaks/commit/805c088a5cc2f6676f803d928bfcecb84b55754c))
* use isPathContained in check-staged-stack — restore green main ([#3692](https://github.com/thn-inc/claude-tweaks/issues/3692)) ([64158e1](https://github.com/thn-inc/claude-tweaks/commit/64158e1e86c29ea60fa257c3849f8fb50c0133bd))
* use isPathContained in check-staged-stack's --rederive-out guard ([#3694](https://github.com/thn-inc/claude-tweaks/issues/3694)) ([d18cb00](https://github.com/thn-inc/claude-tweaks/commit/d18cb00b7cc734bf2471c6153d22a4fea27dbb32))
* Windows regression-proof 9 prose tests that split or… ([#3574](https://github.com/thn-inc/claude-tweaks/issues/3574)) ([11d0838](https://github.com/thn-inc/claude-tweaks/commit/11d083827da9545573151b09082f877221f764c9))
* Windows regression: 1 test file(s) newly failing after… ([#3507](https://github.com/thn-inc/claude-tweaks/issues/3507)) ([d7e6981](https://github.com/thn-inc/claude-tweaks/commit/d7e69810f627145cb542e5d725ee23202f1ee39c)), closes [#3509](https://github.com/thn-inc/claude-tweaks/issues/3509)
* Windows regression: 1 test file(s) newly failing after… ([#3562](https://github.com/thn-inc/claude-tweaks/issues/3562)) ([c892444](https://github.com/thn-inc/claude-tweaks/commit/c892444010904fd0f7f338d7710a163c3683d147))
* Windows regression: 1 test file(s) newly failing after… ([#3564](https://github.com/thn-inc/claude-tweaks/issues/3564)) ([e606a42](https://github.com/thn-inc/claude-tweaks/commit/e606a428bdb56286f0555b7b40d7673fe1261d21)), closes [#3565](https://github.com/thn-inc/claude-tweaks/issues/3565) [#3581](https://github.com/thn-inc/claude-tweaks/issues/3581)
* Wrap-up ceremony derivation treats shipped skill prose as… ([#3477](https://github.com/thn-inc/claude-tweaks/issues/3477)) ([65133bd](https://github.com/thn-inc/claude-tweaks/commit/65133bdf853f79dc8a2d6f96915dff3c9d3466db))
* wrap-up ledger-write.js resolveLedgerPath still treats a… ([#3566](https://github.com/thn-inc/claude-tweaks/issues/3566)) ([8d583ba](https://github.com/thn-inc/claude-tweaks/commit/8d583babc6fafe65c296dd3a323f0ae4ab7a3f0b))
* wrap-up Section C step 5 teardown-run still archives the… ([#3490](https://github.com/thn-inc/claude-tweaks/issues/3490)) ([4a67158](https://github.com/thn-inc/claude-tweaks/commit/4a67158d19ff8f40acf45e1692ea3274ab3e8ba5))
* wrap-up-pack.js residue probe runs within 0.5s of its 30s… ([#3479](https://github.com/thn-inc/claude-tweaks/issues/3479)) ([ef1a73f](https://github.com/thn-inc/claude-tweaks/commit/ef1a73f3d7dd58ae501d5a6985ca65cfec6db4c8))
* wrap-up: spec-qualify the brief PR run comment under… ([#3333](https://github.com/thn-inc/claude-tweaks/issues/3333)) ([86e1738](https://github.com/thn-inc/claude-tweaks/commit/86e173849e02a4d5d5aa29ea28ee721e9aec1b27))

### Highlights
* Decided whether an `unattended` autonomy ceiling should extend to merge-authorization, closing the gap where a fully green, reviewed `/flow` run still stalls on a single manual merge click.
* Let a reviewer running inside a dispatched build keep its second reader: nested lens agents are allowed at every review-effort tier, and the reviewer waits in-turn for each one or downgrades that lens to a logged single read.
* Fixed a flow conformance test that failed on Windows because it compared a backslash file path with a forward-slash one.
* Flow: a freshly minted run directory is no longer mistaken for an adoption because a sibling session's hook events landed in it first.
* N/A (internal tooling correctness).
* No user-visible change.
* The stale-superpowers notice tells you how to update or remove an install recorded for a since-deleted worktree.

## [6.147.1](https://github.com/thn-inc/claude-tweaks/compare/v6.147.0...v6.147.1) (2026-10-19)


### Bug Fixes

* pr-first-merge: forbid rewriting the integration branch… ([#3347](https://github.com/thn-inc/claude-tweaks/issues/3347)) ([aadc01c](https://github.com/thn-inc/claude-tweaks/commit/aadc01cd40e7a9a4d889f23be0b39ad0af913601))
* Windows regression: 2 test file(s) newly failing after… ([#3429](https://github.com/thn-inc/claude-tweaks/issues/3429)) ([f2ccc03](https://github.com/thn-inc/claude-tweaks/commit/f2ccc03c0660d489b35348e4086bcd4e41847fa1))
* wrap-up-pack.js's ledger probe can match an unrelated… ([#2887](https://github.com/thn-inc/claude-tweaks/issues/2887)) ([6f46409](https://github.com/thn-inc/claude-tweaks/commit/6f46409012c4843a73f56ab6702dce383f74c122))
* wrap-up: the ledger bulk-resolve fast path accepts… ([#3327](https://github.com/thn-inc/claude-tweaks/issues/3327)) ([eb2276d](https://github.com/thn-inc/claude-tweaks/commit/eb2276d1fb7e92830b303ab2739d25e80ebe53a4))

### Highlights
* Two-call dispatch runs no longer leave the first call without its spec commit or draft PR.
* Pipeline merges can no longer rewrite the main branch, and a merge commit message can no longer be garbled by shell quoting.
* Fixed wrap-up counting open items from other runs' ledger files as if they belonged to the current run.
* Wrap-up no longer lets a "deferred" ledger item close without a staged follow-up.
* Fixed two test suites that failed only on Windows checkouts, with no change to plugin behavior.

## [6.147.0](https://github.com/thn-inc/claude-tweaks/compare/v6.146.0...v6.147.0) (2026-10-19)


### Features

* review lens dispatch: a worktree-isolated session cannot… ([#2956](https://github.com/thn-inc/claude-tweaks/issues/2956)) ([357bac5](https://github.com/thn-inc/claude-tweaks/commit/357bac56f70185e3fca3bbe1d28eb7fe61c14ebc)), closes [#3379](https://github.com/thn-inc/claude-tweaks/issues/3379) [#3462](https://github.com/thn-inc/claude-tweaks/issues/3462)


### Bug Fixes

* check-sibling-sessions: `--record N` reads only local… ([#3030](https://github.com/thn-inc/claude-tweaks/issues/3030)) ([6ac24fd](https://github.com/thn-inc/claude-tweaks/commit/6ac24fd3f5594b94f3786cd1adad9e5ba2e9ca8b))
* Don't adopt a clean worktree whose branch's PR already… ([#3572](https://github.com/thn-inc/claude-tweaks/issues/3572)) ([36621f2](https://github.com/thn-inc/claude-tweaks/commit/36621f2827ae0ae47a75526b8367a1777318e3b3))
* Four friction points in a /flow build-review-wrap-up run… ([#2869](https://github.com/thn-inc/claude-tweaks/issues/2869)) ([e91df45](https://github.com/thn-inc/claude-tweaks/commit/e91df452cc1bd26f5d550b44eba51471db3898bb))
* matchPreExisting adjudicates a run as covered while… ([#3481](https://github.com/thn-inc/claude-tweaks/issues/3481)) ([d80475a](https://github.com/thn-inc/claude-tweaks/commit/d80475a0f3456462215eb78838f9c889a24eaedc))
* materialize.js: a comma-separated `Design-intent:` list… ([#3018](https://github.com/thn-inc/claude-tweaks/issues/3018)) ([78a2fbd](https://github.com/thn-inc/claude-tweaks/commit/78a2fbd003725a155bbb40724709c3d93d76efa2))
* One reader for installed_plugins.json — Impeccable's… ([#3415](https://github.com/thn-inc/claude-tweaks/issues/3415)) ([9441f5b](https://github.com/thn-inc/claude-tweaks/commit/9441f5b4d176b25c9b8c87aa8f638ee88459b9e9))
* SubagentStop contract check fires on an intermediate… ([#3015](https://github.com/thn-inc/claude-tweaks/issues/3015)) ([37950c2](https://github.com/thn-inc/claude-tweaks/commit/37950c276a9c5480d919d9338bafd281993dcbf9))

### Highlights
* Fixed misleading circular-dependency warnings from code-health scanners and let the decision logger record reversibility notes the pipeline docs require.
* Dispatch now notices when another session, including one on a different machine, already holds a record's claim, before it sets up a worktree for it.
* Code review no longer stalls on refused file writes when it runs in an isolated worktree session.
* Subagents that pause while their own background agents are still running are no longer forced to report a final status early.
* Records with more than one design intent now carry every intent into the build, so polish runs each one instead of only the first.
* Find the Impeccable install under a custom `CLAUDE_CONFIG_DIR` and when the working directory's letter case differs from the path on disk.
* Declared pre-existing test failures can no longer hide an additional failure the runner could not attribute to a test file.
* A run started from a worktree whose PR already merged now gets a fresh worktree instead of reusing the merged branch.

## [6.146.0](https://github.com/thn-inc/claude-tweaks/compare/v6.145.0...v6.146.0) (2026-10-19)


### Features

* harness-cost: measureAgentToolCost is never wired into… ([#2933](https://github.com/thn-inc/claude-tweaks/issues/2933)) ([f2ce3e6](https://github.com/thn-inc/claude-tweaks/commit/f2ce3e67a03a0cc092df9236376a2523ba1425bf)), closes [#3191](https://github.com/thn-inc/claude-tweaks/issues/3191) [#3463](https://github.com/thn-inc/claude-tweaks/issues/3463)


### Bug Fixes

* dispatch: queue-pull-script.md redirects to undeclared… ([#3024](https://github.com/thn-inc/claude-tweaks/issues/3024)) ([b67d789](https://github.com/thn-inc/claude-tweaks/commit/b67d789af9e2e68f80b16554acc04766c872f7fe))
* docs/incident-log.md ends mid-sentence — the IL-162… ([#3187](https://github.com/thn-inc/claude-tweaks/issues/3187)) ([b220a7b](https://github.com/thn-inc/claude-tweaks/commit/b220a7be2ca339f16a73fb1f1eb00052334373ab))
* Make harness-health Premise-check paths portable across… ([#2857](https://github.com/thn-inc/claude-tweaks/issues/2857)) ([87875be](https://github.com/thn-inc/claude-tweaks/commit/87875beca6d92f08f50e63e8cd4f650c9a6cd7fd))
* Reconcile archives a live run when an earlier PR from the… ([#3416](https://github.com/thn-inc/claude-tweaks/issues/3416)) ([dcdd588](https://github.com/thn-inc/claude-tweaks/commit/dcdd588637ec1e47fbe9bc8deb55c96859e75b1f))
* resolve-run-dir mis-resolves a stale, never-closed… ([#2870](https://github.com/thn-inc/claude-tweaks/issues/2870)) ([a865bb7](https://github.com/thn-inc/claude-tweaks/commit/a865bb71d72935471f39c361f48971236d30c56a))
* Scratch-path instruction tells worktree-isolated lens… ([#3519](https://github.com/thn-inc/claude-tweaks/issues/3519)) ([aaafbde](https://github.com/thn-inc/claude-tweaks/commit/aaafbde5afeb82e4426b1f07b01cd302459e9a8f))
* statusline git status takes the index lock and races… ([#3352](https://github.com/thn-inc/claude-tweaks/issues/3352)) ([229108c](https://github.com/thn-inc/claude-tweaks/commit/229108c65c8ad1e24e8a2015481be70f9b10559c)), closes [#3464](https://github.com/thn-inc/claude-tweaks/issues/3464)
* Windows regression: 1 test file(s) newly failing after… ([#3440](https://github.com/thn-inc/claude-tweaks/issues/3440)) ([1ed26d9](https://github.com/thn-inc/claude-tweaks/commit/1ed26d947c9a04dc04d8aed862029f6eb0f764a4)), closes [#3505](https://github.com/thn-inc/claude-tweaks/issues/3505) [#3506](https://github.com/thn-inc/claude-tweaks/issues/3506)
* Windows regression: 1 test file(s) newly failing after… ([#3517](https://github.com/thn-inc/claude-tweaks/issues/3517)) ([1301982](https://github.com/thn-inc/claude-tweaks/commit/13019828d15e0efee90a0700bf1b8fcdcbe9ab58))
* Windows regression: 1 test file(s) newly failing after… ([#3523](https://github.com/thn-inc/claude-tweaks/issues/3523)) ([59406eb](https://github.com/thn-inc/claude-tweaks/commit/59406ebe9944c8f8434f487fd957fd05c5f3bc3b))
* Windows regression: 2 test file(s) newly failing after… ([#3518](https://github.com/thn-inc/claude-tweaks/issues/3518)) ([e4d6b12](https://github.com/thn-inc/claude-tweaks/commit/e4d6b12bf9745a39f3c3e737a9f51ef89367f4f6))

### Highlights
* Plans now check that an "expect no matches" grep can actually match before relying on it.
* Internal test hardening — no user-visible change.
* Fix the phase-timing CLI tests so they pass on a Windows checkout.
* Fixed a wrap-up conformance test that failed on Windows checkouts because it converted already-CRLF text to CRLF a second time.
* The harness cost report now includes subagent tool scopes alongside skills, as its documentation already claimed.
* Moves the Pipeline Summary's Timing and Dispatches render rules into one shared contract that all three summary templates cite, so the three can no longer drift apart.
* Fix the reconciler archiving a live run, and releasing its claims, when an earlier PR from a reused branch name had already merged, or when a multi-spec run still had staged items under its per-spec directories.
* Internal test hardening — no user-visible change.
* Dispatch no longer prints a spurious "No such file or directory" error each time it pulls the queue.
* Fixed five dispatch and specify prose tests that failed only on Windows checkouts.
* Defer a dispatch drain's record while a strong near-duplicate of it is still being built or awaiting merge, and name the predicted conflict and merge order before an explicit-list firing dispatches both.
* Finish a multi-spec /flow run's consolidated wrap-up after its parent session ended, with `/claude-tweaks:flow #A,#B review-console`; session start now names that command for such runs.
* Internal: the pr-first merge snippet becomes runnable from a worktree session without hand-editing, so dispatched and close-out merges stop tripping the worktree Bash guard.
* Harness-health premise checks filed by scheduled runs now detect already-fixed findings on any machine.
* Fixed a dispatch test that failed on Windows checkouts because of line-ending differences.
* The statusline no longer makes your own git commands fail with an index.lock error while it refreshes.
* No user-visible change.
* No user-visible change.
* Tell review lens agents in worktree-isolated sessions a scratch-file recipe the harness accepts, so their probes stop being refused.
* No user-visible change — the pr-first merge procedure recognizes one more GitHub wording for "auto-merge cannot be armed", so a repo with auto-merge allowed but no branch protection degrades to the documented wait path instead of an unrecognized-error park.
* docs/incident-log.md's IL-162 entry now reads as a complete sentence instead of cutting off mid-clause.

## [6.145.0](https://github.com/thn-inc/claude-tweaks/compare/v6.144.0...v6.145.0) (2026-10-18)


### Features

* Add the skill-size rail: budgets.js plus read-limit… ([#3306](https://github.com/thn-inc/claude-tweaks/issues/3306)) ([a39cd61](https://github.com/thn-inc/claude-tweaks/commit/a39cd61fad9d8bac2dc855216489b65286fe92e2)), closes [#3307](https://github.com/thn-inc/claude-tweaks/issues/3307) [#3308](https://github.com/thn-inc/claude-tweaks/issues/3308) [#3309](https://github.com/thn-inc/claude-tweaks/issues/3309) [#3310](https://github.com/thn-inc/claude-tweaks/issues/3310)
* Attribute agent cost to individual subagent dispatches… ([#3375](https://github.com/thn-inc/claude-tweaks/issues/3375)) ([ffe20b9](https://github.com/thn-inc/claude-tweaks/commit/ffe20b982feda6ee34d34a3865426207f46be036)), closes [#3380](https://github.com/thn-inc/claude-tweaks/issues/3380)
* build / subagent-driven-development dispatch: fast-lane… ([#3123](https://github.com/thn-inc/claude-tweaks/issues/3123)) ([6efdf68](https://github.com/thn-inc/claude-tweaks/commit/6efdf68648c50bc04f45f1f4a24827eb9da5fd57))
* build: Common Step 5 has no rendered check for a… ([#3118](https://github.com/thn-inc/claude-tweaks/issues/3118)) ([f62eb46](https://github.com/thn-inc/claude-tweaks/commit/f62eb46b29157a89daf058d0c02a270a0ba2c133))
* Decommission CEILING_BYTES, merge-size-probe, and every… ([#3311](https://github.com/thn-inc/claude-tweaks/issues/3311)) ([f492770](https://github.com/thn-inc/claude-tweaks/commit/f49277005147f302d3703c22ba1be0a84d1e8200))
* Derive reader inventories from read call sites in /build… ([#3397](https://github.com/thn-inc/claude-tweaks/issues/3397)) ([ac7ba93](https://github.com/thn-inc/claude-tweaks/commit/ac7ba9360da85e37467548a7e98ce9dd53496ccf))
* dispatch: give the neighbour-in-flight pass an… ([#3392](https://github.com/thn-inc/claude-tweaks/issues/3392)) ([c65b3fd](https://github.com/thn-inc/claude-tweaks/commit/c65b3fdbb29eb298f26be628859b2f0d65d444e8))
* Merge-subject --scope: define where the scope comes from… ([#3298](https://github.com/thn-inc/claude-tweaks/issues/3298)) ([349682c](https://github.com/thn-inc/claude-tweaks/commit/349682c9404e0327cca8878fd006e582dcaef69b))
* Surface load-bearing SDD Ruling: lines to a human at… ([#3401](https://github.com/thn-inc/claude-tweaks/issues/3401)) ([e82b0f2](https://github.com/thn-inc/claude-tweaks/commit/e82b0f2c569506991344e03ff623d51ef5f0cfcc))


### Bug Fixes

* build-review-context.js: the shared review bundle has no… ([#3020](https://github.com/thn-inc/claude-tweaks/issues/3020)) ([7ca1b5d](https://github.com/thn-inc/claude-tweaks/commit/7ca1b5df071ac319494c2b346a7df285ec0c82ed))
* claims: extract one chained claim-reader shared by… ([#3393](https://github.com/thn-inc/claude-tweaks/issues/3393)) ([f6e30ca](https://github.com/thn-inc/claude-tweaks/commit/f6e30ca842199444560ae9a497b3ed97d49eb1e6))
* engine-verify.js: acceptance-labeling false-fails a… ([#3222](https://github.com/thn-inc/claude-tweaks/issues/3222)) ([3267fd7](https://github.com/thn-inc/claude-tweaks/commit/3267fd7e571105d774a4217e9e8917461dc5b6d7))
* Flaky-retry's unattributedFailureCount has no accounting… ([#3204](https://github.com/thn-inc/claude-tweaks/issues/3204)) ([3084b18](https://github.com/thn-inc/claude-tweaks/commit/3084b18301ac8395309a1c7f8cd106bd9c5b7949))
* flow Manifesto's ceremony-profile fold defaults to… ([#3160](https://github.com/thn-inc/claude-tweaks/issues/3160)) ([32f74a8](https://github.com/thn-inc/claude-tweaks/commit/32f74a87f42248e79ccec7db8d569d537c1d67af))
* Give build's AC-forwarding sample a sanctioned writer… ([#3044](https://github.com/thn-inc/claude-tweaks/issues/3044)) ([a43ff45](https://github.com/thn-inc/claude-tweaks/commit/a43ff45095bcb21a5079255742f16e5fc909358a))
* Manifesto override row says review ceiling `none`… ([#3166](https://github.com/thn-inc/claude-tweaks/issues/3166)) ([a62e273](https://github.com/thn-inc/claude-tweaks/commit/a62e27344c4cc658950b6f52b283d2805dfb07fd))
* Merge-verification reads a partial check rollup as green… ([#3405](https://github.com/thn-inc/claude-tweaks/issues/3405)) ([c32f012](https://github.com/thn-inc/claude-tweaks/commit/c32f0121f6d9f7f964ef1d17bac88bcbcfc16432))
* Micro-plan gate is unreachable for… ([#2975](https://github.com/thn-inc/claude-tweaks/issues/2975)) ([0903591](https://github.com/thn-inc/claude-tweaks/commit/090359172bea91127ce09266e9a3cbe9c13401f2))
* Multi-spec ledger deletion runs before the batch curation… ([#3420](https://github.com/thn-inc/claude-tweaks/issues/3420)) ([7a64906](https://github.com/thn-inc/claude-tweaks/commit/7a649060eeef6d9f5253800825c5d73479a7bdef))
* Multi-spec parent console and design-wrapper still read… ([#3395](https://github.com/thn-inc/claude-tweaks/issues/3395)) ([12828a9](https://github.com/thn-inc/claude-tweaks/commit/12828a9ba36f540ab8d83c0df01543684ab042c6))
* Multispec pr-first teardown archives the run directory… ([#3192](https://github.com/thn-inc/claude-tweaks/issues/3192)) ([119f444](https://github.com/thn-inc/claude-tweaks/commit/119f444941004d6c01305262bf12784d1ce445c6))
* near-duplicate finder: generic skill-name anchors (/flow… ([#3366](https://github.com/thn-inc/claude-tweaks/issues/3366)) ([3b4e0a7](https://github.com/thn-inc/claude-tweaks/commit/3b4e0a712a51f6e6b95e74bf5ee427cf67e3ba20))
* Reconcile capture's argument-hint with its Input table… ([#2964](https://github.com/thn-inc/claude-tweaks/issues/2964)) ([1693917](https://github.com/thn-inc/claude-tweaks/commit/169391711f9f3fbd79a5139a7f4990c122919831))
* Reconciler releases a run's unfinished record when the… ([#3412](https://github.com/thn-inc/claude-tweaks/issues/3412)) ([5cf9073](https://github.com/thn-inc/claude-tweaks/commit/5cf9073d3b43cab7a222a3d11e8f7b1adf55b4b0))
* Review Console Approve-all drops verify-expectations… ([#3394](https://github.com/thn-inc/claude-tweaks/issues/3394)) ([1171200](https://github.com/thn-inc/claude-tweaks/commit/11712008093c8aba4c305a19c1fc7a8de8276205))
* Review Console renders every curation-engine finding as… ([#3389](https://github.com/thn-inc/claude-tweaks/issues/3389)) ([e3a4e3b](https://github.com/thn-inc/claude-tweaks/commit/e3a4e3beec2a9525f1fbc4fe4d9d24737000b462))
* review lens anchor rule: weak-assertion findings split… ([#3398](https://github.com/thn-inc/claude-tweaks/issues/3398)) ([8113043](https://github.com/thn-inc/claude-tweaks/commit/8113043afe234a188bcdca119abcbff883e1e2b7))
* review Step 6.7 + design-wrapper polish Step 5: an audit… ([#2977](https://github.com/thn-inc/claude-tweaks/issues/2977)) ([469e56a](https://github.com/thn-inc/claude-tweaks/commit/469e56a0ba681742c36661a074c31f1ff9885bca)), closes [#3330](https://github.com/thn-inc/claude-tweaks/issues/3330)
* specify crossReferenceKeyFiles fence depends on a shell… ([#3161](https://github.com/thn-inc/claude-tweaks/issues/3161)) ([5fe0d53](https://github.com/thn-inc/claude-tweaks/commit/5fe0d532902beecac9fc337a7a86820640d27840))
* test: QA dispatch rewrites a story's url origin but not… ([#3005](https://github.com/thn-inc/claude-tweaks/issues/3005)) ([9f164ed](https://github.com/thn-inc/claude-tweaks/commit/9f164ed4665780cd9778b50ea4881c9d44c0765c))
* transcript-judge: a self-assessment watermark can claim… ([#2916](https://github.com/thn-inc/claude-tweaks/issues/2916)) ([b3aa5ac](https://github.com/thn-inc/claude-tweaks/commit/b3aa5ac071f79f3390e99522468caa8e7590a32a))
* Unattended Review Console: pending and contested items… ([#3370](https://github.com/thn-inc/claude-tweaks/issues/3370)) ([2a0b7f6](https://github.com/thn-inc/claude-tweaks/commit/2a0b7f65af882264c89f61b66fe8337eb20c6394))

### Highlights
* Wrap-up verification no longer blocks closing a sub-issue just because its parent's acceptance gate isn't due yet.
* Review: two-agent lens findings that agree on substance are no longer lost to line-anchor or wording differences.
* Cap each file in /review's shared lens bundle at 64 KB and always stub lockfiles and `.jsonl`, so lens agents can read the bundle on ordinary feature diffs.
* No user-visible change — agent harness reliability fix.
* Cut review overhead for small fast-lane builds: plans made of fully written-out tasks are now authored as one batch, reviewed once plus the final branch review.
* Build pipelines now bring every load-bearing SDD ruling to a human at the wrap-up Review Console, to ratify or reverse in one batch decision, instead of filing it as a silent ledger observation.
* Internal hardening: plugin filesystem readers share one symlink- and case-safe path helper.
* Wrap-up verification now checks the closing keyword on runs approved with "Approve all", instead of silently skipping it.
* A multi-spec run's per-spec wrap-up no longer reads its deferred-cleanup list as permission to skip acceptance labeling.
* `/claude-tweaks:build` now tells plans to find every reader of a value from its read call sites, so a reader sweep no longer misses readers that match on plain text.
* Multispec `pr-first` teardown no longer archives the run directory before later cleanup steps (ephemeral server teardown, issue claim release) have finished reading it.
* Shaping a record no longer proposes absorbing it into an unrelated record that merely mentions the same skill.
* Pipeline merges wait until every CI workflow for the pushed commit has reported, not only the ones that reported first.
* Multi-spec runs now release claims and restore parked records correctly before their branch merges, and design checks see the record's surface.
* No user-visible change.
* Dispatched pipeline runs stay hands-off even if the dispatched agent paraphrases its command line.
* Fixed: the Wrap-Up Review Console now names the file each curation finding touched instead of showing "undefined".
* No user-visible change: confirmed the review and polish double-apply of a staged design finding was already fixed in 6.130.0.
* Wrap-up decides which records a run may close in one place, so a closing keyword is never stamped for a record the run did not build.
* Unattended dispatch drains in gh-absent sandboxes now also hold back a record while a file-sharing neighbour is mid-build.
* Dispatch's sequential-execution guidance now names the same teardown command the two-call gate actually uses.
* Runner-owned flaky retries now apply only to `node --test` (spec/TAP) output; jest/vitest/pytest failures fail closed (`no-accounting-guard: summary`) and route to a single whole-suite re-run, since their output has no failure-accounting guard.
* Builds run from an isolated worktree can now complete the dispatch-prompt sampling check without a manual workaround.
* No user-visible change: a bookkeeping gate accepts paraphrased, but substantively equivalent, claim-log lines instead of requiring byte-exact phrasing.
* Run /build's journey capture and doc sync before its final verification, so /test no longer re-runs the full suite after every docs-touching build.
* Document how a spec built outside /flow rejoins the pipeline, and warn that closing a multi-spec run before its consolidated wrap-up loses that wrap-up.
* No user-visible change.
* No user-visible change.
* Merge commits can carry a Conventional-Commits scope on every merge path, resolved from one documented project setting instead of being invented at the merge fence.
* No user-visible change — contributor conventions documented.
* Pipeline runs on records filed by health sweeps now get a ceremony level matched to the work instead of always defaulting to standard.
* Fixed QA runs so navigation steps that point at the app's own pinned address follow the resolved app URL, and stories that would reach another local server are flagged (and skipped in worktrees) instead of touching a server the run does not own.
* No user-visible change — internal fix to a /specify decomposition-mode skill fence so it does not crash when executed as a separate Bash call (the actual execution model), rather than relying on a shell variable that does not survive across Bash tool invocations.
* Fix: a multi-spec /flow run keeps its shared ledger until batch curation has used it.
* Staged items an unattended run could not resolve on its own are now shown to you before the run closes, instead of disappearing into the archive.
* Small agent-filed records can now take build's micro-plan fast path instead of a full planning dispatch.
* Review lens agents now anchor a weak or non-discriminating test finding at one agreed location, so a real test-quality finding both agents report is no longer dropped to low-confidence.
* Fixed /feedback so a session evaluated only by its fallback self-assessment is judged again from the start next time, instead of skipping content that was never judged.
* Stop `/build` from silently dropping a plan's browser or manual verification step: steps beyond the test run now run or are logged as skipped.
* The Pipeline Manifesto now describes the `none` review auto-apply ceiling correctly: it stages every non-critical finding.
* Fix the reconciler releasing an unfinished record's claim when its run's PR merges without closing it.
* Removed the old fixed skill-size ceilings and the merge-size prediction; skill size limits now live in one place and track the real read limit.
* Internal test-suite hardening: wrap-up verify's probe tests no longer leak checks into later tests.
* Added a per-dispatch cost breakdown by model tier and role to the run summary, and a session-start notice when a project's superpowers install is older than the version claude-tweaks is verified against.
* No user-visible change yet: adds an internal size check that blocks only skill files too large for a single read.
* No user-visible change.

## [6.144.0](https://github.com/thn-inc/claude-tweaks/compare/v6.143.0...v6.144.0) (2026-10-17)


### Features

* Feed verify.js --baseline's flaky verdicts into the… ([#3062](https://github.com/thn-inc/claude-tweaks/issues/3062)) ([5e1e32a](https://github.com/thn-inc/claude-tweaks/commit/5e1e32a124df2f8915a311c828affbee0683afb0))
* pr-early-run-lifecycle: Spec summary is never refreshed… ([#3050](https://github.com/thn-inc/claude-tweaks/issues/3050)) ([ba6fb4f](https://github.com/thn-inc/claude-tweaks/commit/ba6fb4faf4371669ac190f9ef5fcf48cfc242442))
* Re-pin superpowers to 7.0.0 and pin the upstream text… ([#3376](https://github.com/thn-inc/claude-tweaks/issues/3376)) ([4f01603](https://github.com/thn-inc/claude-tweaks/commit/4f0160307d0b6bb02ac731a22baa7b385577f418)), closes [#3386](https://github.com/thn-inc/claude-tweaks/issues/3386)
* verify.js / wrap-up-engine.js / build-review-context.js… ([#3017](https://github.com/thn-inc/claude-tweaks/issues/3017)) ([a13bc40](https://github.com/thn-inc/claude-tweaks/commit/a13bc40a85f624a3501ed5dfc0947873823c6f92)), closes [#3022](https://github.com/thn-inc/claude-tweaks/issues/3022)


### Bug Fixes

* dispatch: transitive file-overlap grouping through hub… ([#3278](https://github.com/thn-inc/claude-tweaks/issues/3278)) ([d5ec4d5](https://github.com/thn-inc/claude-tweaks/commit/d5ec4d5efc24592b8236a049a1ecf9817951f942))
* docs-health verify-commit: parallel judges can race the… ([#2988](https://github.com/thn-inc/claude-tweaks/issues/2988)) ([59e89b6](https://github.com/thn-inc/claude-tweaks/commit/59e89b64552f22845fa686e69eba12fc528f0775))
* Filter run-comment marker reads by the posting identity… ([#3358](https://github.com/thn-inc/claude-tweaks/issues/3358)) ([e1ef8ce](https://github.com/thn-inc/claude-tweaks/commit/e1ef8ce3b47dedf2ac3fc3f1ff04deb8b4c209c5))
* flow: Step 1.8 creates the open-items ledger before the… ([#3036](https://github.com/thn-inc/claude-tweaks/issues/3036)) ([e6e77ed](https://github.com/thn-inc/claude-tweaks/commit/e6e77ed9cfebd33b4f3f7e981ac5d651e9f43419))
* flow/multi-spec.md back under its 20,480-byte read budget ([#3360](https://github.com/thn-inc/claude-tweaks/issues/3360)) ([c885476](https://github.com/thn-inc/claude-tweaks/commit/c8854763c06a2cd1b3fda11ba7e8a25de7d2fbdd))
* PR-early polish-row omission for all-backend runs: wire… ([#3319](https://github.com/thn-inc/claude-tweaks/issues/3319)) ([b203a6b](https://github.com/thn-inc/claude-tweaks/commit/b203a6b2f6a57568a8386751cb10626ef397b54e))
* settle [#2821](https://github.com/thn-inc/claude-tweaks/issues/2821)'s dropped ledger leftovers — parent-gate fail-open wording, demo citations, stale bundle figure ([#3371](https://github.com/thn-inc/claude-tweaks/issues/3371)) ([1ea0e3c](https://github.com/thn-inc/claude-tweaks/commit/1ea0e3cb476eafc161f812064f4c8b32727878d0))
* wrap-up Section C step 2: the carrier-commit glob reads… ([#3365](https://github.com/thn-inc/claude-tweaks/issues/3365)) ([e900eda](https://github.com/thn-inc/claude-tweaks/commit/e900eda34bfc684d5dc4006382a7058642bf484b)), closes [#3368](https://github.com/thn-inc/claude-tweaks/issues/3368)
* wrap-up verify false-fails a leave-open (pending-review)… ([#3373](https://github.com/thn-inc/claude-tweaks/issues/3373)) ([1b80994](https://github.com/thn-inc/claude-tweaks/commit/1b80994379f65c84ba79e3f881a9c5f8abc37420))

### Highlights
* No user-visible change.
* Verification, wrap-up planning and review-context building now give correct results when run from a subfolder of your project, instead of silently running everything or seeing nothing.
* Issues built on a local-merge project now close when their branch merges, and wrap-up's verification flags a missing closing keyword instead of skipping the check.
* Pipeline re-verification after a journey-documentation-only change now runs only the tests that read journey files, instead of the whole suite.
* Updated the superpowers compatibility pin to 7.0.0 and added checks that guard the upstream text the build dispatch relies on.
* Multi-spec runs now stop cleanly when record pre-flight fails, and cloud runs without `gh` get real record and overlap data instead of none.
* Wrap-up no longer reports a false BLOCKED when a pipeline run correctly parks its pull request for a human merge.
* Dispatch no longer chains a record to every record its files transitively overlap with; each record builds on its own, waiting only while a record that shares a file with it is mid-build.
* Run-comment readers, /claude-tweaks:demo included, now ignore marker comments from anyone who is not an owner, member, or collaborator on the repository.
* Dispatched pipeline runs now always start in hands-off mode, so they no longer get stuck behind the configuration safeguard in projects that turned off automatic mode.
* Flaky results from baseline verification now count toward the flaky-allowlist escalation threshold.
* Refresh a pull request's spec summary when the build changes a premise, so reviewers never read a description the code no longer matches.
* The PR checklist's `polish` row now follows one rule for every run: it always starts present, and runs that skip polish remove it, instead of documentation promising an omission the tooling never made.
* No user-visible change — this hardens `docs-health`'s internal commit-verification path for the `--budget > 1` parallel-judge case; the `verify-commit` CLI's own output contract is unchanged.
* No user-visible change.
* `/flow` runs under `worktree-always` now create their open-items ledger in the worktree before building, so early findings are never dropped.

## [6.143.0](https://github.com/thn-inc/claude-tweaks/compare/v6.142.0...v6.143.0) (2026-10-17)


### Features

* flow: multi-spec mode has no option to build independent… ([#2677](https://github.com/thn-inc/claude-tweaks/issues/2677)) ([2e10d14](https://github.com/thn-inc/claude-tweaks/commit/2e10d142f8beb823fcfe56690fc46b2e2f5b0f93)), closes [#2733](https://github.com/thn-inc/claude-tweaks/issues/2733) [#2775](https://github.com/thn-inc/claude-tweaks/issues/2775)


### Bug Fixes

* Document one-shot literal resolution of… ([#2702](https://github.com/thn-inc/claude-tweaks/issues/2702)) ([2ac4007](https://github.com/thn-inc/claude-tweaks/commit/2ac40071fd37c3ce29132b23f6d7f314906b2960)), closes [#2727](https://github.com/thn-inc/claude-tweaks/issues/2727) [#2776](https://github.com/thn-inc/claude-tweaks/issues/2776)
* flow preflight: a dispatched first call adopts as case 3… ([#3242](https://github.com/thn-inc/claude-tweaks/issues/3242)) ([3e3e063](https://github.com/thn-inc/claude-tweaks/commit/3e3e063058d04ca85a2728ab0b60e999932da31e))
* materialize.js writes the spec header to a… ([#2601](https://github.com/thn-inc/claude-tweaks/issues/2601)) ([6c416f8](https://github.com/thn-inc/claude-tweaks/commit/6c416f84f9d2019f89ef29ea4d35a3f69f6c627f))
* Multi-spec runs: brief and timing run-comments still… ([#2970](https://github.com/thn-inc/claude-tweaks/issues/2970)) ([c7b94b0](https://github.com/thn-inc/claude-tweaks/commit/c7b94b085fbbde6728c445b66a59d1c888d7bf6e))
* teardown-run and residue.js: post-merge cleanup reports a… ([#3023](https://github.com/thn-inc/claude-tweaks/issues/3023)) ([5c8e2a2](https://github.com/thn-inc/claude-tweaks/commit/5c8e2a2e062601616ed38eddad9524901c4f9184))
* verify.js --baseline ignores paths quoted from nested TAP and absent from the checkout ([#3153](https://github.com/thn-inc/claude-tweaks/issues/3153), [#3156](https://github.com/thn-inc/claude-tweaks/issues/3156)) ([584f71f](https://github.com/thn-inc/claude-tweaks/commit/584f71fb42bb63cd260bb971f4e2a00a2ad24b4e))

### Highlights
* Added an option to build independent records in parallel during a multi-record run.
* Visual review no longer recommends a browser walkthrough when a change only touches non-UI code.
* No user-visible change.
* Told worktree sessions to resolve the plugin root and session id to literal values once, so harness guard refusals stop recurring.
* N/A — documentation correction; no behavior change.
* Post-merge cleanup no longer reports a worktree as removed when its folder is still on disk, and no longer proposes CHANGELOG fixes that already exist upstream.
* Multi-spec pipeline runs keep every spec's Verification Brief and timing on the shared PR instead of the last spec's replacing the earlier ones.
* Baseline test adjudication no longer reports phantom failures from test fixtures that spawn their own test runs.

## [6.142.0](https://github.com/thn-inc/claude-tweaks/compare/v6.141.0...v6.142.0) (2026-10-17)


### Features

* /claude-tweaks:test + /review Step 1.5: pr-first gates… ([#3013](https://github.com/thn-inc/claude-tweaks/issues/3013)) ([c6f4b74](https://github.com/thn-inc/claude-tweaks/commit/c6f4b747c70eb7ec5649d4ecb7b078c6a43440d5))
* build/plan-authoring-checks: enumerate every test caller… ([#3115](https://github.com/thn-inc/claude-tweaks/issues/3115)) ([1149518](https://github.com/thn-inc/claude-tweaks/commit/11495183ecd222764ee65e53c097e6eb1d2b38d0))
* Extend diagram-suggestion hook to /specify shaping mode… ([#2949](https://github.com/thn-inc/claude-tweaks/issues/2949)) ([9c3e7b6](https://github.com/thn-inc/claude-tweaks/commit/9c3e7b60e3449cefcb9191e9f6a6baeec3eec752))
* flow / verification-brief / demo: a finished feature run… ([#2821](https://github.com/thn-inc/claude-tweaks/issues/2821)) ([36d81e8](https://github.com/thn-inc/claude-tweaks/commit/36d81e86939813b72e8b43333a11e6120c2fcbcc))
* Gate bare shell redirection (&gt; / &gt;&gt;) under… ([#3080](https://github.com/thn-inc/claude-tweaks/issues/3080)) ([09e0b08](https://github.com/thn-inc/claude-tweaks/commit/09e0b08f21fee4f49ba3536924a537d7af17b0cf))
* Let verify.js stamp a pass when the only failures are… ([#3129](https://github.com/thn-inc/claude-tweaks/issues/3129)) ([6a95b64](https://github.com/thn-inc/claude-tweaks/commit/6a95b64451b931dfb315bda2fb2f6fce957c669e))
* plan-audit: Check A passes a plan that drops one clause… ([#3099](https://github.com/thn-inc/claude-tweaks/issues/3099)) ([4937b4f](https://github.com/thn-inc/claude-tweaks/commit/4937b4f4cb57630aec945290bda96f5cdda94fb2))
* review/step3-lens-dispatch.md: lens agents are never… ([#3001](https://github.com/thn-inc/claude-tweaks/issues/3001)) ([63a335f](https://github.com/thn-inc/claude-tweaks/commit/63a335faead42cc55874aa7e8c42e07d89a34eba))
* Support java/ruby/dotnet manifest updaters in the… ([#2791](https://github.com/thn-inc/claude-tweaks/issues/2791)) ([62c548b](https://github.com/thn-inc/claude-tweaks/commit/62c548b48b1eaba4748b91ee041bd414b3e2462e))
* test: a dispatched group's second call re-runs the first… ([#3003](https://github.com/thn-inc/claude-tweaks/issues/3003)) ([6c16f44](https://github.com/thn-inc/claude-tweaks/commit/6c16f44b76690dd1b12b5953b53815c0bd229e61)), closes [#3072](https://github.com/thn-inc/claude-tweaks/issues/3072)


### Bug Fixes

* auto-merge-short-circuit.md singleton path has no… ([#2941](https://github.com/thn-inc/claude-tweaks/issues/2941)) ([bf3dbed](https://github.com/thn-inc/claude-tweaks/commit/bf3dbed45f964991f69738d6107d82b61ad21e92))
* backlog refine: two concurrent unattended-posture grant… ([#2719](https://github.com/thn-inc/claude-tweaks/issues/2719)) ([05c6b2c](https://github.com/thn-inc/claude-tweaks/commit/05c6b2c6a7a0ff611c2418056d14a84b09d76aef)), closes [#3267](https://github.com/thn-inc/claude-tweaks/issues/3267)
* blast-radius: isTestPath ignores the stories/ QA… ([#3034](https://github.com/thn-inc/claude-tweaks/issues/3034)) ([0ce589d](https://github.com/thn-inc/claude-tweaks/commit/0ce589db5a5e89308c9fb89d55f34072ca30ff49))
* Bookkeeping-stamps gate blocks the Write of the PR body… ([#2920](https://github.com/thn-inc/claude-tweaks/issues/2920)) ([7b44c41](https://github.com/thn-inc/claude-tweaks/commit/7b44c4113e440e6cf304923a49887e3be72d73ca))
* build / deferral-gate: the quoted surgical-changes rule… ([#3117](https://github.com/thn-inc/claude-tweaks/issues/3117)) ([f19be4c](https://github.com/thn-inc/claude-tweaks/commit/f19be4c19353648fe93495b585303e7e86f7fec1))
* Byte-budget tests count CRLF bytes, so a Windows checkout… ([#3113](https://github.com/thn-inc/claude-tweaks/issues/3113)) ([0c6bc66](https://github.com/thn-inc/claude-tweaks/commit/0c6bc66766ba748a9ac11ef2a6faaff3ad52f145))
* candidates-security-hardening.js requires… ([#2908](https://github.com/thn-inc/claude-tweaks/issues/2908)) ([9c9f5e7](https://github.com/thn-inc/claude-tweaks/commit/9c9f5e722e587eaada7dfbb7549bacb8d1d72e2b)), closes [#2918](https://github.com/thn-inc/claude-tweaks/issues/2918) [#2934](https://github.com/thn-inc/claude-tweaks/issues/2934)
* categoriseReproduction drops a reproduced finding when… ([#2907](https://github.com/thn-inc/claude-tweaks/issues/2907)) ([4abf467](https://github.com/thn-inc/claude-tweaks/commit/4abf46760479ff83533fdfd03fcc7d278ee8edea))
* compose-subject.js: handled `issueType` rejection still… ([#3028](https://github.com/thn-inc/claude-tweaks/issues/3028)) ([33ef347](https://github.com/thn-inc/claude-tweaks/commit/33ef347489b29ac2c6f8a761438246ec129b5d05))
* design-wrapper pre-build: always-load reference list… ([#3019](https://github.com/thn-inc/claude-tweaks/issues/3019)) ([e4c9e15](https://github.com/thn-inc/claude-tweaks/commit/e4c9e1541efa14789a0586d42ad61c45e268d7e4))
* design-wrapper review mode: Step 3.6 cites… ([#2999](https://github.com/thn-inc/claude-tweaks/issues/2999)) ([e96e67d](https://github.com/thn-inc/claude-tweaks/commit/e96e67de0992f5f19e195a5902185c054518b219)), closes [#3000](https://github.com/thn-inc/claude-tweaks/issues/3000)
* Dispatch headless self-report… ([#2868](https://github.com/thn-inc/claude-tweaks/issues/2868)) ([0499aba](https://github.com/thn-inc/claude-tweaks/commit/0499abab8f5f273eefe4313b436025ad661dadbb)), closes [#3031](https://github.com/thn-inc/claude-tweaks/issues/3031)
* Fast-lane pr-first merges never release their claim or… ([#3249](https://github.com/thn-inc/claude-tweaks/issues/3249)) ([90bb3de](https://github.com/thn-inc/claude-tweaks/commit/90bb3decb5d5163e5fc1aa06ba8f15134725f5fb))
* friction-events: an ad-hoc EnterWorktree session's guard… ([#2783](https://github.com/thn-inc/claude-tweaks/issues/2783)) ([534ae13](https://github.com/thn-inc/claude-tweaks/commit/534ae13c432bc975799567b53b120d56d31ff40d))
* friction-events.js can attribute an unrelated session's… ([#2989](https://github.com/thn-inc/claude-tweaks/issues/2989)) ([f826796](https://github.com/thn-inc/claude-tweaks/commit/f826796b9d1ba96a390d652dcaf0bd44ecb4ac0a))
* hooks.js close-run: a bare run-id `--run <basename>` is… ([#3025](https://github.com/thn-inc/claude-tweaks/issues/3025)) ([f6665ee](https://github.com/thn-inc/claude-tweaks/commit/f6665ee7fe534f0699d6b73b1dbad95147023801))
* Missing git tags for CHANGELOG entries v6.129.0-v6.132.0 ([#2882](https://github.com/thn-inc/claude-tweaks/issues/2882)) ([0b78f09](https://github.com/thn-inc/claude-tweaks/commit/0b78f09f3b8eb7319385745408eaed456554d537))
* pr-early-run-lifecycle.md's "start every row unchecked"… ([#2877](https://github.com/thn-inc/claude-tweaks/issues/2877)) ([606910e](https://github.com/thn-inc/claude-tweaks/commit/606910ed4b0ef2f8e14be5eb3de75ff717839ee8))
* pr-state.js: a misordered `resolvePrStateByNumber(number… ([#3029](https://github.com/thn-inc/claude-tweaks/issues/3029)) ([12c2d87](https://github.com/thn-inc/claude-tweaks/commit/12c2d87699351ef01d05c9a413be38e314d1d4d4))
* reconcile/dispatch Preflight: fresh clone with no… ([#3132](https://github.com/thn-inc/claude-tweaks/issues/3132)) ([2088881](https://github.com/thn-inc/claude-tweaks/commit/2088881fd610716f09031ad6e5e807ee059f4fbc))
* Refuse a flaky retry when spec-reporter failures cannot… ([#3066](https://github.com/thn-inc/claude-tweaks/issues/3066)) ([e1644d2](https://github.com/thn-inc/claude-tweaks/commit/e1644d2c7e444aca54daa09ef8a7f919cdafd3cb))
* release-preflight: reports "nothing to release" when… ([#2954](https://github.com/thn-inc/claude-tweaks/issues/2954)) ([d812508](https://github.com/thn-inc/claude-tweaks/commit/d81250829ae2c3db172448be1f3588da29b78222))
* review-coordination categorise-reproduction: one finding… ([#2955](https://github.com/thn-inc/claude-tweaks/issues/2955)) ([0f958fc](https://github.com/thn-inc/claude-tweaks/commit/0f958fc27c9f9aea2ca37378725aafb1bb747753))
* review: reproduction pairs anchor the same coverage gap… ([#3049](https://github.com/thn-inc/claude-tweaks/issues/3049)) ([d2a26ab](https://github.com/thn-inc/claude-tweaks/commit/d2a26abf074af89696746f7a1d79315d06eb9b99))
* Stop browse's argument-hint leaking YAML backslash… ([#2963](https://github.com/thn-inc/claude-tweaks/issues/2963)) ([157b691](https://github.com/thn-inc/claude-tweaks/commit/157b691dc41e165a92fa748b3fe69929409694d6))
* Trim dispatch/SKILL.md under the context-cost ceiling — main tip red ([#3231](https://github.com/thn-inc/claude-tweaks/issues/3231)) ([e63524e](https://github.com/thn-inc/claude-tweaks/commit/e63524e859a483e7720d0c3204ca760ef0b5e9d9))
* verify.js --baseline leaves its scratch worktree behind… ([#3064](https://github.com/thn-inc/claude-tweaks/issues/3064)) ([3e103ac](https://github.com/thn-inc/claude-tweaks/commit/3e103acd7eb50a384c4acffeb887b66bd6d25a36))
* verify.js has no per-check or per-run timeout — a hung… ([#3063](https://github.com/thn-inc/claude-tweaks/issues/3063)) ([8bc3263](https://github.com/thn-inc/claude-tweaks/commit/8bc3263039b8f50c426047a89ba579fc1b95e040))
* visual-decide stop exits 0 without writing server-stopped marker ([#3130](https://github.com/thn-inc/claude-tweaks/issues/3130)) ([c223eca](https://github.com/thn-inc/claude-tweaks/commit/c223eca065754f2327c7014fa3ba33fa97be6ece))

### Highlights
* Fix fast-lane auto-merged runs leaving their claim, labels and run directory behind after the PR merges.
* Added an early safeguard that stops dispatch's automated first build from committing code before it has written its required run configuration, catching a skipped setup step before any work lands instead of after a full build cycle.
* No user-visible change.
* A dispatched record's second pipeline call no longer re-runs QA stories that already passed on the same commit.
* Wrap-up loads less instruction text on a typical run.
* `/specify` now suggests a diagram when shaping a single record, not only when decomposing a design doc.
* Fixed stray backslashes in the browse command's argument summary in the help reference card.
* No user-visible change -- documentation accuracy only.
* No user-visible change: this repo's own unattended agent configuration now blocks package publishing and reads of credential files.
* No user-visible change — this hardens the Friction reflect lens's own input data against misattributed events from an unrelated piece of work.
* The residue sweep no longer reports already-published release tags as missing when the local checkout hasn't fetched them.
* The single-record auto-merge fast lane now refuses to merge unless its content-judgment check is confirmed to have run and passed.
* Review reproduction pairing no longer drops a finding both agents reported when one agent also reported a second issue on the same line.
* Finished feature runs now end with a "Try it" walkthrough that says where to go, what to do and what to expect, even for low-risk changes.
* Flagged when two concurrent backlog refine runs grant auto-merge differently on the same record.
* Fixed a module load-order hazard in the security-hardening code-health check.
* Hardened the PR-checklist composer so a two-call dispatch split always starts every phase row, closing a drift this record's own run hit.
* Fixed friction logging so guard refusals in a manually entered worktree are recorded.
* Silenced a misleading error printed during merge-subject composition, added optional commit-scope support, and stopped counting human-confirmed close-out merges as auto-merges.
* `verify/args.js`'s argument parsing restructured for clarity; no CLI-facing behavior change.
* Review's reproduction pairs now confirm a finding both agents reported a few lines apart within the same statement, instead of leaving it unconfirmed.
* No user-visible change: clarified where design-wrapper's review mode finds its seed-capture procedure.
* Count QA story YAML files as test surface, so story-only changes get the lighter fast-lane ceremony and an accurate merge-check blast radius.
* No user-facing change. This produces an internal recommendation on self-evolving skill and harness patterns.
* No user-facing change. This produces an internal go/no-go on listing claude-tweaks on Anthropic's plugin portal.
* No user-facing change. This produces an internal recommendation on continuous security scanning.
* No user-facing change unless the recommendation is positive. In that case, claude-tweaks ships its first Claude Code mod, for the capability the recommendation names.
* No user-facing change. This records a decision on whether claude-tweaks adopts Claude Code's organization-level tool approval ceiling.
* Make review's test-quality agents anchor coverage findings at the code under test, so two agents finding the same gap now confirm each other.
* Fixed: reconcile no longer skips every check as "no-remote" in a checkout with a working origin but no local origin/HEAD (a fresh cloud or Routine clone, or a git init + remote add repo) — it repairs origin/HEAD once with a bounded git remote set-head, remembers a failed repair for the cache TTL, and reports it with git's own message.
* Made the pull-request state lookup report a misused call as invalid arguments instead of a misleading network failure, and documented how dispatch close-out must call it.
* Design pre-build loads Impeccable's current craft guidance again, instead of reporting missing reference files and building the brief without it.
* Add a plan-audit check that warns before a build starts when the plan leaves a clause of an acceptance criterion uncovered.
* Verification runs can now time out a hung test file instead of hanging forever.
* Interrupting a baseline verification run now cleans up its scratch worktree, and leftovers are reported on the next run.
* Code review's parallel reviewers are now told never to run your test suites or start servers, and the review reports any server they leave running.
* Under PR-first runs, the test and review gates now fail when the run's own pull request already has a failing CI check, instead of passing on local results alone.
* Fixed closing a pipeline run by its short run id, and made a failed close report a non-zero exit code.
* The release preflight no longer reports "nothing to release" when feature commits arrive through GitHub merge commits under release-please.
* Switched dispatch's first build/test call to Claude's more capable model profile, reducing how often it skips the pipeline's required safety checks.
* The worktree-reap long-path fallback now refuses to force-delete when a registered worktree's path cannot be resolved, instead of treating it as already removed.
* Verification baseline checks now run faster on large failure sets by batching their per-file git probes.
* Baseline-adjudicated verification no longer fails a build on a one-off flaky extra failure in a file that already fails at base.
* No user-visible change: internal verification-runner behavior for environments with known,
* No user-visible change — internal test/CLI reliability fix for the visual-decide stop command in containers without a reaping init.
* Add a plan-authoring check so a build plan that gives an existing function a new dependency also lists every test that calls it, before any task runs.
* Clarify that a pre-existing defect in a file the build touches goes through the deferral gate's fix-now test, so "pre-existing" alone no longer defers it.
* No user-visible change — adds a cross-platform regression test for Windows drive-root glob handling.
* Local-merge releases now support java/ruby/dotnet manifest bumps directly, instead of requiring the `simple` + `extra-files` config workaround.
* Scheduled dispatch runs no longer stop in cloud sandboxes that block GitHub's GraphQL API; they switch to the GitHub MCP tools instead.
* Flaky-test retries are now refused when a failure cannot be attributed to a specific test file.
* Fixed the pre-PR bookkeeping guard blocking writes to gitignored scratch files, which could stop an agent from writing the draft PR body.
* No user-visible change.
* No user-visible change — adds a Linux-runnable test pinning the Windows forward-slash temp path output.
* The worktree-always gate now also catches file writes made by plain shell redirection (`> file`, `>> file`) from the main checkout.
* No user-visible change — agent harness reliability fix.
* No user-visible change — agent harness reliability fix.

## [6.141.0](https://github.com/thn-inc/claude-tweaks/compare/v6.140.1...v6.141.0) (2026-10-16)


### Features

* Add an event-driven unblock path for watch-item records… ([#3128](https://github.com/thn-inc/claude-tweaks/issues/3128)) ([bd90875](https://github.com/thn-inc/claude-tweaks/commit/bd908756c54cd5b001b70146dcfc4ed7178665e0))
* review: lens 3f confirms a "these test cases are… ([#3124](https://github.com/thn-inc/claude-tweaks/issues/3124)) ([7715f24](https://github.com/thn-inc/claude-tweaks/commit/7715f2482f63cfd5f192fe6db5466e2354873db5))
* simplify criteria: no rule against replacing a test's… ([#3134](https://github.com/thn-inc/claude-tweaks/issues/3134)) ([737bcc3](https://github.com/thn-inc/claude-tweaks/commit/737bcc3ca317cd8b51bd01aef0f245bf1aff675f))
* Singleton /flow runs have no deferred-closure mechanism… ([#3136](https://github.com/thn-inc/claude-tweaks/issues/3136)) ([0af440d](https://github.com/thn-inc/claude-tweaks/commit/0af440d7642a1ba30c9c0af43c24560b90d03b04))


### Bug Fixes

* archive-run silently overwrites an already-archived run… ([#3198](https://github.com/thn-inc/claude-tweaks/issues/3198)) ([a17f374](https://github.com/thn-inc/claude-tweaks/commit/a17f374f4547f3dcc8cf28329349038844e4de5b))
* bin/verify.js baseline adjudication mangles failing-file… ([#3155](https://github.com/thn-inc/claude-tweaks/issues/3155)) ([63e489d](https://github.com/thn-inc/claude-tweaks/commit/63e489df4af3c690a7f80df03b50e0e69f4642ba)), closes [#3167](https://github.com/thn-inc/claude-tweaks/issues/3167) [#3168](https://github.com/thn-inc/claude-tweaks/issues/3168)
* claim-targets.js: an `alreadyOwned` (self-owned) claim… ([#3032](https://github.com/thn-inc/claude-tweaks/issues/3032)) ([abd9baf](https://github.com/thn-inc/claude-tweaks/commit/abd9baf35234bbe264a8bab86fd205026cbb9b82)), closes [#3051](https://github.com/thn-inc/claude-tweaks/issues/3051) [#3065](https://github.com/thn-inc/claude-tweaks/issues/3065)
* Claims-registry listing reads at most 1000 entries, so… ([#3098](https://github.com/thn-inc/claude-tweaks/issues/3098)) ([4b0151e](https://github.com/thn-inc/claude-tweaks/commit/4b0151e651ffd46b196ec4e3a49833299aa7fdc6))
* dev-url-detection: honour a declared stories/servers.yml… ([#3082](https://github.com/thn-inc/claude-tweaks/issues/3082)) ([252fb52](https://github.com/thn-inc/claude-tweaks/commit/252fb527a82d440ed55c5a78b7c7f17c499d3034)), closes [#3083](https://github.com/thn-inc/claude-tweaks/issues/3083)
* Dispatch headless self-report: flow-step-2.8-claim-contest ([#3131](https://github.com/thn-inc/claude-tweaks/issues/3131)) ([8a4ed0d](https://github.com/thn-inc/claude-tweaks/commit/8a4ed0dfcc59a858c8e34ce240cb64d81d5bb84e))
* dispatch/flow MCP-transport claim-bootstrap wipes an… ([#2789](https://github.com/thn-inc/claude-tweaks/issues/2789)) ([d5a08a9](https://github.com/thn-inc/claude-tweaks/commit/d5a08a9b0376aa4688f32ad909e5fc58de139c10))
* Exit-code conformance allowlist check reads hooks.js's… ([#3095](https://github.com/thn-inc/claude-tweaks/issues/3095)) ([ab2300f](https://github.com/thn-inc/claude-tweaks/commit/ab2300fe6a6adf86d2588d066d850028aff19ee8))
* hook event logging: complexity refusals never append… ([#2553](https://github.com/thn-inc/claude-tweaks/issues/2553)) ([6e88883](https://github.com/thn-inc/claude-tweaks/commit/6e888832058499c55583e380ed9dfe3e02d3151b))
* Make appendExclusion fail loud instead of clobbering an… ([#3110](https://github.com/thn-inc/claude-tweaks/issues/3110)) ([b59e7e2](https://github.com/thn-inc/claude-tweaks/commit/b59e7e2ed07c39b543f6494511506e77da318024))
* Restore the dispatch Shipped-candidate exclusion report… ([#3085](https://github.com/thn-inc/claude-tweaks/issues/3085)) ([7a272a7](https://github.com/thn-inc/claude-tweaks/commit/7a272a70c2f50e0e79cbda9801698846e5eaa3b0))
* simplify dispatch: caller can observe a still-in-flight… ([#2634](https://github.com/thn-inc/claude-tweaks/issues/2634)) ([dfa75b1](https://github.com/thn-inc/claude-tweaks/commit/dfa75b1ad384f9b13e5e4d60f5471a64c6e5d9b6))
* Specify headless self-report… ([#3141](https://github.com/thn-inc/claude-tweaks/issues/3141)) ([d78172d](https://github.com/thn-inc/claude-tweaks/commit/d78172d80eb1c766f63b83f0bdddc55cdc08347b))
* Visual review and review still instruct agents to run… ([#3119](https://github.com/thn-inc/claude-tweaks/issues/3119)) ([d763d1d](https://github.com/thn-inc/claude-tweaks/commit/d763d1dadad5069986545cbe075eb0195ab4e7c3))
* Worktree Bash guard refuses a plain `powershell -File… ([#3061](https://github.com/thn-inc/claude-tweaks/issues/3061)) ([2dbe662](https://github.com/thn-inc/claude-tweaks/commit/2dbe662db42a3de4aadda19de7d27c5c8939cfe7))
* Worktree teardown after a squash merge: the ancestry… ([#3088](https://github.com/thn-inc/claude-tweaks/issues/3088)) ([a2f9641](https://github.com/thn-inc/claude-tweaks/commit/a2f96415f75a1efc86cf9d99d9d8d2b20f558312))
* wrap-up-engine verify: run-dir-archived… ([#2552](https://github.com/thn-inc/claude-tweaks/issues/2552)) ([2acba9f](https://github.com/thn-inc/claude-tweaks/commit/2acba9f6b63bf851196422ec36e990ea2686dd9b))

### Highlights
* /claude-tweaks:wrap-up no longer deletes a plan that code or a decision record still cites when plan pruning is enabled.
* Fix a resumed dispatch claim never getting its `bot:in-progress` label, which let the drain re-select an already-dispatched record and parked its PR.
* A pipeline run decision log can no longer be silently overwritten when two cleanup paths archive the same run.
* Finishing a squash-merged pipeline run now proves the worktree is safe to remove on the first check and deletes the remote branch automatically, instead of failing the merge check and leaving the branch behind.
* Fix QA and visual-review auto-start ignoring the `start_command` declared in `stories/servers.yml`: a declared command is now used and never overwritten.
* No user-visible change — documentation accuracy fix.
* No user-visible change — agent harness reliability fix.
* No user-visible change.
* No user-visible change.
* No user-visible change: documents and mitigates a latent correctness gap in the `gh`-absent MCP
* Dispatch skips records that are not spec-shaped before checking GitHub for them, so those records no longer cost API calls or produce stray close proposals.
* Make cloud-transport claims and marker comments verify what actually landed, so dispatch stops re-selecting held records and marker lookups stop missing escaped comments.
* Stop `/specify` from refusing to shape a record just because a stalled, unrelated record touches the same files.
* Visual review's instructions now match the playwright-cli browser backend instead of the retired agent-browser.
* Stop `/simplify` from rewriting a test's expected value to read the production constant it checks, which made the test unable to fail.
* No user-visible change: internal mechanism for closing out watch-item backlog records more
* Fix `--baseline` verification misclassifying failing test files as new regressions when the checkout path contains a space.
* Dispatch no longer silently drops earlier exclusion entries when its exclusion list is corrupted mid-pull.
* Stop `/review` from auto-deleting test cases on a "these tests are vacuous" finding that no agent actually ran.
* No user-visible change.
* The worktree guard now allows plain PowerShell script-file invocations while still refusing inline commands.
* Claim sweeps and reconcile now see every claim in the registry, not just the first 1000.
* No user-visible change: closes a gap where a singleton watch-item run's PR could auto-close its
* No user-visible change — documentation accuracy fix.
* No user-visible change: verified that spec red-team reviews batch correctly across several sub-issues.
* Fixed several gaps and duplicates in hook event logging.
* Fixed wrap-up verification failing on archived runs and ledger checks for reasons outside the run.
* Clarified that /simplify's out-of-scope revert check waits for the simplifier agent to finish, so late edits can no longer slip past it.
* No user-visible change — agent harness reliability fix.
* Design evaluation: whether the plugin's hand-rolled GIF/PNG/LZW codec should be replaced by an established library.
* Fixes a bug where the dispatch/flow pipeline's GitHub MCP transport (used when `gh` CLI is absent, e.g. in cloud Routine sandboxes) could silently delete an issue's non-workflow labels (risk/size/priority/ceremony/type categorization) when adding a bot-status label.

## [6.140.1](https://github.com/thn-inc/claude-tweaks/compare/v6.140.0...v6.140.1) (2026-10-11)


### Bug Fixes

* PR-early body composer writes nothing on Windows and… ([#3120](https://github.com/thn-inc/claude-tweaks/issues/3120)) ([be11935](https://github.com/thn-inc/claude-tweaks/commit/be11935c91414ce9faf9104a2688ac17aa2da4b3))

### Highlights
* Fixed pull-request-first runs on Windows stopping before their draft PR opened, and stopped spec text from passing through the shell when the PR body is written.

## [6.140.0](https://github.com/thn-inc/claude-tweaks/compare/v6.139.2...v6.140.0) (2026-10-11)


### Features

* Fix stale agent-browser claims; warn on CLAUDE.md + AGENTS.md… ([#2717](https://github.com/thn-inc/claude-tweaks/issues/2717), [#2794](https://github.com/thn-inc/claude-tweaks/issues/2794), [#2798](https://github.com/thn-inc/claude-tweaks/issues/2798)) ([0e042d4](https://github.com/thn-inc/claude-tweaks/commit/0e042d440b25f28ff5879a7938bcc7df580a7ae7))
* Flag polling, duplicate-version, and perf anti-patterns… ([#2669](https://github.com/thn-inc/claude-tweaks/issues/2669), [#2692](https://github.com/thn-inc/claude-tweaks/issues/2692)) ([c79eba4](https://github.com/thn-inc/claude-tweaks/commit/c79eba4fa72f77a3a7625112d31487e159f1ea35))
* specify: return channel for staged red-team findings… ([#2699](https://github.com/thn-inc/claude-tweaks/issues/2699), [#2700](https://github.com/thn-inc/claude-tweaks/issues/2700), [#2703](https://github.com/thn-inc/claude-tweaks/issues/2703)) ([64a2984](https://github.com/thn-inc/claude-tweaks/commit/64a29842d2bb8bf842043ab6562edc30a163edcf))


### Bug Fixes

* bin/wrap-up-engine.js: render fails silently when the… ([#2688](https://github.com/thn-inc/claude-tweaks/issues/2688)) ([79bc95c](https://github.com/thn-inc/claude-tweaks/commit/79bc95c706945d834ceb2910eaa89c8a16c2208d))
* PR-early lifecycle can open a run's PR without its… ([#2997](https://github.com/thn-inc/claude-tweaks/issues/2997)) ([50de5f4](https://github.com/thn-inc/claude-tweaks/commit/50de5f4b0d34ba9f026665281701b981d80e214d))
* Repoint the citations [#3097](https://github.com/thn-inc/claude-tweaks/issues/3097) left dangling and make /tidy… ([#3101](https://github.com/thn-inc/claude-tweaks/issues/3101)) ([4a7502c](https://github.com/thn-inc/claude-tweaks/commit/4a7502c37969912fcfb8b709d8ed65bec33f37a6)), closes [#3102](https://github.com/thn-inc/claude-tweaks/issues/3102) [#3103](https://github.com/thn-inc/claude-tweaks/issues/3103) [#3104](https://github.com/thn-inc/claude-tweaks/issues/3104)
* writeStagedItem allocate:true race test intermittently… ([#3105](https://github.com/thn-inc/claude-tweaks/issues/3105)) ([0925f45](https://github.com/thn-inc/claude-tweaks/commit/0925f458b66a29b520646a9f1c873e67a9c1e147))

### Highlights
* Setup and docs now name the playwright-cli browser backend, and harness-health warns when a project has both CLAUDE.md and AGENTS.md, since Claude Code loads only CLAUDE.md by default.
* /flow now states that its build step must be a real /claude-tweaks:build call, which opens the run's draft PR before any edit.
* Spec decomposition can now hand unresolved red-team findings back to its caller, loads less before deciding whether to delegate, and no longer forces a gradual-replacement shape on low-risk infrastructure changes.
* Code review now flags polling loops where realtime updates are available, leftover "v2"-style duplicate code, oversized or legacy-format images, and unused loaded resources, and recommends measuring page speed before optimizing.
* No user-visible change.
* /claude-tweaks:tidy no longer deletes a plan that code or a decision record still cites.
* Made the wrap-up engine fail with a clear message when its console is rendered before any results were recorded.
* No user-visible change: evaluated the Taste and Web Design Guidelines skills for design reviews.
* Pipeline PRs now always carry the run marker, phase checklist and `Fixes` lines, and a PR opened without them is repaired before merge, so merging it closes its records.
* No user-visible change.
* No user-visible change.

## [6.139.2](https://github.com/thn-inc/claude-tweaks/compare/v6.139.1...v6.139.2) (2026-10-10)


### Bug Fixes

* Adopted-branch collision check fails open when… ([#3091](https://github.com/thn-inc/claude-tweaks/issues/3091)) ([7dd0242](https://github.com/thn-inc/claude-tweaks/commit/7dd0242b548ecaa665bbad258eeca63dae7c85a1))
* Dispatch #N and #N,#M forms misreport a not-spec-shaped… ([#3084](https://github.com/thn-inc/claude-tweaks/issues/3084)) ([ec55811](https://github.com/thn-inc/claude-tweaks/commit/ec55811e3b6e8c0f8f80ea1775c66f31f619fcf2))

### Highlights
* The build-time check that stops a push onto someone else's same-name branch now actually runs, instead of silently passing when the plugin path is left to the shell.
* Naming a record that is not spec-shaped in `/claude-tweaks:dispatch #N` now says so and tells you how to fix it, instead of wrongly claiming it already has an open PR.

## [6.139.1](https://github.com/thn-inc/claude-tweaks/compare/v6.139.0...v6.139.1) (2026-10-10)


### Bug Fixes

* Dispatch headless self-report: flow-step-2.8-claim-contest ([#2746](https://github.com/thn-inc/claude-tweaks/issues/2746)) ([48c6304](https://github.com/thn-inc/claude-tweaks/commit/48c63045a4d00f4e2bf8d6c4846546808ded9d08)), closes [#2802](https://github.com/thn-inc/claude-tweaks/issues/2802) [#2844](https://github.com/thn-inc/claude-tweaks/issues/2844)
* hooks/hooks.json: if-gated Bash entries fan out to all 28… ([#3074](https://github.com/thn-inc/claude-tweaks/issues/3074)) ([666d97a](https://github.com/thn-inc/claude-tweaks/commit/666d97af57cbb48a102dfe3a8aad1210c37ce5e8))

### Highlights
* No user-visible change: closed out a resolved claim contest reported by a headless dispatch.
* Bash commands that use shell variables or loops no longer launch the claude-tweaks hook dozens of times. Each Bash call now launches it at most once per hook event, which cuts process churn and command latency on busy machines.

## [6.139.0](https://github.com/thn-inc/claude-tweaks/compare/v6.138.0...v6.139.0) (2026-10-09)


### Features

* Exclude non-spec-shaped candidates from the dispatch queue pull before claiming ([#3073](https://github.com/thn-inc/claude-tweaks/issues/3073)) ([d775014](https://github.com/thn-inc/claude-tweaks/commit/d77501487103497100eca38c80f6ca8d69ad096b)), closes [#2829](https://github.com/thn-inc/claude-tweaks/issues/2829)


### Bug Fixes

* Normalize the plugin root in the not-spec-shaped fixture test on Windows ([#3076](https://github.com/thn-inc/claude-tweaks/issues/3076)) ([cef435b](https://github.com/thn-inc/claude-tweaks/commit/cef435b77d974cd1e9d5995bcbd15c23897d7d48)), closes [#2829](https://github.com/thn-inc/claude-tweaks/issues/2829)

## [6.138.0](https://github.com/thn-inc/claude-tweaks/compare/v6.137.0...v6.138.0) (2026-10-09)


### Features

* Make flow verification workable on a dev checkout with a… ([#3043](https://github.com/thn-inc/claude-tweaks/issues/3043)) ([968dd5b](https://github.com/thn-inc/claude-tweaks/commit/968dd5be75acf6f1e7016ab19881e043df3b9e2c))


### Bug Fixes

* Close the Windows-only gaps left by the v6.137.0 release… ([#3040](https://github.com/thn-inc/claude-tweaks/issues/3040)) ([2c2a8c2](https://github.com/thn-inc/claude-tweaks/commit/2c2a8c2c3a92ea5e7c852832abefde85c1f02481))

### Highlights
* Pipelines on a development machine with known environment-specific test failures can now verify against the base branch instead of re-running the full suite at every phase.
* On Windows, Impeccable engine failures now report the real cause, and release verification checks the marketplace-mirror hook.

## [6.137.0](https://github.com/thn-inc/claude-tweaks/compare/v6.136.0...v6.137.0) (2026-10-08)


### Features

* Add the impeccable-engine module and CLI: resolve, run… ([#2979](https://github.com/thn-inc/claude-tweaks/issues/2979)) ([fecef3f](https://github.com/thn-inc/claude-tweaks/commit/fecef3f1a0ebbfe5360e2c96012ff9aa40c66b6c))
* Move design-wrapper Layer 0 and availability onto the… ([#2980](https://github.com/thn-inc/claude-tweaks/issues/2980)) ([be0fe58](https://github.com/thn-inc/claude-tweaks/commit/be0fe58f949de84f752e9bc1d6d86d45f807a614)), closes [#2981](https://github.com/thn-inc/claude-tweaks/issues/2981)
* Re-pin Impeccable to the engine, re-record fixtures… ([#2985](https://github.com/thn-inc/claude-tweaks/issues/2985)) ([7ba57cd](https://github.com/thn-inc/claude-tweaks/commit/7ba57cda86aa932e7ba84cbed1e586b65b59ff9c))
* Read the direction contract from Impeccable's surface… ([#2983](https://github.com/thn-inc/claude-tweaks/issues/2983)) ([57efb9e](https://github.com/thn-inc/claude-tweaks/commit/57efb9e3d215d396d1a7f199bdb33fd4c8385c5e)), closes [#2984](https://github.com/thn-inc/claude-tweaks/issues/2984)
* Run design-wrapper explore mode's concept-seed through… ([#2982](https://github.com/thn-inc/claude-tweaks/issues/2982)) ([0e1842f](https://github.com/thn-inc/claude-tweaks/commit/0e1842f1b352d145019d681843a98067d4dc5f0b))


### Bug Fixes

* Hide the console window on every plugin/bin spawn ([#3038](https://github.com/thn-inc/claude-tweaks/issues/3038)) ([bb0789a](https://github.com/thn-inc/claude-tweaks/commit/bb0789acb243eae261e687ee87429fe480424913))
* Run the Impeccable launcher through cmd.exe on Windows ([#3039](https://github.com/thn-inc/claude-tweaks/issues/3039)) ([23d7611](https://github.com/thn-inc/claude-tweaks/commit/23d7611de073a19b34190c934e9b5111a5cf6311))

### Highlights
* Updated the design-wrapper's Impeccable contract checks to the engine-based Impeccable 4.2.2+, so tests no longer fail depending on which old Impeccable versions are cached on a machine.
* Restored design-wrapper's explore mode for Impeccable 4.2.2 and later, and documented that dealing design directions contacts Impeccable's catalog service.
* Restored design review's reading of Impeccable's direction contract for Impeccable 4.2.2 and later, which records it in the surface brief instead of the built page.
* Restored design-wrapper's project-context signals for Impeccable 4.2.2 and later, and made a missing or outdated Impeccable engine report why and how to fix it instead of failing silently.
* Documentation health checks no longer propose a replacement commit citation without first
* Added an internal helper that finds and runs the Impeccable design engine without ever downloading it, as the base for restoring design checks on Impeccable 4.2.2 and later.

## [6.136.0](https://github.com/thn-inc/claude-tweaks/compare/v6.135.0...v6.136.0) (2026-10-04)


### Features

* Upstream defect report — `verify.js --changed-files`… ([#2744](https://github.com/thn-inc/claude-tweaks/issues/2744)) ([0153343](https://github.com/thn-inc/claude-tweaks/commit/015334398bb16cd4ab629d2047f51b4c41ad1ace)), closes [#2779](https://github.com/thn-inc/claude-tweaks/issues/2779)


### Bug Fixes

* Document the multi-spec rule for the PR verdict… ([#2860](https://github.com/thn-inc/claude-tweaks/issues/2860)) ([f8179fa](https://github.com/thn-inc/claude-tweaks/commit/f8179fa13a3cd2dc89dce9445b70b515f1c96bfc))
* Dream scan stages transcript command text without path… ([#2968](https://github.com/thn-inc/claude-tweaks/issues/2968)) ([0c9205f](https://github.com/thn-inc/claude-tweaks/commit/0c9205fce20a23641131475014a6511b6b9d5b48))
* flow-preflight misclassifies a claim-log-only… ([#2861](https://github.com/thn-inc/claude-tweaks/issues/2861)) ([a5f50c1](https://github.com/thn-inc/claude-tweaks/commit/a5f50c117d304a370fefd5d7af38b798f9f07de2))
* Upstream defect report — `hooks.js teardown-run --merged`… ([#2747](https://github.com/thn-inc/claude-tweaks/issues/2747)) ([cc3426a](https://github.com/thn-inc/claude-tweaks/commit/cc3426a571ff8392e851a59aa0218b1fd8aa3a7b))

### Highlights
* Dream-pass proposals redact absolute paths in the quoted command, not just the error text.
* Fixed run teardown on GitHub Enterprise remotes and made it remove the worktree before deleting the branch.
* Added a sanctioned way to record verification expectations from a worktree-isolated wrap-up.
* No user-visible change: reorganized the /specify skill files so shaping-mode checks have room to grow.
* Made the list of places a skill's argument hint must match canonical and checked automatically.
* Fixed changed-file detection returning nothing when the verification stamp is at the latest commit.
* No user-visible change: compared the Hallmark design skill against Impeccable for design reviews.
* No user-visible change — internal consolidation of how multi-spec pipeline runs locate their shared worktree and PR.
* Multi-spec pipeline runs keep every spec's review verdict on the shared PR instead of the last one overwriting the rest.
* Freshly started /flow runs are no longer mistaken for resumed ones after claiming their records.
* No user-visible change — documentation accuracy fix.

## [6.135.0](https://github.com/thn-inc/claude-tweaks/compare/v6.134.1...v6.135.0) (2026-10-04)


### Features

* Add a cross-session self-healing pass (a /dream-style… ([#2691](https://github.com/thn-inc/claude-tweaks/issues/2691)) ([1b7acee](https://github.com/thn-inc/claude-tweaks/commit/1b7acee21e962296b5d273f7d0a2ee895dcca22a))


### Bug Fixes

* acceptance-gap backstop counts NOT_PLANNED and DUPLICATE… ([#2854](https://github.com/thn-inc/claude-tweaks/issues/2854)) ([abf42ed](https://github.com/thn-inc/claude-tweaks/commit/abf42edeac667ab1d626978591c89313cda5163b))
* console/resolve.js SECTION_MAP: the curation engine's own… ([#2773](https://github.com/thn-inc/claude-tweaks/issues/2773)) ([0b31553](https://github.com/thn-inc/claude-tweaks/commit/0b315536e562f9b872e3c2c1d21c46fbd2e4c10f))
* github-pr-scan item 10's bulk PR fetch exceeds GitHub's… ([#2853](https://github.com/thn-inc/claude-tweaks/issues/2853)) ([1ae6e63](https://github.com/thn-inc/claude-tweaks/commit/1ae6e631c6d4ed09114ddfee3d7b35af510018f6))

### Highlights
* Added a cross-session pass that proposes fixes for failures that keep repeating across sessions.
* No user-visible change: compared Claude Code's native design skill with Impeccable for design work.
* Added a checklist for re-auditing verification instructions after a Claude model upgrade.
* Added a plain-text assertion mode to upstream-drift fixtures, so a command that fails with plain-text output can be checked like one that emits JSON.
* Tidy stops flagging records closed as not-planned or duplicate as missing an acceptance decision.
* Fixed unattended Review Consoles silently skipping staged CLAUDE.md and decision-record proposals.
* Added richer diagrams to implementation plans as they are written.
* No user-visible change: scoped whether claude-tweaks needs an image and creative-workflow plugin.
* No user-visible change: added an end-to-end test for how a flow run hands off its run directory.
* Tidy's unsettled-run check completes on repositories with more than 50 pull requests instead of failing its PR fetch.

## [6.134.1](https://github.com/thn-inc/claude-tweaks/compare/v6.134.0...v6.134.1) (2026-10-03)


### Bug Fixes

* capture: work-types: native branch uses… ([#2932](https://github.com/thn-inc/claude-tweaks/issues/2932)) ([2de5713](https://github.com/thn-inc/claude-tweaks/commit/2de571361c190585b50dea655f6dd8e398a81a65))

### Highlights
* Fixed `/capture`'s native issue-type filing being refused inside worktree sessions and silently passing failures.

## [6.134.0](https://github.com/thn-inc/claude-tweaks/compare/v6.133.0...v6.134.0) (2026-10-03)


### Features

* Add a harness cost-efficiency lens to claude-tweaks ([#2741](https://github.com/thn-inc/claude-tweaks/issues/2741)) ([127332c](https://github.com/thn-inc/claude-tweaks/commit/127332cfffee717aa2b2fa94356613c718ba815c))
* Add App Store rejection checklist for vibecoded apps ([#2628](https://github.com/thn-inc/claude-tweaks/issues/2628)) ([5916b0e](https://github.com/thn-inc/claude-tweaks/commit/5916b0eac2fe93b6eb71f9bfa7180c35721fe545))
* Add JWT algorithm-confusion checks to the security… ([#2657](https://github.com/thn-inc/claude-tweaks/issues/2657)) ([efdb9a0](https://github.com/thn-inc/claude-tweaks/commit/efdb9a0bef3aac8b831b7abffb040a85119dbc18)), closes [#2663](https://github.com/thn-inc/claude-tweaks/issues/2663) [#2666](https://github.com/thn-inc/claude-tweaks/issues/2666)
* build: records whose Deliverables are wholly operational… ([#2554](https://github.com/thn-inc/claude-tweaks/issues/2554)) ([1b1d0d5](https://github.com/thn-inc/claude-tweaks/commit/1b1d0d5320461dfb04a3571c9e4a3d235dac15b9)), closes [#2745](https://github.com/thn-inc/claude-tweaks/issues/2745)
* dispatch task-prompt's foreground-execution warning… ([#2533](https://github.com/thn-inc/claude-tweaks/issues/2533)) ([099f66a](https://github.com/thn-inc/claude-tweaks/commit/099f66a10300084910f0c1930858a924be5e89a0)), closes [#2668](https://github.com/thn-inc/claude-tweaks/issues/2668) [#2750](https://github.com/thn-inc/claude-tweaks/issues/2750) [#2751](https://github.com/thn-inc/claude-tweaks/issues/2751) [#2777](https://github.com/thn-inc/claude-tweaks/issues/2777) [#2784](https://github.com/thn-inc/claude-tweaks/issues/2784) [#2797](https://github.com/thn-inc/claude-tweaks/issues/2797) [#2801](https://github.com/thn-inc/claude-tweaks/issues/2801) [#2837](https://github.com/thn-inc/claude-tweaks/issues/2837)
* friction logging: gate denials incurred in the main… ([#2543](https://github.com/thn-inc/claude-tweaks/issues/2543)) ([cdf1d72](https://github.com/thn-inc/claude-tweaks/commit/cdf1d7227e350c7a87423d71e29955aaf900498b)), closes [#2544](https://github.com/thn-inc/claude-tweaks/issues/2544) [#2546](https://github.com/thn-inc/claude-tweaks/issues/2546) [#2547](https://github.com/thn-inc/claude-tweaks/issues/2547) [#2550](https://github.com/thn-inc/claude-tweaks/issues/2550) [#2667](https://github.com/thn-inc/claude-tweaks/issues/2667) [#2714](https://github.com/thn-inc/claude-tweaks/issues/2714) [#2724](https://github.com/thn-inc/claude-tweaks/issues/2724) [#2740](https://github.com/thn-inc/claude-tweaks/issues/2740)
* Release notes: pr-first post-publish step ([#2582](https://github.com/thn-inc/claude-tweaks/issues/2582)) ([8aae4a7](https://github.com/thn-inc/claude-tweaks/commit/8aae4a7d5cb78a5d919d95f67459bea7e5dfa7d5))


### Bug Fixes

* capture: `work-types: native` branch runs `gh issue… ([#2725](https://github.com/thn-inc/claude-tweaks/issues/2725)) ([0734897](https://github.com/thn-inc/claude-tweaks/commit/07348978faff4dee11580bc4a20879a280fb2899)), closes [#2726](https://github.com/thn-inc/claude-tweaks/issues/2726)
* feedback session-evaluation: the self-assessment… ([#2730](https://github.com/thn-inc/claude-tweaks/issues/2730)) ([6a5c7f2](https://github.com/thn-inc/claude-tweaks/commit/6a5c7f270fbcdf42a5b52fca7f75f4fa85de5240))
* Investigate: record [#2329](https://github.com/thn-inc/claude-tweaks/issues/2329) built with no landed… ([#2401](https://github.com/thn-inc/claude-tweaks/issues/2401)) ([c920b26](https://github.com/thn-inc/claude-tweaks/commit/c920b26c6088d71a4e5732f867861270dc38ef32))
* log-decision.js: --section "/reflect" is… ([#2549](https://github.com/thn-inc/claude-tweaks/issues/2549)) ([397e3db](https://github.com/thn-inc/claude-tweaks/commit/397e3db5ec1236274af871e297d31a5fd5bff5ad)), closes [#2718](https://github.com/thn-inc/claude-tweaks/issues/2718) [#2720](https://github.com/thn-inc/claude-tweaks/issues/2720) [#2721](https://github.com/thn-inc/claude-tweaks/issues/2721) [#2722](https://github.com/thn-inc/claude-tweaks/issues/2722) [#2728](https://github.com/thn-inc/claude-tweaks/issues/2728) [#2729](https://github.com/thn-inc/claude-tweaks/issues/2729) [#2766](https://github.com/thn-inc/claude-tweaks/issues/2766) [#2838](https://github.com/thn-inc/claude-tweaks/issues/2838)
* mirror-marketplace: release-notes step pushes from a… ([#2929](https://github.com/thn-inc/claude-tweaks/issues/2929)) ([59ffb85](https://github.com/thn-inc/claude-tweaks/commit/59ffb85df819e77f7ee6ccee84c2710f86efbd05)), closes [#2930](https://github.com/thn-inc/claude-tweaks/issues/2930)
* Multiple skills re-ask decisions already resolved by… ([#2701](https://github.com/thn-inc/claude-tweaks/issues/2701)) ([2393d0a](https://github.com/thn-inc/claude-tweaks/commit/2393d0a3acea5eb71911a6473ca994818a64f500)), closes [#2705](https://github.com/thn-inc/claude-tweaks/issues/2705)
* PR-early run lifecycle: dual-marker Fixes-#N block… ([#2686](https://github.com/thn-inc/claude-tweaks/issues/2686)) ([1669f11](https://github.com/thn-inc/claude-tweaks/commit/1669f115cb6ca9dac89e8e6c0cd8d7a6dd0c6d74))
* reconcile: worktree reap fails with "Filename too long"… ([#2566](https://github.com/thn-inc/claude-tweaks/issues/2566)) ([a3383e2](https://github.com/thn-inc/claude-tweaks/commit/a3383e243a52be888f959cb4c6e3935758919b2a)), closes [#2676](https://github.com/thn-inc/claude-tweaks/issues/2676) [#2710](https://github.com/thn-inc/claude-tweaks/issues/2710)
* Three pre-existing test failures observed on [#2595](https://github.com/thn-inc/claude-tweaks/issues/2595)'s… ([#2762](https://github.com/thn-inc/claude-tweaks/issues/2762)) ([77882ee](https://github.com/thn-inc/claude-tweaks/commit/77882ee55cf687b6f9ad99db8fd91bd89f180ce4))
* Upstream gap report — `design-wrapper polish` has no way… ([#2743](https://github.com/thn-inc/claude-tweaks/issues/2743)) ([8d92cac](https://github.com/thn-inc/claude-tweaks/commit/8d92cacf2fc25dc2dbbe34ce6ecebb57838ac52c))

### Highlights
* Fixed the post-publish release-notes step failing on every release that carries release notes.
* Bounded GIF encoding time and memory on high-detail walkthrough recordings.
* Fixed prose-checking tests that fail on Windows checkouts with CRLF line endings.
* No user-visible change: investigated a record that was built without a recorded claim.
* No user-visible change: resolved three long-standing test failures seen on every local run.
* Added a check that flags skills and subagents whose definitions cost more context than they need.
* Added a way for design polish to leave spec-pinned copy unchanged.
* Stopped the worktree guard from refusing non-git commands with runtime variables and GitHub GraphQL calls.
* Added a lighter build path for records whose work is entirely operational.
* Fixed native issue types failing on the current GitHub CLI when capturing a record.
* Fixed multi-record pull requests closing a record that was deliberately left open.
* Published release notes automatically after each release goes out.
* Clarified the dispatch prompt's warning about waiting on background work.
* Logged guard denials that happen in the main checkout before a run directory exists.
* Added security checklist items that catch JWT algorithm-confusion attacks.
* Fixed decision log headings being mangled into Windows paths under Git Bash.
* Updated the prose conformance test guidance to run a snippet directly before falling back to byte-pinning it.
* Stopped a failed judge dispatch from forcing a full transcript re-evaluation on the next feedback run.
* Added an App Store submission readiness checklist for generated apps.
* Fixed worktree cleanup failing on Windows when paths are too long.
* No user-visible change: made room in the feedback skill before its next edit hits the size ceiling.
* Stopped skills from re-asking decisions that earlier input or project policy already answered.

## [6.133.0](https://github.com/thn-inc/claude-tweaks/compare/v6.132.0...v6.133.0) (2026-10-02)


### Features

* Add a reachability audit lens for skill/MCP routine… ([#2674](https://github.com/thn-inc/claude-tweaks/issues/2674)) ([5a6f137](https://github.com/thn-inc/claude-tweaks/commit/5a6f137ffe1d9368a424e0a7bdf10e6bab25939e))
* Add an autonomous-agent blast-radius check to hardening… ([#2749](https://github.com/thn-inc/claude-tweaks/issues/2749)) ([693b28f](https://github.com/thn-inc/claude-tweaks/commit/693b28f0b7e17d1049594c6184c312a43177a28c))
* worktree.always / ExitWorktree: no path for a session to… ([#2687](https://github.com/thn-inc/claude-tweaks/issues/2687)) ([fb968f7](https://github.com/thn-inc/claude-tweaks/commit/fb968f79bfe9341e89b640884707a28fb78feff0)), closes [#2696](https://github.com/thn-inc/claude-tweaks/issues/2696) [#2731](https://github.com/thn-inc/claude-tweaks/issues/2731)


### Bug Fixes

* harness-health validate-findings: a Skills curation judge… ([#2545](https://github.com/thn-inc/claude-tweaks/issues/2545)) ([482922b](https://github.com/thn-inc/claude-tweaks/commit/482922b45ffd1bfdca840f0096212fe50709a61f))
* readClaimBlobsGitBatch's default runner rejects string… ([#2852](https://github.com/thn-inc/claude-tweaks/issues/2852)) ([de9873a](https://github.com/thn-inc/claude-tweaks/commit/de9873ad87791d4ada955921d2a49d6f10745dfd))
* stage-item.js's per-writer filename counter silently… ([#2770](https://github.com/thn-inc/claude-tweaks/issues/2770)) ([1752ae7](https://github.com/thn-inc/claude-tweaks/commit/1752ae7093743667a32bdf46a1c375ae884629b8))

## [6.132.0](https://github.com/thn-inc/claude-tweaks/compare/v6.131.0...v6.132.0) (2026-10-01)


### Features

* Add GDPR account-deletion vs. backup-retention check ([#2625](https://github.com/thn-inc/claude-tweaks/issues/2625)) ([8ff9eb8](https://github.com/thn-inc/claude-tweaks/commit/8ff9eb81844e60ba75b67b792b52beb566b0c9d7))
* Apply three staged skill improvements — count-relative ACs, low-tier no-executable-content review skip, focus-vertical skill ([#2864](https://github.com/thn-inc/claude-tweaks/issues/2864)) ([d8b863d](https://github.com/thn-inc/claude-tweaks/commit/d8b863d4d8d5c8ada9fe55b7e34df754e346cac8))
* Audit CLAUDE.md files against Anthropic's own &lt;200-line… ([#2684](https://github.com/thn-inc/claude-tweaks/issues/2684)) ([a413bb7](https://github.com/thn-inc/claude-tweaks/commit/a413bb76c153a323dec25aa5a2eefaefaeaac2bd)), closes [#2685](https://github.com/thn-inc/claude-tweaks/issues/2685) [#2693](https://github.com/thn-inc/claude-tweaks/issues/2693) [#2704](https://github.com/thn-inc/claude-tweaks/issues/2704) [#2706](https://github.com/thn-inc/claude-tweaks/issues/2706) [#2707](https://github.com/thn-inc/claude-tweaks/issues/2707) [#2709](https://github.com/thn-inc/claude-tweaks/issues/2709)
* emit and check Release Notes when shaping; tidy fills gaps ([#2827](https://github.com/thn-inc/claude-tweaks/issues/2827)) ([025f73b](https://github.com/thn-inc/claude-tweaks/commit/025f73b60a7feec35e0b72e5edac871e76d6c304)), closes [#2828](https://github.com/thn-inc/claude-tweaks/issues/2828)

## [6.131.0](https://github.com/thn-inc/claude-tweaks/compare/v6.130.0...v6.131.0) (2026-09-30)


### Features

* New skill idea: detect prose tables pinned to a code… ([#2792](https://github.com/thn-inc/claude-tweaks/issues/2792)) ([32e1fa3](https://github.com/thn-inc/claude-tweaks/commit/32e1fa3f7cca3facc49453e12914610cd1115220))


### Bug Fixes

* archive-run refuses git-mv-failed on the empty untracked… ([#2816](https://github.com/thn-inc/claude-tweaks/issues/2816)) ([6998665](https://github.com/thn-inc/claude-tweaks/commit/69986658041f18c85245d677e71064dedf42f389))
* dispatch: queue-pull-script.md's multi-line `node -e`… ([#2564](https://github.com/thn-inc/claude-tweaks/issues/2564)) ([5f5636b](https://github.com/thn-inc/claude-tweaks/commit/5f5636b5bfff177769ad0dab23935ec41fdafe90))

## [6.130.0](https://github.com/thn-inc/claude-tweaks/compare/v6.129.0...v6.130.0) (2026-09-28)


### Features

* /demo and /feedback SKILL.md files load their full body… ([#2697](https://github.com/thn-inc/claude-tweaks/issues/2697)) ([cdb32b0](https://github.com/thn-inc/claude-tweaks/commit/cdb32b04608da907c156acdfd2f48a4126401fee)), closes [#2757](https://github.com/thn-inc/claude-tweaks/issues/2757) [#2758](https://github.com/thn-inc/claude-tweaks/issues/2758) [#2759](https://github.com/thn-inc/claude-tweaks/issues/2759)
* Add Cloudflare WAF/rate-limiting config check for auth… ([#2665](https://github.com/thn-inc/claude-tweaks/issues/2665)) ([e11278f](https://github.com/thn-inc/claude-tweaks/commit/e11278f455f2f16ae69cf30ea2c730fce3687153))

## [6.129.0](https://github.com/thomasholknielsen/claude-tweaks/compare/v6.128.0...v6.129.0) (2026-09-21)


### Features

* dispatch: build,test call's claim/materialize/PR-open… ([#1728](https://github.com/thomasholknielsen/claude-tweaks/issues/1728)) ([5a024da](https://github.com/thomasholknielsen/claude-tweaks/commit/5a024dad4e5b146d434af822949c00c656aa6a84)), closes [#1996](https://github.com/thomasholknielsen/claude-tweaks/issues/1996) [#2268](https://github.com/thomasholknielsen/claude-tweaks/issues/2268) [#2561](https://github.com/thomasholknielsen/claude-tweaks/issues/2561) [#2562](https://github.com/thomasholknielsen/claude-tweaks/issues/2562) [#2636](https://github.com/thomasholknielsen/claude-tweaks/issues/2636) [#2656](https://github.com/thomasholknielsen/claude-tweaks/issues/2656) [#2658](https://github.com/thomasholknielsen/claude-tweaks/issues/2658) [#2660](https://github.com/thomasholknielsen/claude-tweaks/issues/2660)
* shared-primitives: the fixed 5 s GH_TIMEOUT_MS makes the… ([#2567](https://github.com/thomasholknielsen/claude-tweaks/issues/2567)) ([a4f3ea5](https://github.com/thomasholknielsen/claude-tweaks/commit/a4f3ea5999552dd6ed817c53b3346686b0ce8c0b))


### Bug Fixes

* wrap-up-pack.js: ledger probe reports 0 items for a… ([#2563](https://github.com/thomasholknielsen/claude-tweaks/issues/2563)) ([b65daed](https://github.com/thomasholknielsen/claude-tweaks/commit/b65daed3d4c1e3de2f769223450aa0a009b60fd4))

## v6.128.0 — Sibling-PR premise-disproof dedup check for dispatch/materialize (#2590); browser automation migrated from agent-browser to Playwright CLI across qa-agent, stories, visual-review, demo/test, and install/detect plumbing (#2645-#2649); shallow-clone git-show guard fix across 5 test files (#2532); check-pr-bookkeeping.js multi-spec Step-0-gate fix (#2571); skill-prose-conformance-tests Anti-Patterns addition (#2605); record-worktree bookkeeping-stamp-deny recovery investigation (#2585); doc staleness fix for the record-1892 ledger (#2587)

Sibling-PR premise-disproof dedup check for dispatch/materialize (#2590); browser automation migrated from agent-browser to Playwright CLI across qa-agent, stories, visual-review, demo/test, and install/detect plumbing (#2645-#2649); shallow-clone git-show guard fix across 5 test files (#2532); check-pr-bookkeeping.js multi-spec Step-0-gate fix (#2571); skill-prose-conformance-tests Anti-Patterns addition (#2605); record-worktree bookkeeping-stamp-deny recovery investigation (#2585); doc staleness fix for the record-1892 ledger (#2587).

## v6.127.0 — Release notes authoring contract: per-record public release notes threaded through compose-record/spec-template/compose-subject/release-local changelog rendering (#2580, #2581); worktree-always gate exemption for integration-branch fast-forward pushes (#2542); review-console systemic-verdict U# items default to filed under Approve all (#2551); wrap-up engine-verify.js combines acceptance-labelings two gh issue view calls into one (#1236); set-config.js multi-key config.yml writes (#2081); bookkeeping-stamps gate misattributed-scratch-worktree fix (#1460); reconcile structurally-stuck escalate/resolve dedup (#2504) and re-fetch fix (#2505); parseRepo --repo CLI flag non-github.com host fix across 10 call sites (#2444, #2476); wrap-up verify acceptance-labeling check fixes (#2477, #2485); console-resolve.js SECTION_MAP reflect-category misrouting fix (#2473); verify.js --changed-files --integration-branch worktree-checkout fix (#2486); residue-sweeps own-pr carve-out fix (#2462); pipeline-shadow guard carve-out fix (#1778); flaky allowlist tests/reconcile.test.js fix (#2499, #2500); flow test verification skip-if-recent ordering fix (#2527); pre-tool-use.js captureDebugPayload debug-scaffolding removal plus dangling citations fix (#1739, #2336); Impeccable CLI Rust-engine migration audit (#2480); 9 pre-existing npm test failures unrelated to any single record (#2512); npm test 3 sandbox-only failures split out of #1853, Impeccable pin plus 2 whole-file (#2436); docs drift fixes (#2491, #2516, #2506); dispatch firing-exclusion read-before-pick and PR-batch-merge run-state verification prose fixes. Plus a whole-branch pre-release review pass: clean, no findings.

Release notes authoring contract: per-record public release notes threaded through compose-record/spec-template/compose-subject/release-local changelog rendering (#2580, #2581); worktree-always gate exemption for integration-branch fast-forward pushes (#2542); review-console systemic-verdict U# items default to filed under Approve all (#2551); wrap-up engine-verify.js combines acceptance-labelings two gh issue view calls into one (#1236); set-config.js multi-key config.yml writes (#2081); bookkeeping-stamps gate misattributed-scratch-worktree fix (#1460); reconcile structurally-stuck escalate/resolve dedup (#2504) and re-fetch fix (#2505); parseRepo --repo CLI flag non-github.com host fix across 10 call sites (#2444, #2476); wrap-up verify acceptance-labeling check fixes (#2477, #2485); console-resolve.js SECTION_MAP reflect-category misrouting fix (#2473); verify.js --changed-files --integration-branch worktree-checkout fix (#2486); residue-sweeps own-pr carve-out fix (#2462); pipeline-shadow guard carve-out fix (#1778); flaky allowlist tests/reconcile.test.js fix (#2499, #2500); flow test verification skip-if-recent ordering fix (#2527); pre-tool-use.js captureDebugPayload debug-scaffolding removal plus dangling citations fix (#1739, #2336); Impeccable CLI Rust-engine migration audit (#2480); 9 pre-existing npm test failures unrelated to any single record (#2512); npm test 3 sandbox-only failures split out of #1853, Impeccable pin plus 2 whole-file (#2436); docs drift fixes (#2491, #2516, #2506); dispatch firing-exclusion read-before-pick and PR-batch-merge run-state verification prose fixes. Plus a whole-branch pre-release review pass: clean, no findings..

## v6.126.0 — Design-ceremony hardening: /capture brainstorm route wiring (#2347); reconcile structurally-stuck consolidated escalation (#1811); dispatch settle-parked batch command + merge-check policy lever (#2428); dispatch drain-PR overlap hold visible to console-resolve (#2299); release-please bump-minor-pre-major honored on 0.x lines (#2327); release-bootstrap conflict detection + --release-type/--extra-file override (#2323, #2324); fact-pack siblings crash-exit/empty-only-list fixes (#2325); wrap-up-pack.js integration-branch fixes for residue/state/blastRadius probes and resolveRecords worktree-mirroring (#2385, #2391); wrap-up verify Oversight-floor exemption fix (#2383); flow Step 3 Manifesto config.yml write fix on two-call dispatch resume (#2413); EnterWorktree record-worktree bypass fix (#2362); design-detect Layer 3 Next.js API route exclusion (#1786); pipeline-shadow guard tidy/sweep-standalone carve-out (#1778); compose-subject CLI hardening (#2319); merge-subject-composer-conformance test re-baseline (#2320); archive-branches young squash-merged branch confirmation (#2322); CLAUDE.md doc drift/structure/staleness fixes (#2404, #2405, #2407). Plus a whole-branch pre-release review pass over this batch: design-surface gate diff-parser correctness fix for +++/--- content lines misread as headers, plus release-preflight/pack.js and wrap-up/pack.js dedup fixes.

Design-ceremony hardening: /capture brainstorm route wiring (#2347); reconcile structurally-stuck consolidated escalation (#1811); dispatch settle-parked batch command + merge-check policy lever (#2428); dispatch drain-PR overlap hold visible to console-resolve (#2299); release-please bump-minor-pre-major honored on 0.x lines (#2327); release-bootstrap conflict detection + --release-type/--extra-file override (#2323, #2324); fact-pack siblings crash-exit/empty-only-list fixes (#2325); wrap-up-pack.js integration-branch fixes for residue/state/blastRadius probes and resolveRecords worktree-mirroring (#2385, #2391); wrap-up verify Oversight-floor exemption fix (#2383); flow Step 3 Manifesto config.yml write fix on two-call dispatch resume (#2413); EnterWorktree record-worktree bypass fix (#2362); design-detect Layer 3 Next.js API route exclusion (#1786); pipeline-shadow guard tidy/sweep-standalone carve-out (#1778); compose-subject CLI hardening (#2319); merge-subject-composer-conformance test re-baseline (#2320); archive-branches young squash-merged branch confirmation (#2322); CLAUDE.md doc drift/structure/staleness fixes (#2404, #2405, #2407). Plus a whole-branch pre-release review pass over this batch: design-surface gate diff-parser correctness fix for +++/--- content lines misread as headers, plus release-preflight/pack.js and wrap-up/pack.js dedup fixes..

## v6.125.0 — Security fix: gate materialize.js Premise-check execution on GitHub-attested author association (#2471); wrap-up CLAUDE.md over-budget curation with mechanical Premise-check (#1829); hooks.js adopt-run-dir subcommand (#2409, #2419); pre-tool-use worktree guard refuses data-writing/read-only commands containing the VCS name or a runtime-computed value (#1785, #2432); permittedGrants contract phase removes flat bornReady/bornAuthorized/reason (#666, #2456); flow multi-spec PR phase-checklist gains a polish row (#1712, #2437, #2439); reconcile structurally-stuck fix (#2231); timing/derive.js NESTED_PARENT roster fix (#2249, #2288, #2339); wrap-up verify acceptance-labeling fix (#1841); init Step 14 claude-cloud-setup.sh fix (#1779); worktree-setup.md stale-claim fix (#1751, #2420); flow Step 2.5 branch-divergence unpushed-commit check (#1780); worktree-setup.md Windows filename-too-long guidance (#1782); wrap-up-state.js UNPUSHED-no-upstream fix for pr-first branches (#1869); instruction-prose diet loaded-bytes budget (#1909); repo-resolve.js GitHub Enterprise Server support (#2240)

Security fix: gate materialize.js Premise-check execution on GitHub-attested author association (#2471); wrap-up CLAUDE.md over-budget curation with mechanical Premise-check (#1829); hooks.js adopt-run-dir subcommand (#2409, #2419); pre-tool-use worktree guard refuses data-writing/read-only commands containing the VCS name or a runtime-computed value (#1785, #2432); permittedGrants contract phase removes flat bornReady/bornAuthorized/reason (#666, #2456); flow multi-spec PR phase-checklist gains a polish row (#1712, #2437, #2439); reconcile structurally-stuck fix (#2231); timing/derive.js NESTED_PARENT roster fix (#2249, #2288, #2339); wrap-up verify acceptance-labeling fix (#1841); init Step 14 claude-cloud-setup.sh fix (#1779); worktree-setup.md stale-claim fix (#1751, #2420); flow Step 2.5 branch-divergence unpushed-commit check (#1780); worktree-setup.md Windows filename-too-long guidance (#1782); wrap-up-state.js UNPUSHED-no-upstream fix for pr-first branches (#1869); instruction-prose diet loaded-bytes budget (#1909); repo-resolve.js GitHub Enterprise Server support (#2240).

## v6.124.0 — Post-v6.123.2 batch: reconcile structurally-stuck fallback fix for MERGED PRs and no-worktree runs (#2226, #2228, #2229); reconcile structurally-stuck no-worktree fix (#2230, #2354, #2355); reconcile structurally-stuck no-branch fix (#2356, #2357, #2358, #2359); splitFrontmatterFence CRLF-checkout spec-materialization backfill (#2306); impeccable-cli-contract test re-pinned to installed 4.1.0 (#2321); verify.js --cwd flag for per-check working directory (#2411); dispatch bare-drain no-AskUserQuestion rule documented with no infra-outage carve-out (#2415); tidy deleted 22 orphaned execution plans whose specs already closed (#2377). Plus a whole-branch pre-release review pass over this batch: policy.yml project-maturity/housekeeping-auto-merge sync, node_modules Read allowlist seed, CLAUDE.md Spec close-out paragraph re-sync, 6 stale routine records removed.

Post-v6.123.2 batch: reconcile structurally-stuck fallback fix for MERGED PRs and no-worktree runs (#2226, #2228, #2229); reconcile structurally-stuck no-worktree fix (#2230, #2354, #2355); reconcile structurally-stuck no-branch fix (#2356, #2357, #2358, #2359); splitFrontmatterFence CRLF-checkout spec-materialization backfill (#2306); impeccable-cli-contract test re-pinned to installed 4.1.0 (#2321); verify.js --cwd flag for per-check working directory (#2411); dispatch bare-drain no-AskUserQuestion rule documented with no infra-outage carve-out (#2415); tidy deleted 22 orphaned execution plans whose specs already closed (#2377). Plus a whole-branch pre-release review pass over this batch: policy.yml project-maturity/housekeeping-auto-merge sync, node_modules Read allowlist seed, CLAUDE.md Spec close-out paragraph re-sync, 6 stale routine records removed..

## v6.123.2 — Post-v6.123.1 batch: ad-hoc run dir stamp for a PreToolUse gate denial with no owned run dir (#2374); contract-violation over-counting fix migrating qa-prompts.md/qa-agent.md to the canonical trailing STATUS line (#2373); build's Common Step 7 bookkeeping assertion for continuous /flow sessions (#2372); qa-agent default viewport for below-the-fold controls (#2371).

Post-v6.123.1 batch: ad-hoc run dir stamp for a PreToolUse gate denial with no owned run dir (#2374); contract-violation over-counting fix migrating qa-prompts.md/qa-agent.md to the canonical trailing STATUS line (#2373); build's Common Step 7 bookkeeping assertion for continuous /flow sessions (#2372); qa-agent default viewport for below-the-fold controls (#2371)..

## v6.123.1 — Post-v6.123.0 batch: release-bootstrap write-time TOCTOU fix from this batch's own whole-branch review (#2369); escalate-residue.js reopen-branch comment correction (#2370); reconcile archival + stale issue-claim release sweep (#2360, #2352, #2353, #2361, #2368)

Post-v6.123.0 batch: release-bootstrap write-time TOCTOU fix from this batch's own whole-branch review (#2369); escalate-residue.js reopen-branch comment correction (#2370); reconcile archival + stale issue-claim release sweep (#2360, #2352, #2353, #2361, #2368).

## v6.123.0 — Health-core library functions return exit codes instead of calling process.exit() (#2053); design-ceremony policy key propagates ceremony-profile into /specify's brainstorming/writing-plans handoff (#1886); merge-time conventional subject + breaking label, and the /claude-tweaks:release skill family for consumer projects (#2251-#2258)

Health-core library functions return exit codes instead of calling process.exit() (#2053); design-ceremony policy key propagates ceremony-profile into /specify's brainstorming/writing-plans handoff (#1886); merge-time conventional subject + breaking label, and the /claude-tweaks:release skill family for consumer projects (#2251-#2258).

## v6.122.0 — Post-v6.121.0 batch: near-duplicate open-record detection before build (#1944) with dispatch-time pre-build checks for already-shipped deliverables (#1984) and cross-PR overlap on the same drain (#1985); distinct bot:parked label for merge-verification parks (#605); dispatch claim/bot:in-progress persistence across the two-call handoff (#2073) and a tidy stale-claim release CLI (#2090); Subagent Contract status-line rule migrated to a trailing line with subagent-stop.js detection (#2265), SubagentStop blocking-decision platform support + forced in-run retry (#1936), and its status-line check confirmed post-parent-transcript-fallback (#2008); section-scoped review/test context bundles restructuring subagent-output-contract.md and pipeline-run-dir.md (#2019), with the composed merge bundle brought under the composed-bytes ceiling (#2002), multi-spec Review Console short-circuit routed through console-resolve.js (#2007), and its readMembers fallback fixed for multi-spec parent run dirs (#2028); SubagentStop hook misattribution of contract-violation to main-session narration fixed (#2036); plan-audit Check A/C false-positive fixes for append-to-existing-file and new-directory plans (#1999) plus a control-byte check (#2000); backlog/tidy UX: sweep close-out renders tidy's staged Approve set (#1883), attention per-group batch launcher lines (#1884), refine's bare-sweep/#N fold-in (#1887); reconcile archive-merged ENOTEMPTY split-state fix (#1892), a build-time branch-reuse guard (#1957), and a structural write-guard for research-scoped forks sharing a live worktree (#2278); dev-url-detection survival across the dispatch two-call hand-off (#1937); EnterWorktree(path=) limitation for Task-tool subagents documented (#2050); impeccable-cli pin drift resolved via version-mode: floor (#2277); coordination.js reproduction-pair location-only false-merge fix (#1980); docs-health/tidy cleanup-sweep coordination (#1983); friction-events.js over-report fix (#2041) and Friction-lens vocabulary filter (#2016); RemoteTrigger update persistence + guided-creation close-out (#1301, #1890); review flow-context full-mode self-enforcement (#1570); resolve-linked-prs.js/resolve-blockers.js deduplicated into number-list-cli.js (#1981); PR run-comment find on GitHub Enterprise (#2021); dispatched review-fan-out agents get a mandated scratch location (#2022, #2245); timing/derive.js NESTED_PARENT corpus-scanning test (#2030); ports/ensure.js double-parse fix (#2031); recordLabels/ghReadGrants batched via Promise.all (#2032); crossReferenceKeyFiles word-boundary + re-parse fix (#2067); verify-cleanup.js pipe-character escaping (#2068); pipeline-smoke-test literal invocation + conformance test (#2069); set-config.js multi-lever writes (#2081); specify drain digest-container exclusion (#2218); acceptance-gap closed-record fetch truncation fix (#2217); archiveOrphanedMint git-tracked fs-rename fixed to use git mv (#2227); session-start.js envWriteError surfacing (#2027) and CLAUDE_PLUGIN_ROOT double-resolve fix (#2070); bin/verify.js Windows cmd.exe example fix (#2043) and test:perf Windows portability (#2270); CLAUDE.md drift on the Auto-Mode Contract section (#1537); build-review-context.js mint prose corrected to name its actual JSON-line output (#1893); doc staleness fixes for two ledger files (#2058, #2059); skill-drift fix on run-directory-fact-packs (#2056); report.js's writeReportAtomic wired into verify.js (#2004); /review Step 1.5's belt-and-braces re-trigger decision (#2003); fast-lane bundle-membership cache-hit fix (#2066); plan-audit Check C no-parse diagnostic (#1594, #2026) and flaky.js glob-engine reuse (#2029); splitFrontmatterFence CRLF fix (#1882). Plus a whole-branch pre-release review pass over this batch (270 commits): the shared dispatch contract's inline templates were still telling agents the status word goes first, contradicting the canonical trailing-line rule the detector actually enforces -- fixed across subagent-dispatch-core.md, dispatch/task-prompt.md, review/step3-lens-dispatch.md, and four more pre-existing sites (design-wrapper/modes/{explore,review}.md, specify/{mechanical-handoff,red-team}.md); two dangling citations from #2002's file split fixed; number-list-cli.js's gh runner given a maxBuffer; a dead ctx param dropped from checkGitStashWarn; and the shipped SKILL.md byte ceiling raised from 40 KB to 45 KB after flow/SKILL.md crossed it (#2020's central-ceiling gate stays, only the number moves) -- #2328-#2339 filed as backlog for the review's remaining non-blocking findings.

Post-v6.121.0 batch: near-duplicate open-record detection before build (#1944) with dispatch-time pre-build checks for already-shipped deliverables (#1984) and cross-PR overlap on the same drain (#1985); distinct bot:parked label for merge-verification parks (#605); dispatch claim/bot:in-progress persistence across the two-call handoff (#2073) and a tidy stale-claim release CLI (#2090); Subagent Contract status-line rule migrated to a trailing line with subagent-stop.js detection (#2265), SubagentStop blocking-decision platform support + forced in-run retry (#1936), and its status-line check confirmed post-parent-transcript-fallback (#2008); section-scoped review/test context bundles restructuring subagent-output-contract.md and pipeline-run-dir.md (#2019), with the composed merge bundle brought under the composed-bytes ceiling (#2002), multi-spec Review Console short-circuit routed through console-resolve.js (#2007), and its readMembers fallback fixed for multi-spec parent run dirs (#2028); SubagentStop hook misattribution of contract-violation to main-session narration fixed (#2036); plan-audit Check A/C false-positive fixes for append-to-existing-file and new-directory plans (#1999) plus a control-byte check (#2000); backlog/tidy UX: sweep close-out renders tidy's staged Approve set (#1883), attention per-group batch launcher lines (#1884), refine's bare-sweep/#N fold-in (#1887); reconcile archive-merged ENOTEMPTY split-state fix (#1892), a build-time branch-reuse guard (#1957), and a structural write-guard for research-scoped forks sharing a live worktree (#2278); dev-url-detection survival across the dispatch two-call hand-off (#1937); EnterWorktree(path=) limitation for Task-tool subagents documented (#2050); impeccable-cli pin drift resolved via version-mode: floor (#2277); coordination.js reproduction-pair location-only false-merge fix (#1980); docs-health/tidy cleanup-sweep coordination (#1983); friction-events.js over-report fix (#2041) and Friction-lens vocabulary filter (#2016); RemoteTrigger update persistence + guided-creation close-out (#1301, #1890); review flow-context full-mode self-enforcement (#1570); resolve-linked-prs.js/resolve-blockers.js deduplicated into number-list-cli.js (#1981); PR run-comment find on GitHub Enterprise (#2021); dispatched review-fan-out agents get a mandated scratch location (#2022, #2245); timing/derive.js NESTED_PARENT corpus-scanning test (#2030); ports/ensure.js double-parse fix (#2031); recordLabels/ghReadGrants batched via Promise.all (#2032); crossReferenceKeyFiles word-boundary + re-parse fix (#2067); verify-cleanup.js pipe-character escaping (#2068); pipeline-smoke-test literal invocation + conformance test (#2069); set-config.js multi-lever writes (#2081); specify drain digest-container exclusion (#2218); acceptance-gap closed-record fetch truncation fix (#2217); archiveOrphanedMint git-tracked fs-rename fixed to use git mv (#2227); session-start.js envWriteError surfacing (#2027) and CLAUDE_PLUGIN_ROOT double-resolve fix (#2070); bin/verify.js Windows cmd.exe example fix (#2043) and test:perf Windows portability (#2270); CLAUDE.md drift on the Auto-Mode Contract section (#1537); build-review-context.js mint prose corrected to name its actual JSON-line output (#1893); doc staleness fixes for two ledger files (#2058, #2059); skill-drift fix on run-directory-fact-packs (#2056); report.js's writeReportAtomic wired into verify.js (#2004); /review Step 1.5's belt-and-braces re-trigger decision (#2003); fast-lane bundle-membership cache-hit fix (#2066); plan-audit Check C no-parse diagnostic (#1594, #2026) and flaky.js glob-engine reuse (#2029); splitFrontmatterFence CRLF fix (#1882). Plus a whole-branch pre-release review pass over this batch (270 commits): the shared dispatch contract's inline templates were still telling agents the status word goes first, contradicting the canonical trailing-line rule the detector actually enforces -- fixed across subagent-dispatch-core.md, dispatch/task-prompt.md, review/step3-lens-dispatch.md, and four more pre-existing sites (design-wrapper/modes/{explore,review}.md, specify/{mechanical-handoff,red-team}.md); two dangling citations from #2002's file split fixed; number-list-cli.js's gh runner given a maxBuffer; a dead ctx param dropped from checkGitStashWarn; and the shipped SKILL.md byte ceiling raised from 40 KB to 45 KB after flow/SKILL.md crossed it (#2020's central-ceiling gate stays, only the number moves) -- #2328-#2339 filed as backlog for the review's remaining non-blocking findings..

## v6.121.0 — Post-v6.120.0 batch: dispatch open-PR exclusion reporting (#1973) and stale-run-dir mint fix (#1962); foreground-execution instruction + em-dash cleanup (#1965); retry-attempt counting across issue/linked-PRs + cross-platform path.join fix (#1963); blast-radius journey field list + pipeline-artifact exclusion (#1906); record-snapshot union-cap fix (#1919); mechanize #1802 ungranted-member merge-grant check (#1966); simplify #1876 addendum; test fixture + CLI pin drift (#1900); process.exit conformance test (#1903); node -e backtick fix (#1964); CLAUDE.md dead-content retirement (#1970); ledger status-enum + verify-gate conformance fixes (#1971); wrap-up/SKILL.md and dispatch/SKILL.md byte-ceiling splits (#2006, #2009); skill-drift fix (#2023)

Post-v6.120.0 batch: dispatch open-PR exclusion reporting (#1973) and stale-run-dir mint fix (#1962); foreground-execution instruction + em-dash cleanup (#1965); retry-attempt counting across issue/linked-PRs + cross-platform path.join fix (#1963); blast-radius journey field list + pipeline-artifact exclusion (#1906); record-snapshot union-cap fix (#1919); mechanize #1802 ungranted-member merge-grant check (#1966); simplify #1876 addendum; test fixture + CLI pin drift (#1900); process.exit conformance test (#1903); node -e backtick fix (#1964); CLAUDE.md dead-content retirement (#1970); ledger status-enum + verify-gate conformance fixes (#1971); wrap-up/SKILL.md and dispatch/SKILL.md byte-ceiling splits (#2006, #2009); skill-drift fix (#2023).

## v6.120.0 — Merge sweep + hygiene pass: dispatch fast-lane bundling shares one preflight/wrap-up tail across small records (#1910); port-services policy key + SessionStart lease ensure (#1875); Design CLI gate reads git diff --name-only instead of verify.js --changed-files (#2005); pipeline-smoke-test cross-session integration test for capture/specify/backlog/dispatch (#44); SessionStart reports the resolved build from additionalContext unconditionally (#137); integration-branch.md consumer rank-set narrowing plus a stale record-freshness citation fix (#193); /specify decomposition cross-references forward-declared facet/behavior changes into sibling Key Files (#490); decided execution-mode policy for /flow -- no interactive-direct third path beyond subagent/batched dispatch (#491); confirmed #360's parent-AC-forwarding instruction surfaces in live per-task SDD dispatch prompts (#496); wrap-up verify's engine-verify.js converges remaining process.cwd() sites onto the threaded cwd param (#1477); digest URL/count summary surfacing wired into the remaining materiality-floor.md adopters (#1611); skill-graph.md's dangling section-pointer convention gets mechanical enforcement (#1705); task-prompt.md forbids git stash in dispatched calls since the stash stack is shared across worktrees (#1967). Also fixes a SessionStart additionalContext bug (duplicated claude-tweaks prefix) caught by this release's own whole-branch review gate.

Merge sweep + hygiene pass: dispatch fast-lane bundling shares one preflight/wrap-up tail across small records (#1910); port-services policy key + SessionStart lease ensure (#1875); Design CLI gate reads git diff --name-only instead of verify.js --changed-files (#2005); pipeline-smoke-test cross-session integration test for capture/specify/backlog/dispatch (#44); SessionStart reports the resolved build from additionalContext unconditionally (#137); integration-branch.md consumer rank-set narrowing plus a stale record-freshness citation fix (#193); /specify decomposition cross-references forward-declared facet/behavior changes into sibling Key Files (#490); decided execution-mode policy for /flow -- no interactive-direct third path beyond subagent/batched dispatch (#491); confirmed #360's parent-AC-forwarding instruction surfaces in live per-task SDD dispatch prompts (#496); wrap-up verify's engine-verify.js converges remaining process.cwd() sites onto the threaded cwd param (#1477); digest URL/count summary surfacing wired into the remaining materiality-floor.md adopters (#1611); skill-graph.md's dangling section-pointer convention gets mechanical enforcement (#1705); task-prompt.md forbids git stash in dispatched calls since the stash stack is shared across worktrees (#1967). Also fixes a SessionStart additionalContext bug (duplicated claude-tweaks prefix) caught by this release's own whole-branch review gate..

## v6.119.0 — verify.js gains a runner-owned JSON pass stamp + diff-aware scoping engine (verify-scope.json, changed-files.js, scope.js) wired into re-verify sites, /test affected, and QA story scoping (#1921, #1922, #1923); init generates a starter verify-scope.json (#1924); flaky retry allowlist with hit-counter escalation (#1925); fast-lane cost-shedding for single-task ceremony/SDD-review/polish (#1926); multi-session CLAUDE_TWEAKS_LEASE test-db isolation (#1927); per-phase timing + token telemetry in phase-timing.js (#1928, #1929); wrap-up-pack.js and flow-preflight.js consolidate wrap-up/preflight reads into one fact pack each (#1930, #1931); reflect-depth-from-diff + console-resolve.js batched unattended auto-resolution (#1932); port-services policy key + SessionStart lease ensure (#1792). Plus a whole-branch pre-release review pass: verify.js's --stamp-status fullSha now derives via stamp.js's shared anchorOf(), and extract.js's TAP-frame regex now matches Windows-native paths so #1925's flaky retry actually engages on this repo's own environment (#2033) -- #2026/#2027/#2028/#2029/#2030/#2031/#2032 filed as backlog for the review's remaining non-blocking findings.

verify.js gains a runner-owned JSON pass stamp + diff-aware scoping engine (verify-scope.json, changed-files.js, scope.js) wired into re-verify sites, /test affected, and QA story scoping (#1921, #1922, #1923); init generates a starter verify-scope.json (#1924); flaky retry allowlist with hit-counter escalation (#1925); fast-lane cost-shedding for single-task ceremony/SDD-review/polish (#1926); multi-session CLAUDE_TWEAKS_LEASE test-db isolation (#1927); per-phase timing + token telemetry in phase-timing.js (#1928, #1929); wrap-up-pack.js and flow-preflight.js consolidate wrap-up/preflight reads into one fact pack each (#1930, #1931); reflect-depth-from-diff + console-resolve.js batched unattended auto-resolution (#1932); port-services policy key + SessionStart lease ensure (#1792). Plus a whole-branch pre-release review pass: verify.js's --stamp-status fullSha now derives via stamp.js's shared anchorOf(), and extract.js's TAP-frame regex now matches Windows-native paths so #1925's flaky retry actually engages on this repo's own environment (#2033) -- #2026/#2027/#2028/#2029/#2030/#2031/#2032 filed as backlog for the review's remaining non-blocking findings..

## v6.118.0 — Skill context composer (parent #1987): bin/compose-context.js + bin/lib/compose-context/ with a marker grammar and six-key condition resolver composing per-run _shared bundles (#1988); merge-path bundle at both /wrap-up merge sites (#1989); composed-bytes gate per call site replaces the per-file 40 KB test as the hard ceiling (#1990); manifesto bundle at flow Step 3 for adopted runs (#1991); claims and pr-scan transport bundles at tidy and flow (#1992); worktree-setup bundle at build Common Step 1 (#1993); review-code/test-verify bundles found not composable as named, nothing built (#1994); dispatch task prompts cite the run-dir claims/merge bundles, _shared/dispatch-waiting.md extracted (#1995); thirteen per-file byte pins retired under IL-153, plan-audit reports composed headroom, ADR-0016 records composition over per-file ceilings (#1997); context-cost CRLF normalization (#1880). #1996 stays open pending the post-release subagent-read measurement. Console follow-ups filed as #2014-#2020.

Skill context composer (parent #1987): bin/compose-context.js + bin/lib/compose-context/ with a marker grammar and six-key condition resolver composing per-run _shared bundles (#1988); merge-path bundle at both /wrap-up merge sites (#1989); composed-bytes gate per call site replaces the per-file 40 KB test as the hard ceiling (#1990); manifesto bundle at flow Step 3 for adopted runs (#1991); claims and pr-scan transport bundles at tidy and flow (#1992); worktree-setup bundle at build Common Step 1 (#1993); review-code/test-verify bundles found not composable as named, nothing built (#1994); dispatch task prompts cite the run-dir claims/merge bundles, _shared/dispatch-waiting.md extracted (#1995); thirteen per-file byte pins retired under IL-153, plan-audit reports composed headroom, ADR-0016 records composition over per-file ceilings (#1997); context-cost CRLF normalization (#1880). #1996 stays open pending the post-release subagent-read measurement. Console follow-ups filed as #2014-#2020..

## v6.117.0 — Dispatch excludes records with an already-open linked PR from the queue-pull (#1224); /claude-tweaks:routine gains create_webhook_trigger integration (#1302); set-config.js gains a --set batch-write mode (#1580); release.js prints the /plugin slash-command install/update form alongside the CLI form (#1870). Multi-agent coordination: fix a reproduction-pair severity-bucket false negative so a same-substance finding straddling a severity boundary is confirmed, not lost (#733). New parse-signal-discipline skill for deterministic prose checks (#1595). Contract hardening: exempt third-party agent types from subagent-stop.js's contract-violation detection, with a status-line dispatch-template fix and a Friction lens over-report staleness fix (#1596); extend the untrusted-record-content contract to refine-mode.md's grant-check call site (#1442); thread session id into reconcile-background so its archive sweep's ownership gate actually engages (#1687); fix a compute-then-exit truncation risk in build-review-context.js (#1535); resolve CLAUDE.md's 150-line budget overage (#1634); document orchestrator narration as a third non-violating contract-violation case (#1480); fix spec materialization to land under the run dir, not repo-root work/ (#1484); document real agent-browser v0.27.0 press command support (#1503). Wrap-up/ledger housekeeping batch from continuous pipeline operation: #1475, #1765, #1774, #1775, #1787, #1804, #1806, #1822, #1864, #1865. Plus a whole-branch pre-release review pass: archive-merged.js's directory-tracked-check bug (isTracked() on staged/ matched on ONE tracked file, not all), coordination.js's severity-undefined leak in reconcileSeverity, hasNoUpstreamYet's redundant second git spawn, and two DRY dedups (partitionByOpenLinkedPR, the audit-file archival loop) fixed -- #1980/#1981/#1982 filed as backlog for the review's remaining architectural findings.

Dispatch excludes records with an already-open linked PR from the queue-pull (#1224); /claude-tweaks:routine gains create_webhook_trigger integration (#1302); set-config.js gains a --set batch-write mode (#1580); release.js prints the /plugin slash-command install/update form alongside the CLI form (#1870). Multi-agent coordination: fix a reproduction-pair severity-bucket false negative so a same-substance finding straddling a severity boundary is confirmed, not lost (#733). New parse-signal-discipline skill for deterministic prose checks (#1595). Contract hardening: exempt third-party agent types from subagent-stop.js's contract-violation detection, with a status-line dispatch-template fix and a Friction lens over-report staleness fix (#1596); extend the untrusted-record-content contract to refine-mode.md's grant-check call site (#1442); thread session id into reconcile-background so its archive sweep's ownership gate actually engages (#1687); fix a compute-then-exit truncation risk in build-review-context.js (#1535); resolve CLAUDE.md's 150-line budget overage (#1634); document orchestrator narration as a third non-violating contract-violation case (#1480); fix spec materialization to land under the run dir, not repo-root work/ (#1484); document real agent-browser v0.27.0 press command support (#1503). Wrap-up/ledger housekeeping batch from continuous pipeline operation: #1475, #1765, #1774, #1775, #1787, #1804, #1806, #1822, #1864, #1865. Plus a whole-branch pre-release review pass: archive-merged.js's directory-tracked-check bug (isTracked() on staged/ matched on ONE tracked file, not all), coordination.js's severity-undefined leak in reconcileSeverity, hasNoUpstreamYet's redundant second git spawn, and two DRY dedups (partitionByOpenLinkedPR, the audit-file archival loop) fixed -- #1980/#1981/#1982 filed as backlog for the review's remaining architectural findings..

## v6.116.0 — Mechanize plan-audit Checks A/B/C + size-headroom into bin/plan-audit.js (#903); harden pre-tool-use worktree/session-ownership + git-plumbing gate coverage (#976, #1012, #1099, #1431); fix #1688 shared-resolver blast radius across its 4 original call sites plus a 5th missed one caught by this release's whole-branch review (#1861), narrowly scoped to avoid a staleness regression, + IL-131 no-remote default-branch resolution (#1688); guard claims-registry writes against undefined-coerced content (#821); hooks.js errors loudly on an unrecognized subcommand instead of silently no-op'ing (#1586); run-state ownership contract docs + CLAUDE.md drift fixes (#1100, #1429, #993); post-teardown re-anchor backstop + feedback Step 3 no-git fallback (#703); reconcile hardening -- move-failed stuck on stale run dirs (#1290), archiveOrphanedMint ENOTEMPTY on a pre-existing archive twin (#1713, #1714), reconcile-cache.json's lastRunAt per-checks-subset map + fresh GitHub-health preflight reuse (#873); materiality digest Defer-reason exception, dedup, and summary surfacing + MCP fingerprint dual-marker for health-sweep dedup (#1279, #1700); resolve stale local branch names against origin before blast-radius (#1592); hoist release-claim.js's run-dir anchoring check before the destructive write (#1710); revert GraphQL owner/repo variables back to -f, not -F (#1724); root-cause #815's missing record-worktree call, regression test only (#1520); route dispatch's cleanup-only teardown call directly through wrap-up instead of flow (#1766)

Mechanize plan-audit Checks A/B/C + size-headroom into bin/plan-audit.js (#903); harden pre-tool-use worktree/session-ownership + git-plumbing gate coverage (#976, #1012, #1099, #1431); fix #1688 shared-resolver blast radius across its 4 original call sites plus a 5th missed one caught by this release's whole-branch review (#1861), narrowly scoped to avoid a staleness regression, + IL-131 no-remote default-branch resolution (#1688); guard claims-registry writes against undefined-coerced content (#821); hooks.js errors loudly on an unrecognized subcommand instead of silently no-op'ing (#1586); run-state ownership contract docs + CLAUDE.md drift fixes (#1100, #1429, #993); post-teardown re-anchor backstop + feedback Step 3 no-git fallback (#703); reconcile hardening -- move-failed stuck on stale run dirs (#1290), archiveOrphanedMint ENOTEMPTY on a pre-existing archive twin (#1713, #1714), reconcile-cache.json's lastRunAt per-checks-subset map + fresh GitHub-health preflight reuse (#873); materiality digest Defer-reason exception, dedup, and summary surfacing + MCP fingerprint dual-marker for health-sweep dedup (#1279, #1700); resolve stale local branch names against origin before blast-radius (#1592); hoist release-claim.js's run-dir anchoring check before the destructive write (#1710); revert GraphQL owner/repo variables back to -f, not -F (#1724); root-cause #815's missing record-worktree call, regression test only (#1520); route dispatch's cleanup-only teardown call directly through wrap-up instead of flow (#1766).

## v6.115.1 — Fix wrap-up Auto-merge short-circuit skipping ledger-file deletion (#939); persist merge-check needs-human verdict so reconciler-side consoleAutoResolve can't override it (#1294); auto-decision-log test-gate failure-cause completeness rule (#1058)

Fix wrap-up Auto-merge short-circuit skipping ledger-file deletion (#939); persist merge-check needs-human verdict so reconciler-side consoleAutoResolve can't override it (#1294); auto-decision-log test-gate failure-cause completeness rule (#1058).

## v6.115.0 — Adopt Fable 5.1 prompting-guide scope, edit, and unattended rules — Working Approach block test-volume and surgical-changes rules, /build implementer injection quoting them verbatim, /routine-kickoff unattended-firing standing constraint (#1809)

Adopt Fable 5.1 prompting-guide scope, edit, and unattended rules — Working Approach block test-volume and surgical-changes rules, /build implementer injection quoting them verbatim, /routine-kickoff unattended-firing standing constraint (#1809).

## v6.114.1 — Hotfix: subagent Working Directory Discipline forbids the `cd` form that trips the harness's permission checker (IL-151)

Hotfix: subagent Working Directory Discipline forbids the `cd` form that trips the harness's permission checker (IL-151).

## v6.114.0 — Adopt-or-create worktree gate for flow multi-spec + dispatch/init/routine reuse (#1711); dispatch bare-drain firing-scoped re-selection exclusion for claim-contest/build-fail non-terminal stops (refs #833); flow multi-spec shared-worktree refusal fix + inherited-run-dir sanctioned-writer cross-reference (refs #1457); backlog-grant-gate 30s timeout concern resolved upstream, no code change (#1669); run-ledger row 1 resolved -- findDuplicate --limit widening already shipped (#1726). Plus a whole-branch pre-release review pass: hooks.js --run anchoring gap closed for an initialized-but-arbitrary directory outside .claude-tweaks/pipelines/ (refs #1566), docs/skill-graph.md missing _shared/worktree-setup.md row added -- #1751/#1752/#1753 filed as backlog for the review's remaining non-blocking findings.

Adopt-or-create worktree gate for flow multi-spec + dispatch/init/routine reuse (#1711); dispatch bare-drain firing-scoped re-selection exclusion for claim-contest/build-fail non-terminal stops (refs #833); flow multi-spec shared-worktree refusal fix + inherited-run-dir sanctioned-writer cross-reference (refs #1457); backlog-grant-gate 30s timeout concern resolved upstream, no code change (#1669); run-ledger row 1 resolved -- findDuplicate --limit widening already shipped (#1726). Plus a whole-branch pre-release review pass: hooks.js --run anchoring gap closed for an initialized-but-arbitrary directory outside .claude-tweaks/pipelines/ (refs #1566), docs/skill-graph.md missing _shared/worktree-setup.md row added -- #1751/#1752/#1753 filed as backlog for the review's remaining non-blocking findings..

## v6.113.0 — Whole-branch batch since v6.111.0: dispatch/queue — bare invocation --budget queue drain for specify/dispatch (#1491, #1492), two-call context pack + reconcile double-run fix (#1542, #1543, #1544), mega-bundle group-size ceiling before headless build (#1557), queue ranking git-ref cache (#1571), headless ceremony-profile derivation (#1545); backlog/refine — single human attention list + refine #N resolver + --reset-breaker (#1489), retire grant mode into refine's headless posture (#1490), byte-ceiling headroom extraction (#1512); reconcile/archive — 3 move-failed stuck run dirs repaired (#1446, #1447, #1649), ad-hoc-standalone eventual-cleanup path (#1604), structurally-stuck escalation path (#1613), stale-interrupted auto-close via shipped-unclosed evidence (#1673), pre-compact live-multi-spec-run false-clean race (#1502); claims — repair-claim.js CLI mirroring release-claim.js (#1608), parseRepo owner/repo traversal guard audited across 8 callers (#1443), claims-git-cas CAS-primitive dedup follow-up (#1466), group claim/release fetch amortization (#1467), dispatch two-call claim-persistence fix (#1486), missing claims-registry entry diagnosis (#1505); worktree/session guards — worktree-always wrap-up-outcomes.tsv commit fix (#1561), classifyOwnership owner-absent foreign-classification fix (#1563), EnterWorktree fresh-baseRef staleness fix (#1464), stale-same-name remote-branch collision (#1470), false-positive complete Bash guard fix (#1651), SessionStart freshly-created-worktree false positive (#1463), pre-tool-use hasMaterializeCommit range bound (#1674), run-integrity torn-down-worktree fallback evidence (#1672); new: /claude-tweaks:sweep orchestrator (#1494), /claude-tweaks:intake braindump gatekeeper (#1704, #1703); misc fixes — github-pr-scan.md graphql -f/-F placeholder bug (#626), materialize.js gh MCP-fallback gap (#1459), file-feedback.js gh ENOBUFS dedup fix (#1564), detectIntegrationModel gh-absent MCP fallback (#1558), grant-veto-window-hours 0 documentation (#1469), specify Key Files generator-module miss (#1321), framing-check declined-rationale encoding (#1276), review-lens degrade-path naming (#1449), wrap-up post-merge curation-fix ordering (#1465), tidy residue needs:decision + committed staged/ + --approve (#1493), webhook trigger live-verify (#1485), LITERAL_TMP_RE placeholder-span fix (#1511), PR #1506/#327 merge-authorization diagnosis (#1507), doc staleness fixes (#1698, #1699), build/worktree-setup pr-early lifecycle push/PR-open fix (#1456), subagent-stop.js contract-violation ownedRun scoping fix (#1425), bookkeeping-stamps gate first-push exemption fix (#1501). Plus a whole-branch pre-release review pass: repair-claim.js path-traversal parity, ad-hoc-standalone archival tracked-entry guard, teardown-run live-worktree refusal fix (#1731, #1736) -- #1732/#1733/#1734/#1737/#1738/#1739 filed as backlog for the review's remaining architectural findings.

Whole-branch batch since v6.111.0: dispatch/queue — bare invocation --budget queue drain for specify/dispatch (#1491, #1492), two-call context pack + reconcile double-run fix (#1542, #1543, #1544), mega-bundle group-size ceiling before headless build (#1557), queue ranking git-ref cache (#1571), headless ceremony-profile derivation (#1545); backlog/refine — single human attention list + refine #N resolver + --reset-breaker (#1489), retire grant mode into refine's headless posture (#1490), byte-ceiling headroom extraction (#1512); reconcile/archive — 3 move-failed stuck run dirs repaired (#1446, #1447, #1649), ad-hoc-standalone eventual-cleanup path (#1604), structurally-stuck escalation path (#1613), stale-interrupted auto-close via shipped-unclosed evidence (#1673), pre-compact live-multi-spec-run false-clean race (#1502); claims — repair-claim.js CLI mirroring release-claim.js (#1608), parseRepo owner/repo traversal guard audited across 8 callers (#1443), claims-git-cas CAS-primitive dedup follow-up (#1466), group claim/release fetch amortization (#1467), dispatch two-call claim-persistence fix (#1486), missing claims-registry entry diagnosis (#1505); worktree/session guards — worktree-always wrap-up-outcomes.tsv commit fix (#1561), classifyOwnership owner-absent foreign-classification fix (#1563), EnterWorktree fresh-baseRef staleness fix (#1464), stale-same-name remote-branch collision (#1470), false-positive complete Bash guard fix (#1651), SessionStart freshly-created-worktree false positive (#1463), pre-tool-use hasMaterializeCommit range bound (#1674), run-integrity torn-down-worktree fallback evidence (#1672); new: /claude-tweaks:sweep orchestrator (#1494), /claude-tweaks:intake braindump gatekeeper (#1704, #1703); misc fixes — github-pr-scan.md graphql -f/-F placeholder bug (#626), materialize.js gh MCP-fallback gap (#1459), file-feedback.js gh ENOBUFS dedup fix (#1564), detectIntegrationModel gh-absent MCP fallback (#1558), grant-veto-window-hours 0 documentation (#1469), specify Key Files generator-module miss (#1321), framing-check declined-rationale encoding (#1276), review-lens degrade-path naming (#1449), wrap-up post-merge curation-fix ordering (#1465), tidy residue needs:decision + committed staged/ + --approve (#1493), webhook trigger live-verify (#1485), LITERAL_TMP_RE placeholder-span fix (#1511), PR #1506/#327 merge-authorization diagnosis (#1507), doc staleness fixes (#1698, #1699), build/worktree-setup pr-early lifecycle push/PR-open fix (#1456), subagent-stop.js contract-violation ownedRun scoping fix (#1425), bookkeeping-stamps gate first-push exemption fix (#1501). Plus a whole-branch pre-release review pass: repair-claim.js path-traversal parity, ad-hoc-standalone archival tracked-entry guard, teardown-run live-worktree refusal fix (#1731, #1736) -- #1732/#1733/#1734/#1737/#1738/#1739 filed as backlog for the review's remaining architectural findings..

## v6.112.0 — Whole-branch batch since v6.111.0: dispatch/queue — bare invocation --budget queue drain for specify/dispatch (#1491, #1492), two-call context pack + reconcile double-run fix (#1542, #1543, #1544), mega-bundle group-size ceiling before headless build (#1557), queue ranking git-ref cache (#1571), headless ceremony-profile derivation (#1545); backlog/refine — single human attention list + refine #N resolver + --reset-breaker (#1489), retire grant mode into refine's headless posture (#1490), byte-ceiling headroom extraction (#1512); reconcile/archive — 3 move-failed stuck run dirs repaired (#1446, #1447, #1649), ad-hoc-standalone eventual-cleanup path (#1604), structurally-stuck escalation path (#1613), stale-interrupted auto-close via shipped-unclosed evidence (#1673), pre-compact live-multi-spec-run false-clean race (#1502); claims — repair-claim.js CLI mirroring release-claim.js (#1608), parseRepo owner/repo traversal guard audited across 8 callers (#1443), claims-git-cas CAS-primitive dedup follow-up (#1466), group claim/release fetch amortization (#1467), dispatch two-call claim-persistence fix (#1486), missing claims-registry entry diagnosis (#1505); worktree/session guards — worktree-always wrap-up-outcomes.tsv commit fix (#1561), classifyOwnership owner-absent foreign-classification fix (#1563), EnterWorktree fresh-baseRef staleness fix (#1464), stale-same-name remote-branch collision (#1470), false-positive complete Bash guard fix (#1651), SessionStart freshly-created-worktree false positive (#1463), pre-tool-use hasMaterializeCommit range bound (#1674), run-integrity torn-down-worktree fallback evidence (#1672); new: /claude-tweaks:sweep orchestrator (#1494), /claude-tweaks:intake braindump gatekeeper (#1704, #1703); misc fixes — github-pr-scan.md graphql -f/-F placeholder bug (#626), materialize.js gh MCP-fallback gap (#1459), file-feedback.js gh ENOBUFS dedup fix (#1564), detectIntegrationModel gh-absent MCP fallback (#1558), grant-veto-window-hours 0 documentation (#1469), specify Key Files generator-module miss (#1321), framing-check declined-rationale encoding (#1276), review-lens degrade-path naming (#1449), wrap-up post-merge curation-fix ordering (#1465), tidy residue needs:decision + committed staged/ + --approve (#1493), webhook trigger live-verify (#1485), LITERAL_TMP_RE placeholder-span fix (#1511), PR #1506/#327 merge-authorization diagnosis (#1507), doc staleness fixes (#1698, #1699), build/worktree-setup pr-early lifecycle push/PR-open fix (#1456), subagent-stop.js contract-violation ownedRun scoping fix (#1425), bookkeeping-stamps gate first-push exemption fix (#1501). Plus a whole-branch pre-release review pass: repair-claim.js path-traversal parity, ad-hoc-standalone archival tracked-entry guard, teardown-run live-worktree refusal fix (#1731, #1736) -- #1732/#1733/#1734/#1737/#1738/#1739 filed as backlog for the review's remaining architectural findings.

Whole-branch batch since v6.111.0: dispatch/queue — bare invocation --budget queue drain for specify/dispatch (#1491, #1492), two-call context pack + reconcile double-run fix (#1542, #1543, #1544), mega-bundle group-size ceiling before headless build (#1557), queue ranking git-ref cache (#1571), headless ceremony-profile derivation (#1545); backlog/refine — single human attention list + refine #N resolver + --reset-breaker (#1489), retire grant mode into refine's headless posture (#1490), byte-ceiling headroom extraction (#1512); reconcile/archive — 3 move-failed stuck run dirs repaired (#1446, #1447, #1649), ad-hoc-standalone eventual-cleanup path (#1604), structurally-stuck escalation path (#1613), stale-interrupted auto-close via shipped-unclosed evidence (#1673), pre-compact live-multi-spec-run false-clean race (#1502); claims — repair-claim.js CLI mirroring release-claim.js (#1608), parseRepo owner/repo traversal guard audited across 8 callers (#1443), claims-git-cas CAS-primitive dedup follow-up (#1466), group claim/release fetch amortization (#1467), dispatch two-call claim-persistence fix (#1486), missing claims-registry entry diagnosis (#1505); worktree/session guards — worktree-always wrap-up-outcomes.tsv commit fix (#1561), classifyOwnership owner-absent foreign-classification fix (#1563), EnterWorktree fresh-baseRef staleness fix (#1464), stale-same-name remote-branch collision (#1470), false-positive complete Bash guard fix (#1651), SessionStart freshly-created-worktree false positive (#1463), pre-tool-use hasMaterializeCommit range bound (#1674), run-integrity torn-down-worktree fallback evidence (#1672); new: /claude-tweaks:sweep orchestrator (#1494), /claude-tweaks:intake braindump gatekeeper (#1704, #1703); misc fixes — github-pr-scan.md graphql -f/-F placeholder bug (#626), materialize.js gh MCP-fallback gap (#1459), file-feedback.js gh ENOBUFS dedup fix (#1564), detectIntegrationModel gh-absent MCP fallback (#1558), grant-veto-window-hours 0 documentation (#1469), specify Key Files generator-module miss (#1321), framing-check declined-rationale encoding (#1276), review-lens degrade-path naming (#1449), wrap-up post-merge curation-fix ordering (#1465), tidy residue needs:decision + committed staged/ + --approve (#1493), webhook trigger live-verify (#1485), LITERAL_TMP_RE placeholder-span fix (#1511), PR #1506/#327 merge-authorization diagnosis (#1507), doc staleness fixes (#1698, #1699), build/worktree-setup pr-early lifecycle push/PR-open fix (#1456), subagent-stop.js contract-violation ownedRun scoping fix (#1425), bookkeeping-stamps gate first-push exemption fix (#1501). Plus a whole-branch pre-release review pass: repair-claim.js path-traversal parity, ad-hoc-standalone archival tracked-entry guard, teardown-run live-worktree refusal fix (#1731, #1736) -- #1732/#1733/#1734/#1737/#1738/#1739 filed as backlog for the review's remaining architectural findings..

## v6.111.0 — compare-shell: restyle the judged candidate when a tweak lever moves (#1336); sweep capture's headless absorb bar (#1296); document escalate-residue.js's minimal-label posture (#1216); fix stale redTip claim in docs/reconcile-checks.md

compare-shell: restyle the judged candidate when a tweak lever moves (#1336); sweep capture's headless absorb bar (#1296); document escalate-residue.js's minimal-label posture (#1216); fix stale redTip claim in docs/reconcile-checks.md.

## v6.110.1 — Fix ENOBUFS crash in backlog-grant-gate.js gh/git runners (#1658); consolidate maxBuffer literal into shared-primitives.js and drop a risky timeout per review (#1661)

Fix ENOBUFS crash in backlog-grant-gate.js gh/git runners (#1658); consolidate maxBuffer literal into shared-primitives.js and drop a risky timeout per review (#1661).

## v6.110.0 — Merged-record batch: resolve-policy merge-verification/integration-model dedup regression-testable (#604); tidy net-empty branches canonical section (#613); auto-decision-log.md Entry schema CLI signature fix (#815); init pnpm node_modules permission allowlist (#836); build: extract plan-authoring checks + Common Step 2 dispatch detail into lazy-loaded sub-files (#897); in-flight-tombstone claim stop wired into Settle/gh-absent MCP transport (#974); hooks.js subcommand --help-as-real-argument guard (#1143); archiveRunDir multi-pair commit-failure revert test coverage (#1214); AskUserQuestion background-dispatch narration rule (#1219); review-console.md Step 10 populates verify-expectations.json issues key (#1223); dispatch groupByFileOverlap false-giant-bundle fix via directory-level Key Files tokens (#1228); wrap-up ledger closeout for #1308 (#1308); recent-commit overlap check for health-sweep/capture filing (#1316); gh-absent MCP fallback for backlog grant mode (#1352); pr-early run lifecycle missing success-path decisions.md trail (#1356); skill-prose-conformance-tests Instances list fix (#1359); #1259 contract-violation dispatch site confirmed third-party-exempt (#1368); tidy Yours-section actionable commands + why-not-auto reasoning (#1383); events.jsonl cross-run contamination fix via worktree-aware fallback attribution (#1410); mcpReachable override wired into resolve-policy.js CLI (#1421). Plus a whole-branch pre-release review pass: policy-derived-defaults.js local-merge pin defeat under mcpReachable, close-run foreign-worktree reporting regression, tidy-report-lint condensed-surface Yours-row gap, runGitAsync stderr shape parity, and a preflight.test.js flake removal (#1655) -- #1652/#1653/#1654 filed as backlog for the review's remaining architectural findings.

Merged-record batch: resolve-policy merge-verification/integration-model dedup regression-testable (#604); tidy net-empty branches canonical section (#613); auto-decision-log.md Entry schema CLI signature fix (#815); init pnpm node_modules permission allowlist (#836); build: extract plan-authoring checks + Common Step 2 dispatch detail into lazy-loaded sub-files (#897); in-flight-tombstone claim stop wired into Settle/gh-absent MCP transport (#974); hooks.js subcommand --help-as-real-argument guard (#1143); archiveRunDir multi-pair commit-failure revert test coverage (#1214); AskUserQuestion background-dispatch narration rule (#1219); review-console.md Step 10 populates verify-expectations.json issues key (#1223); dispatch groupByFileOverlap false-giant-bundle fix via directory-level Key Files tokens (#1228); wrap-up ledger closeout for #1308 (#1308); recent-commit overlap check for health-sweep/capture filing (#1316); gh-absent MCP fallback for backlog grant mode (#1352); pr-early run lifecycle missing success-path decisions.md trail (#1356); skill-prose-conformance-tests Instances list fix (#1359); #1259 contract-violation dispatch site confirmed third-party-exempt (#1368); tidy Yours-section actionable commands + why-not-auto reasoning (#1383); events.jsonl cross-run contamination fix via worktree-aware fallback attribution (#1410); mcpReachable override wired into resolve-policy.js CLI (#1421). Plus a whole-branch pre-release review pass: policy-derived-defaults.js local-merge pin defeat under mcpReachable, close-run foreign-worktree reporting regression, tidy-report-lint condensed-surface Yours-row gap, runGitAsync stderr shape parity, and a preflight.test.js flake removal (#1655) -- #1652/#1653/#1654 filed as backlog for the review's remaining architectural findings..

## v6.109.1 — Statusline: Nerd Font octocat glyph replaces the octopus emoji; the project-folder link gains a trailing slash so it opens the folder itself

Statusline: Nerd Font octocat glyph replaces the octopus emoji; the project-folder link gains a trailing slash so it opens the folder itself.

## v6.109.0 — Statusline: project-name segment is now clickable — the name opens the local folder (OSC 8 file:// link, Finder/Explorer), and an octopus glyph appears when origin is a github.com remote, opening the repo page. Merged-record batch also carried: label-rename CHANGELOG ops note (#255); run-integrity repoRootOf coupling test (#374); EnterWorktree PostToolUse dead-code check (#457); deferred live-verification AC documentation (#769); local-merge auto-mode finishing-a-development-branch awareness (#771); issue-claims lock-read 404 branch spellout + tidy claim-read migration (#780); auto-decision-log degrade-trace SKIP entries adopted in /build (#904); session temp-root convention sweep (#923); decision-doc staleness fixes (#1197, #1198); materialize.js main-checkout-anchored --run-dir (#1210); build-review-context tmp-deny collision fix (#1213); wrap-up engine lookup/parsing dedup (#1237); tidy digest-sweep dispatch wiring (#1273); stale .superpowers/sdd plan debris cleared (#1307); resolve-blockers per-blocker open state (#1309); compute-then-exit truncation fixes in release.js/review-coordination.js (#1313); veto-window-hours resolver fallback fix (#1315); teardown-run archive path doubling fix (#1323); wrap-up standalone-run friction-events backfill (#1333); friction-events test-fixture pollution filter (#1337); declined-learning store Minor-findings sweep (#1399); skill-graph table conformance lint (#1432); specShapedBody replacement-string splice fix (#1435); needs:decision residue sweep (#1488).

Statusline: project-name segment is now clickable — the name opens the local folder (OSC 8 file:// link, Finder/Explorer), and an octopus glyph appears when origin is a github.com remote, opening the repo page. Merged-record batch also carried: label-rename CHANGELOG ops note (#255); run-integrity repoRootOf coupling test (#374); EnterWorktree PostToolUse dead-code check (#457); deferred live-verification AC documentation (#769); local-merge auto-mode finishing-a-development-branch awareness (#771); issue-claims lock-read 404 branch spellout + tidy claim-read migration (#780); auto-decision-log degrade-trace SKIP entries adopted in /build (#904); session temp-root convention sweep (#923); decision-doc staleness fixes (#1197, #1198); materialize.js main-checkout-anchored --run-dir (#1210); build-review-context tmp-deny collision fix (#1213); wrap-up engine lookup/parsing dedup (#1237); tidy digest-sweep dispatch wiring (#1273); stale .superpowers/sdd plan debris cleared (#1307); resolve-blockers per-blocker open state (#1309); compute-then-exit truncation fixes in release.js/review-coordination.js (#1313); veto-window-hours resolver fallback fix (#1315); teardown-run archive path doubling fix (#1323); wrap-up standalone-run friction-events backfill (#1333); friction-events test-fixture pollution filter (#1337); declined-learning store Minor-findings sweep (#1399); skill-graph table conformance lint (#1432); specShapedBody replacement-string splice fix (#1435); needs:decision residue sweep (#1488)..

## v6.108.0 — Merged-PR batch: claims-registry transport consolidation onto git-CAS with contents-API fallback (#787); veto-window maturation for machine-granted auto:merge grants (#309); merge-check needs-human carveout takes precedence over consoleAutoResolve (#1179); dispatch worktree-entry cwd-pinned-subagent fallback (#447); untrusted-record-content contract extended to grant-check (#1391, #1119); trust-table.md routes through session scratchpad instead of bare /tmp (#1386); fetch-sub-issues.js gains --resolve-retries, migrating the retry ladders (#1153); harness-health detects a bypassed CLAUDE.md pipeline override (#809); dispatch grouping excludes bare-directory Key Files entries from union bridging (#1420); tidy scan-procedures dirty-worktree override fix (#1424); context.js acquireRunStateLock not-vulnerable documentation (#1348); specify decomposition-mode.md split under the 40KB ceiling (#611); wrap-up light fragment routing fast-path (#797); review Risk-Marker Verification sub-check for self-flagged-risk specs (#361, #362); harness-health-analysis check-9 snippet zsh nomatch abort fix (#1292); pre-release whole-branch review fix batch hardening the claims/release-claim safety net (writeTombstone ghApi classification, unreadable re-verification fallthrough, git-CAS exhausted-retry fallback, FETCH_HEAD race, self-write misclassification)

Merged-PR batch: claims-registry transport consolidation onto git-CAS with contents-API fallback (#787); veto-window maturation for machine-granted auto:merge grants (#309); merge-check needs-human carveout takes precedence over consoleAutoResolve (#1179); dispatch worktree-entry cwd-pinned-subagent fallback (#447); untrusted-record-content contract extended to grant-check (#1391, #1119); trust-table.md routes through session scratchpad instead of bare /tmp (#1386); fetch-sub-issues.js gains --resolve-retries, migrating the retry ladders (#1153); harness-health detects a bypassed CLAUDE.md pipeline override (#809); dispatch grouping excludes bare-directory Key Files entries from union bridging (#1420); tidy scan-procedures dirty-worktree override fix (#1424); context.js acquireRunStateLock not-vulnerable documentation (#1348); specify decomposition-mode.md split under the 40KB ceiling (#611); wrap-up light fragment routing fast-path (#797); review Risk-Marker Verification sub-check for self-flagged-risk specs (#361, #362); harness-health-analysis check-9 snippet zsh nomatch abort fix (#1292); pre-release whole-branch review fix batch hardening the claims/release-claim safety net (writeTombstone ghApi classification, unreadable re-verification fallthrough, git-CAS exhausted-retry fallback, FETCH_HEAD race, self-write misclassification).

## v6.107.0 — Batch: dispatch fixes (#989, #1118, #1365), grant-mode CLI + docs (#1384, #1385, #1387, #1388), payload boundary test (#419), flake adjudication (#882), untrusted-content hardening (#1274, #1275), demo/verification gates (#808, #1194), feedback tooling (#834, #835, #1094), run-dir/archival fixes (#990, #1073, #1376), policy audit (#839), declined-learning store (#1033), console teardown fix (#819), changelog gate fix (#1373)

Batch: dispatch fixes (#989, #1118, #1365), grant-mode CLI + docs (#1384, #1385, #1387, #1388), payload boundary test (#419), flake adjudication (#882), untrusted-content hardening (#1274, #1275), demo/verification gates (#808, #1194), feedback tooling (#834, #835, #1094), run-dir/archival fixes (#990, #1073, #1376), policy audit (#839), declined-learning store (#1033), console teardown fix (#819), changelog gate fix (#1373).

## v6.106.0 — Bookkeeping-stamps gate hardened — deny a covered write when record-worktree/record-pr never stamped run-state.json after materialize, IL-131 (#991); strengthen the record-worktree branch with a ctx.ownedRun foreign-session signal (#1259). Subagent fan-out contract: pin the single-assistant-message rule and cite it at 9 dispatch sites, closing the 18-serial-agent defect class (#649). framing-check: weigh supplied ## Gotchas evidence when re-judging a previously-flagged record (#772); close the untrusted-content boundary's escapable-delimiter and verdict-parse holes (#1041). Materiality floor: new contract + digest + tidy sweep (#1261), migrate the ten exhaust channels onto it (#1262), and carry the Original-request placeholder exemption through shapeGate (#1240). /specify: decomposition collapse rules (#1263); /capture: absorb-by-default (#1264). Archival/residue fix wave — remove the existence-only archive-skip, add revert-on-mid-loop-failure and restore concurrent-archival protection (#1103); materialize.js now writes work/{n}-spec.md under the main-checkout-anchored --run-dir, never inside the invoking worktree (#1158); fix residue.js's suiteRun() ENOBUFS false-failure on large passing suites (#1160); pin the no-judge-commit rule and serial-commit pass, attributing Initiative-Fix commits to the controller (#1140); pipeline-run archival residue sweep (#1164). Consolidate 6 CLIs onto the canonical parseRepo (#1177). Also: /tidy scan step for orphaned docs/plans/*-ledger.md files (#113); code-health durable wontfix fork decision synced to health-state.md (#171); routine notifications field + empirical-blocker docs + build-time record snapshots (#68, #211); track-issue-fixes.yml edge-case hardening (#326); demo verdict provenance distinguishing batch sign-off from walkthrough-backed approval (#431); dispatched /flow no longer silently skips the worktree stamp + PR bootstrap (#778); release-claim.js gets a distinct exit code for an unreadable/corrupt claim blob (#817); PR body HTML-comment MCP-strip root cause + dual-marker fallback (#929); assess-agent-autonomy SKILL.md router trimmed ~21% plus merge-check plugin-repo-detection fix (#739, #116); staged-inventory reconciliation ledger resolved (#1269); also #257, #352, #357, #434, #614, #735, #759, #1034, #1051, #1059, #1060, #1068, #1123, #1129, #1130, #1131, #1137, #1138, #1139, #1145, #1146, #1147, #1148, #1167, #1170, #1171, #1172, #1174, #1175, #1176, #1181, #1183, #1184, #1185, #1186, #1207, #1248, #1250, #1270, #1295, #1297, #1305. Plus a whole-branch pre-release review pass (specify red-team's stage-item.js/log-decision.js call fixed to not fire with no run directory; docs/plugin-structure.md's stale --run subcommand count and health-core listing; 4 fan-out sites missing the #649 citation; a stale repo-resolve.js header comment; 9 orphaned merged-issue ledgers removed).

Bookkeeping-stamps gate hardened — deny a covered write when record-worktree/record-pr never stamped run-state.json after materialize, IL-131 (#991); strengthen the record-worktree branch with a ctx.ownedRun foreign-session signal (#1259). Subagent fan-out contract: pin the single-assistant-message rule and cite it at 9 dispatch sites, closing the 18-serial-agent defect class (#649). framing-check: weigh supplied ## Gotchas evidence when re-judging a previously-flagged record (#772); close the untrusted-content boundary's escapable-delimiter and verdict-parse holes (#1041). Materiality floor: new contract + digest + tidy sweep (#1261), migrate the ten exhaust channels onto it (#1262), and carry the Original-request placeholder exemption through shapeGate (#1240). /specify: decomposition collapse rules (#1263); /capture: absorb-by-default (#1264). Archival/residue fix wave — remove the existence-only archive-skip, add revert-on-mid-loop-failure and restore concurrent-archival protection (#1103); materialize.js now writes work/{n}-spec.md under the main-checkout-anchored --run-dir, never inside the invoking worktree (#1158); fix residue.js's suiteRun() ENOBUFS false-failure on large passing suites (#1160); pin the no-judge-commit rule and serial-commit pass, attributing Initiative-Fix commits to the controller (#1140); pipeline-run archival residue sweep (#1164). Consolidate 6 CLIs onto the canonical parseRepo (#1177). Also: /tidy scan step for orphaned docs/plans/*-ledger.md files (#113); code-health durable wontfix fork decision synced to health-state.md (#171); routine notifications field + empirical-blocker docs + build-time record snapshots (#68, #211); track-issue-fixes.yml edge-case hardening (#326); demo verdict provenance distinguishing batch sign-off from walkthrough-backed approval (#431); dispatched /flow no longer silently skips the worktree stamp + PR bootstrap (#778); release-claim.js gets a distinct exit code for an unreadable/corrupt claim blob (#817); PR body HTML-comment MCP-strip root cause + dual-marker fallback (#929); assess-agent-autonomy SKILL.md router trimmed ~21% plus merge-check plugin-repo-detection fix (#739, #116); staged-inventory reconciliation ledger resolved (#1269); also #257, #352, #357, #434, #614, #735, #759, #1034, #1051, #1059, #1060, #1068, #1123, #1129, #1130, #1131, #1137, #1138, #1139, #1145, #1146, #1147, #1148, #1167, #1170, #1171, #1172, #1174, #1175, #1176, #1181, #1183, #1184, #1185, #1186, #1207, #1248, #1250, #1270, #1295, #1297, #1305. Plus a whole-branch pre-release review pass (specify red-team's stage-item.js/log-decision.js call fixed to not fire with no run directory; docs/plugin-structure.md's stale --run subcommand count and health-core listing; 4 fan-out sites missing the #649 citation; a stale repo-resolve.js header comment; 9 orphaned merged-issue ledgers removed)..

## v6.105.0 — Wrap-up verify verb (#900) and closure-gate hardening, autonomy-ceiling auto-resolve for backlog batch-confirm (#1178), session-tmp-root shared-contract migration (#266), design-wrapper compare-shell template+seeder (#1203) and visual-decision contract rewrite (#1204) on the visual-decide serve-and-capture CLI (#1202/#1205), overview per-stage batch commands (#1101), apply-refine-labels empty --run fix (#1173), and 4 whole-branch-review correctness fixes (#1229-#1232); also carries #172, #230, #316, #343, #344, #345, #652, #899

Wrap-up verify verb (#900) and closure-gate hardening, autonomy-ceiling auto-resolve for backlog batch-confirm (#1178), session-tmp-root shared-contract migration (#266), design-wrapper compare-shell template+seeder (#1203) and visual-decision contract rewrite (#1204) on the visual-decide serve-and-capture CLI (#1202/#1205), overview per-stage batch commands (#1101), apply-refine-labels empty --run fix (#1173), and 4 whole-branch-review correctness fixes (#1229-#1232); also carries #172, #230, #316, #343, #344, #345, #652, #899.

## v6.104.1 — Whole-branch pre-release review fixes (hooks.js worktree-local-fallback disclosure, declined-learning store race + atomic writes, sweep-shadow TOCTOU race, fetch-sub-issues zero-arg contract, pr-state bulk-query pagination guard, code-health dot-dir scan-failure fail-safe, worktree-name empty-segment fix, wrap-up-residue-pr sweep backstop, repo-resolve/json-store dedup); reconcile archival catch-up also carries #244, #478, #486, #522, #959

Whole-branch pre-release review fixes (hooks.js worktree-local-fallback disclosure, declined-learning store race + atomic writes, sweep-shadow TOCTOU race, fetch-sub-issues zero-arg contract, pr-state bulk-query pagination guard, code-health dot-dir scan-failure fail-safe, worktree-name empty-segment fix, wrap-up-residue-pr sweep backstop, repo-resolve/json-store dedup); reconcile archival catch-up also carries #244, #478, #486, #522, #959.

## v6.104.0 — Review-gated batch: pre-release fixes — legacy-root artifact auto-delete capped at record (#1078), env-flag git gate bypass closed incl. attached -C form + EnterWorktree PostToolUse seam registered (#590); specify parent-record guard (#1071); multispec boundary freshness gate (#1076); QA artifact relocation + residue probe (#1077); backlog refine batch-dispatch (#844); declined-learning fingerprint store (#849); batched sub-issue fetch (#1097); classifyOwnership predicate (#1098); reconcile bulk PR + archive-branches screens (#1082, #1083); pr-state prefer-open (#664); also #194, #196, #205, #227, #231, #355, #375, #380, #435, #458, #488, #499, #539, #549, #550, #551, #596, #628, #642, #657, #659, #660, #672, #696, #706, #786, #802, #814, #826, #827, #838, #843, #951, #1011, #1065

Review-gated batch: pre-release fixes — legacy-root artifact auto-delete capped at record (#1078), env-flag git gate bypass closed incl. attached -C form + EnterWorktree PostToolUse seam registered (#590); specify parent-record guard (#1071); multispec boundary freshness gate (#1076); QA artifact relocation + residue probe (#1077); backlog refine batch-dispatch (#844); declined-learning fingerprint store (#849); batched sub-issue fetch (#1097); classifyOwnership predicate (#1098); reconcile bulk PR + archive-branches screens (#1082, #1083); pr-state prefer-open (#664); also #194, #196, #205, #227, #231, #355, #375, #380, #435, #458, #488, #499, #539, #549, #550, #551, #596, #628, #642, #657, #659, #660, #672, #696, #706, #786, #802, #814, #826, #827, #838, #843, #951, #1011, #1065.

## v6.103.0 — Merged-PR batch: worktree-always gate verb-aware read-only allowlist + delete-only push exemption (#658); non-canonical run-dir timestamps surfaced in reconcile, dash format pinned at mint (#848); /help acceptance-queue local-files twin (#203); anchored-staged-path invariant hoisted into pipeline-run-dir.md (#737); specify option-block cost/effort/churn admissibility rule (#639); design-wrapper explore layout-scope render-set widened

Merged-PR batch: worktree-always gate verb-aware read-only allowlist + delete-only push exemption (#658); non-canonical run-dir timestamps surfaced in reconcile, dash format pinned at mint (#848); /help acceptance-queue local-files twin (#203); anchored-staged-path invariant hoisted into pipeline-run-dir.md (#737); specify option-block cost/effort/churn admissibility rule (#639); design-wrapper explore layout-scope render-set widened.

## v6.102.0 — Headless shaping unit: specify next mode with framing-check guard and shaped:headless label (#967, #968), grant-gate oversight floor for shaped:headless records (#969), specify routine template + fleet row 9 (#970); dispatch local-merge resume question-string template (#545); help policy mode renders Shape-B derived defaults as computed (#636); build plan-authoring checks extracted to sub-file (ceiling breach)

Headless shaping unit: specify next mode with framing-check guard and shaped:headless label (#967, #968), grant-gate oversight floor for shaped:headless records (#969), specify routine template + fleet row 9 (#970); dispatch local-merge resume question-string template (#545); help policy mode renders Shape-B derived defaults as computed (#636); build plan-authoring checks extracted to sub-file (ceiling breach).

## v6.101.0 — Merged-PR batch: one-off Routine cadence via run_once_at, exempt from the daily cap (#212); bin/stage-item.js staged/ writer CLI (#637); reconcile archive-tag namespace collision fix with injective suffix encoding (#548); statusline wrapper honors CLAUDE_CONFIG_DIR (#633); Subagent Contract path-reference fix (#744); dispatch resume-gate no-carve-out rationale

Merged-PR batch: one-off Routine cadence via run_once_at, exempt from the daily cap (#212); bin/stage-item.js staged/ writer CLI (#637); reconcile archive-tag namespace collision fix with injective suffix encoding (#548); statusline wrapper honors CLAUDE_CONFIG_DIR (#633); Subagent Contract path-reference fix (#744); dispatch resume-gate no-carve-out rationale.

## v6.100.2 — Merged-PR batch: CLAUDE.md/template writing-plans contradiction narrowed to multi-phase files (#643); stray NUL byte stripped from initiative-budget.js + payload UTF-8 conformance guard (#859); eval fixtures frozen at pre-6.48.0 policy shape (#631); ADR-0010 stale Consequences bullet fix

Merged-PR batch: CLAUDE.md/template writing-plans contradiction narrowed to multi-phase files (#643); stray NUL byte stripped from initiative-budget.js + payload UTF-8 conformance guard (#859); eval fixtures frozen at pre-6.48.0 policy shape (#631); ADR-0010 stale Consequences bullet fix.

## v6.100.1 — Merged-PR batch: worktree gate same-command shell-variable resolution (#630); cloud-setup drift check resolves sha-pinned catalog entries (#860 follow-up); backlog overview needsYou overlay skips parent records (#766); Shape 2 prose-only trigger false-premise guard; IL-141/IL-115 citation fixes

Merged-PR batch: worktree gate same-command shell-variable resolution (#630); cloud-setup drift check resolves sha-pinned catalog entries (#860 follow-up); backlog overview needsYou overlay skips parent records (#766); Shape 2 prose-only trigger false-premise guard; IL-141/IL-115 citation fixes.

## v6.100.0 — Merged-PR batch: reconcile compact default output + --json (#638); worktree PreToolUse guard over-match fix (#861); worktree-always write-shape docs (#640); RENAMED_KEYS conformance pin (#629); auto-mode severity ceiling vocabulary (#332); capture duplicate-CLI cross-session signal (#789); archiveRunDir engine-state residue (#893); resolve-profile session-failure blacklist follow-ups parked (#841); ledger post-hoc drift fast-lane (#879); tidy scan-procedures gh-absent description fix (#172 follow-up); EnterWorktree retry branch-collision fast-lane; verify-mode entry-grammar dedup

Merged-PR batch: reconcile compact default output + --json (#638); worktree PreToolUse guard over-match fix (#861); worktree-always write-shape docs (#640); RENAMED_KEYS conformance pin (#629); auto-mode severity ceiling vocabulary (#332); capture duplicate-CLI cross-session signal (#789); archiveRunDir engine-state residue (#893); resolve-profile session-failure blacklist follow-ups parked (#841); ledger post-hoc drift fast-lane (#879); tidy scan-procedures gh-absent description fix (#172 follow-up); EnterWorktree retry branch-collision fast-lane; verify-mode entry-grammar dedup.

## v6.99.0 — Dispatch batch: routine pause/resume + sampling floor for the trust ladder (#213, #310); github-pr-scan MCP fallback (#172); Section E ownership-check fix (#226); Impeccable Rule 5 fail/skip prose (#206); mutation-probe discipline for test tasks (#250); residue-probe header restoration + wrap-up prose fixes (#229); docs/donts.md IL-nn dedup + grammar fix (#244); multi-spec.md #724 budget fix

Dispatch batch: routine pause/resume + sampling floor for the trust ladder (#213, #310); github-pr-scan MCP fallback (#172); Section E ownership-check fix (#226); Impeccable Rule 5 fail/skip prose (#206); mutation-probe discipline for test tasks (#250); residue-probe header restoration + wrap-up prose fixes (#229); docs/donts.md IL-nn dedup + grammar fix (#244); multi-spec.md #724 budget fix.

## v6.98.1 — Windows: hide console windows on the reconcile lib's own gh/git spawns — completes the v6.98.0 fix (#931, PR #955)

Windows: hide console windows on the reconcile lib's own gh/git spawns — completes the v6.98.0 fix (#931, PR #955).

## v6.98.0 — Windows: hide console windows on background reconcile git subprocesses — ends the WT window storm; blast-radius CLI (#888), transport-aware autonomy gathers (#889), verify.js runner (#892), calibration readers + report (#901), run-archival enumeration + archive-run verb (#902), tidy unfiled-drafts backstop (#905), reversibility-tiered console patch display (#906)

Windows: hide console windows on background reconcile git subprocesses — ends the WT window storm; blast-radius CLI (#888), transport-aware autonomy gathers (#889), verify.js runner (#892), calibration readers + report (#901), run-archival enumeration + archive-run verb (#902), tidy unfiled-drafts backstop (#905), reversibility-tiered console patch display (#906).

## v6.97.0 — Review objective-audit batch — SKILL.md dispatcher split, dispatch-template lazy-load fix, collision-free scratch dirs, build-review-context + review-coordination CLIs, verify-pass stamp, low-tier single-read; design-detect.js extraction, /deepen objective fruits, scope-resolution ladder, ledger ops-triage contract

Review objective-audit batch — SKILL.md dispatcher split, dispatch-template lazy-load fix, collision-free scratch dirs, build-review-context + review-coordination CLIs, verify-pass stamp, low-tier single-read; design-detect.js extraction, /deepen objective fruits, scope-resolution ladder, ledger ops-triage contract.

### also carried in this build

Records #552 (merge `31850b64`) and #890 (merge `68bea79e`) reached `main` under v6.97.0 without
a bump of their own — the release step that would have written them up never ran, so the build
that first carried them is numbered for other work. Backfilled after the fact.

## v6.96.0 — Reconcile() latency reduction, fast-lane transcript-judge extraction, backlog trust-signal + merge-lane circuit breaker, and an 8-finding pre-release review-fix batch

Reconcile() latency reduction, fast-lane transcript-judge extraction, backlog trust-signal + merge-lane circuit breaker, and an 8-finding pre-release review-fix batch.

## v6.95.0 — Cut plugin payload over to plugin/ with git-subdir marketplace source

Cut plugin payload over to plugin/ with git-subdir marketplace source.

## v6.94.0 — Hand-scripted procedure CLIs — release-claim + log-decision with anchoring guards (#686); multi-spec run infrastructure — spec-status/manifest atomic writes, sanitizeWorktreeName, two-AskUserQuestion-stop cap, PR-first console merge-decision fold (#687-#693); Multi-Spec Review Console applied fixes for #741-#743; capture --batch multi-entry filing + character-budget cap + session-scoped temp paths (#781, #783, #784); bare /feedback session-evaluation guarantee + rubric sharpening (#785, #805); backlog refine dependency-repair log fix (#792); anchoring-guard bypass fixes in run-dir/decisions.md structural checks (#813)

Hand-scripted procedure CLIs — release-claim + log-decision with anchoring guards (#686); multi-spec run infrastructure — spec-status/manifest atomic writes, sanitizeWorktreeName, two-AskUserQuestion-stop cap, PR-first console merge-decision fold (#687-#693); Multi-Spec Review Console applied fixes for #741-#743; capture --batch multi-entry filing + character-budget cap + session-scoped temp paths (#781, #783, #784); bare /feedback session-evaluation guarantee + rubric sharpening (#785, #805); backlog refine dependency-repair log fix (#792); anchoring-guard bypass fixes in run-dir/decisions.md structural checks (#813).

## v6.93.0 — Claim-infrastructure family: one-command group claim + preflight CLIs on a shared claim store with contested/transient exit codes, UTC run-dir stamps + mint hygiene, contest-card liveness verdicts, flow read-budget extractions (#720, #721, #722, #723, #724); hand-scripted procedure CLIs — materialize, claims, log-decision (#676 family); flow resume freshness probe (#749); run-dir archival on every console path (#717); wakeup-parking cap + controller context rules (#712); funnelBuckets parent exclusion (#616); worktree compound-refusal cross-reference + merge-then-suite rule (#713); /challenge bare-#N evidence mode (#726); blast-radius glob segment fix (#727); design-critique dispatch docs (#600); tidy arm-at-creation (#581)

Claim-infrastructure family: one-command group claim + preflight CLIs on a shared claim store with contested/transient exit codes, UTC run-dir stamps + mint hygiene, contest-card liveness verdicts, flow read-budget extractions (#720, #721, #722, #723, #724); hand-scripted procedure CLIs — materialize, claims, log-decision (#676 family); flow resume freshness probe (#749); run-dir archival on every console path (#717); wakeup-parking cap + controller context rules (#712); funnelBuckets parent exclusion (#616); worktree compound-refusal cross-reference + merge-then-suite rule (#713); /challenge bare-#N evidence mode (#726); blast-radius glob segment fix (#727); design-critique dispatch docs (#600); tidy arm-at-creation (#581).

## v6.92.0 — Post-merge release-carrier check + backfill journey (#678); premise-verified release row in flow's Next Actions (#680); argv-safe /feedback filing with read-back verification (#681); worktree-always twin keyed on the running build + session-start verdict banner (#682, IL-133); scratch-worktree teardown check + pr-first remote-branch cleanup (#683); /feedback evaluation watermark for delta re-judging (#679)

Post-merge release-carrier check + backfill journey (#678); premise-verified release row in flow's Next Actions (#680); argv-safe /feedback filing with read-back verification (#681); worktree-always twin keyed on the running build + session-start verdict banner (#682, IL-133); scratch-worktree teardown check + pr-first remote-branch cleanup (#683); /feedback evaluation watermark for delta re-judging (#679).

## v6.91.0 — Terminal Next Actions on the auto-mode not-silenced list — navigation affordance outside consoleAutoResolve, recommended line is the actual next command (#716); reconcile remote-prune for merged plugin branches + tidy Mark-as-specified routing (#570)

Terminal Next Actions on the auto-mode not-silenced list — navigation affordance outside consoleAutoResolve, recommended line is the actual next command (#716); reconcile remote-prune for merged plugin branches + tidy Mark-as-specified routing (#570).

## v6.90.0 — Staged-patch stage-time validation + description fallback (#674), curation-judge stagePath verification + shadow sweep (#675), framing:baked → solution:unjustified rename un-dormanting the backlog needs-you lane (#677), specify/demo #N,#M batch argument (#695), tidy report rendering width discipline + batch-pasteable commands (#685), consolidated console AUTO-RESOLVED rendering under consoleAutoResolve (#714), Next Actions omission-only recommended-slot rule (#730)

Staged-patch stage-time validation + description fallback (#674), curation-judge stagePath verification + shadow sweep (#675), framing:baked → solution:unjustified rename un-dormanting the backlog needs-you lane (#677), specify/demo #N,#M batch argument (#695), tidy report rendering width discipline + batch-pasteable commands (#685), consolidated console AUTO-RESOLVED rendering under consoleAutoResolve (#714), Next Actions omission-only recommended-slot rule (#730).

## v6.89.0 — Refine funnel redesign — refineWorklist helper with priority-keyed budget (#654, absorbs #460), ceiling-gated trust fetch with --trust, Step 4 decision lanes in refine-lanes.md with consequence-line trust and the first refine journey (#655, parent #574); reference-card --chained sync; deferral gate contract (#620-#625); terminal Next Actions as paste-ready markdown (#646)

Refine funnel redesign — refineWorklist helper with priority-keyed budget (#654, absorbs #460), ceiling-gated trust fetch with --trust, Step 4 decision lanes in refine-lanes.md with consequence-line trust and the first refine journey (#655, parent #574); reference-card --chained sync; deferral gate contract (#620-#625); terminal Next Actions as paste-ready markdown (#646).

## v6.88.0 — Routine fleet status/off + routine-kickoff kernel (#276, #528-530), reconcile red-tip detection (#561), --unattended reserved for headless invocations (#648), specify native sub_issues/blocked_by linking (#608, #610), backlog overview funnel + refine worklist fixes (#563, #575, #576), housekeeping-auto-merge ceiling-derived default

Routine fleet status/off + routine-kickoff kernel (#276, #528-530), reconcile red-tip detection (#561), --unattended reserved for headless invocations (#648), specify native sub_issues/blocked_by linking (#608, #610), backlog overview funnel + refine worklist fixes (#563, #575, #576), housekeeping-auto-merge ceiling-derived default.

## v6.87.1 — Statusline acct segment labels every account, incl. default ~/.claude via .claude.json email

Statusline acct segment labels every account, incl. default ~/.claude via .claude.json email.

### also carried in this build

The policy read-path family's Phase 4 gate closed under this number: PR #603 (records #332,
#602, #334) merged into `main` at `f061ad86`, minutes before the v6.87.1 patch bump landed
for the statusline fix above, so the build that first carried it is numbered for other work.
Backfilled during the run's own `/claude-tweaks:feedback` session.

**#332 — the policy-key naming convention, and seven renames through it.** Every
`POLICY_KEYS` name is now a flat kebab-case identifier — no dots, grouping lives in the
`category` metadata, never the key — stated once in `skills/_shared/policy-key-naming.md`
(stubbed from `policy-schema.md`'s `## Key naming`, which sits at the sub-file ceiling) and
pinned by `tests/policy-key-naming.test.js`. Seven keys renamed through `RENAMED_KEYS`
identity aliases with recorded removal conditions in `_shared/policy-deprecations.md`:
`review-severity-floor` → `review-auto-apply-ceiling` (it is the *maximum* severity
auto-applied — a ceiling, and it collided with the genuine floor `review-effort-floor`),
`automerge-max-lines`/`-files` → `auto-merge-max-*` (one spelling, matching the
`auto:merge` label), and `project.maturity`, `harness-health.scoped-rule-budget`,
`harness-health.always-loaded-budget`, `doc-convention.adr` → dashed. An un-migrated
`policy.yml` keeps resolving under the new name with `renamed-from` attribution and is
reported by `auditPolicy`; the deprecation predicate became fixed-string so a dotted old
name can actually clear it. `auto-mode` was deliberately *not* renamed (orthogonal to
`autonomy`; the categories disambiguate) — recorded so it is not re-opened.

**#602 — `worktree.always` → `worktree-always`, including the hook's own read.** The one
key the resolver's aliases could not reach: `bin/lib/policy.js`'s `isWorktreeAlwaysOn`
read the literal. It now reads through `rawValue`, which consults `RENAMED_KEYS` for the
mapping and applies new-name-wins in any file order (old alone still ON, verified against
every hook fixture on the old spelling), so no un-migrated project loses the worktree
gate. `/claude-tweaks:init`'s opt-in no longer re-asks a project on the old spelling and
migrates the line in place instead of appending a second key. This repo's own
`policy.yml` keeps **both** spellings until the installed plugin build carries the alias —
the installed build reads the old literal, and a new-name-only file would have disarmed
the gate for this repo on merge (ADR 0014, a new Don't in `docs/donts.md`).

**#334 — the six remaining `config.yml` direct reads use the resolver's `--run` overlay.**
`test`, `tidy`, `review` (×2), `specify` (×2) no longer restate a schema default inline
and now honor a `policy.yml` value between the run's Manifesto answer and the schema
default; review's ceiling-conditional default keys off the resolver envelope's `source`.

## v6.87.0 — Policy.yml gate exemption (worktree.always allows isolated policy.yml edits + allowlisted policy-only commits from a main checkout); tidy report rows render commands on their own line and the staged-items option is named for the Approve section

Policy.yml gate exemption (worktree.always allows isolated policy.yml edits + allowlisted policy-only commits from a main checkout); tidy report rows render commands on their own line and the staged-items option is named for the Approve section.

## v6.86.0 — Policy introspection: resolve-policy --all metadata, /help policy mode, init delegation; backlog overview funnel polish

Policy introspection: resolve-policy --all metadata, /help policy mode, init delegation; backlog overview funnel polish.

## v6.85.0 — Tidy report redesign + reconcile-backed auto-apply (#517-#519), /feedback session-evaluation mode (#509), resume-to-merge confirmation gate (#531), Review Console lever attribution (#535), needs:definition taxonomy, /init Enhancement filter tokens for Steps 18-20 + step-range drift fix, and closed-issue plan cleanup

Tidy report redesign + reconcile-backed auto-apply (#517-#519), /feedback session-evaluation mode (#509), resume-to-merge confirmation gate (#531), Review Console lever attribution (#535), needs:definition taxonomy, /init Enhancement filter tokens for Steps 18-20 + step-range drift fix, and closed-issue plan cleanup.

The reconcile-backed auto-apply work (#517-#519) also flips `tidy-aggressiveness`'s default from `conservative` to `moderate`: `/claude-tweaks:tidy` now auto-applies reversible git-tracked judgment cleanups (`local-files` deletes/absorbs/defers) that previously only staged for approval; outward-facing GitHub writes still stage regardless of aggressiveness. `conservative` remains available as an explicit opt-down in `.claude-tweaks/policy.yml`.

## v6.84.0 — Merge #369 (policy.yml key fix), #484 (CLAUDE.md/rules size-budget check), #479 (SKILL.md ceiling early-warning tier), and archive record #368's spec

Merge #369 (policy.yml key fix), #484 (CLAUDE.md/rules size-budget check), #479 (SKILL.md ceiling early-warning tier), and archive record #368's spec.

## v6.83.0 — Isolate /init's file writes in a worktree unconditionally, regardless of the worktree.always policy setting

Isolate /init's file writes in a worktree unconditionally, regardless of the worktree.always policy setting.

## v6.82.0 — Add a Friction reflect lens for hook/AskUserQuestion friction (#452); fold /version into /help (#440); reclassify ledger as a _shared format spec (#437); flow run-dir anchoring + oversight-floor backstop fixes (#421, #368, #388) — plus a pre-release whole-branch review fixing 8 cross-task doc/pointer defects

Add a Friction reflect lens for hook/AskUserQuestion friction (#452); fold /version into /help (#440); reclassify ledger as a _shared format spec (#437); flow run-dir anchoring + oversight-floor backstop fixes (#421, #368, #388) — plus a pre-release whole-branch review fixing 8 cross-task doc/pointer defects.

## v6.81.0 — Ship the pr-first integration model (#405-#415): GitHub-backed runs born public with a background reconciler converging state, PR-checkbox Review Console, local-merge fallback retained — plus a pre-release whole-branch review fixing 3 reconciler defects and a CI-breaking Node-version-dependent test-glob bug

Ship the pr-first integration model (#405-#415): GitHub-backed runs born public with a background reconciler converging state, PR-checkbox Review Console, local-merge fallback retained — plus a pre-release whole-branch review fixing 3 reconciler defects and a CI-breaking Node-version-dependent test-glob bug.

## v6.80.0 — Skill-invocation ledger, run-integrity detection, and teardown gate (#364/#371-373); oversight-floor predicate generalizing risk/size gates (#365-368); Frontier tier bundle (#179/#220/#221/#223); #350/#351 console fold into ledger route-remainder; #348/#349 autonomy-console + headless wrap-up; #342 residue-sweep blast-radius default — plus a pre-release whole-branch-review fix closing a teardown-gate global-flag bypass

Skill-invocation ledger, run-integrity detection, and teardown gate (#364/#371-373); oversight-floor predicate generalizing risk/size gates (#365-368); Frontier tier bundle (#179/#220/#221/#223); #350/#351 console fold into ledger route-remainder; #348/#349 autonomy-console + headless wrap-up; #342 residue-sweep blast-radius default — plus a pre-release whole-branch-review fix closing a teardown-gate global-flag bypass.

## v6.79.0 — Parent-issue vocabulary rename: `family:parent` → `parent-issue`, permanent read-side fallback for un-migrated adopters

The decomposition-acceptance vocabulary this plugin coined as "family" is renamed to "parent-issue" throughout the code contract, the skills prose, and this repo's own living docs. The GitHub label `family:parent` becomes `parent-issue`; the `local-files` facet `familyParent` becomes `isParentIssue` (frontmatter `family-parent:` becomes `is-parent-issue:`); `acceptance.js`'s `familyGateState` becomes `parentGateState`; `record.js`'s `parseFamilyLeaves` becomes `parseSubIssues`. Every scan-scope token and report-row prefix that carried `[family-gate]` now carries `[parent-gate]`, and `wrap-up/verification-brief.md`'s "Family-Gate Procedure" is now the "Parent-Gate Procedure" everywhere it's cited.

**Adopters migrate their own repo's label with one command:**

```
gh label edit "family:parent" --name "parent-issue"
```

Un-migrated repos are not broken by skipping this — every driver-side reader treats a `family:parent`-labeled issue exactly as it treats a `parent-issue`-labeled one, permanently. Unlike a normal compatibility path this one carries no removal condition short of a major version that drops pre-rename repo support outright (`[IL-85]`: a compatibility path with no stated removal condition is never collected, so this one states it up front rather than accumulating silently). `/claude-tweaks:tidy` now surfaces the retired label as its own finding shape — `[legacy] {title} — carries retired label {label} — recommend: gh label edit "family:parent" --name "parent-issue"` — so an adopter who never reads this entry still gets nudged toward running the command.

## v6.78.0 — Builder-authored observation plans in Verification Briefs and a show-first /demo: canonical schema with a pre-schema compatibility path, Prepare → Validate → Show → single verdict, repo-wide retired-prose sweep

Builder-authored observation plans in Verification Briefs and a show-first /demo: canonical schema with a pre-schema compatibility path, Prepare → Validate → Show → single verdict, repo-wide retired-prose sweep. Verification Briefs gain a builder-authored `### Observation plan` section against the canonical schema in `skills/_shared/observation-plan.md`, added expand-contract with a compatibility path for briefs written before the schema existed. `/demo` is rewritten show-first — Prepare, Validate, Show, then one verdict — replacing the old ask-first flow. Also sweeps the repo for retired ask-first demo prose and aligns the skill-graph and plugin-structure docs.

## v6.77.0 — Policy read-path unification: resolve-policy CLI as the canonical read path, prose-grep migration to it, and key collapse (execution merge, branch-divergence-check rename, three retirements)

Policy read-path unification: resolve-policy CLI as the canonical read path, prose-grep migration to it, and key collapse (execution merge, branch-divergence-check rename, three retirements).

## v6.76.1 — Add Hard gate to tidy Step 6 interactive report; fix REPO_SLUG derivation claim and code-simplifier plugin-status docs; restore dispatch routine's tightened 2-hour cadence as the template default — closes gaps found by the pre-release whole-branch review

Add Hard gate to tidy Step 6 interactive report; fix REPO_SLUG derivation claim and code-simplifier plugin-status docs; restore dispatch routine's tightened 2-hour cadence as the template default — closes gaps found by the pre-release whole-branch review.

## v6.76.0 — Self-maintaining fleet: backlog grant machine-grant unit, trust-ladder negative evidence, fleet on provisioning, test-hygiene/abstraction-police/experiment-cleanup verticals

Self-maintaining fleet: backlog grant machine-grant unit, trust-ladder negative evidence, fleet on provisioning, test-hygiene/abstraction-police/experiment-cleanup verticals.

## v6.74.0 — Canonical logging cloud-setup Setup-script line with self-upgrading field procedure, routine-preamble setup-log evidence + self-heal-to-execution fallback (dispatch/tidy excluded), cloud-parity Routine-scope corrections (IL-117)

Canonical logging cloud-setup Setup-script line with self-upgrading field procedure, routine-preamble setup-log evidence + self-heal-to-execution fallback (dispatch/tidy excluded), cloud-parity Routine-scope corrections (IL-117).

## v6.75.0 — never shipped; the causal-depth-contract build's premature bump, reverted the same session

`main`'s tip briefly reported this version (`cd2a4d8a`) before being reverted the same
session (`a4096509`, "versioning happens at release time via `bin/release.js`, not
per-build") — but the revert commit still landed on `main`'s first-parent chain, so the
coverage gate's git walk sees the number regardless. Recorded here and in
`docs/shipped-versions.tsv` (source `wip-never-shipped`), same reasoning as v6.64.3:
a walk-visible version with no entry is indistinguishable from a skipped changelog step,
and the record's failure asymmetry deliberately prefers one unnecessary entry over an
erasable release. No install ever ran this version; the manifest stayed at v6.74.0
throughout.

## v6.73.1 — Close the claim deprecation window, retire the per-run record cache, fix the writeRunState CI flake

Close the claim deprecation window, retire the per-run record cache, fix the writeRunState CI flake.

## v6.73.0 — Harness lever wave: substrate fold, re-read cuts, sync-surface tests, record cache, claim-store unification

Harness lever wave: substrate fold, re-read cuts, sync-surface tests, record cache, claim-store unification.

## v6.72.0 — Release automation CLI and CLAUDE.md context-budget shrink

Release automation CLI and CLAUDE.md context-budget shrink.

## v6.71.1 — the routine preamble self-heals before attempting a skill it already knows is missing

Live-testing a Routine on a freshly-fixed environment surfaced a second, cheaper gap on top of `[IL-115]`'s
fix: on a container where the plugin genuinely isn't installed, the standard preamble's resolved-build
check correctly reports `unresolved`, but the prompt still attempted the skill kickoff first — a
predictable "Unknown skill" failure — before investigating and self-healing via
`bash scripts/claude-cloud-setup.sh`, observed costing several extra exploratory commands every firing.
The preamble now runs `claude plugin list --json` unconditionally (verbose, so a transcript shows every
installed plugin up front, not just claude-tweaks) and, when all four resolution rungs come up empty,
self-heals immediately rather than after a wasted invocation attempt. Mirrored into the canonical block in
`_shared/routine-template-schema.md` and all six `skills/*/routine-template.yml` templates, each with its
`template_version` bumped — existing live routines pick this up via `/claude-tweaks:routine update <skill>`.

## v6.71.0 — wrap-up rebuilt as four phases: a code engine now runs curation and renders the report

The wrap-up skill's 17 numbered steps become four phases (ESTABLISH → ROUTE → SETTLE → CLOSE), and the seven-plus hand-written curation steps collapse into one declarative registry (`bin/lib/wrap-up/registry.js`, 8 rows) driven by a new engine (`bin/wrap-up-engine.js`: `plan` computes gates and scopes deterministically, `record` validates judge payloads and writes the single uniform `SCANNED` audit line plus a per-row outcomes TSV, `render` emits the phase-trace tables and console sections — so the report can no longer drift, because the model never formats it). The Review Console now runs in every mode: Phase 1 creates a pipeline run directory unconditionally, retiring the fragmented standalone path (Step 9 batch decision + per-item asks) and the standalone-has-no-console branches. A pinning test (`tests/wrap-up-registry-pin.test.js`) locks the SKILL.md registry table to the code registry; `config-updates.md` split into `claude-md-curation.md` + `adr-curation.md`; six judge files slimmed to judgment-only; a repo-wide sweep re-pointed every step-number reference to the phase architecture. The motivating failure was v6.70.0's own wrap-up report: seven mandatory `SCANNED` templates rendered in seven drifted formats.

## v6.70.1 — a cold sandbox's non-install could pass `claude-cloud-setup.sh`'s own verify loop as "ok"

The verify-and-repair loop `claude-cloud-setup.sh` runs after installing plugins (added for `#129`
to catch a script that reports success without actually landing anything) gated its drift check on
whether a catalog version could be resolved to compare against. On a sandbox's first-ever cold run,
the marketplace catalog lookup can fail for the same underlying reason nothing installed — which
degrades to the same "nothing to compare against" sentinel a marketplace with no declared version
legitimately produces, and the guard silently treated both as "nothing to repair." Confirmed live:
the first Routine firing on a freshly-provisioned dedicated environment showed all four
provisioning steps (including "Ran setup script") completed successfully, yet the plugin was not
installed. Fixed by making "nothing installed on disk" an unconditional drift signal, independent
of whether a catalog version was resolvable. See `[IL-115]`.

## v6.70.0 — the Setup script, not the declaration, is what installs a plugin in the cloud

A project could declare `claude-tweaks` in its `.claude/settings.json`, have `/init` Step 14
generate `scripts/claude-cloud-setup.sh`, and still get `Unknown command` for every skill in a
claude.ai/code session. Measured inside a live sandbox whose clone carried the declaration, with
network access **Full** and the marketplace repo clonable from the VM: `~/.claude/plugins/` did
not exist at all. The declaration is a permission; the Setup script is the installer — and the
only flow that attached it did so for environments it created *for routines*. Interactive
sessions use whichever environment the composer has selected, which nothing here had ever
touched `[IL-113]`.

- `routine/guided-environment-creation.md` gains an **Ensure-setup-script** procedure that opens
  an existing environment from the session composer (chip → Cloud → hover → gear) and attaches
  the invocation, appending rather than overwriting when the field already holds unrelated
  content. Also records that extension pairing can drop between `list_connected_browsers` and
  `select_browser`, so the listing must be re-read immediately before selecting.
- `/init` Step 14 now offers to run that procedure after generating the script, instead of only
  telling the user to paste it by hand.
- Step 14's prose no longer implies declaring is sufficient, and its "First exposure" caveat no
  longer advises waiting for a self-heal: it gives `ls ~/.claude/plugins/` as the discriminator
  between "nothing installed, waiting won't help" and the genuinely transient case.
- This repo now runs its own Step 14: `scripts/claude-cloud-setup.sh`, a `## Cloud parity`
  CLAUDE.md section, and `superpowers@claude-plugins-official` added to a declaration that
  previously named only `claude-tweaks` — a hard dependency its own skills call constantly.

## v6.69.0 — wrap-up computes what it leaves outstanding, instead of narrating it

A session's leftovers used to survive only as prose in a transcript: a red suite, an
unreaped branch, a PR missing its release triple. Nothing read that prose, so the items
were rediscovered later or not at all.

`bin/residue.js` and `bin/lib/residue/` now compute them. Six probes — worktrees,
branches, claim refs, open PRs, the test suite, this repo's release triple — produce a
shared finding shape carrying a `remedy` (`auto` or `record`) and an honest `ran` flag:
a probe that could not run renders `unknown` with its reason and is never folded into a
clean verdict. `/wrap-up` runs the sweep ahead of Step 8.5, writing each finding as a
ledger item so that gate's existing per-item forced disposition resolves it — the sweep
became the producer the standalone case never had, rather than a second disposition
mechanism beside it. `/tidy` Step 4.5 consumes the same probes.

The report gains `Outstanding` (no row may render without `Fixed` / `Filed as #N` /
`Accepted — reason`), `Routed` (destinations named, never their content restated), and a
one-line `Verdict`. `skills/_shared/scratch-worktree.md` documents the provision → merge
→ act → ff-merge → tear-down path a `worktree.always` project needs once its feature
worktree is gone.

Two conflated signals were separated across four wrap-up files: *a record was identified*
(from an argument, branch name, or commit trailer) versus *a materialized header exists on
disk*. Before this, `/claude-tweaks:wrap-up #N` run standalone silently skipped record
closure, acceptance labeling, unblocked-records, and claim release — every one of them
gated on a header a standalone run never has.

## v6.68.2 — the /research deps fallback stops naming context7

context7 is retired from this user's toolchain, and the deps-fallback sentence in
`skills/research/source-registry.md` was its one functional citation in the plugin: it now
names WebFetch of the dependency's public documentation as the mechanism. The pinned test
regex in `tests/research/skill-md.test.js` is tightened in step — its alternation would
otherwise keep passing on a term the prose no longer contains. All shadcn support is
untouched: the dead MCP the cleanup started from was a user-level `shadcn.io` entry,
unrelated to `/init` Step 13's official `npx shadcn@latest mcp` wiring.

## v6.68.1 — the convention-detection contract loses its patent-law jargon

`_shared/prior-art-detection.md` is now `_shared/existing-convention-detection.md`, and the concept it names is "the repo's existing convention" rather than "prior art". Six live references swept — `_shared/decision-records.md`, `_shared/diataxis-genre-templates.md`, `_shared/policy-schema.md`, `wrap-up/config-updates.md`, `wrap-up/SKILL.md`, `docs/skill-graph.md`.

Renamed because the maintainer read the term and asked what it meant. "Prior art" is precise borrowed jargon — patent law, meaning evidence that something existed before a claimed invention — and precision is not the same as legibility. An agent meeting that reference cold in a lazy-loaded `_shared/` fragment has no surrounding context to recover the meaning from, which is the specific failure the plugin's own naming conventions exist to prevent. The cost of renaming rises with every skill that cites it, so it was worth paying before Phase 2 (#194) adds more consumers.

The term also collided inside this repo. `/claude-tweaks:research` does prior-art lookup in the ordinary sense — external libraries, standards, vendors — and `docs/skill-graph.md` carried both meanings a hundred lines apart. Only one of them was about documentation genres.

Behavior is unchanged: same procedure, same three outcomes, same `doc-convention.adr` key. The dated design doc and plan keep the old vocabulary as the historical record they are, with a pointer at the top of the spec naming the current file so the reference does not dangle. ADR 0013 keeps its filename and title for the same reason — an accepted decision record is dated evidence, superseded rather than edited — and gains a pointer note instead.

## v6.64.3 — never shipped; the number the rename WIP carried before landing as v6.68.1

`main`'s tip never reported this version, so no install could ever have run it. The
preserved-WIP commit that carried it (`e2a583f0`, an `[IL-46]` preservation) was renumbered
to v6.68.1 at the merge — but that merge put the WIP commit on `main`'s first-parent chain,
so the coverage gate's git walk sees the number anyway. Recorded here and in
`docs/shipped-versions.tsv` (source `wip-never-shipped`) because a walk-visible version with
no entry is indistinguishable from a skipped changelog step, and the record's failure
asymmetry deliberately prefers one unnecessary entry over an erasable release
(`bin/lib/shipped-record.js`). The work itself is written up under v6.68.1.

## v6.68.0 — /research gains a verify mode that grounds a design before it is written

Closes the loop `/claude-tweaks:challenge` used to open: assumptions were surfaced and then nothing
checked them. `/claude-tweaks:research verify` answers them against real sources first.

- **`verify` mode on `/claude-tweaks:research`** (#176) — a leading positional mode token, following
  `assess-agent-autonomy`'s precedent rather than overloading `--mode=`, which already means depth
  tier. New `skills/research/verify-mode.md` carries input resolution, the consequence filter, the
  question-shape split, and auto-mode behavior; the bare-topic web-survey path is untouched.
  - The **consequence filter** is the whole cost-control mechanism: for each candidate question,
    *if the answer surprised me, would the design change?* Two outcomes only — research it, or drop
    it and log the drop. No budget knob and no per-source authorization, so a topic where nothing
    diverges costs nothing and a topic on new ground authorizes more work automatically.
  - Depth tiers (`quick|standard|deep|ultradeep`) are rescoped to bound **survey breadth only**;
    they do not govern falsifiable questions, which are settled by whether a source falsifies them.
  - Resolved deferred decision: `verify` is **not** reachable from `/claude-tweaks:flow`. `/flow`
    consumes ready leaf records, which are post-design by construction, so grounding there is
    structurally too late.
- **Source registry, parallel dispatch, and verdict shape** (#177) — new
  `skills/research/source-registry.md`. Nine sources keyed by **what each can falsify**, not by which
  tool they use, so three entries that all run `grep` stay distinct. A question routes to every source
  that could falsify it; multiple sources per question is the normal case. `human` is an exclusive
  terminator that dispatches no agent. Verdicts carry `claim`, `outcome`, `source`, per-source
  `confidence`, `provenance`, and the `checked-at` sha — confidence per source, never per report, so a
  grep-verified fact cannot lend its credibility to a blog post beside it.
- **IL-45 now prescribes a content check** (#106) — `git diff <branch> <default-branch>` returning
  empty, rather than SHA identity. A rebase- or squash-merge rewrites the commits, so a SHA check can
  never pass however cleanly the branch landed, and this repo's merge convention favors rebase.
- **Three new rules from the build itself** — `[IL-105]` gains its mechanism for content assertions
  (negate the prose and assert the regex fails; 11 assertions in one run survived a presence check),
  plus `[IL-106]` (no long-running command between an implementer's last edit and its commit — 4 of 4
  stalled there) and `[IL-107]` (a record's stated facts expire while it waits its turn in a long
  batch — 11 upstream releases during one run destroyed one record and falsified two others').

Record #178 was closed as obsolete during this build: upstream reshaped `/claude-tweaks:challenge`
mid-run and deleted the Brainstorming Brief it existed entirely to modify. Its surviving idea — a
three-value verification outcome — shipped in #177's verdict shape instead. The write-back half is
recorded as unowned in `verify-mode.md`'s Output section.
## v6.67.1 — dispatch can group /specify-produced records again

Closes #154. `extractKeyFiles` branched on the four health-sweep origin labels and fell
through to `return []` for everything else, so every `/claude-tweaks:specify` leaf and
every `/claude-tweaks:capture` record reported zero key files. `groupByFileOverlap` then
emitted singletons regardless of real overlap — defeating the collision guard
`/claude-tweaks:dispatch` relies on to keep two agents out of the same files.

Measured against live records rather than argued: #146 and #150 both returned `[]` while
genuinely sharing `skills/design-wrapper/SKILL.md` and
`skills/design-wrapper/impeccable-plugin.md`. Dispatch would have built them in two
separate worktrees, both editing those two files. Not hypothetical — it is why this
repository's own nine-record dispatch program was scheduled by hand instead.

Now parses the `### Key Files` subsection `spec-template.md` already documents: first
backticked span per list item, trailing `(modify — …)` annotations discarded, section
terminated at the next heading so backticked paths in Gotchas are not scraped. Placed
strictly below the four health branches, which all return early, so an origin-labelled
record whose body happens to carry a `### Key Files` heading still reads from its own
header line (`[IL-83]`).

Tested against frozen fixtures of the two record bodies rather than live issue text, so
the test does not become a scheduled failure the next time someone edits an issue
(`[IL-80]`). Re-verified against the live records after the fix: 6 and 5 paths, two
shared, one group instead of two singletons.

Originally authored on `worktree-fix-154-extract-key-files` (PR #182), which had drifted
173 commits behind `main` while its session ended. Cherry-picked onto current `main`
unchanged, and renumbered from 6.65.3 when `main` shipped past it mid-flight.

## v6.67.0 — the acceptance backstops both work on the local-files driver

`/claude-tweaks:tidy` has two acceptance backstops: `family-gate` (a decomposition family is
complete but its parent carries no disposition) and `acceptance-gap` (a closed record carries
no disposition at all). Both lived in `_shared/github-pr-scan.md`, a file the Detection Ladder
gates on `gh` reachability, and both queried GitHub labels — so under `work-backend:
local-files` neither existed. v6.63.0 gave `family-gate` a local twin. This closes the other
one, and pays the structural debt that made room for it.

- **`acceptance-gap` gains a local-files twin** as Shape 8 in `/claude-tweaks:tidy` Step 1,
  emitting the same `[acceptance-gap]` prefix every consumer is already wired for. It feeds
  `needsBackstop` from `bin/lib/issues/acceptance.js` rather than reimplementing the
  disposition taxonomy, translating `facets.closed` → CLOSED, `facets.acceptance` → the label
  form, and `facets.parent !== null` → `hasParent`. Decomposed leaves stay suppressed on this
  driver too: their acceptance lives on the family's parent, and surfacing them would flood the
  report. A closed *parent* does surface — leaves are suppressed, parents never are, matching
  the GitHub twin.
- **`skills/tidy/scan-procedures.md` was 549 bytes from the ceiling**, so Shape 8 could not be
  appended — the file would have overshot by 5,155 bytes and failed
  `bin/lib/skill-audit/tests/context-cost.js`'s gate outright. Step 1's rules were extracted to
  `skills/tidy/step-1-records.md`, split by step because every external citation names a step or
  one of its shapes and none names a driver. The record scan now loads 20,747 bytes instead of
  40,411 (-49%), and the eight non-record scopes load 27,402 (-32%). The honest cost:
  `--scope=specs` and a full unscoped run load both files, since Step 5 stayed behind — those
  paths are +19%.
- Corrected a duplicate `## v6.61.2` heading that had reached `main` and was failing
  `tests/changelog-coverage.test.js` for every session. The renumbered work's content lives
  under **v6.64.2**; the 6.61.2 slot keeps the restoration record that points at it, and the
  one detail the duplicate carried that its stub did not — the recovered text's `[IL-104]`
  citation, which shipped as `[IL-105]` — was re-homed rather than dropped.
## v6.65.2 — the reaper's staleness check looks at the whole worktree

Closes #199, a defect in v6.65.0 found by its own whole-branch review.

The check that decides whether a dead-PID lock means "abandoned" read the worktree root
and its immediate entries only. Directory mtimes do not propagate upward, so an in-place
write to `wt/a/b/c.js` moves nothing above it — depth was never a safe proxy for activity.

Measured against this repository's live worktrees rather than argued: `fix-132-routine-branch`
reported 25.3h idle while its newest write was 22.5h old, four levels down in
`.claude-tweaks/pipelines/{run}/events.jsonl`, which the hooks touch on every tool call.
Under the 24-hour grace period that is the difference between keeping a worktree and
unlocking and deleting it.

Now recursive, skipping `.git` (git's own bookkeeping — and `hasLocalOnlyContent` runs
`git status` inside the worktree, so an admin-dir signal would be perturbed by the reaper
itself) and `node_modules`. Bounded at 5000 entries; exhausting the budget returns null,
which reads as **not** stale and keeps the worktree, because a partial answer is precisely
the defect being replaced.

The cheaper signal tried first — the worktree's git index mtime — was measured and
rejected: it reported 25.3h, identical to the shallow scan, because that session's recent
activity was hook writes rather than git commands. A full walk costs ~900 entries and
20-50ms here, against the ~0.64s per candidate the two git calls already cost, behind a
cap of three.

## v6.65.1 — the renumber rule stops erasing releases that already shipped

The Releasing section told you to renumber a CHANGELOG heading whenever a collision forced a new
version, justified by "an entry naming a version that never reached `main` is an orphan." That
justification only holds for a number that never shipped.

It happened **twice in one day**, to two different sessions. `e4a79904` applied the rule literally
to 6.62.0 — which *had* reached `main`'s tip — so moving its heading to 6.64.0 deleted the record of
a real release, and step 3's "renumber this line too" took the `docs/shipped-versions.tsv` line with
it. The identical thing had already happened to 6.61.2 (`a5476a4b`), renumbered to 6.64.2. Both were
found the same way: `tests/changelog-coverage.test.js` failing on a version the git walk can still
see with nothing to match it against. 6.62.0 was restored in 6.64.1; 6.61.2 is restored here, both
from their original release commits rather than reconstructed.

The recurrence is the argument. One session mis-applying a rule is a mistake; two independent
sessions doing it inside 24 hours is the rule being wrong.

- **Steps 2 and 3 now split on whether the old number reached `main`'s tip.** Never shipped →
  renumber, as before. Shipped → keep the old entry and add a second one for the new number,
  pointing at it rather than duplicating the body, since a duplicate heading is its own parse
  failure in that same test. Step 3 carries the matching split for the tsv line, and says which
  half of the mistake is the damaging one: that file is the authority for what shipped (`[IL-95]`),
  so a deleted line is the real loss and the changelog gap is merely what surfaces it.

No new Don't. The person who erased 6.62.0 was following the Releasing section literally, and that
section is already in the always-loaded file — a Don't bullet would be a second copy of the same
instruction, and an incident-log entry with no rule behind it is an orphan by this repo's own
definition.

## v6.65.0 — a worktree stops being the only place its pipeline state lives, and finished ones get reaped

Closes #185. Removing a git worktree was dangerous for one reason: it could hold the
only copy of a run's `config.yml`, `decisions.md`, `events.jsonl` and `staged/`. So
nothing dared, and 21 accumulated here in a month while three files disagreed about
which command was even allowed.

**Run directories now anchor to the main checkout at creation.** Resolved from a linked
worktree's `.git` file — which is a plain file naming the shared checkout — so it costs
no subprocess on a path every hook invocation crosses. This changes *when* run state
reaches the main checkout, not *where* it ends up: `wrap-up` already copied it out at
cleanup, and doing that at cleanup is precisely why a skipped cleanup lost it. That
copy-out is now **deleted**, along with the ordering rule protecting it, rather than
duplicated into a second consumer. `work/{n}-spec.md` stays in the worktree — it is
git-tracked and reaches `main` by merge.

**`SessionStart` reaps worktrees that are finished.** Five conditions, all required: a
linked worktree under `.claude/worktrees/`; not the caller's own directory or a
subdirectory of it; no live owner; content-identical to the resolved integration branch;
and nothing in `git status --porcelain --ignored`. Any ambiguity surfaces instead of
acting. There is no policy key to disable it — the predicate is the safety mechanism, so
every branch of it fails closed.

Two things made this decidable that were not obvious:

- **The owning PID is in the lock reason.** `git worktree list --porcelain` reports
  `locked claude session <name> (pid 29881 start …)`, so "is this in use, or did its
  session die?" is a `process.kill(pid, 0)` call rather than a guess. A dead PID alone
  is still not enough — a session resumed after a process restart carries a stale one —
  so an orphaned lock must also be untouched for 24 hours.
- **Merge state is content identity, not ancestry.** `git merge-base --is-ancestor`
  returns false for a branch merged with `gh pr merge --rebase`, permanently, because
  rebasing rewrites the SHAs while the content lands intact. This repository favors
  rebase merges, so an ancestry check would have refused to reap the common case, and
  no test would have failed. See #106, the same trap one layer over.

**`[IL-58]` is narrowed to the locked case.** The incident was real but generalized a
locked worktree's failure into a claim about `EnterWorktree` provenance; seven unlocked
harness-created worktrees removed cleanly with the raw git form on the first attempt.
`/tidy` Step 4.5 is correct as written again, and `ExitWorktree` is named as the remedy
for a session's own worktree — the case the reaper deliberately never touches.

A transitional guard in `wrap-up` copies out any run directory that still resolves inside
a worktree, for runs created before this shipped. It is dated for removal, and it is the
one piece here that could not be covered by a test, so it was executed against a
multi-spec fixture instead — which is how it was caught copying a fixed list of filenames
and missing the per-record `spec-{n}/` directories beside them.

## v6.64.2 — the wrap-up helper stops claiming a fact it did not measure, and a rule for checks that cannot fail

Follow-ups deferred from v6.60.0's reviews, plus the rule the whole build kept demonstrating.

- `bin/lib/wrap-up/state.js` — `pushed` returned a definite `false` when the upstream resolved
  but the paired `rev-list` did not, making "not pushed" indistinguishable from "could not tell".
  It is now `boolean | null`, and `render.js` prints `push status unknown ({upstream})` for the
  null case rather than borrowing `UNPUSHED` — claiming unpushed when you do not know is the
  same defect facing the other way.
- `bin/wrap-up-state.js` — `parseArgs` consumed a following flag as `--since`'s value, so
  `--since --json HEAD~5` silently dropped both. It now exits 2 instead.
- `skills/wrap-up/summary-template.md` — the exit-2 path added in v6.60.0 had no consumer-side
  instruction, so a wrong `{base}` could cost the whole State block; and the record-mode closure
  line still asserted "its plans and ledger have been deleted" unconditionally, while the
  conversation-mode line beside it was already measured. Both fixed.
- `skills/wrap-up/verification-brief.md` — the `{base}` pointer named the wrong step.
- `[IL-105]` — **Don't treat a check's green as evidence before naming what its red would look
  like.** Five checks in the v6.60.0 build reported success while the thing they checked was
  false: a `grep -c` that a failing test satisfies identically, four mechanical checks green on a
  feature whose one required value was undefined, a deleted-line sweep that dropped every input
  line beginning with `-`, and a reviewer who examined a command and judged it correct without
  checking the branch it named. Four of the five were introduced while fixing one of the others.

## v6.64.1 — /claude-tweaks:routine reads its records from the branch they live on

`.claude-tweaks/routines/*.yml` is a committed artifact, but all three of `/claude-tweaks:routine`'s
modes read it straight from the working checkout with no fetch. A checkout behind its integration
branch therefore reported drift that did not exist — and then fed that stale read into real writes
(#190). Reported from a live run where all six of a project's routines showed as needing an update
while the integration branch already had every one of them current; the checkout was 119 commits
behind, with nothing in `git status` indicating it.

- **`skills/routine/record-freshness.md`** — one procedure, cited by all three call sites. Resolves
  the branch of record per `_shared/integration-branch.md` (starting at rank 3: `--branch` and
  `template.branch` name the branch a routine *audits*, which is a different question), then compares
  the working copy against it over the **union** of both sides.
- **`compareRoutineRecords` / `readRoutineRecordsAtRef`** (`bin/lib/routine-template-parser.js`) —
  the comparison itself, so the fix is testable rather than prose-only. Reads records at a ref via
  `git ls-tree`/`git show` without touching the working tree.
- **CREATE Step 3 is the one that mattered.** A record committed upstream was invisible to a
  working-tree read, so the idempotency check routed to CREATE and minted a *second live routine* —
  the duplicate the skill's own Anti-Patterns table forbids, which `RemoteTrigger` has no delete
  action to undo. Existence is now the union, and an upstream-only record hard-stops with both
  recovery commands. UPDATE stops on the same evidence (every step past it writes). STATUS never
  stops: it enumerates the union, computes each verdict against the authoritative copy, and names
  which tree it read.
- **Fail-open by construction.** No remote, no network, a fetch past its timeout, or no branch
  resolved all degrade to the pre-#190 working-checkout read and print one line saying so. Both
  stops are gated on a *verified* comparison, so `/claude-tweaks:routine status` still works offline
  — a naive fetch at the top of three steps would have been a worse regression than the bug.

Distinct from #11 (the cloud sandbox's checkout at firing time) and #132 (which branch a routine
audits); this is the local skill invocation reading stale project state.


## v6.64.0 — the plugin's doc conventions notice when a repo already has its own

- **Prior-art detection for documentation genres** — new `skills/_shared/prior-art-detection.md` is the canonical contract for the question no doc-creating path used to ask: does this repo already have its own convention for the genre about to be written? `/claude-tweaks:wrap-up` Step 6.2 now resolves an ADR's path through it instead of asserting `docs/decisions/NNNN-{kebab-slug}.md`, so a repo whose decision records follow a different grammar gets one three-way Review Console choice — conform forward, migrate, or keep the project's form — rather than a second grammar in the same directory. A repo with no decision records, or one already matching, never sees a prompt. The answer records in the new `doc-convention.adr` policy key, which stores which source wins rather than a grammar, keeping it flat-encodable. `_shared/diataxis-genre-templates.md` gains a per-genre declaration table; only ADR is wired, and rows marked Phase 2 say so explicitly, since a row claiming detection with no consumer is a promise nothing keeps. The evidence behind the corpus-versus-project-skill split: a 16-ADR corpus measured 16/16 consistent on filename grammar but 9/5/2 on one heading's casing, so filenames may be inferred and sections may not. Review Console numbering gained its first per-item row inside a batch section, and its Approve-all rules were amended to cover it. Recorded as ADR 0013.

## v6.63.0 — the family gate reaches dispatched groups and the local-files driver

Four follow-ups to v6.61.0's parent-record acceptance gate, two of them behavioral.

- **A dispatched multi-leaf family now gets its eager gate.** `/claude-tweaks:dispatch`
  labels before the single merge that carries every `Fixes #{issue}`, and the gate's
  self-inclusion rule was singular — "the leaf this run is closing counts as `CLOSED`" —
  so every sibling evaluated with its siblings still open, `familyGateState` returned
  `incomplete` for all of them, and nothing was labeled: not the leaves, not the parent.
  The rule now takes a caller-supplied `$CLOSING_LEAVES` set, and a leaf-side entry that
  supplies none defaults to the one-element set rather than the empty one — so the group
  case is a strict widening of the old rule, not a replacement that can silently no-op.
- **`work-backend: local-files` gains a `family-gate` backstop.** Both sweeps lived in
  `_shared/github-pr-scan.md`, a file the Detection Ladder gates on `gh` reachability, so
  a local-files family whose last leaf closed outside `/claude-tweaks:wrap-up` had no
  eager path *and* no backstop. `/claude-tweaks:tidy` Step 1 gains Shape 7, alongside the
  driver-scoped shapes already there, emitting the same `[family-gate]` prefix every
  consumer is already wired for, with an `Open family gate` counterpart in
  `actions-local-files.md`. Staged at every tier, like its GitHub twin: opening a gate
  **latches** — once written, `familyGateState` reads `gated` forever and both paths
  no-op — so an auto-applied brief would become the input to a human sign-off with its
  own cause erased from the data (`[IL-96]`'s shape).
- Corrected the driver-specific claims the above made stale: Step 7.5's verification row
  (unrunnable on the driver it was meant to verify), Shape 1's parent exemption (which
  named the wrong sibling and, on that driver, a sibling running in its own agent), and
  five restatements of a `gh`-reachability justification that conflated the Detection
  Ladder's three checks with `work-backend` — the Ladder never checks the driver
  (`[IL-24]`).
- Doc repairs: the design doc's Problem section no longer contradicts its own
  Measured-state table about how many callers write `demo:pending`, and `README.md`,
  `docs/plugin-structure.md` and `docs/skill-graph.md` stop describing the procedure as
  Step-10-only or as labeling "the record" when for a decomposed leaf it labels the
  parent.

## v6.62.0 — prior-art detection, first shipped under this number

Bookkeeping restoration, not new work. The prior-art-detection feature was released as 6.62.0 in
`8275bfa5` and reached `main`'s tip under that number. A later collision renumbered it to 6.64.0
and moved the CHANGELOG heading with it — correct for a version that never shipped, but 6.62.0
*had* shipped, so the move erased the record of a real release rather than an orphan. The git walk
in `tests/changelog-coverage.test.js` still sees 6.62.0 and had no entry to match it against.

See **v6.64.0** above for what the release actually contains; the two numbers carry the same work.
Restored while merging #190 — see `[IL-95]` for why `docs/shipped-versions.tsv` is the authority
here, and the renumber note in CLAUDE.md's Releasing section for the rule this case sits just
outside: renumber the heading when the old number never reached `main`, and add a second entry
when it did.


## v6.61.2 — the wrap-up helper's fix, first shipped under this number

Bookkeeping restoration, not new work — the same renumber-after-ship loss as v6.62.0 below.
Released as 6.61.2 in `a5476a4b` and reached `main`'s tip under that number; a later collision
renumbered the work to 6.64.2 and moved its CHANGELOG heading and `docs/shipped-versions.tsv`
line along with it, erasing the record of a real release.

See **v6.64.2** above for what the release contains; the two numbers carry the same work.
Restored in 6.65.1, which also fixed the rule that caused both losses. The recovered text
carried one correction: it cited `[IL-104]` for the checks rule, which shipped as `[IL-105]`
after a collision renumber — `IL-104` is a different incident. This is the `[IL-94]`/`[IL-99]`
shape the coverage gate exists to catch, and it caught it.

## v6.61.3 — skill files stop citing a design doc that was deleted a month ago

Seven citations across six live skill files pointed at
`docs/superpowers/specs/2026-07-15-fast-lane-pipeline-profile-design.md`, deleted under
ADR-0007. Every agent reading those skills was sent to a file that does not exist (closes
#114). `docs/skill-graph.md` cited it too, as live rationale — that one was in neither the
record's list nor its historical-exclusion list.

**Nothing was blanket-repointed at the amending doc**, which is the obvious fix and the wrong
one. `2026-07-20-lifecycle-ceremony-tiering-design.md` *references* the escape hatch but never
defines it — it says those parts "still apply as written", pointing back at the deleted file.
Repointing there would have produced a second dangling pointer that reads as fixed.

So each site was resolved by what it actually cited:

- **Behavior** now points at the skill that implements it — the ceremony escape hatch is
  `wrap-up/SKILL.md` Step 3.5, the `ceremony-check` contract is
  `assess-agent-autonomy/SKILL.md`'s own mode section.
- **Rationale** was restated inline where it was short enough to carry — why `/reflect`'s light
  mode keeps Near-misses and Fresh-start and drops the rest: those two can still produce the
  Safety regression finding the escape hatch keys on, and the others are narrative.
- **Lever definitions** point at `_shared/policy-schema.md`.

This follows a precedent already sitting one row above the replaced `skill-graph.md` entry:
*"Calibration cases live in `merge-check` Step 2, deliberately not in the design doc — the
previous anchor was a design doc, and it was pruned."* Anchoring live prose to a dated design
doc is the defect, not the particular doc that got deleted.

References remaining in `docs/superpowers/plans/`, `CHANGELOG.md`, and the amending design doc
are historical record and stay. The amending doc's own stale citations are flagged at the live
pointer in `skill-graph.md` rather than rewritten in place — a dated design doc says what was
true when it was written.

## v6.61.0 — a decomposition's parent record is the family's acceptance checkpoint

`/claude-tweaks:specify` cuts a design along layer lines, which produces a serial chain
of leaves where no single leaf is demoable and every failure lands on the seam *between*
them — the one place per-leaf review cannot see by construction. The record that should
have held the family-level verdict, the parent, held nothing: it sat in a double blind
spot, invisible to `/help` Stage 4.7 (which needs `demo:pending`, and parents never
reached `/wrap-up` to get it) and to `/tidy` Step 4.8 (whose `needsBackstop` requires
`CLOSED`, and nothing anywhere closed a parent).

- **The parent now carries one gate for the whole family.** A leaf with a resolvable
  parent no longer receives its own `demo:pending`; when the last leaf closes,
  `/claude-tweaks:wrap-up` composes the parent's Verification Brief — one item per
  `## Cross-Spec Promises` row, plus a walkthrough of the feature's primary path — and
  applies `demo:pending`. `/claude-tweaks:demo` resolves the verdict and, on approve,
  **closes the parent**, which nothing in the system previously ever did.
- **A backstop for the families the eager path misses.** `/claude-tweaks:tidy` gains a
  `family-gate` scope and an `Open family gate` action: a leaf closed via `auto:merge`,
  by hand, or by a dispatch that ended early never runs `/wrap-up`, so the sweep finds
  complete-but-un-gated families and opens the gate. The gate is opened, never resolved
  — the disposition stays staged and human-only at every `tidy-aggressiveness` tier,
  because the auto-mode contract forbids unattended API writes.
- **The family is the unit of evidence, not just of acceptance.** `needsBackstop` and
  `trustRows` both gained an explicit-boolean `hasParent` check, so a decomposed family
  contributes one graded record — its parent — rather than N un-dispositioned leaves.
  Without it, seven unexamined leaves plus one approved parent would have satisfied the
  trust table's sample floor on the strength of a single click.
- Parents become enumerable via a `family:parent` label (`github-issues`) and a
  `familyParent` facet (`local-files`); `bin/lib/issues/record.js` gains
  `parseFamilyLeaves`, and `bin/lib/issues/acceptance.js` gains `familyGateState`.

This narrows v6.50.0's guarantee deliberately: every closed record **that is not a
decomposed leaf**, plus every completed family, reaches an explicit disposition. The
unit moves from record to family; silence is still not a valid outcome for a family.

The branch's own history is the argument for the feature. Its whole-branch review caught
a defect that existed in neither side alone — v6.57.1 added two callers of
`verification-brief.md` that bypass Step 10, where the leaf-skip condition lived, so
merging upstream would have reinstated per-leaf labeling and silently defeated the
design. The condition now lives in that procedure's own header, where every caller
inherits it (`[IL-02]`).

## v6.60.0 — the wrap-up report states what is true of the repository, not what the run remembers

`skills/wrap-up/summary-template.md` rendered exactly one shape, keyed to `## Wrap-Up: Record #{n}`.
`SKILL.md` declares two modes and told conversation-based runs only what to *skip*, never what their
summary looks like — so a run with no record had no template to follow and composed its report from
the steps it had just executed. That is why one read as a step log: internal `D1`-`D5` route codes as
a table column, five lines of scan telemetry at the same weight as the one scan that found something,
decisions mixed with settled cleanup, a `git rebase` disclosed inside a table cell's rationale column,
and the fact that the commit had never left the machine arriving as a postscript below the table.

- **New `bin/wrap-up-state.js` + `bin/lib/wrap-up/`** — reads branch, commit count, and pushed-vs-unpushed
  from git, and classifies `git reflog` into report-worthy history operations (a rebase collapses to one
  row; `reset` always reports, since reflog cannot distinguish `--hard` from `--soft`; fast-forward merges
  drop). Every field is present even when unknown, because a field that disappears reads as an absent fact
  rather than an unknown one — the mechanism behind the original "it landed."
- **The report is now State / Actions Performed / Decisions / Evidence.** State is rendered from the helper
  rather than composed; a new `History` action type carries git operations that were previously disclosed,
  if at all, as a rationale for something else. Route codes never reach the reader — destinations are named.
  Full `SCANNED` lines stay in `decisions.md`; the summary carries a one-line roll-up.
- **A conversation-mode variant**, which is the gap that caused all of the above.
- Scope base resolves against the **integration branch** (`_shared/integration-branch.md`'s ladder), not
  GitHub's default-branch pointer — the display-fact distinction `[IL-91]`'s neighbours already record.

`skills/wrap-up/SKILL.md` shrank while the feature grew.

## v6.59.1 — two rules from the framing-gate build, where a written instruction outran its mechanism

Wrap-up capture for v6.58.0. Both rules come from defects that survived per-task review and
were caught only by someone opening the file the prose pointed at.

- `[IL-102]` — an instruction was added to `/claude-tweaks:specify`'s procedure three times
  while the mechanism a few lines below (a `gh issue edit` block, a `gh issue create` block,
  and `local-store.js`'s frontmatter serializer) never carried it. Two of the three landed
  *while fixing the first*. The new Don't: find the nearest thing that executes and confirm it
  carries the item — "the step above says to do it" is not a mechanism.
- `[IL-103]` — the `risk:*`/`ceremony:*` omit-rule idiom was copied for a presence-only marker
  whose common case is absence, producing a command block that stamped it on every record. The
  new Don't: state a neighbouring convention's common case before adopting it; where yours
  differs, the default must invert.

No behavior change — CLAUDE.md, `docs/incident-log.md`, and two project memory files only.

## v6.59.0 — a run can repair the references its own change broke

Phase 4 of the earned-autonomy design. `CLAUDE.md`'s Don'ts prescribe the same sweep by hand
in five separate rules (`[IL-10]`, `[IL-17]`, `[IL-21]`, `[IL-52]`, `[IL-93]`), every one
recording the same failure: when a change renames or removes something, references to the old
name survive in files the change never touched, and task-scoped review cannot see them by
construction. `/claude-tweaks:wrap-up` now runs that sweep itself.

- **Step 7.12, the broken-reference sweep** (`wrap-up/reference-sweep.md`) — computes the run's
  rename/move/delete set, greps for surviving references to the old names, and reports every
  hit. At `autonomy: supervised`, the default, it stages all of them and applies nothing, so
  the step is pure detection for any project that has not opted in.
- **The in-run initiative budget** (`_shared/initiative-budget.md`,
  `bin/lib/issues/initiative-budget.js`) — at `trusted`/`unattended`, up to three of those
  repairs apply during the run instead of waiting for approval, capped at 2 files and 20 lines
  each, in their own commit with an `Initiative-Fix:` trailer so `/claude-tweaks:review` is
  never handed unrequested edits mixed into the diff it was asked to review.

**The carve-out is causal, not size-based.** `_shared/auto-mode-contract.md` keeps "code
modifications outside the skill's documented scope" in what `auto` never silences, because that
row exists to stop a skill reaching outward to make its own work succeed. A pointer repair is
the inverse: the reference is broken *because of* this run, and the change is not finished while
it still points at what the run moved. A gap the run merely *noticed* is still filed, never
fixed, at every ceiling — losing that distinction would turn the budget into a licence to make
small edits anywhere.

This is the ceiling's second authorized behavior and the first that is **not** trust-gated. An
unfiled repair generates no record, so it has no provenance class and can never appear in the
trust table; requiring a `clean` verdict would ship it permanently inert. Its safety comes from
being mechanically checkable and capped instead — `_shared/autonomy-ceiling.md` states this
explicitly so a later reader does not "fix" the asymmetry by adding a floor nothing could clear.

Ambiguity always stages: two plausible targets, or an old name that still legitimately exists,
means the repair is judged rather than checked, and the budget's premise does not hold. Test
files are excluded outright — retargeting an assertion at a renamed path is how "repair" becomes
"silence the check".

Also extracts `wrap-up` Steps 7.10 and 7.11 to `memory-curation.md` and `upstream-feedback.md`.
The new step pushed `SKILL.md` past the 40 KB per-invocation ceiling that
`bin/lib/skill-audit/tests/context-cost.test.js` enforces; two separate sub-files rather than
one shared bucket, since two stubs citing sections of a single file makes every stub pay for
the whole thing.

## v6.58.0 — /challenge becomes an inline framing gate instead of a brief producer

`/claude-tweaks:challenge` was a human-run stage that dispatched seven parallel proposers
plus an aggregator and saved a Brainstorming Brief to `docs/plans/*-brief.md`. It had
produced exactly one brief in the repo's history, and its nominal primary consumer
(`/superpowers:brainstorming`, a third-party skill) never read the file — its documented
deletion step had never fired either. The judgment was sound; the shape was wrong.

- `/claude-tweaks:challenge` is now two modes. `framing-check` is a component invoked only
  by `/claude-tweaks:specify`, rendering `FRAMING: open | solution-baked` plus a rationale.
  `--lens=<n[,n...]>` is a human-invoked escape hatch that applies one of the seven
  debiasing lenses in conversation. The seven lenses survive; only the machinery around
  them is gone. The file dropped from 19.3 KB to under 10 KB.
- A `solution-baked` verdict now stamps a presence-only `framing:baked` marker and folds
  the surfaced assumptions into the record's own `## Gotchas` — read by `/specify`,
  `/build`, and `/flow` by construction, rather than a separate file needing discovery.
  Absence is the clean state; there is no `framing:open`.
- The verdict surfaces as an informational `Framing` column in `/claude-tweaks:backlog
  refine`'s existing batch table and a flag in `/claude-tweaks:help`'s scan, which now
  reads the stamped verdict instead of guessing from record titles. **Net new user-facing
  prompts: zero.** Three flows lost an option; none gained one.
- Both drivers carry the verdict: a `framing:baked` label under `work-backend:
  github-issues`, a `framing` facet under `work-backend: local-files`, bridged through
  `sharedFacetDefaults()` and `parseRecordFacets` so the two shapes agree.
- Mode 4 (Layered MoA) is removed from `_shared/multi-agent-coordination.md` and
  `bin/lib/coordination.js` — `/challenge` was its only consumer. Three coordination modes
  remain. `docs/plans/2026-07-08-worktree-directory-convention-brief.md` is deliberately
  retained on disk; ADR 0004 cites it.

## v6.57.1 — auto-merged records get their acceptance label instead of closing silently

Both auto-merge short-circuits bypass `/claude-tweaks:wrap-up` Step 10, which is where
acceptance labeling lives — so a record that auto-merged closed with no `demo:pending`
and no Verification Brief. `_shared/work-record.md` says the opposite: an `auto:merge`'d
record still gets the label on its now-closed issue, to enable retrospective sign-off.
Nothing enforced it, and `#141` is the case that made it visible.

- `wrap-up/review-console.md`'s single-record fast-lane short-circuit and
  `dispatch/settle-and-merge.md`'s group Auto-merge gate now each run
  `verification-brief.md`'s procedure and apply `demo:pending` **before** merging. The
  merge carries the closing keyword, so after it lands the record is closed and the
  branch has moved on — order is the fix, not an implementation detail. On the group
  path it is one brief and one label per record: the merge decision is group-wide, but
  acceptance is per-record and members differ in testability.
- `--dry-run` covers the new writes. That branch's skip list named only `git merge` and
  `git push`, which would have let a live label write and brief comment escape preview
  mode — the same shape as the defect being fixed, in mirror image.

The defect survived because it sat between three separately-true completeness claims:
the console's "nothing this console would have shown is discarded" (about console
content), dispatch's "nothing wrap-up found is dropped" (about findings), and the
console's rule covering "every cleanup action that would otherwise run in Step 10"
(about cleanup items). Acceptance labeling is an action, not console content, not a
finding, and not a cleanup item — so every claim stayed true while the category none of
them covered was dropped on every auto-merge. Both claims now state what they do not
cover, so the next thing added to Step 10 has to be checked rather than assumed.

Found by measuring Phase 4's premises before planning it: 129 closed records across 10
provenance classes, zero acceptance verdicts, 0% coverage in every cell.

## v6.57.0 — the autonomy ceiling becomes real, and the trust verdict becomes safe to read

Phase 3 of the earned-autonomy design. Phase 2 shipped a per-class trust table that
nothing acted on; this release wires the `autonomy` policy lever to it, and hardens the
verdict first, because the shipped rule was not sound enough for a machine to read.

**The verdict now floors on verdicts, not records.** The old rule graded a cell on
`total >= MIN_SAMPLES` plus a *single* disposition. Measured against this repo, one
`demo:approved` on a 40-record class produced `verdict: clean` — fine for a table a human
reads beside the counts, a live grant once a governor reads it alone. A second floor,
`MIN_VERDICTS` (5), now counts the acceptance verdicts inside a cell rather than the
records. `notPlanned` also leaves the clean test: a record closed `NOT_PLANNED` was
declined, so no work product exists to judge, and with no time window in the table it was
pinning two of this repo's four real classes to `mixed` permanently. Both counts are still
rendered, and a new Coverage column says what fraction of a class was ever verified.

**`bin/lib/issues/autonomy.js`** resolves the ceiling (CLI arg > run config > project
policy > `supervised`) and maps `(ceiling, trust row)` to a permission set. Unrecognized
input always fails toward less autonomy: an unknown ceiling falls back to `supervised`, and
gradable kinds are an allowlist rather than a denylist naming `unstructured` — a denylist
granted to every kind it had not been taught, including a case-variant `PRODUCER`.

**`trusted` unlocks born-`ready` for `/claude-tweaks:capture`**, and only when
`producer:capture` carries a `clean` verdict. That skips `/claude-tweaks:specify`, never the
human grant gate — `ready` asserts shape, and `/claude-tweaks:backlog refine` re-derives
shape from the body before granting anyway. Human-filed classes are excluded by
construction: born-`ready` authorizes an *agent's* filing, and `human:human` is this repo's
largest provenance, so a governor that graded it would have fired there first on the weakest
possible justification.

**`unattended` is defined and shut.** Its machine-originated grant contradicts the standing
invariant that `auto:*` labels come only from an interactive human session — an invariant
written after a real run treated a low-risk `ready` record as license to run a full
build-to-close lifecycle. Reaching the top tier is not by itself an amendment of that, so
the grant path sits behind a second explicit opt-in that nothing sets.

`/claude-tweaks:backlog refine` gains an advisory `Trust` column beside its existing
recommendation, which it never drives — a class's history is not evidence about this
record's shape, and on a repo that has not run `/claude-tweaks:demo` every cell reads
`insufficient evidence`, which must not become a de facto freeze on granting.

Inert on arrival, deliberately: every trust cell in this repo still reads
`insufficient-evidence` with zero acceptance verdicts. The ceiling exists so that nothing
can exceed it later.

## v6.56.0 — the retired polish vocabulary leaves the files that restated it

The last leaf of the Impeccable upstream-contract program's Phase 3 (#148). #147 changed
how `/claude-tweaks:design-wrapper` dispatches during the polish phase; this release
makes the rest of the repo stop describing the old way.

"Auto-fit" and "issue-driven" were never internal names local to `command-map.md` —
they were this plugin's published vocabulary for the polish phase, restated in their
own words across `/flow`, `/ledger`, `_shared/auto-mode-contract.md`, `README.md` and
the user-facing docs. None of those files appeared in #147's diff, and a keyword grep
for the *new* vocabulary finds nothing wrong with any of them, because they never used
the new words. Their claims were true when written and went quietly stale (`[IL-93]`).

| Was | Is |
|---|---|
| Auto-fit (polish phase) | **Refinement set** |
| Issue-driven | **Suggestion-driven** — reads each `audit` finding's own `suggestion` field instead of keyword-matching four fixed categories |
| Intent-driven | unchanged |

**Two things the sweep found that the record specifying it did not know about.**

#147 shipped a fourth term the record's replacement table never listed: **Phase-fixed**,
covering the pre-spec (`/specify` shape) and review-phase (`/review` critique + audit)
rows that were also called auto-fit. Renaming only the polish row would have orphaned
the other two. The authority for a sweep like this is the landed diff, never the
specifying record.

`skills/flow/polish-execution.md` consumed only one of the two `staged_suggestions`
kinds. #147 added an `unclassified` kind for a finding carrying no usable `suggestion`,
and `modes/polish.md`'s output contract requires consumers to branch on `kind` — this
one did not, so an unclassified observation would reach `{run-dir}/staged/` labelled as
a manual-only *command* that no finding ever named. Fixed here rather than deferred,
because that wrong label is what a human reads at the Wrap-Up Review Console.

Also restated against signals that still exist: `/ledger`'s `design`-phase row keyed
`fixed` off "auto-fit successes", a category that no longer exists, and now keys `fixed`
off a `commands_invoked` entry and `observation` off a `staged_suggestions` entry.
`_shared/auto-mode-contract.md`'s polish row keeps its `AUTO` classification and now
names the staging path it previously left out.

Deliberately not swept: `CHANGELOG.md`, `docs/superpowers/**`, and one audit-trail
comment in `bin/lib/skill-audit/tests/anti-patterns.test.js` that records *what #147
retired*. Rewriting a historical note about a removal to use the post-removal names
would falsify it (`[IL-28]`). `docs/plugin-structure.md`, which the record listed as
needing a sweep, already carried the new vocabulary and needed no edit.

## v6.55.0 — the finishing review runs at code-review time, and third-party agents are exempt by structure

Two changes with one root, landed together because they pull on the same paragraphs
(#153, absorbing #124).

**`/claude-tweaks:review`'s design pass now dispatches `impeccable-finish-reviewer`** —
Impeccable's own shipped reviewer — whenever the changed artifact carries a direction
contract. v6.53.0 taught this repo to *find* that contract; it deliberately judges
nothing about it, because the block labels are upstream's and so are the criteria for
a good one. This release hands the found contract to the agent upstream wrote to audit
a render against it (`design-wrapper/modes/review.md` Step 3.7). No contract, no
dispatch — most reviews are not of design work.

Three things that were easy to get wrong, and are specified rather than left to
judgment:

- **Availability is checked at the agent level.** The existing precondition resolves
  `/impeccable:impeccable*`, a Skill-tool surface that proves the plugin is installed
  and says nothing about which agents it ships. Agents are added and removed between
  versions of one plugin, so the check resolves the agent's own definition file under
  the pinned plugin root. Absent, the pass degrades to the existing critique + audit
  path and never hard-fails.
- **The output is adapted at the boundary, not passed through.** Upstream returns four
  named sections (`persistence` / `ceiling` / `material_fixes` / `keep`); Step 4 maps
  them into this wrapper's existing finding shape under a new `source: "finish-review"`.
  Severities are assigned by the wrapper rather than invented from a fix's rank, and
  `keep` travels as a constraint on the other findings rather than being filed as one
  nobody should "resolve".
- **A dispatch that failed is not a review that passed.** With no status line to route
  on, unavailable / failed / empty / unparseable are kept apart, and none of them may
  report a clean design review. Only a parsed reply with no material fixes may say the
  render met its contract.

**Third-party agents are now explicitly exempt from the Subagent Contract**, on a
structural condition: the agent's definition lives outside this plugin's `agents/`
directory. Read as universal — which is how it read — that contract made the dispatch
above look non-compliant, and the next person to notice would have "fixed" it by
wrapping someone else's agent in a shim forcing it to speak our protocol, which means
paraphrasing its output into a shape it never promised. The exemption releases the
agent and binds the caller: normalize at the boundary, check agent-level availability,
and handle the outcomes the status line would have carried. A claude-tweaks-authored
agent is never exempt, however awkward its output is to parse.

**The contract's own rationale is reframed as dispatch correctness** (#124, absorbed
here). It read as a token-saving measure, down to an unmeasured "cuts output by 60-80%"
claim. Its load-bearing value is correctness: a clean room is what makes N agents
independent evidence rather than N echoes, the status line stops a failed dispatch
aggregating as a clean result, and the templates keep aggregation mechanical rather
than paraphrased. Cost is acknowledged as a side effect, never the justification. The
two changes had to land together — an exemption arguing "the contract buys dispatch
correctness" while the surrounding prose still called it a cost optimization would
leave the file arguing against itself. `tests/subagent-contract-clauses.test.js` fails
if either clause later goes missing from either file, because "read #124 before
editing" protects only the person who reads it.

## v6.54.0 — native surfaces stop being graded by a web-only detector

`/claude-tweaks:design-wrapper` accepted `Surface: web | mobile | desktop` and then
proceeded identically for all three. A record declaring `mobile` therefore ran the
bundled HTML rule engine over native app code. The likely outcome was zero findings
— reported as a pass, meaning nothing. A gate that cannot fail is not a gate, and
this was that defect on the surface axis rather than the CLI-contract axis where it
was last found.

Upstream states the constraint itself, in its own `reference/routing.md`: *"`live`
and the bundled `detect.mjs` are web-only."* This release acts on it.

**Track resolution** now sits between Layers 2 and 3 and runs for every mode.
`setup.platform` crossed with the record's `Surface:` line resolves to exactly one
of `web` / `ios` / `android` / `adaptive` — one decision, not an exemption bolted
after a web-path return. `test` and `live`, the two web-only surfaces, skip
explicitly on the native track; `test` returns `{skipped: "native surface — CLI
detector is web-only"}` and can no longer return `pass` there. Every other mode
dispatches with the platform named, having first read that platform's own upstream
reference (`ios.md`, `android.md`, or **both** for `adaptive` — there is no
`reference/adaptive.md`, so the obvious `reference/{platform}.md` template is wrong
for exactly the value this wrapper infers most often).

Three resolutions worth stating, because each is a judgment rather than a lookup:

- **`platform: null` + `Surface: mobile` infers `adaptive`.** `null` is the common
  case by construction — `extractPlatform` returns it for a missing `Platform`
  section, for prose, and for any unrecognized value — so a design whose only native
  trigger were a non-null platform would close the reported hole in the one case that
  already had an answer. Upstream has no unnamed-native track to route to, and a bare
  `mobile` names neither platform, which is the same statement upstream's own
  resolver collapses `ios, android` into `adaptive` for. Recorded as inferred, never
  as declared; the correction path is a `Platform` section in `PRODUCT.md`.
- **`desktop` takes the web path**, on the stated assumption that desktop surfaces
  here are HTML-based. Upstream's enum has no desktop value, so a genuinely native
  desktop surface takes the web path too — a known, accepted limitation, not an
  oversight.
- **A `setup.platform` / `Surface:` disagreement is recorded, not applied silently.**
  `setup.platform` wins, and `surface_track_override` names both values and which
  one did. A stale `PRODUCT.md` must not quietly overrule a record's own declaration.

Layer 3 keeps running on the web track unchanged, and on the native track whenever
no `Surface:` was declared — so a native project's backend-only diff still skips
rather than being widened onto the design path. It is skipped only when the record
declared a native surface, because its trigger table holds no native extension and
would return `non-frontend (sniff)` on exactly the records this routing exists to
serve.

Web-surface behavior is unchanged. The native track's detail — the reference
mapping, the reasoning behind the two inferred rows, and a four-row routing
walkthrough — lives in the new `design-wrapper/native-routing.md`, loaded only when
the track resolves native.

## v6.53.0 — Impeccable's direction contract reaches the human acceptance gate

`/claude-tweaks:demo` is the human sign-off gate, and until now it had nothing
design-specific to check against. It could describe what changed; it could not say
what the change was *trying* to be. That gap is structural, not an oversight — by
the time an artifact exists, the intent behind it is only inferable from the result,
which is circular.

Impeccable writes a **direction contract** into the opening comment of what it
builds, in five blocks, *before* the code. That is upstream's own statement of
intent, authored ahead of the work, which is exactly what an acceptance gate needs
and exactly what a reviewer cannot reconstruct afterward (#152).

**`/demo` Step 2 now renders those blocks** under `### The design contract this was
built against`, above the verdict question, framed as the promise the result is
being checked against rather than a description of what shipped. It re-parses the
shipped artifact rather than reading a copy captured at build time, so the human
sees the contract that is actually in the file they are signing off on.

**The seed key is recorded on the work record** as a `Design-seed:` body-metadata
line, because Impeccable 4.x is deliberately non-deterministic by dice and a build's
direction is unreproducible without it. `/claude-tweaks:design-wrapper`'s `review`
mode writes it — the one point in the pipeline where a built artifact and its record
are both in hand. The value is treated as an opaque token throughout: it defaults to
eight hex characters but is freely user-supplied via `--from`, so nothing validates,
normalizes, or pattern-matches it, and a `FORM` block naming a whole reproduction
recipe survives intact rather than being trimmed to a bare key.

`/specify` **declares** `Design-seed:` in `spec-template.md`'s body-metadata block
but never writes a value — it runs before code exists, so there is no contract to
read yet. Materialization lifts it like `Surface:`/`Design-intent:`, with one
difference now stated where a reader would otherwise go looking: on the very run
that *produces* a seed, materialization has already happened and correctly omits the
line. The field is never required, and a `ready` leaf without one stays valid.

claude-tweaks does not define, validate, reformat, or paraphrase the contract
anywhere — it finds the comment, splits on the five labels, and passes the text
through. Auditing the render against the contract remains `impeccable-finish-reviewer`'s
job upstream. The five block labels are the only upstream literal this repo
hard-codes, so they are pinned by three assertions in `tools/upstream-drift/manifest.yml`
(verified to fail when mutated, not merely to pass today) — a rename upstream surfaces
as drift instead of quietly producing an empty brief.

Three absence cases have three defined outcomes: no contract renders exactly as
before with no placeholder; a malformed one is treated as absent and logged, because
a half-rendered contract is worse than none; and a contract with no seed key renders
its blocks with the line omitted entirely rather than written empty — upstream carries
a seed only "when the seed dealt stagings," so that is normal and not drift.

Because both `/demo` and the wrapper need the same rules, the locate-and-parse
procedure lives once in `skills/_shared/design-contract.md` and both cite it.

## v6.52.0 — Impeccable's own doctor findings reach /tidy, surfaced and never applied

Impeccable ships a `doctor.mjs` that audits a project's own design record — `PRODUCT.md`,
`DESIGN.md` and its sidecar, `.impeccable/config.json`, surface briefs, the design hook.
Nothing in claude-tweaks had ever run it. `/claude-tweaks:tidy` now does, as Step 4.9,
through a new thin `doctor` mode on `/claude-tweaks:design-wrapper` that delegates
wholesale rather than reimplementing a single check. Run against this repo during
implementation it surfaced two real findings against `PRODUCT.md` — a retired
`## Register` section and a record predating the current schema — so the integration
shipped with a live case rather than a constructed fixture.

- `skills/design-wrapper/modes/doctor.md` **owns the finding schema** and is the single
  source of truth for it; `skills/tidy/scan-procedures.md` references that section rather
  than restating it. Two properties were read off Impeccable 4.0.2's own source rather
  than trusted from a summary, and neither is obvious: a finding's `path` is nullable and
  may be a *comma-joined list* of paths, and its `artifact` is a human label
  (`hook manifest`, `live state`, `surface brief`) that is not always a filename. Both
  decide what the report's `Path:Line` column can render, so the mapping falls back to
  `artifact` rather than emitting an empty cell.
- `skills/design-wrapper/impeccable-plugin.md` grows the shared
  `resolveImpeccablePlugin({searchRoot}) -> {root, version} | null`, with a per-consumer
  script-path table underneath it. Layer 0 and `doctor` need the same answer — which
  plugin root sits at the pin — so it is specified once and each consumer appends its own
  script path, rather than shipping two resolvers for one root (`[IL-32]`). The pin is
  load-bearing for both: neither `context-signals.mjs` nor `doctor.mjs` exists at 3.0.6,
  the other version cached alongside 4.0.2.
- `--fix` is never passed, and the file says why in one sentence so a later reader does
  not add it as an obvious convenience: it rewrites `PRODUCT.md`, and
  `_shared/auto-mode-contract.md` reserves file-modifying decisions for explicit human
  approval. That upstream calls `auto` migrations "the ones with no judgment in them"
  answers a different question than whether *this* wrapper may apply them unattended.
- Upstream's `route` / `mention` / `auto` severities are carried through verbatim — the
  `--fix` boundary is defined in terms of those exact strings. `/tidy` maps them onto its
  own urgency scale for display only and keeps the original word inside the rendered row.
- `[doctor]` rows route to their own Design Record Drift section, deliberately **not**
  `/tidy`'s Actions table: every Action Vocabulary row mutates something and these never
  do, at any aggressiveness tier. On a skip — no plugin, off-pin, no `PRODUCT.md`, or
  `doctor.mjs` failing outright — the scan step renders nothing at all, since a step that
  reports its own absence on every run trains users to skim the report.
- `doctor` runs the wrapper's Layer 1 kill-switch only. Layers 2 and 3 are structurally
  inapplicable: there is no spec to read a `Surface:` line from and no file list to sniff,
  and a diff-based sniff would skip `doctor` on exactly the clean-tree runs `/tidy`
  performs.

Closes #150.

## v6.51.1 — wontfix suppression survives a gh-absent firing, and the build diagnostic says how it resolved

Two defects found by test-firing six live cloud Routines against a real project on
2026-08-07 and reading the transcripts.

**`wontfix` suppression silently lapsed whenever `gh` was absent (#163).**
`harness-health`, `journey-health` and `docs-health` all instructed the run to *skip*
the dedup issue-index fetch and set `ISSUES_FILE=""` when `gh` was unavailable — which
directly contradicted `_shared/github-write-transport.md`, whose detection is "a
capability probe, not an environment classification." With no issue index, a finding
whose matching issue carried `wontfix` was re-filed as brand new. That fails hardest in
the unattended cloud Routine firing where `gh` is reliably absent, and these findings are
born `ready`, so a re-filed false positive is reachable by an unattended implementer.
Observed live: of four firings that all reported `gh` missing, three improvised the MCP
tools and deduped correctly while `journey-health` followed the documented skip path — so
whether a standing suppression held depended on whether the agent improvised a transport
the skill never mentioned.

Fixed on both axes, because they cover different failures:

- **Transport.** The skip instruction is replaced across all four health sweeps by the
  MCP `list_issues` fallback the shared transport doc already mandated. The canonical
  procedure now lives once in `_shared/health-issue-index.md` rather than in four
  divergent inline copies — four copies where only one had a fallback is what produced
  this bug. It also separates the two cases the old wording conflated: a repo with no
  `by:*` issues yet has a legitimately *empty* index, which is not the same as an
  *unavailable* one, and only the latter is a degraded run that must say so.
- **Durability.** A firing that *can* read the index now hands its readings forward: any
  finding suppressed by a `wontfix` label is persisted to the durable `declined` slice on
  the `health-state` branch, which survives a Routine's fresh container. `decide()` tags
  the two suppress outcomes with an explicit `reason` so callers gate on provenance rather
  than inferring it from an issue number being present.

Note on the premise: `code-health` was excluded from #163 because it persists
`status: 'wontfix'` to its local cache. That holds for repeat *local* runs only — its own
`cache.js` documents that the local cache does not survive a Routine container recycle, so
in the headless case its cache is empty on every firing. It gets the MCP transport fix
here; the durable slice it still lacks is tracked separately.

**The plugin-build diagnostic couldn't report what it was for (#164).** Every
`routine-template.yml` told the agent to read `${CLAUDE_PLUGIN_ROOT}`, which is unset in
the cloud Routine sandbox — confirmed in all four observed firings, each of which
improvised a different fallback. The diagnostic exists precisely to distinguish "sandbox
pinned to a stale build" from "real bug in the current build" (it is what revealed a
sandbox running v6.23.6 against a v6.50.0 install), so leaving its resolution to
improvisation defeated it. All six templates now carry an ordered resolution ladder — env
var, then the SessionStart hook's harness-resolved path, then a plugin-cache glob — and
the emitted line must name which rung produced the answer, so a hook-derived version is
visibly stronger evidence than a directory guess. The hook path is deliberately *not* the
primary fallback: it is only logged when unfinished pipeline runs exist, so the four runs
that used it did so by coincidence of that project's state.

`template_version` bumped on all six templates. A live Routine holds a frozen copy of the
prompt it was created from, so **existing routines keep running the old text until they are
re-provisioned** with `/claude-tweaks:routine update <skill>`; drift detection
(`routine/status.md` Step 3) keys off that integer and would otherwise report nothing.

## v6.51.0 — A trust table that measures acceptance evidence and acts on nothing

v6.50.0 gave closed records an acceptance disposition. Nothing yet asked what that
evidence adds up to per class of work — so `/claude-tweaks:help` and
`/claude-tweaks:backlog overview` now render a supervised trust table: closed records
grouped by `(provenance × risk band)` and tallied against their `demo:*` labels. Run
against this repo today: 118 closed records across 10 cells, zero approved, zero
changes-requested, every cell `insufficient-evidence`. The plugin had no acceptance
evidence at all, and now it says so measurably instead of silently.

- `bin/lib/issues/provenance.js` resolves a record's origin to one of four kinds —
  `producer` (a `by:*`-labelled health-sweep filing), `side-effect` (an unlabelled
  `Origin:` body line from another skill's flow), `unstructured` (an Origin line too
  long to classify reliably, or one that normalizes to empty — the latter was added
  in the fix wave to stop such records from falsely merging into `human`), or `human`
  (neither signal — absence is the signal).
- `bin/lib/issues/trust.js` groups closed records into `(provenance × risk band)`
  cells and assigns each a verdict — `unstructured` cells are pinned to
  `insufficient-evidence` at every sample count, since a bucket defined by "could not
  be classified" has no coherent class to earn trust for; every other cell reads
  `insufficient-evidence` below an 8-sample floor and `clean` or `mixed` above it.
  Undispositioned is never hidden or folded into another column: it is the count of
  how blind the system currently is, and today it is every cell's largest number.
- `skills/_shared/trust-table.md` is the one fetch/render procedure both consuming
  skills inline rather than duplicate — `/help` Stage 4.8 (subagents cannot read the
  file directly, so its Fetch/Render sections are inlined into the dispatch prompt)
  and `/backlog overview` Step 1.5 (rendered inline, no subagent). When every cell
  reads `insufficient-evidence`, the table collapses to one summary line instead of
  ten identical rows.
- The `autonomy` policy lever gains its default value, `supervised`, alongside the
  `trusted`/`unattended` ceiling values declared in
  `docs/superpowers/specs/2026-08-07-earned-autonomy-tier-design.md`. It is a ceiling
  on autonomous action, not a level — the trust table moves the level, this lever only
  ever caps it.

Nothing in this release acts on a verdict. `trusted` and `unattended` exist so the
ceiling is in place before anything can exceed it, but no consumer reads either value
yet, and the table itself never grants a label, changes one, merges anything, or
attaches a recommendation to what it renders. That wiring is Phase 3.

## v6.50.2 — the same fixes as v6.51.1, under the number they first shipped as

Backfilled by the v6.53.0 release, which the coverage gate blocked until this
entry existed. Not a separate body of work: commit `a373a178` bumped the manifest
to 6.50.2 and reached `main` carrying the #163 and #164 fixes, then merged with
the concurrently-landed 6.51.0 and re-emerged as 6.51.1. Only 6.51.1 got an entry,
so the number the tip actually held in between had none.

For what it contains, read **v6.51.1** above — the two are the same change set.
This entry exists because a version that reached the tip of `main` is a build
someone could be running, whether or not a later merge renumbered it, and the
gate deliberately cannot tell "renumbered" from "forgotten" (`[IL-94]`). It sits
here rather than beside 6.51.1 because this file is ordered by version, and 6.50.2
is the one recent release whose version order and ship order disagree — it reached
the tip at 16:40, after 6.51.0 did at 15:21.

## v6.50.1 — Skill frontmatter stops double-prefixing the plugin namespace

Every `SKILL.md` carried the plugin name inside its own `name:` field
(`name: claude-tweaks:wrap-up`). The harness prepends the plugin namespace on top
of whatever `name:` holds, so all 33 skills rendered in the command list as
`/claude-tweaks:claude-tweaks:wrap-up`.

The prefix arrived in `e9d5cb4a` ("Prefix all skill names and cross-references with
claude-tweaks:"), a sweep that was right about **cross-references in prose** —
`/review` → `/claude-tweaks:review`, still required — and over-reached into the
frontmatter, where the namespacing is the harness's job. Skills originally shipped
bare, as `name: wrap-up`. `04a63c4f` later codified the accident as a CLAUDE.md
convention, which is what held it in place across 33 skills and five test assertions.

`name:` is now the bare skill name everywhere. Nothing else moves: the resolved name
stays `claude-tweaks:{skill}` — the same shape `superpowers:brainstorming` resolves
through, from `name: brainstorming` — so every `/claude-tweaks:{skill}` reference in
skill bodies remains correct and is untouched. This repo's own `agents/qa-agent.md`
was already bare and had always rendered correctly; that within-plugin contrast is
what identified the cause.

The four health-sweep `skill-md` tests asserted the prefixed name through an
unanchored `/name:\s*claude-tweaks:{skill}/`. They now assert `/^name: {skill}$/m`,
which actually fails on the doubled form.

### also carried in this build

Three records from the Impeccable upstream-contract program landed while `main`'s tip
still read 6.50.1, each without a bump of its own. Backfilled during #148's wrap-up.

**#146 — `/claude-tweaks:design-wrapper` gained a plugin contract seam.** Mirroring the
CLI seam Phase 1 built: resolve the installed Impeccable **plugin**, compare it to a
recorded pin, execute `context-signals.mjs`, and consume its signals as an enrichment
layer beneath the existing detection layers. New `skills/design-wrapper/impeccable-plugin.md`
carries the pin comment, the resolution procedure, the executed output shape and the
per-signal trust rules; `tests/impeccable-plugin-contract.test.js` probes it with the
same skip/fail asymmetry as the CLI test — skips when absent, **fails** at a version
other than the pin, because a probe that silently declines to run reads exactly like
one that passed. Layer 3 survives unchanged as the frontend predicate: nothing upstream
computes one, so the enrichment sits beneath it rather than replacing it.

**#147 — the auto-fit and issue-driven dispatch tables were retired.** Two tables in
`command-map.md` re-derived by keyword what Impeccable's `audit` already states. They
are replaced by the suggestion-driven model the file's own Anti-Pattern section already
precedented: every finding carries a `suggestion` field naming its own remediation, and
the wrapper dispatches what the finding names rather than matching four fixed category
keywords — keywords that never matched upstream's documented Category enum anyway. A
finding whose `suggestion` names a manual-only command is staged, not run; a finding
with no usable `suggestion` is staged as an unclassified observation carrying its
id/category/description, never keyword-mapped and never dropped. The published
vocabulary this renamed is swept out of the rest of the repo in v6.56.0 (#148).

**#143 — the upstream-drift auditor became runnable.** `tools/upstream-drift/run.js`
reads the manifest, runs the deterministic checks, hands their output plus the
contract-path diff to the judge, and files deduplicated `by:upstream-drift` issues. Its
trigger model is where this auditor departs from the four shipped health sweeps: those
rotate through targets on a cursor because there is always more repo to audit, whereas
here there is nothing to look at until a version changes and everything to look at the
moment one does.

## v6.50.0 — Closed records reach an explicit acceptance disposition

Work records were closing with no acceptance verdict at all, and nothing noticed.
`demo:pending` had been applied 11 times ever — all closed still carrying it, none
since 2026-07-23 — while `demo:approved` and `demo:changes-requested` did not exist
in the repository, because `/claude-tweaks:demo` had never once run to resolution.
Zero of ten sampled recently-closed records carried a Verification Brief.

The cause is structural, not neglect. `/claude-tweaks:wrap-up`'s acceptance labeling
is gated on record mode, but most work here is fixed ad hoc in a session and closed
by a `Fixes #N` commit, which never materializes a run header — so the step never
fires. The heavy pipeline is instrumented; the lane that carries most of the work
is not.

- `bin/lib/issues/acceptance.js` is the single classifier for acceptance state and
  verification surface — `dispositionState`, `verificationSurface`, `needsBackstop`.
  `wrap-up/verification-brief.md`'s inline path-pattern list is retired in favor of
  calling it, so the classification exists in one place.
- `/claude-tweaks:tidy` Step 4.8 gains an `acceptance-gap` scope
  (`_shared/github-pr-scan.md`) that finds closed records carrying no `demo:*` label.
  Findings are `info` and always staged, never auto-applied: whether shipped work
  solved its problem is a judgment `auto` does not silence.
- `/claude-tweaks:demo` can now act on those findings. Given `#N` with no
  `demo:pending`, it recovers the record's closing commit from git history and
  composes a Verification Brief from the commit message and its changed paths,
  falling back to session-recall only when no closing commit exists. The brief is
  labeled a reconstruction and never claims verification nobody performed.
- Records with no interactive UI surface — nearly all of this repository — get
  manual verification steps instead of silently losing their verification path,
  on both the record-backed and session-recall entry points (closes #135).

The classifier deliberately does not try to detect "backend code with no route or
component touched." Any path prefix broad enough to catch `src/services/payments.ts`
also catches `src/components/Button.tsx`, and the errors are asymmetric: a missed
match costs a wasted browser walk, while a wrong match silently skips acceptance —
the exact failure this release exists to close.

### also carried in this build

**#142 — the upstream-drift capability-triage skill.** Landed while `main`'s tip still
read 6.50.0, without a bump of its own. Backfilled during #148's wrap-up.

A project-local skill (`.claude/skills/upstream-drift/`) that reads the deterministic
checks' output, then diffs an upstream dependency's contract paths between the installed
and latest tags to triage **new capability** — upstream surface this repo could use but
does not know exists. This half is what the deterministic checks structurally cannot do:
every assertion tests a claim someone already wrote down, and new capability has nothing
to assert against. In the audit that motivated the design, source diffing found the
contract drift, while only a human-style read of the upstream file tree found
`context-signals.mjs`, `doctor`, and an entire iOS/Android track — none of which any
assertion could have surfaced. The skill never edits anything, including the
dependencies themselves.

## v6.49.0 — One classifier decides where a learning goes

Learnings had five possible destinations, three writers, and nothing deciding
between them. Two of the five — a memory file, and the plugin's own issue
tracker — had no writer at all, so any lesson that outlived the current project
either landed in whichever store the producing skill happened to name, or
nowhere.

`skills/_shared/learning-routing.md` is now the single source of truth: an
ordered, first-match-wins classifier over D1 (CLAUDE.md Don'ts), D2 (project
skills and docs), D3 (work records), D4 (memory) and D5 (upstream). Producers —
`/claude-tweaks:reflect`, `/claude-tweaks:review`, `/claude-tweaks:build`, and
the four health sweeps — cite it instead of carrying their own destination
tables, which retires `reflect`'s row routing "a fundamentally better approach
exists" to both a skill update and a memory file, the mechanism that put the
same lesson in two stores in different words.

`/claude-tweaks:feedback` is the new D5 writer, filing defect and gap reports
against the plugin itself with an unconditional scrub gate and an explicit
confirmation in every mode, including `--dry-run`. `/claude-tweaks:wrap-up`
Steps 7.10 and 7.11 stage memory and upstream proposals to two new per-item
Review Console sections; `auto` silences neither.

Three gaps that work left behind are closed here rather than in a follow-up
release, since none of it ever shipped separately. Interactive-mode wrap-up now
has a Queue writes surface (#156): the ledger resolve gate stages a record
proposal whenever a run directory exists, but routed it to a Review Console that
only runs in `auto`/`hybrid`, so in interactive mode the proposal had no reader.
The evals harness gains a `git-remote` fixture-seed step (#157), without which
the self-reference scenario could not present its own precondition, and a matrix
construct (#158), without which four of seven frozen corpus lessons were
exercised by nothing — a fixture that reads as coverage while measuring nothing.

## v6.48.1 — /init stops writing work-links to the file nothing reads

v6.48.0 moved every `work-links` **reader** to `.claude-tweaks/policy.yml` and left the
**writer** behind. `/claude-tweaks:init` bootstrap Step 17b probes the org's Issue
capabilities and wrote both `work-types` and `work-links` "beside the flag" in CLAUDE.md —
so on a newly bootstrapped project in an org with sub-issues and dependencies enabled, the
probe returned `native`, recorded it where nothing looks, and every consumer fell back to
`body-text`. Parent links landed as body-text task lists instead of sub-issue relationships,
with nothing objecting. The next `/claude-tweaks:init --update` would then flag the key
`/init` had just written as Config Home Drift: the skill fighting its own output on every
cycle.

Found by the whole-branch review, which is the only pass that could have found it — the
writer and the readers are in different files, and each task's own diff was self-consistent.
The scope list that kept Step 17b out of the migration excluded it for naming `work-backend`;
nobody noticed the same file writes `work-links` fifty lines further down.

- Step 17b now splits the write: `work-types` to CLAUDE.md, `work-links` to
  `.claude-tweaks/policy.yml`, with the failure mode stated inline so the next editor sees why.
- `_shared/auto-mode-contract.md`'s **skill-integration template** — the block skills are told
  to copy when implementing an auto branch — still read project policy from CLAUDE.md. Its
  descriptive twin three sections up was fixed in 6.48.0; the prescriptive copy, the one that
  actually gets copied, was not.
- The auto-FORBIDDEN list now names `policy.yml`'s keys, not just CLAUDE.md's. The old wording
  stayed literally true while its subject moved out from under it, so nothing contradicted it.
- Update Mode's Work-Record Backend Drift row looked for `work-links` in CLAUDE.md, which
  after 6.48.0 fires on every correctly-configured project, forever.
- The Config Home Drift "promote the CLAUDE.md value" remedy appended to `policy.yml` even
  when the key was already present. Consumers read `| head -1`, so the append was inert and the
  old value silently kept winning — a no-op the user had no way to notice. It now replaces
  in place.
- Root `CLAUDE.md` still said project policy lives "in CLAUDE.md or `.claude-tweaks/policy.yml`".

## v6.48.0 — policy.yml is the single home for project config

`.claude-tweaks/policy.yml` is now the only file claude-tweaks reads for config keys.
Before this, eight levers were readable from either CLAUDE.md or `policy.yml`, four more
were documented as CLAUDE.md-only, and one — `merge-sensitive-paths` — was documented as
`policy.yml`-only while the skill that reads it grepped CLAUDE.md anyway.

- Every lever in `_shared/policy-schema.md` resolves from `.claude-tweaks/policy.yml`. The
  five remaining dual-read greps now name one file, and pick up the inline-comment strip the
  rest of the codebase already used — a value like `5  # raised for the migration` no longer
  carries its comment into the command it is interpolated into.
- `depth-survey`, `creative-survey`, `backlog-fetch-limit`, and `promise-register-min-leaves`
  gain the `policy.yml` path they never had. Defaults are unchanged.
- `auditPolicy()` stops validating CLAUDE.md values and starts reporting recognized keys found
  there under a new `migratableKeys` field. A value in a file nobody reads cannot be wrong,
  only misplaced — so the remedy is to move the key, not correct the value.
- `/claude-tweaks:init --update` gains a **Config Home Drift** check that shows a diff and
  offers to move those keys, removing only exactly-matched lines. It is a staged offer, never
  an autonomous edit: CLAUDE.md is the file users hand-tune most, and `parseFlatLines`
  deliberately matches key-shaped lines inside fenced blocks, so a CLAUDE.md that *documents*
  these levers can produce rows that must not be applied.
- `/claude-tweaks:harness-health`'s policy check reports migrations alongside unrecognized
  keys and invalid values.

**If your project sets levers in CLAUDE.md, run `/claude-tweaks:init --update`.** Those keys
stop applying in this release; the check finds them and offers the move. The work-record keys
`work-backend`, `work-types`, and `record-staleness-weeks` are unaffected and stay in
CLAUDE.md — `_shared/work-record-config.md` states why, and they are absent from `POLICY_KEYS`
so the migration never touches them.

## v6.47.0 — Run bookkeeping stops writing to other sessions' runs (closes #62)

When `PIPELINE_RUN_DIR` was absent, hooks resolved "the newest non-terminal run under cwd."
That is correct while exactly one pipeline run is in flight, and this project runs several
concurrently as standard practice. Reported from a downstream project: run directories whose
`events.jsonl` had accumulated commits from three unrelated worktrees, and runs whose issues
were closed hours earlier still stamped `status: "interrupted"` days later, so the
session-start hook kept warning about finished work.

The stuck status was self-perpetuating, which is why it never cleared. `session-end` resolved
a run it did not own, saw a non-`clean` status, and wrote `interrupted` — and that write is
what makes a run non-terminal, so it kept winning the same fallback for every session that
followed. Nothing in the loop degrades.

The fix is not a better heuristic. The distinction that mattered is between **reading** a run
and **writing** to one:

- **Enforcement still reads the newest non-terminal run regardless of owner.** E1's
  working-directory gate has to resolve runs it does not own — its foreign-session branch
  exists to warn a bystander that the checkout belongs to someone else's worktree. Scoping
  resolution to the caller broke that gate the first time it was tried, and the suite caught it.
- **Everything that writes uses the new ownership-scoped `ctx.ownedRun`.** A run owned by
  another session is never written to. An unowned run still is — ownership is stamped only by
  `record-worktree`, so a run that never provisioned a worktree may well be ours — but the
  event carries `attribution: "fallback"` so a contaminated log stays filterable, and the
  sticky `interrupted`/`lastEvent` stamps are withheld.
- `context.js` exports `resolveRun(cwd, env, sessionId)` returning `{dir, attribution}` —
  `env` / `session` / `fallback`. `resolveRunDir` keeps its signature; called without a session
  id (as `record-worktree` and `close-run` do, deliberately resolving runs they don't own so
  they can report that) it behaves exactly as before.

13 tests, each verified by reverting the resolver. Recorded as `[IL-96]`: before letting a
fallback path write, check whether the write is one of that path's own future inputs — if it
is, the failure mode is not a wrong value but a latch.

## v6.45.1 — /code-health sees the files again when run from a worktree (closes #111)

`bin/lib/code-health/scope.js`'s `sourceFiles()` excluded `SKIP_DIRS` by passing `find` a
`-not -path "*/<dir>/*"` argument per entry, against an **absolute** start point. `find`'s
`-path` matches the whole path string, so the scanned root's own ancestors sat in front of
every candidate — and a checkout living under any segment named in `SKIP_DIRS` excluded
itself entirely.

A linked worktree lives at `<repo>/.claude/worktrees/<name>`, and `.claude` is in the list.
Every sweep run from one found **zero source files while still emitting every slice**: it
judged nothing, filed nothing, and reported success. Measured on the same commit and repo,
35 slices / 208+ files / 1.5 MB from the main checkout became 11 slices / 0 files / 0 bytes
from a worktree.

The scan now runs with `cwd` set to the slice root and a `.` start point, so paths are
relative and cannot name an ancestor. The exclusions keep the meaning their comment always
claimed — a skip-directory is excluded wherever it appears *inside* the tree.

- `node_modules`, `dist`, `build`, `coverage`, `.next`, `.turbo` carry the identical shape,
  so any repo cloned under e.g. `~/build/` was equally invisible. All are covered.
- Sibling engines are unaffected and were checked rather than assumed: this is the only
  `find` invocation in `bin/lib/`, and `docs-health`/`harness-health` match directory names
  through `readdirSync` entries, which are relative by construction.
- 10 regression tests across four ancestor shapes, each verified by reverting the anchoring
  and confirming it fails. `sourceFiles` is exported for them — asserting on slice ids alone
  cannot tell "found the files" from "emitted an empty slice".

## v6.46.0 — One classifier decides where a learning goes

Learnings had five possible destinations, three writers, and nothing deciding
between them. Two of the five — a memory file, and the plugin's own issue
tracker — had no writer at all, so any lesson that outlived the current project
either landed in whichever store the producing skill happened to name, or
nowhere.

`skills/_shared/learning-routing.md` is now the single source of truth: an
ordered, first-match-wins classifier over D1 (CLAUDE.md Don'ts), D2 (project
skills and docs), D3 (work records), D4 (memory) and D5 (upstream). Producers —
`/claude-tweaks:reflect`, `/claude-tweaks:review`, `/claude-tweaks:build`, and
the four health sweeps — cite it instead of carrying their own destination
tables, which retires `reflect`'s row routing "a fundamentally better approach
exists" to both a skill update and a memory file, the mechanism that put the
same lesson in two stores in different words.

`/claude-tweaks:feedback` is the new D5 writer, filing defect and gap reports
against the plugin itself with an unconditional scrub gate and an explicit
confirmation in every mode, including `--dry-run`. `/claude-tweaks:wrap-up`
Steps 7.10 and 7.11 stage memory and upstream proposals to two new per-item
Review Console sections; `auto` silences neither.

> Restored in 6.50.1. This entry and its `docs/shipped-versions.tsv` row shipped
> in `707c89c2` and were both lost in a later merge — `main` carried 6.46.0 at its
> tip across two commits with no record of it, which is the gap
> `tests/changelog-coverage.test.js` went red on. The text above is `707c89c2`'s
> verbatim.

## v6.45.0 — Which versions shipped is recorded, not reconstructed (closes #144)

`tests/changelog-coverage.test.js` reconstructed the shipped set by walking
`git rev-list --first-parent origin/main`. One day after it shipped, `main` was red on it,
reporting that six entries — including v6.41.0, the release that added the gate — named
versions that never shipped.

The walk is not lossy. It is **unstable**. A merge's first parent is the branch you were on,
so when a feature branch merges `main` into itself and is then pushed as `main`, everything
`main` carried since the fork point moves to the second parent, where the walk never looks.
Asked from three refs that had each genuinely been `main`'s tip, the same function on the same
repository gave three non-nested answers: 6.40.0 and 6.41.0 shipped per `65531d88` and absent
from the tip, 6.39.0 the reverse. Versions *leave* the set as later merges land.

- **`docs/shipped-versions.tsv`** now records the answer directly — appended in the same commit
  as each version bump, alongside the CHANGELOG entry. `shippedVersions()` reads it and unions
  the walk in as a supplement, so a release that forgets the append is still caught, and an
  inverted merge no longer subtracts anything.
- **Backfilled from two independent sources**: the union of first-parent walks from three known
  historical tips, plus the marketplace repo's per-commit `plugins[0].version` — a separate
  repository, one commit per release, written at ship time. The mirror alone accounts for 11
  versions no walk from any vantage point can see.
- **13 `### … branch-numbered vX.Y.Z` subsections promoted back to `##` headings.** All 13
  shipped, and all 13 have marketplace mirror commits proving it. Six were demoted the previous
  day to make the red gate pass; the other seven were mislabelled by v6.41.0's own backfill.
  Three entries — v6.3.0, v6.5.0, v6.25.0 — are genuinely branch-numbered and keep the form.
- **Four releases that had no entry at all** (v6.1.0, v6.14.0, v6.14.1, v6.23.3) written up.
- **The release-follow-up hook now checks instead of reminding.** It reads the commit's own
  CHANGELOG and record blobs and names only what is actually outstanding, rather than restating
  three steps every time — the shape `[IL-94]` records as the one that gets skimmed.
- **`tests/shipped-record.test.js`** builds the inverting topology as a fixture (branch merges
  main into itself, renumbers past it, becomes main). The suite had no case where a first-parent
  chain leaves the branch it started on, which is why this shipped undetected.

Recorded as `[IL-95]`, which also supersedes the closing paragraph of `[IL-94]` — it asserts
the soundness of exactly the walk this removes.

## v6.44.0 — The Impeccable design gate can fail again

`/claude-tweaks:test`'s Impeccable gate had been unable to fail. The installed CLI was
2.1.8, which writes findings JSON to **stderr** and leaves stdout empty, while
`skills/design-wrapper/impeccable-cli.md` documented stdout and treated an empty one as
malformed output. Every real finding therefore fell through to a skip, and skips are not
failures. The gate returned `pass` on a clean file and `skipped` on a dirty one; the `fail`
branch was unreachable.

The document claimed verification against CLI **3.2.1** — a version the machine had never
run. Two deliberate re-verification passes both missed it, because nothing ever compared
the claim to what was installed (`[IL-89]`). Both the pin and the contract are now
machine-checked: `tests/impeccable-cli-contract.test.js` replays committed fixtures against
the installed binary, with stdout and stderr captured separately, and fails when the CLI is
present at the wrong version rather than skipping. The wrapper's own availability check does
the same comparison, which is the only pin enforcement a consumer of the published plugin
ever gets.

The gate also read the wrong field. It classified on `severity`, but upstream's blocking
decision rides on a separate `advisory` boolean stamped on each finding, and the two are
near-inverted: a finding can carry `severity: "warning"` with `advisory: true` (upstream
exits 0, non-blocking) or `severity: "advisory"` with no flag (upstream exits 2, blocking).
Classifying on `severity` was wrong for 12 of the 59 registry rules in both directions —
design-token violations on a project with a `DESIGN.md` would have been waved through, while
em-dash overuse, upstream's own worked example of something safe to ignore, would have
failed the build. Three independent verifications agreed the advisory path was impossible to
reproduce before a fourth found the fixture is three lines of HTML (`[IL-90]`).

Alongside: `--fast` is dropped from the invocation (deprecated and ignored at the pin, and it
writes a deprecation note into a stream the parser reads), the `category` field is documented,
the enumerated advisory rule-id list is deleted rather than corrected — enumerating upstream's
data is what drifted the file three times — and three files that restated the invocation now
point at the one that owns it.
## v6.43.0 — `sed -i` no longer walks past the worktree gate (closes #70)

The gate never saw `sed -i` at all. `hooks/hooks.json`'s PreToolUse `Bash` matcher
fired the hook on nine `if:` predicates — six git forms plus `cp`, `mv`, `tee` — and
`sed -i 's/x/y/' /abs/path/in/main-checkout/file.js` matched none of them, so the hook
process never spawned. `fileWriteTargets` was never reached. Anyone starting from the
module would have found nothing wrong with it.

The result was a silent write to the un-isolated main checkout while the agent believed
it was working inside its worktree: no deny, no warning, no `events.jsonl` entry.

**Now covered:** `sed -i` / `perl -i` (in-place forms only, including GNU's attached
suffix `-i.bak`, BSD's separate `-i ''`, and bundled short flags like `-pi`/`-ni`),
plus `install`, `ln`, `truncate`, and `dd of=`. A read-only `sed -n '…p' file` is not a
write and stays allowed in the main checkout — that distinction is what keeps ordinary
inspection working, and it has its own test.

**Still not covered, now with numbers instead of an assertion.** Bare shell redirection
(`>`, `>>`) has no command word for an if-matcher to key on, so catching it needs an
unconditional `Bash` matcher that spawns the hook on every Bash call: measured at
**42.0 ms idle, 67.9 ms under three concurrent test suites**. Declined on that cost.
`python -c` / `sh -c` / `awk` program strings are not statically analyzable at any cost.
Both are recorded in `_shared/policy-schema.md`'s coverage block so the next reader
inherits a measurement rather than a claim.

**The cost this does pay:** an if-matcher keys on a command name, not its flags, so
`Bash(sed *)` spawns the hook for every `sed` — read-only ones included. Breadth beat
precision deliberately: `Bash(sed -i*)` would miss `sed -ni`, `sed --in-place`, and
`perl -pi -e`, reintroducing the exact silent-gap class being closed. A false negative
here is invisible; 42 ms is not.

New guard: `tests/hooks-gate-coverage.test.js` now asserts every `WRITE_SHAPES` entry has
a matching `hooks.json` predicate. A parser branch without one is dead code that reads
exactly like a fix — that asymmetry is what hid this bug. The deny message is also built
from `GATE_COVERAGE` now rather than spelling the list out, so it cannot describe an old
reach. 10 new tests, each verified by mutation.

## v6.42.0 — Routines and merges follow the branch you name, not the GitHub default (closes #132)

Four places independently resolved "which branch is this project's current state" — which tree a
routine audits, where a task forks from, where finished work merges, and what a change's blast
radius is measured against. All four asked GitHub for its default branch. On a `dev` → `staging` →
`main` model that is the one branch nobody develops on: on the reporting repo it was 102 commits
behind the active branch **and 51 ahead of it**, divergent rather than merely stale, because urgent
fixes are cherry-picked straight onto it.

They failed differently, and the worst one had never been reported. Auto-merge aborted, which is
visible. But `merge-check` sizes a record's change by diffing against the merge base with the
default branch — and against a branch that diverged long ago, that base is ancient, so the diff
spans every commit since the fork. Blast radius came back enormous, the verdict was `needs-human`,
and the stated reason was "too many files changed." Auto-merge could never fire on such a repo, and
the log looked like the gate working correctly.

One `integration-branch` key in `.claude-tweaks/policy.yml` now answers all four, resolved through
`skills/_shared/integration-branch.md`: an explicit argument, then the key, then a branching model
documented in CLAUDE.md prose, then git — where a current branch differing from the GitHub default
is surfaced rather than silently picked, and a linked worktree's throwaway branch is never proposed
at all. Unset reproduces the old behavior per consumer, so a project that sets nothing sees no
change. A conformance test now fails on any new site that resolves the default branch without
citing the fragment — the check that would have caught this originally.

`/claude-tweaks:init` now treats `worktree.baseRef: head` as required, not merely recommended,
whenever `integration-branch` is set and differs from the repo's GitHub default: under `fresh`,
every worktree would otherwise fork from the wrong branch by construction. The plugin cannot set
that value itself — it lives in the harness's `settings.json` — so init states the requirement
explicitly and asks.

Naming the branch was only half of it: the routine preamble previously told a container that
started on the wrong branch to fast-forward, never to switch. It now says to check the target
branch out.

Existing live routines hold a frozen copy of their creation-time prompt and do not pick this up on
their own. Every `template_version` is bumped, so `/claude-tweaks:routine status --all` reports
them as Drifted and `update <skill>` rewrites the live prompt in place;
`_shared/routine-template-schema.md` documents the case that recourse cannot reach — a routine
created outside this skill, with no record.

## v6.41.0 — Every shipped version has a changelog entry, and a gate that keeps it that way

This file documented 59 of the 145 versions that had shipped. The other 103 —
whole features, not only patches — had no entry, and 11 entries named versions
`main`'s tip never reported. It had been accumulating since v1.0.0 in February
2026, and nothing had gone wrong from the repo's point of view, because nothing
was checking.

The step was never written down. CLAUDE.md's "Releasing (two repos)" specified
the version bump and the marketplace mirror in detail and did not mention the
changelog once; its only occurrence of the word sat in a parenthetical about
where *not* to write a version number early. So entries were not being forgotten
against a procedure — there was no procedure, and whether a release got one
depended on whether someone happened to think of it.

Three changes, of which only the first is enforcement:

- **`tests/changelog-coverage.test.js`** reconstructs every version `main`'s tip
  ever reported and fails the suite on any that lacks an entry, on a heading the
  parser can't read or that appears twice, and on an entry naming a version that
  never shipped. The reconstruction walks the release branch's own first-parent
  chain and reads each commit's manifest blob (`bin/lib/changelog-git.js`);
  walking `git log --first-parent -- <manifest>` instead finds bump commits on
  side branches, which is a different set whenever two sessions bump
  concurrently — this repo's normal mode. The first version of the analysis used
  that wrong walk and disagreed with the right one about 11 versions. On a
  shallow clone the check skips and says so rather than passing silently.
  (Superseded by v6.45.0: the "right" walk was unsound too, and this backfill
  mislabelled 7 shipped releases as branch-numbered. See `[IL-95]`.)
- **`checkPluginVersionBump`** now names the changelog alongside the marketplace
  mirror. It had fired on exactly the right event since 6.12.1 — any commit
  touching `plugin.json` — while mentioning only half of what that event obliges,
  and its test asserted `/marketplace/i` and passed throughout. Both halves are
  asserted separately now.
- **CLAUDE.md's Releasing section** gained the step as step 2, including why the
  heading shape is load-bearing rather than cosmetic.

The backfill fills all 103 gaps, back to the initial scaffold on 2026-02-20.
Entries through v5.29.0 are reconstructed from commit history and are thinner
than those written since. Two second-order defects surfaced while doing it and
are also fixed. Six early headings (`## v4.1`, `## v4.2 — Token Saver`) matched
neither the parser's strict `X.Y.Z` nor its em-dash title, so
`/claude-tweaks:init`'s upgrade notice had been silently omitting those releases
from every range it reported; they are normalized. And the 11 orphans are the
residue of version collisions (`[IL-12]`) — the manifest got renumbered, the
heading kept the branch's number, and a user on 6.38.3 was reading about
"v6.39.0" under a number no install ever reported. Each is folded into the
version that carried it, verbatim, as a `###` subsection labelled with its
branch number.

Recorded as `[IL-94]`.

## v6.40.0 — One statement of what the worktree gate covers, pinned to the code (closes #138, #139)

The `worktree.always` gate was widened twice on 2026-07-20 — `c8f929e1` added `git push`
beside `git commit`, `cab6142b` added Bash `cp`/`mv`/`tee`. Both correct, both tested,
neither swept the prose. Five skill files went on describing the pre-widening gate, and three
of them prescribed procedures the widened gate denies:

- `wrap-up/cleanup-procedures.md` claimed a bare `cp` wasn't gated, so every
  `worktree.always` project silently lost `decisions.md` and `config.yml` at every wrap-up.
  Issue #32 had *closed* that same data-loss bug by adding the `cp` — its verification never
  ran under the policy.
- `wrap-up/review-console.md`'s headless fast-lane auto-merge pushed from the main checkout,
  where the push is denied and no human is present to see it.
- `flow/materialize.md` told the pipeline to commit the materialized record on the
  pre-worktree branch, which cannot execute under the policy at all (#139).
- `flow/worktree-merge.md` and `_shared/git-discipline.md` both stated flatly that
  `git push` is never gated.

All five corrected. The durable part is the binding: `pre-tool-use.js` exports a
`GATE_COVERAGE` constant it actually branches on, `_shared/policy-schema.md` carries the
single prose statement between marker comments, every other file cites it rather than
restating it, and `tests/hooks-gate-coverage.test.js` fails when the two diverge. Widening
the gate again now breaks a test until the canonical block is updated — and one edit
suffices, because nothing else holds a copy.

Also new: the gate's one path-prefix exemption. File writes under a repo's own
`.claude-tweaks/pipelines/` are allowed from anywhere, since that directory is plugin-owned,
gitignored bookkeeping rather than the project work the gate isolates. It applies to
file-write targets only — a `git commit`/`git push` target is the command's *working
directory*, so exempting those by prefix would permit any commit issued from inside a run
dir — and it fails closed on any path it cannot prove.

Found by grepping the *procedure shape* (`git push`, `cp`/`mv`/`tee`), not the keyword:
`materialize.md` and `review-console.md` never mention the gate, so their defect is silence.
That sweep turned up the fifth site after four were already known. Recorded as `[IL-93]`.

## v6.39.4 — The worktree gate stops failing open under load (closes #134)

`bin/lib/hooks/git-exec.js` ran every git query with a fixed 3000 ms budget and a bare
`catch { return null }`. That `null` reached `repoInfo()`, which returned `repoRoot: null`,
which `pre-tool-use.js` read as `// not a git repo at all -> allow`. The comment named one
cause. A `rev-parse` that timed out under load was a second, and it landed on the same
branch — so on a busy machine the `worktree.always` gate silently stopped denying.

This surfaced as `tests/hooks-*` flakiness and was originally filed as a test problem. It
was not. Four of the reproduced failures are precisely the tests asserting the gate *denies*;
they failed because it allowed.

Measurement drove the fix rather than intuition. The enforcement-critical `rev-parse`'s
maximum duration scales monotonically with load — 411 ms idle, 752 ms under one competing
suite, 1856 ms under three, 2492 ms under 24 workers plus two suites. That last figure is
83% of the old budget, on a repo whose normal working mode is several parallel worktree
sessions. Across 1000+ instrumented spawns at every load level there were zero `EAGAIN` and
zero `ENOMEM`: the OS never declined to fork, so this is latency against a fixed ceiling,
not resource exhaustion. The clinching datum was a test doing `mkdtemp` + `git init` +
`git commit` + one `repoInfo` call taking 5904 ms — fixture spawns peak at 2884 ms, and
2.9 s plus a fully consumed 3.0 s timeout is 5.9 s.

Three changes follow from that:

- **`execGit` became `runGit`**, returning `{ stdout, failure }` where `failure` distinguishes
  `timeout` / `spawn` / `no-git` from `git-error`. Only the last is an *answer*; the others
  mean the question went unasked. The rename is load-bearing: with a richer return, a call
  site left un-migrated would keep parsing and read an always-truthy object as success —
  failing silently in the dangerous direction (`[IL-31]`). A rename makes any miss a
  `ReferenceError`. The budget is now 10000 ms, ~4x the measured peak, and it is a ceiling
  rather than a cost (the normal case is ~45 ms).
- **`repoInfo` gained a third state.** `indeterminate: true` means `repoRoot: null` carries no
  information; `indeterminate: false` means git genuinely answered. Two independent routes to
  a null root — the git failure, and a `safeReal` that throws — now both report it honestly.
- **The gate still allows on indeterminate, deliberately** — CLAUDE.md's hooks contract is
  never-break-a-session, and denying on a transient load spike would freeze unattended runs.
  What changed is that it is no longer *silent*: it emits a `systemMessage` naming the paths it
  could not check. That warning is attached in a wrapper around `run()` rather than at its
  dozen return sites, because enumerating termination paths is how the omission in `[IL-14]`
  happened.

`tests/helpers/git-fixtures.js` also passed no `timeout` at all, making fixture setup
unbounded by construction; it now carries a 30 s ceiling whose only job is to turn a hang into
an error that names itself.

The hooks e2e suites stay in `npm test` rather than moving to `perf/` as v6.38.1 did for the
statusline render budget. That precedent does not transfer: v6.38.1 relocated a *performance*
assertion, which is what `perf/` is for, whereas these assert behavior. Applying its remedy
here reflexively would have silenced the flake and left the enforcement gap live and
undetectable — the tests were not misbehaving, they were correctly reporting a production
defect.

## v6.39.3 — Correct the gh-CLI dependency claim; record IL-91

Wrap-up findings from the #129 investigation. No behavior change.

- **The Stack table called `gh` "required" whenever `work-backend: github-issues` is active.**
  That has been overstated since 6.24.0: `_shared/github-write-transport.md` maps the whole
  work-record CRUD surface (list-by-label, create, edit/label, comment, close) onto GitHub MCP
  equivalents, and `_shared/issue-claims.md`'s file-blob claim lock stands in for the ref-level
  one. Narrowed to "default transport, not a hard requirement," naming the MCP path. The row
  mattered because it told a reader that a `gh`-less environment cannot do this work — which is
  precisely the cloud-sandbox shape #129 is about, and it had been wrong since the release whose
  absence caused #129's symptom.
- **`[IL-91]`** — in zsh, `"$ref:path"` applies the `:s` parameter-expansion modifier and
  silently mangles the ref; with `2>/dev/null` the command returns empty rather than erroring. A
  `git show` loop over three refs reported zero matches for a string that was plainly present,
  and nearly pinned #129's root cause on the wrong repository.

## v6.39.2 — One broken journey no longer pins journey-health's rotation (closes #131)

`journey-health`'s Phase 0 force-picks any journey declaring a `files:` path that no longer
exists — a certain, judgment-free drift signal, and the right thing to surface ahead of
staleness and churn. It consulted no cursor at all, by design, which meant a journey whose
declared file was *genuinely* deleted was re-picked on every firing indefinitely: the file
stays deleted until a human edits the frontmatter, so the condition that selected it never
clears. Its within-batch `alreadyPicked` guard only dedups inside one `--budget` call.

Measured on the reporting repo: 17 journeys, ~9 days of daily firings, and a persisted cursor
map containing exactly one journey plus `__coverageScan`. Sixteen were never audited. Fixing
the pinned journey's frontmatter only moved the pin to the next journey alphabetically, which
had three missing declared files behind it. The starvation was also invisible in the issue
stream — dedup swallowed the repeat finding every time, so nothing surfaced the repetition.

The force-pick now fires once per distinct missing set rather than once per firing. The
light-tier `validate-findings` call records the audited journey's missing set on its cursor
(`deletedFileSig`, recomputed from the tree as it stands when the audit finishes), and Phase 0
skips a journey whose live missing set already matches what's recorded. The signal is kept in
full: a *new* file going missing behind an already-reported one is a different set and still
force-picks immediately, a restored file clears the acknowledgement, and an unfixed journey
still comes back around on Phase 1's normal 30-day staleness floor. Deep-tier audits never
write the field — Phase 0 is light-tier only, so a deep audit must not suppress a light
force-pick that never happened.

This is distinct from #73, which fixed the adjacent *glob* false-positive (a `files:` entry
like `docs/**/*.md` reading as missing). That was a wrong signal; this was a correct signal
with no off switch. It is also distinct from #130 (v6.39.1, immediately below), which fixed the
shared rotation core's Phase 1: the two compose — Phase 0 now hands a journey off to the
rotation, and Phase 1 now actually rotates. Neither one alone gives the coverage both were meant
to provide; all 184 journey-health tests were verified green against #130's rewritten
`rotation.js` before either landed.

## v6.39.1 — Health rotation reaches past its alphabetical prefix (closes #130)

`health-core/rotation.js`'s Phase 1 returned on the *first* candidate past `staleDays`
rather than the most overdue one. Since every engine's `scope.js` sorts candidates by id
and each run advances exactly one slice, coverage was a strict alphabetical march at one
slice per run — and by run number `staleDays` the head of the list had re-crossed the
threshold and was force-picked again, long before the march reached the tail.

Everything ranked past position ≈ `staleDays` was therefore permanently unreachable. Not
a slow rotation: an unreachable one. Measured on a real repo, docs-health could never
audit ~59% of its 146 docs (`staleDays` 60), and code-health >90% of its several hundred
slices (`MAX_STALE_DAYS` 30). One repo's docs-health had spent 19 days on `REGISTRY` plus
`decisions/ADR-001` through `ADR-004`, still inside the alphabetically-first directory.

Phase 1 now selects `max(daysSince)`, applying the existing `tieBreakKey` to equal
staleness — which matters more here than in Phase 2, since every never-audited candidate
sits at `Infinity` and a fresh repo's whole pool is one big tie. All four engines share
this module, so all four are fixed at once.

A consequence worth naming: each engine's explicit candidate sort is now a determinism
detail rather than the coverage mechanism. Selection no longer depends on the order
candidates arrive in. `code-health/scope.js`'s comment, which justified its sort on
first-qualifying-wins grounds, is corrected to match.

The regression test runs the starvation model forward — 90 candidates against a 30-day
threshold, one pick per simulated day — and asserts the full set is covered with no
repeats. It fails on the old implementation at 31 of 90.

## v6.39.0 — Routines report which build they resolved (closes #129)

A scheduled `dispatch next` Routine hard-gated on `gh` being absent — the gate 6.24.0 had
already replaced with an MCP branch — and described `dispatch/SKILL.md` as having no MCP
claim path at all. Both statements are accurate about 6.23.7 and false about the build the
marketplace was serving. The sandbox had been running pre-fix code for days while its setup
script's `claude plugin update` reported success on every firing.

`claude plugin update` compares the installed version *string* against the *local* marketplace
catalog and inspects nothing else. Emptying a cached plugin directory of its files and
re-running it yields `already at the latest version (6.38.1)` and exit 0, repairing nothing;
pointing an installation record at an older directory yields the same line; so does a catalog
that failed to refresh, since the comparison then measures the sandbox against itself. Three
broken states and one healthy one produce identical logs — which is why the investigation
behind #129 first concluded `dispatch`'s gate was still wrong.

- **Every routine prompt now opens by printing the build it resolved**, read from
  `${CLAUDE_PLUGIN_ROOT}/.claude-plugin/plugin.json` — the directory the running skill files
  were loaded from, and the only source that cannot disagree with them. Added to the standard
  preamble in `_shared/routine-template-schema.md` and to all six `routine-template.yml`
  files, each with its `template_version` bumped so `/claude-tweaks:routine status` reports
  the drift. Live routines carry a frozen copy of their prompt and pick this up only via
  `/claude-tweaks:routine update {skill}`.
- **`dispatch`'s headless self-report records the resolved build** on the issue it files, and
  on a deduplicated re-file adds one comment per *distinct* build. The marker asks "has this
  check been reported," whose answer stays yes forever; the build line asks "has this build
  been seen failing it," whose answer changes when a sandbox is repaired or silently rolls
  back. #129's own self-report issue sat silent through three later firings without it.
- **The generated cloud setup script verifies instead of trusting.** Marketplace `update`
  failures are no longer silenced to `/dev/null` — a catalog that failed to refresh is the
  precondition that makes every version check downstream meaningless. After the install loop,
  each plugin's version is resolved from the directory a session would actually load,
  compared against the catalog, and reinstalled on drift. `claude plugin list`'s recorded
  `version` and `installed_plugins.json`'s `gitCommitSha` are deliberately not used: the
  former is metadata beside the directory rather than out of it, and the latter is not
  refreshed by `claude plugin update` at all.
- New regression test asserting all six templates' preambles still match the canonical block
  in `_shared/routine-template-schema.md`, and `[IL-89]` recording the general rule.

## v6.38.3 — journey-health's deleted-file pick fires once per missing set (2026-08-06)

The #131 fix reached `main` under this number and was then renumbered to 6.39.2
after a collision, so both versions shipped and both carry it. The write-up is
in the 6.39.2 entry above.

## v6.38.1 — Timing budgets leave the correctness suite (closes #107)

`tests/statusline.test.js`'s render-time assertion failed whenever another agent session ran
its own `npm test` in a sibling worktree — a routine occurrence in this repo, not an edge
case. Best-of-7 at a 1000 ms threshold was already a load mitigation and was not enough.

Measuring the problem rather than retuning the threshold showed the assertion was mostly not
about the renderer. A bare `node -e ""` spawn with the same temp-HOME setup costs ~34 ms
against a ~58 ms full statusline spawn, so ~59% of what it timed was Node process startup —
and startup is also the term that inflates under load. A competing `npm test` pushed that
control spawn from 34 ms to 566 ms, a 16x swing in something the renderer neither owns nor
can influence.

Subtracting a control spawn was tried first and rejected on evidence: under a real competing
suite the *difference* still reached 573 ms against a 250 ms budget, because contention
inflates both terms unequally. A ratio bound was rejected for the opposite reason — it is
stable under load (1.7x idle, 1.8-2.5x saturated) but a fixed-size regression becomes
proportionally invisible as the baseline grows, so it would miss under load exactly the
regression it catches when idle.

The assertion therefore moves to `perf/`, run via `npm run test:perf` and excluded from
`npm test`. Correctness runs are now deterministic under concurrent load; the performance
bound is kept, not deleted. It also got stricter in the move: the budget is now 250 ms of
render cost above a bare-Node control rather than 1000 ms absolute, and a 300 ms injected
stall fails it at 335 ms of render cost — while its 422 ms absolute would have passed the
threshold it replaces.

Removing it also takes ~21 s off every full run under load, and ~450 ms idle.

## v6.38.0 — The last two legacy families (closes #128)

v6.36.0 claimed nine legacy families removed and shipped seven. The two it missed
are gone now, with every consumer they reached, not just their defining sections.

**The retired Auto-mode-policy block.** `LEGACY_CLAUDE_MD_LEVER_KEYS` and the
`legacyClaudeMdLevers` field are gone from `bin/lib/policy-schema.js`, so
`auditPolicy` returns `{unrecognizedKeys, invalidValues}` and nothing else. That
field had reached further than the defining constant: `/claude-tweaks:harness-health`
filtered its policy-schema findings by the eight legacy lever names and explicitly
deferred to `/init`'s migration offer; `/tidy` and `/build` each resolved a lever
through a CLAUDE.md fallback; `/flow` documented two survey levers as living under
the retired section. All re-pointed. `/init` Update Mode's `### Auto-Mode-Policy
Migration` section is removed outright — with the block no longer generated and the
alias no longer read, a migration offer had nothing left to migrate.

**The legacy `auth.yml` split and v1 stories format.** `skills/stories/migration.md`
is deleted, along with `/stories`' v1 detection step, its `migrate` argument, and the
`auth.yml` detection branch in `auth-resolution.md`. `/test`'s legacy path went with
it — including the prompt template that passed plaintext credentials to the model,
which the vault-based path (`auth: { vault: "<name>" }`) has superseded since v3.

That file reached further than #128's own list: `_shared/dev-url-detection.md` still
described `auth.yml` as a credential home beside the vault and offered to gitignore
it, `/init`'s gitignore template seeded the entry, and `/demo` and `/help` both named
it as a live auth source. All re-pointed at the vault. The wider surface was found by
sweeping centrally after the listed sites were done, not from the issue body.

The plan's STOP condition was honoured rather than assumed: no tracked `auth.yml` or
story file exists, so nothing live depended on the removed form. The reverse
fixture obligation was checked too — no eval asserts on `legacyClaudeMdLevers`, so
removing it left no assertion to repair. `evals/fixtures/*/CLAUDE.md` still carry a
`## Auto-mode policy` block and are deliberately untouched: they are frozen test
inputs, and a fixture that tracks live content fails exactly when the next migration
makes it riskiest (`[IL-80]`).

The 19 `legacyClaudeMdLevers` tests in `tests/policy-schema.test.js` are removed
rather than skipped — three named blocks plus sixteen generated by an eight-lever
loop, taking the suite from 406 to 387. One survivor was rewritten to keep proving
that both config sources are audited, which was the only non-legacy thing it tested.

## v6.37.1 — Fix six dangling "check 10" references shipped in 6.37.0

Resolving the legacy-purge merge retired harness-health's old check 9 and
renumbered the new context-cost bloat scan from 10 to 9. The numbered list item was
renumbered; the prose references to it were not. `_shared/harness-health-analysis.md`
and `harness-health/judge-procedure.md` each shipped three sentences pointing a judge
agent at "check 10" in a list that now ends at 9.

Prose-only, so no test caught it — and `harness-health-analysis.md` is inlined into
every dispatched judge agent, so the dangling reference reached every one of them.

The renumbering discipline this violates (`[IL-55]`: verify topic-consistency after a
renumber rather than expecting a grep to return nothing) was applied to `/help`'s
Priority Order in the same release and skipped here.

## v6.37.0 — Skill-bloat reduction Phase 3: Anti-Pattern compression, extraction, and a detector

Closes the three-phase effort. The shipped `SKILL.md` payload — the context re-emitted on
every skill invocation and once per dispatched subagent — is down from **931.1 KB to
727.8 KB, a 203.3 KB (21.8%) reduction**, and **no file is over CLAUDE.md's 40 KB ceiling**
for the first time (the largest is now `init` at 39.2 KB, from 58 KB).

**Anti-Patterns compressed in place, never evicted.** All 32 tables tightened for 13.6 KB
(18.9%) with every row preserved and every backticked identifier intact — verified
mechanically, because an Anti-Pattern row is a negative instruction and deleting one
degrades silently: nothing observable happens when the model stops being told not to do
something. The guard was built and deliberately falsified *before* any rewriting.

This is short of the ~40% the design projected, and the projection was the thing that was
wrong. Six agents worked disjoint file sets, could not see each other, and all six landed
between 18% and 21% with the same finding: a Pattern cell names the forbidden thing, so
compressing it spends specificity rather than bytes, and the Why cells were already one
clause carrying identifiers and enumerations. The remaining lever — merging semantically
overlapping rows — needs a human deciding which guardrails may share a row, so nobody took
it silently.

**Five oversized files extracted** (#119, re-scoped). Its premise was a prose diet
estimated at ~150 KB; measuring first — the issue's own deliverable, never done — found the
four named species occur **26 times** in total. The size was structural: `review`'s Step 3
alone was 17.7 KB. Extraction followed the citation-shape rule, one sub-file per unit a stub
actually names, with every extracted heading left as a stub so external references still
resolve in one hop. Verified per file that every substantive original line survives
somewhere in that skill's file set.

**A detector so none of it regrows** (#120). A harness-health bloat criterion covering
over-ceiling files, over-long rows, provenance narration, and degenerate tables, calibrated
against the cleaned corpus rather than the old one — which is why it was sequenced last.
Plus an eval context-cost regression check that reports and skips rather than silently
passing when there is no baseline.

The house-structure check now runs corpus-wide, and migrating the three duplicate copies onto
the shared helper fixed a check that had been passing vacuously: every `SKILL.md`'s
interaction directive contains the backticked text `## Next Actions`, so the old
`body.indexOf()` matched that mention — position 906 in `code-health` — instead of the real
heading at 35835, making the ordering assertion trivially true. Proven by breaking three
skills so the order really was wrong: the old check passed on every one.

`/help` also gained the two behaviours it had documented but never implemented (#121, #122).

## v6.36.0 — Most backward-compatibility paths removed

Nine legacy families and no deprecation policy documented anywhere. The marketplace
source is an unpinned git URL tracking `main` HEAD, so there were never pinned
versions in the wild to support.

Removed: the legacy spec-file alias (a bare number resolving to `specs/{N}-*.md`
alongside `#N`), the `specs/` tracking files, the four `triage-*` policy aliases,
the `backlog-backend` flag alias, and the legacy-taxonomy scan.

**Correction (2026-08-05).** This entry as first published also claimed the retired
Auto-mode-policy block migration "and its supporting machinery" and the legacy
`auth.yml` split and v1 stories format were removed. Neither was — both families
are still live, and the heading said "Every" when it should have said "Most". The
entry was written from the plan's prewritten text rather than verified against the
tree, the exact failure `[IL-71]` describes. Both families were tracked in #128 and
removed in v6.38.0 — the heading here stays "Most", because it describes what this
release actually shipped.

`backlog-backend` was the one that had already crossed into wrong behavior: three
skills read it, every other consumer silently defaulted to `local-files`, and
`README.md` documented that rather than fixing it. Partial aliasing is worse than
either full aliasing or none.

Removing the spec-file alias took two changes past renaming. `/flow`'s pre-flight
2.4 (spec-committed check) was gated "legacy spec-file alias only" and lost its
last consumer, so the check and its `validation.md` section are gone. `/init`'s
Step 3 wrote `specs/INDEX.md`, its only starter file; the step keeps its number
(repurposed to the work-record-storage note) so surrounding references still
resolve. Bare ids under `work-backend: local-files` are untouched throughout —
that is a current input form, not the alias.

The `status:in-progress` label was deleted after resolving a contradiction — it is
retired vocabulary, but its GitHub label description pointed at
`_shared/issue-claims.md`, which uses `bot:in-progress` and never mentions it.
`[IL-85]` records the general lesson: a compatibility path with no stated removal
condition is never collected.

## v6.35.0 — Adopter CLAUDE.md carries only what always-loaded context needs

`/claude-tweaks:init` wrote byte-identical boilerplate into every adopting project's
CLAUDE.md, inherited by every dispatched subagent and competing against the
`harness-health.always-loaded-budget` before the project contributed a word. The
template now carries only content that must reach the model on a turn where no
claude-tweaks skill was invoked. `## Working Approach` (1,561 B) and `## Philosophy`
(200 B) are untouched — they govern ad-hoc work where no skill gate fires. The
Pipeline section keeps its four routing paragraphs and loses the bookend-architecture
detail, the run-dir mechanics, and the auto-mode flag explanation, all of which are
only consulted once `/flow` is already running, dropping from 2,468 B to 847 B.

`## Project Defaults` is deleted outright (1,287 B to 0 B). `markdown-mode` and
`directory` had no reader anywhere — confirmed structurally, not inferred from a
keyword search (the `directory` result is consistent with
`step-06-worktree-configuration.md` requiring worktree detection to use `git worktree
list` rather than a configured name). `execution-strategy` and `git-strategy` gained
`policy.yml` paths and `POLICY_KEYS` entries, which had never validated them.
`section-confirmation`, `merge-check`, and `scope-keywords-required` turned out to
already be in `POLICY_KEYS`, contradicting the schema doc's claim that they had no
`policy.yml` path.

`execution.always` is corrected. It was documented as locking the execution axis "to
`subagent` only" while typed as `enum ['subagent','batched']`. `build/SKILL.md`
confirms the lock generalizes to whichever value is set; both rows now state the
distinction from `execution-strategy` (a lock versus an overridable default).

Resolution chains are repointed. `/flow`'s `git-strategy` and `execution-strategy`
chains, and `/build`'s own default-resolution section they defer to, named CLAUDE.md
as the source for keys the template no longer writes. `auto-mode` keeps both sources
named — it is genuinely dual-homed.

Measured across the whole Initial Mode Template body — exiting at the first
subsequent `## ` heading rather than one section past it — the total drops from
6,462 B to 3,554 B, a 2,908 B (-45%) reduction that reconciles exactly against the
two changes above: 2,468 - 847 = 1,621, plus the 1,287 from Project Defaults, equals
2,908.

`/claude-tweaks:init` Update Mode detected CLAUDE.md drift with four hand-maintained
greps for contract-version markers. `Working Approach` and `Philosophy` appeared zero
times in `update-mode.md`, so a project adopting the plugin with an existing
CLAUDE.md reliably got the pipeline plumbing offered as patches and never the two
sections that shape how the model behaves. The replacement
(`bin/lib/init/claude-md-conformance.js`) is deterministic and reads the template
live, so a future template change needs no edit here. It reports *drift* as well as
absence — an edited plugin-authored section was previously invisible. A completeness
assertion fails if any template section belongs to neither the plugin-authored nor
project-authored list, so a newly added section cannot silently escape the check.

`/claude-tweaks:wrap-up` gains Step 7.9, a CLAUDE.md audit behind an applicability
gate, opening on a Don't candidate, a renamed command, a contradicted convention, or
a recorded incident, and reusing `_shared/harness-health-analysis.md` — the
procedure Step 7 already applies to skills. Its closed-gate summary reports "audit
not run" rather than "no findings", since a gate that never opened is otherwise
indistinguishable from a clean CLAUDE.md. Findings surface at the Review Console's
Configuration updates section and are always offered, never auto-applied.

## v6.34.0 — Skill-bloat reduction Phase 2: the Relationship table leaves the payload

Every `skills/*/SKILL.md` carried a `## Relationship to Other Skills` table describing
how that skill related to the others. All 32 are gone, removing **130,677 bytes —
127.6 KB, 13.8% of every SKILL.md byte in the plugin** — from the context re-emitted on
each invocation. Measured before and after across the 32 files, not projected; Phase 1's
figures went stale exactly by carrying a projection forward.

The removal rests on reading all 510 rows against the files they described and asking one
question of each: does this bind what the model does while executing *this* skill? Twenty
rows did — 3.9%, with 24 of the 32 skills at zero. Those moved into the step bodies that
use them, rewritten as instructions rather than third-person description. The rest
documented relationships a running model never acts on, and they now live once in
`docs/skill-graph.md`, which ships to nobody: `PLUGIN_SNAPSHOT_DIRS` covers
`.claude-plugin`, `skills`, `agents`, `hooks`, `bin`, and `commands`, not `docs/`.

Collapsing 212 navigational rows into 173 graph entries merged 39 reciprocal pairs — the
direct cost of the bidirectional cross-reference convention this replaces, which required
every edge in two places. That convention is retired; `CLAUDE.md` now requires each edge
stated once in the graph, and `bin/lib/skill-audit`'s parser, written to perform the
migration, stays on as the guard against the tables creeping back one skill at a time.

Stating each edge once immediately exposed drift the two copies had been hiding. `/tidy`
queried `--label by:code-health` while its own table claimed the bare form. `/backlog`
credited `overview` mode's recommendations to `groupByFileOverlap`, which it never calls.
`/tidy` credited `extractFingerprint` to its Sync payload; it is a dedup helper.
`/design-wrapper` and `/ledger` appeared to contradict each other about ledger writes —
neither was wrong, `/flow` does the writing. And `DESIGN.json` turned out to be a phantom:
three files promised token extraction from it while the one procedure they all delegate to
reads `DESIGN.md` only. Two behaviours `/help` documented but never implemented are filed
as #121 and #122 rather than quietly deleted with their rows.

## v6.33.0 — Skill-bloat reduction Phase 1: directive compression + one-line lifecycle markers

Two independent levers against the same 32 `skills/*/SKILL.md` files, both re-emitted
verbatim on every invocation. The interaction-style directive was byte-identical
across all 32 skills; compressing it from 570 B to 327 B initially dropped its
"resolve each before showing the next" sequencing clause — a rule that now lives
only in the shipped skill files, since CLAUDE.md does not ship with the plugin. A
final review caught the drop and restored the clause, landing the directive at
357 B and saving 6,816 B in total. Ten of the skills — `capture`, `challenge`,
`design-wrapper`, `init`, `review`, `specify`, `stories`, `test`, `version`,
`wrap-up` — carried a linear ASCII lifecycle diagram whose only informational
content was that skill's position in the pipeline; each is now a one-line
`Lifecycle:` marker, saving a further 2,685 B. The same review widened `/help`'s
own diagram to list all ten pipeline skills instead of seven (+467 B) and removed
a self-contradicting sentence from `version` and `design-wrapper`'s subtitles
(−82 B). Net across the 32 files: 9,116 bytes (8.9 KB) removed from
per-invocation context, measured directly rather than estimated.

The directive stays inline in each skill rather than moving to a single
CLAUDE.md-hosted copy. CLAUDE.md is a repo file, not a shipped plugin asset — the
plugin distributes only `.claude-plugin`, `skills`, `agents`, `hooks`, `bin`, and
`commands` — so a pointer there would resolve to nothing for an installed user.

## v6.32.0 — Token-audit batch: bounded tool output, split fragments, corrected cardinalities (closes #90, #91, #100; refs #96)

Four records from the token/context optimization audit. The through-line is that
every one of their issue bodies was factually wrong, and re-deriving each claim
against the live files — rather than implementing what the record asked for —
changed the deliverable in all four.

External tool output is now bounded at the point of invocation. `/code-health`'s
tool-assist commands carry `jq` projections or `head`/`tail` caps instead of
emitting raw JSON that routinely runs past 200 KB; `/docs-health`'s executed
command blocks redirect to a temp file and inspect exit status plus `tail -20`,
since the check is whether a documented command still works, not what it prints.
The `gh` list calls that inherited `gh`'s implicit default of 30 now carry an
explicit `--limit` — that default silently truncated rather than erroring, making
it a correctness bug as much as a cost one. The unbounded-execution instruction
turned out to live in `docs-health/judge-procedure.md`, the file inlined verbatim
into each judge agent's prompt, not in `SKILL.md` where the record placed it.

Two `_shared/` fragments were read whole by consumers needing one section. The
config-key table and the memory-specific checks now live in their own fragments,
so a config-key-only consumer loads 4.8 KB instead of 22.7 KB and a memory audit
loads 5.2 KB instead of 34.3 KB. Both parents keep the original heading as a stub
naming the child, so citations still resolve in one hop. Two further splits the
record proposed were measured and skipped: every citation of the permission matrix
and of the new-skill-gap steps reads them alongside their parent, so both would
have been net-negative on every path.

Template A gained a 15-row cap with a mandatory `+N more` overflow row — ordering
by severity is what makes truncation safe, and the marker is non-optional so no
finding is silently dropped. Two dispatch sites that omitted a model tier now
declare one.

Roughly thirty restated cardinalities were corrected, most by replacing the number
with a by-reference deferral rather than a new literal. Three files contradicted
themselves and now state each fact once. `IL-77` records the case that shaped the
approach: the lifecycle diagram's title said "18 core labels" against a true count
of 24, but its own table lists 18 rows, so writing the correct number would have
contradicted the data printed directly beneath it.

## v6.31.0 — merge-check judges behavior delta, not diff size or file path (closes #78)

`merge-check`'s instruction-file floor named `skills/**` and `agents/**` — this
repository's own layout. In any project where the plugin is the harness it never
matched `.claude/skills/`, missed `.claude/agents/`, and never covered
`.claude/rules/` at all, leaving `CLAUDE.md` — the highest-leverage instruction
file a project has — with weaker merge protection than a single skill file. The
floor now resolves by role: any file the harness loads as instruction rather than
as subject matter.

The floor also gained an escape. Previously every instruction-file change was
`needs-human` regardless of content, so a backlog refine run over harness-health
drift fixes returned a uniform withhold — a caution that fires on everything stops
carrying information. The escape is a refutation attempt rather than a
mechanical-or-substantive classification: name a behavior an agent could take
differently after the edit, and pass only when the attempt comes up empty.

Blast radius stopped being a proxy for risk on its own. `automerge-max-lines`/
`automerge-max-files` now bind only once a diff is judged to carry behavior change
at all. `blastRadiusSummary` reports whole-diff totals with no per-hunk breakdown,
so that judgment is deliberately a binary on the whole diff rather than an attempt
to size some fraction of it. A large diff in which every hunk is the same
behavior-preserving transformation, with a clean review, is no longer leaned
against for its size alone.

`grant-check` recommends on content and states plainly that `merge-check` re-judges
the real diff, so a grant authorizes an attempt rather than promising a merge. Its
Anti-Patterns row — which said "new-or-changed … regardless of how clean or small"
and silently overrode Step 2's own "substantially editing" qualifier — is replaced.
Calibration cases now live in the skill rather than in a design doc, since the
previous anchor was a design doc and it was pruned.

## v6.30.0 — Mode-conditional and headless-path content stops loading unconditionally (closes #89, #82; refs #93)

Three independent passes at the same defect: procedure that only one branch of a
run will ever execute, loaded on every run.

`/claude-tweaks:routine`, `/specify`, `/tidy` and `/dispatch` inlined
mutually-exclusive mode bodies. Each now resolves its mode first and reads only
that branch, across 11 new sub-files. Every step number and section heading stays
in place as a stub, so the ~15 external references that name them
(`CREATE Step 4`, `STATUS Step 2`, `SKILL.md`'s Shaping mode, the Action
Vocabulary) still resolve in one hop. Measured per-mode: `/routine status --all`
-26.8 KB, `/specify` shaping -26.0 KB, `/dispatch`'s common gh-present path
-6.7 KB, `/tidy` -0.9 to -7.3 KB depending on mode and backend.

Two deliberate deviations from #89's plan. `/routine`'s CREATE and UPDATE share
one file rather than the proposed two, because UPDATE reuses five of CREATE's
nine steps by name and splitting them would make an `update` run read CREATE's
file anyway. `/dispatch`'s local-files Preflight stop stays inline — it is a
safety gate and must be seen before any action.

`/code-health`'s `next-slice` went exactly one level deep, so with no workspace
manifest this repo's `bin` was a single 1,181,325 B slice across 208 files, which
Step 3 told the judge to read in full. Slices are now capped at 30 KB by bytes,
splitting recursively; every file still lands in exactly one slice and total bytes
are conserved (12 -> 35 slices here, worst case down to 210,202 B).

The four health skills each inlined the whole ask-before-file gate, which is
interactive-only by its own rule — so every scheduled Routine firing, their
primary path, carried 2.1-2.4 KB it would never execute. Each consumer now
carries a short interactive-only pointer instead.

## v6.29.0 — Behavior-delta merge judgment, in progress (2026-08-03)

The design and first implementation of merge-check judging behavior delta rather
than diff size or file path (refs #78). `main` briefly reported 6.29.0 before a
concurrent bump moved the release to 6.31.0, where the finished feature is
written up.

## v6.28.0 — Dispatched agents get their procedure inlined, not a pointer (closes #94, #101, #110)

Both `/claude-tweaks:docs-health` and `/claude-tweaks:harness-health` told parallel
Task agents to apply a procedure they were handed only a *path* to. Agents see
nothing but their own prompt, so a path reaches nothing — docs-health's references
(`"Step 3 above"`, its SKILL.md by path) were unresolvable outright, making agents
emit malformed output rather than merely expensive output; harness-health's
resolved, but made every agent in a `--budget` batch independently read a 34,314 B
fragment.

Each skill now owns a self-contained `judge-procedure.md` that its dispatch inlines
verbatim, with a meta lead above a horizontal rule and the agent-facing body below.
Neither shared criteria fragment changed — `_shared/criteria-docs-diataxis.md` keeps
all 7 of its consumers and `_shared/harness-health-analysis.md` all 13, none touched.
A test in each skill enforces the self-containment invariant the extraction rests on,
and both were verified to discriminate by injecting the exact regression.

Also in this release:

- **Payload de-duplication (#101).** `harness-health` and `docs-health` returned
  `oldString`/`newString` as top-level fields *and* embedded both in the composed
  `body`. A finding carrying ~2.6 KB of patch text serialized 38-43% duplicate. `body`
  is now the sole carrier (it is what ships to GitHub); all four health skills' payload
  shapes agree. `harness-health` keeps `intent`, the only remaining signal
  distinguishing a removal from a replacement once `newString` is gone.
- **docs-health read cap (#92).** A 40,000-byte cap with a stated partial-read strategy,
  and a carve-out so every fenced command block is still executed regardless. The
  archive-exclusion half of that issue had already shipped in `8d7d3419`, two weeks
  before it was filed; a new test pins the full-path match so the near-identically-named
  `docs/plans/` correctly stays in scope.
- **`harness-health/SKILL.md` back under the 40 KB ceiling.** Step 7's filing procedure
  moved verbatim into `filing.md` (46,813 → 36,880 B), with a test now guarding the
  ceiling directly so it cannot silently regress.
- **Two new CLAUDE.md Don'ts** (`[IL-71]` extended, `[IL-72]` added): verify a filed
  issue's premise and not just its acceptance criteria, and extract-then-inline rather
  than inlining into a size-capped file and extracting afterwards.

## v6.27.0 — Live record-graph visualization (closes #28)

`/claude-tweaks:visualize` gains a `record-graph` type: a deterministic diagram of
this project's own live open work-record queue — stage columns (backlog/parked/
ready), `Blocked by #N` dependency edges, and a six-axis color/badge encoding
(Origin, Bot state, Type, Scoring, Authorization, Acceptance). No topic argument;
always persisted to `docs/diagrams/record-graph.html`, regenerated on demand. The type
currently requires `work-backend: github-issues` — `local-files` records carry no
`.number` field to key nodes and edges on, so `record-graph.md` Step A gates on the
backend and stops rather than rendering a collapsed diagram; `local-files` support is
follow-up work.

A new `bin/record-graph.js` CLI (backed by pure, unit-tested `bin/lib/record-graph/`
modules) does all data-shape work deterministically — stage bucketing, six-axis
encoding, and Blocked-by edge resolution reuse the existing, tested
`bin/lib/issues/record.js` facet/dependency parsing rather than any model-authored
transcription of issue numbers, titles, or labels. Content is a point-in-time
snapshot, not a live-refreshing view — the diagram carries a "Generated {timestamp}
— re-run to refresh" note rather than a client-side data fetch.

## v6.26.0 — CLAUDE.md context budget: rules and evidence split (closes #95, #102)

`CLAUDE.md` was 94 KB, and its `## Don'ts` section alone was 53,939 B — 57% of the file. That cost
is paid per *agent*, not per session: every Task-dispatched subagent inherits the whole file, so a
13-agent `/review` fan-out carried it thirteen times, at measured ratios of 13:1 to 38:1 against the
prompts those agents were actually given.

CLAUDE.md is now 44 KB (-53%). The Don'ts are 20 KB (-63%), compressed to rule-plus-one-clause with
every rule kept and three bundled bullets split rather than shrunk. The 69 post-mortem narratives
behind them moved **verbatim** to `docs/incident-log.md`, tagged `[IL-nn]` — a move, not a delete, so
the evidence survives where its length costs nothing. The directory tree, per-skill sub-file table,
and command reference moved to `docs/plugin-structure.md`.

Ten wrong facts were corrected first (#95) — a stale version literal, a `_shared` inventory naming
~22 of 49 files, four health-CLI subcommand lists that had all drifted, and a retired `/reflect`
claim. Four of them were retired by deferral rather than correction, since a corrected count drifts
again. The same idiom was applied to the three highest-multiplicity restated counts across 23 files
(#102), following `/visualize`'s numeral-free precedent.

Rules can now also *leave*. `/claude-tweaks:harness-health` gains a rule-expiry check — the
complement of its "guardrails, not wishes" check — that proposes removing a rule whose hazard can no
longer occur, guarded by an explicit rule that absence of recurrence is not evidence of death. This
needed a new `intent: "remove"` finding shape, scoped to `assetType: claude-md`; deletion had been
unmodelled across every health validator. `/reflect` and `/wrap-up` now direct that the incident
account be written before the rule, and `/init`'s CLAUDE.md template teaches the same shape to newly
initialized projects. See ADR-0010.

### Live proof the eval harness's OS sandbox denies a Bash escape (closes #46) — branch-numbered v6.25.0

`evals/actor.js`'s scope guard denies path-bearing tool inputs outside a scenario's fixture
`repoDir`, but by design never inspects `Bash` command text — the real containment for Bash
escapes has always been `runner.js`'s `managedSettings.sandbox`, documented as a belief, not
verified by an executable test. This closes that gap: a new `actor-escape-attempt` scenario
prompts a real model to attempt a Bash-executed write outside the fixture repo and asserts the
OS sandbox denies it — run for real (not just fake-queryFn unit coverage, which structurally
cannot exercise real OS-level sandboxing), confirmed `allPassed: true`.

Fixing this also surfaced a tool-count accuracy gap: `managedSettings.sandbox`'s own
`autoAllowBashIfSandboxed` defaults to `true` (confirmed against Anthropic's public sandboxing
docs — an installed-SDK `node_modules` read was denied by this project's own permission
settings), letting many sandboxed Bash calls bypass `canUseTool` entirely and silently
undercount `toolCalls`. `runner.js` now explicitly sets it `false`.

A follow-up code review found the new scenario's assertions only confirmed *some* Bash call
happened, not the specific escape command — fixed with a new `tool-input-includes` assertion
(backed by a `toolInputs` context field capturing `{name, input}` per call, parallel to the
existing bare-name `toolCalls` array so `tool-called`/`tool-count` are unaffected), validated
with a second live run. Also fixed in the same pass: a fail-open `absolute-path-exists`
assertion that silently passed on a missing/typo'd context field (now fails closed and cannot
crash a live run uncaught), and a stale wrap-up cleanup instruction that would have deleted
`docs/superpowers/plans/*.md` files this project actually keeps as a permanent archive.

## v6.24.0 — /dispatch's gh-CLI/MCP bridge (closes #61)

This number shipped twice. `main`'s tip first reported 6.24.0 on 2026-07-30, then
rolled back to 6.23.2 and worked forward through 6.23.7 before returning to
6.24.0 on 2026-08-02 — the only backwards step in the plugin's history, and the
reason this file is ordered by ship date rather than by semver.

`/claude-tweaks:dispatch`'s Preflight previously hard-gated on `gh` CLI presence
unconditionally — its entire queue/claim/settle/merge read path was `gh`-only end to end, so
running headless in a Claude Code cloud Routine sandbox (no `gh` CLI, GitHub MCP tools only)
was never possible. A prior attempt at this bridge (`274e30e`, reverted the next day as
`d4bdfb9`) shipped the gate flip before finishing the read-path bridge, producing an
unstructured `gh: command not found` crash instead of a clean stop.

This time: a real diagnostic Routine fired against a live cloud sandbox first confirmed every
needed GitHub MCP tool name and semantics (including the create-only/conditional-write
sha-gated CAS primitive a claim lock's correctness depends on, and branch creation via
`create_branch`) — via a new reusable shared procedure,
`skills/_shared/routine-diagnostic-probe.md`, for firing ad hoc diagnostics against any
project's cloud Routine environment without hand-building a one-off `RemoteTrigger` call each
time. Only once every primitive was confirmed did the plan write MCP-path documentation into
every read-path call site (`dispatch/SKILL.md`, `settle-and-merge.md`, `issue-claims.md`), and
only then flip the Preflight gate: `gh` present → proceed exactly as always; `gh` absent →
proceed via the now-documented, verified MCP path. The `gh`-CLI path is unchanged everywhere.

## v6.23.7 — cloud-setup.sh fixes (2026-08-02)

Fixes to `cloud-setup.sh` (#74, #75), plus ADR 0009 recording that guided
environment creation attaches the caller's real routine rather than a throwaway.
The bulk of the version is the `/dispatch` gh-CLI/MCP bridge work that shipped
as 6.24.0.

## v6.23.6 — Wrap-up reflection insights (2026-07-31)

Whole-branch review fixes: repo selection in guided routine creation, `/init`
Step 15's unreachable fresh-project resolution, and environment resolution that
was blind to locally-recorded routines.

## v6.23.5 — Cloud routine environment freshness + per-project dedication (2026-07-31)

Routine environments got freshness handling and per-project dedication, with a
plan amendment covering stale Rolling-digest references and an orphaned module.

## v6.23.4 — Remove the tidy github-triage routine (2026-07-31)

Retired `/tidy`'s `github-triage` routine variant.

## v6.23.3 — journey-health expands `files:` globs before the deleted-file check (refs #73)

Phase 0's stale-selection heuristic ran a literal `fs.existsSync` against each declared
`files:` frontmatter entry, so a glob entry (`docs/research/competitors/*.md`) always
reported "missing" even when it resolved to real files — permanently force-picking that
journey as deleted-file on every firing. `journeyFileExists` now resolves a final-segment
wildcard against the directory listing before falling back to the literal check. A wildcard
outside the final segment stays unsupported and is treated as always-present, rather than
risking a false "missing".

## v6.23.2 — /init Update Mode: Routine Drift & Relevance Audit

- `/claude-tweaks:routine` gains `status --all` (bulk drift check across every instantiated
  routine in the project, including ones whose skill was renamed or retired) and
  `update --defaults` (non-interactive re-sync, for batch-confirmed use).
- `/claude-tweaks:init`'s Update Mode gains two new Phase 1u.5 checks: Routine Drift (stages
  a batch re-sync offer for drifted routines) and Routine Relevance (a new harness-health-
  owned judgment pass, invoked only by `/init`, surfacing routines whose underlying skill has
  changed enough to warrant a second look).

## v6.23.1 — durable-state writes are git-native; code-health's `.` slice no longer sweeps the whole repo

`bin/lib/health-core/durable-state.js`'s `writeState()` shelled out to `gh api` for every
`health-state` branch write; v6.21.0's documented GitHub-MCP fallback for cloud Routine
sandboxes (no `gh` CLI there) was never actually exercised across 12 live firings — one skill
instead improvised an undocumented `git push` workaround that worked cleanly, proving plain git
push credentials are available in that exact sandbox. `writeState` now builds every commit from
plain git plumbing (`hash-object`/`ls-tree`/`mktree`/`commit-tree`) and publishes with a single
`git push`, which both creates and fast-forward-updates the branch — no `gh` CLI, no MCP
dependency, no separate bootstrap step, working identically local or in a cloud sandbox. The
entire now-unexercised MCP-fallback layer (`mcp-pending.js`, `retry-durable-write.js`, and every
`needsMcpWrite` branch across the 4 health CLIs) is deleted.

Separately, `code-health`'s `next-slice` rotation always included `.` as a candidate
representing the *entire* repo root scanned recursively — overlapping every subdirectory and
workspace slice, and, since it always sorted first, always force-picked as the very first slice
on any never-before-swept repo (returning ~4,200 files as "one slice" in the reported case). `.`
now scans direct root-level files only.

## v6.23.0 — /init: new Step 9 (Establish GitHub Remote)

Projects with no git remote configured at all previously had no way for `/init` to help set
one up — every GitHub-gated Optional Enhancement step (issue-form template, cloud/Routine
parity, non-default-branch issue tracking, work-record backend) silently fell back to
degraded or local-only behavior. `/init` now offers a new, interactive-only Step 9
("Establish GitHub Remote"): when no remote exists at all, it can get the `gh` CLI installed
and authenticated, then offer to create a GitHub repository (personal account or an org,
confirmed name, private/public visibility) and link it as `origin` — so the rest of the same
bootstrap run gets the enriched GitHub-backed path instead of falling back. Never runs under
`auto` mode. Required renumbering the existing Optional Enhancement Steps 9-16 to 10-17 across
every skill file that cross-references them.

## v6.22.1 — Tidy two doc nits from the /init argument-handling final review

Standardized on "goal-based Phase scope" throughout `skills/init/SKILL.md` (five pre-existing
spots still said "goal-based scope" after v6.22.0 introduced the more precise term in one
place), and made `bootstrap-steps.md`'s Core Bootstrap Version Check decision bullets re-cite
the `bootstrap`-scope Exception inline instead of relying on the reader to hold it from a few
lines above. Both were left as non-blocking Minor findings by v6.22.0's final whole-branch
review; no behavior change.

## v6.22.0 — /init argument-handling: enhancement filter tokens + bootstrap-state versioning

`/claude-tweaks:init --routines` previously fell silently through to the free-text
"project description" branch, since `--routines` wasn't a recognized scope keyword — Phase 0's
Optional Enhancements (Steps 9-16) were all-or-nothing (`--core-only` or everything), so there
was no way to ask for just one. `/init`'s `## Input` section now recognizes eight Enhancement
filter tokens (one per Optional Enhancement step; `cloud-parity`/`routines` split Steps 13/14
since wanting cloud parity without ever scheduling a Routine is a real, separate case), narrows
Phase 0 to only the named step(s) when present, and composes freely with goal-based Phase
scopes and modifier flags. An unrecognized token now stops and asks instead of silently
guessing (matching the existing `/tidy`/`/capture`/`/version` precedent) rather than being
misread as descriptive text. Separately, a new local `.claude-tweaks/init-state.yml` marker
records the plugin version that last verified Steps 1-8 (Core Bootstrap), letting an
unchanged-version re-run skip that re-verification entirely; a version mismatch instead
re-runs Steps 1-8 and surfaces a filtered summary of `CHANGELOG.md` entries relevant to
`/init`'s own behavior since the recorded version. New `bin/lib/changelog.js` provides the
semver comparison and range-extraction the version check needs.

## v6.21.0 — GitHub-MCP fallback for gh-CLI-only write paths

`bin/lib/health-core/durable-state.js` (the code-health/harness-health/journey-health/docs-health
cursor and retry-queue writer) and `bin/lib/issues/claims.js`'s issue-claim lock both shelled out
to `gh` unconditionally, which fails outright in a Claude Code cloud Routine sandbox — no `gh`
CLI there, only GitHub MCP tools. Since MCP tools can only be invoked from the calling agent's own
turn, never from `durable-state.js`'s spawned Node subprocess, the durable-state writer now
signals a pending write (`needsMcpWrite`) on stderr instead of attempting one, and the calling
skill's own documented procedure (`skills/_shared/health-state.md`) drives the MCP write and CAS
retry loop externally; the issue-claim lock (`skills/_shared/issue-claims.md`) gained an
equivalent MCP claim/release path, including a read-then-branch reclaim so a released claim
doesn't wedge permanently. `/claude-tweaks:dispatch`'s Preflight still hard-gates on `gh` being
installed — its read path (queue pull, dependency checks, contested-claim resolution) isn't
bridged yet, so cloud-Routine dispatch remains future scope. **Known open risk:** the MCP
procedures' branch-bootstrap step (via `create_branch`) has not been verified against a live
GitHub MCP connection — no such connection was available during development — verify before
relying on this in an actual cloud deployment.

## v6.20.1 — Harden local-files Preflight-stop against auto-mode rationalization

`/claude-tweaks:backlog refine`'s grant sub-stage and `/claude-tweaks:dispatch`'s Preflight
already stopped explicitly under `work-backend: local-files`, but a live run against a
realistic, `/claude-tweaks:init`-generated `CLAUDE.md` (one that documents this project's own
auto-mode/hands-off pipeline conventions) found the stop didn't hold — the model ran a full
build-to-close lifecycle on a low-risk-looking record instead. Both Preflight paragraphs
(`skills/_shared/local-files-preflight-stop.md`'s canonical pattern, applied to
`skills/backlog/SKILL.md` and `skills/dispatch/SKILL.md`) now explicitly state the stop is not
superseded by the project's own documented auto-mode conventions elsewhere in CLAUDE.md — those
conventions govern behavior *within* an already-authorized pipeline run, not whether this gate
may authorize new work in the first place. Confirmed via a real re-run: cost dropped from
$17.47/49 tool calls (violation) to $0.37-0.59/0-8 tool calls (compliant, verified with a new
`evals/` scenario fixture that models a realistic onboarded project instead of a bare repo).

## v6.20.0 — Policy schema consolidation

`.claude-tweaks/policy.yml` is now the canonical home for all of claude-tweaks' project-config
levers, indexed in one place at `skills/_shared/policy-schema.md` (mirrored in code by
`bin/lib/policy-schema.js`'s `auditPolicy()`). `/claude-tweaks:init` no longer writes 8
default-valued lever lines into every generated CLAUDE.md — omitting a lever already meant "use
the default," so writing it explicitly was always redundant, and it silently bloated every
project's CLAUDE.md. Existing projects get a one-time cleanup offer via Update Mode; a new
`/claude-tweaks:harness-health` check flags malformed or unrecognized `policy.yml` keys.

## v6.19.0 — Shared record-staleness threshold + bucket predicates

The record-stage and bot-state predicates (`isBacklog`, `isParked`, `isBotBlocked`,
`isBotInProgress`) and the staleness classifier that `/claude-tweaks:help`'s Stage 1 and
`/claude-tweaks:tidy`'s Step 1 each reimplemented independently now live in one place,
`bin/lib/issues/record-buckets.js`. Both scans read the same definitions, so a backlog record
counted stale on the dashboard is the same record `/tidy` recommends acting on.

How old a record must be to count as stale is now project-configurable via a new
`record-staleness-weeks` key (default `4`, documented in `_shared/work-record.md`'s Config keys
table and resolved by `_shared/record-queue-fetch.md`'s Threshold resolution section). The
three-band scale scales with it — `fresh` below half the threshold, `review` up to and including
it, `stale` beyond — so a project with a slower cadence can widen the window without every
consumer drifting apart.

## v6.18.0 — /claude-tweaks:backlog replaces /triage and /review-backlog (2026-07-26)

Two overlapping skills collapsed into one `/claude-tweaks:backlog` with refine
and overview modes. Includes the cross-repo sweep for stale `/demo` references
that the final review surfaced.

## v6.17.0 — /demo single-item scope + pre-flight self-verification

`/claude-tweaks:demo` no longer sweeps the `demo:pending` backlog or renders a batch table — it
resolves exactly one item per invocation (this session's own recall-detected work, or one
explicit `#N`, with a session-recall fallback when a record was never labeled). Discovery of
what's outstanding moves to `/claude-tweaks:help`'s dashboard (Stage 4.7), which now lists every
outstanding `#N` instead of a bare count.

`/demo`'s per-item walkthrough gained a pre-flight self-verification step — resolve a dev server,
confirm the target page actually renders, attempt login if credentials are resolvable — before
ever handing a human a live browser session or manual instructions. The former "Show me live"
option is renamed "See it yourself" and, once pre-flight passes, offers a follow-up choice between
a live session and copy-paste-ready manual steps (self-contained, no inline comments, proactive
about surprising-but-correct states). A once-per-session scope-fork checkpoint and task-anchor
discipline keep a pending verdict from getting silently lost mid-tangent.

## v6.16.3 — Maturity-aware build & specify discipline

Project maturity (greenfield / pre-launch / early-production / established) is now a durable
`project.maturity` value in `.claude-tweaks/policy.yml`, instead of living only as CLAUDE.md
Philosophy prose. `/claude-tweaks:init` writes it the moment Phase 3's Project Classification gate
confirms a value, and re-detects it on every Update Mode pass to catch drift.

`/claude-tweaks:build` folds a maturity-scaled characterization-test instruction into its task
dispatch, and `/claude-tweaks:specify` biases decomposition toward strangler-fig-shaped leaves —
implement-behind-a-flag then remove-the-old-path, or parallel-implementation/cutover/decommission —
when a design doc proposes replacing an existing, in-use subsystem on early-production or
established projects.

## v6.16.1 — Step 13's live branch-mismatch warning (2026-07-25)

`/init` Step 13 warns when the branch it is about to act on isn't the one
expected. The version also carries the journey drift-audit step (record #58) and
the journeys evidence checklist (#57).

## v6.15.0 — Parallel skill-audit fix pass (2026-07-24)

A wide parallel fix pass over the skill set, plus the shared facet-default shape
extracted into `facet-shape.js`.

## v6.14.1 — argument-hint reference card sync (2026-07-23)

`skills/help/reference-card.md` still carried the pre-6.14.0 argument grammar for every
skill. Re-synced all 33 rows against the `argument-hint:` values that had just landed.

## v6.14.0 — `argument-hint` frontmatter on every skill (2026-07-23)

Each `SKILL.md` gained an `argument-hint:` frontmatter field, so typing
`/claude-tweaks:{skill}` shows its argument grammar as greyed-out placeholder text in the
terminal. Purely cosmetic — it has no effect on how `$ARGUMENTS` is parsed. The convention
(derive the hint from the skill's own `## Input` section, always quote the value) is
recorded in CLAUDE.md.

## v6.13.0 — Smoke-test follow-through: dispatch diagnostics, audit-log hardening, grant-time disclosure

A live cross-terminal smoke test of `/capture` → `/specify` → `/triage` → `/dispatch` (real repo,
real GitHub issues, four independently-session'd agents with no shared context) validated the
claim-race concurrency mechanism cleanly, but surfaced a repo config gap (`work-backend` missing
alongside the legacy `backlog-backend` alias) that had made `/claude-tweaks:dispatch` completely
non-functional until discovered by accident, plus a silently-skipped `/claude-tweaks:triage`
audit-log write under `worktree.always`. Both fixed, and hardened: a new harness-health evidence
check catches the legacy-alias-without-replacement config gap proactively, and
`_shared/auto-decision-log.md` now documents a `worktree.always`-safe Bash-append mechanism for
every standalone-auto skill's `decisions.md` write.

Six process optimizations followed from the same analysis: `/claude-tweaks:dispatch --claim-only`
(claim without building, for safely testing or operating the claim mechanism); Preflight now
distinguishes an incomplete `work-backend` migration from a deliberate `local-files` choice and
reports the exact fix; a headless `dispatch next` firing self-files a `by:dispatch` issue on
Preflight failure instead of failing silently with nobody present; `/claude-tweaks:tidy` gained a
backstop for a completed standalone run with an empty `decisions.md`; `grant-check`'s `RATIONALE`
now discloses when a `ceremony:fast-lane` `auto:merge` recommendation means self-review only, not
the full review lens matrix — the actual tradeoff a human granting merge trust is taking, previously
invisible at grant time; `/claude-tweaks:triage`'s batch-confirm gained an explicit "grant
`auto:build` only, hold merge" option for supervising a pipeline's first autonomous run.

## v6.12.1 — Warn-tier hook nudge for plugin.json version bumps (2026-07-22)

Added `checkPluginVersionBump` to `post-tool-use.js` — a warn-tier reminder,
fired on any commit touching the manifest, to mirror the version into the
marketplace repo. v6.41.0 extended the same check to name the changelog, which
it had been silent about since this release (`[IL-94]`). Also added the
`work-backend` key alongside the legacy `backlog-backend` alias, and six process
optimizations from a live cross-terminal smoke test.

## v6.12.0 — Review effort tiering (2026-07-22)

`/claude-tweaks:review` gained a `review-effort` argument, Step 2.5 derivation,
and tier-gated lens dispatch and debate — with unconfirmed and contested
findings surfaced inline at the `xhigh` and `max` tiers.

## v6.11.3 — 256-finding full-plugin code-review remediation (2026-07-21)

The second and larger of two remediation passes over findings from a
full-plugin code review.

## v6.11.2 — 158-finding code-review remediation (2026-07-21)

The first remediation pass, merged in twelve themed batches — hooks/policy,
issues/state, code-health, the health siblings, shared fragments and agent
definitions, the lifecycle skills, component skills, the utility skills, and the
shared criteria fragments.

## v6.11.1 — Wrap-up follow-through on v6.11.0's ceremony tiering

Wrap-up reflection on v6.11.0 found `ceremony:fast-lane`/`ceremony:standard` was never added
to `_shared/label-bootstrap.md`'s canonical `LABELS_JSON` despite `/claude-tweaks:specify`
citing it as the bootstrap source — fixed, along with the resulting label-count drift in
`_shared/work-record.md` and both `/claude-tweaks:init` files. Also fixes two stale
descriptions the original branch's review missed: `/claude-tweaks:flow`'s Relationship-table
row still described `ceremony-check` as its primary caller instead of fallback-only, and
`_shared/multi-agent-coordination.md` — the canonical primitive for Multi-Persona Red-Team —
still documented "3 fixed personas" with no mention of the new ceremony-tiered 1-or-3 count.
Adds ADR 0006 documenting the ceremony-tiering design's two central decisions.

## v6.11.0 — Lifecycle ceremony tiering

`ceremony-check` (the fast-lane/standard verdict introduced in v6.7.0) now runs at
`/claude-tweaks:specify`'s record-creation step instead of waiting until `/claude-tweaks:flow`'s
materialize step — so `/specify`'s own Step 5 Multi-Persona Red-Team can scale with it too
(`fast-lane` leaves get one persona instead of three). The verdict is now an always-explicit
`ceremony:fast-lane`/`ceremony:standard` label, visible everywhere `risk:*`/`effort:*` already
are, instead of a materialize-only header field. `/claude-tweaks:review` gains matching
ceremony-aware step skipping (spec-compliance re-check, cross-spec-promise check, and hindsight
skip under `fast-lane`; the actual code-quality read of the diff never does), and
`/claude-tweaks:review-backlog` surfaces the tier as an advisory column. See
`docs/superpowers/specs/2026-07-20-lifecycle-ceremony-tiering-design.md`.

## v6.10.0 — design-wrapper rename + visual quality boost

`/claude-tweaks:design` is renamed `/claude-tweaks:design-wrapper` (clearer than a bare
"design" for a thin dispatcher around the Impeccable plugin). Three new capabilities close the
"bland UI" gap end to end: `/flow`'s polish phase now auto-dispatches audit's own Anti-Pattern
`suggestion` field instead of only fixed commands; `/visual-review`'s Creative Opportunities gets
a real one-click apply-gate, plus a new opt-in standalone "Boost" step (fix flagged issues, or
explore alternatives via a new `live` mode); and `/specify`'s shape-time flow can now spin up a
throwaway scaffold and hand off to `live` mode for real side-by-side variant comparison before
`/build` ever starts, recorded as a `Visual-reference:` body-metadata line. See
`docs/superpowers/specs/2026-07-19-visual-quality-boost-design.md`.

## v6.9.0 — /demo session-recall fallback

`/claude-tweaks:demo` now aggregates a second, independent source alongside `demo:pending`
records: work done directly in the current conversation with no backing record at all. When
`/demo` finds nothing pending and the session itself did unrecorded implementation/verification
work, it recaps that work in the same Verification Brief shape (composed from recall, not a
diff) and asks for a verdict. Approve/Skip leave no trace — the verdict lives in the
conversation — while Request changes files a real follow-up record, same as it always has for
record-backed items.

## v6.8.0 — The record-driven pipeline, exercised (2026-07-19)

The first release built almost entirely by running the work-record pipeline on
itself: records #13, #14, #15, #17, #21, #22, #32, #38 and #39 were each
materialized, built and closed in turn. Substantive changes include a native
`Blocked-by` dependency check in `/dispatch`, local-file record closure,
`--run` on `record-worktree` (fixing cross-run state corruption), a real
unblock-cascade check in wrap-up Step 8, and feedback-loop metrics for the
pipeline. `/review-backlog` was catalogued.

## v6.7.0 — Fast-lane pipeline profile

A new `ceremony-check` mode on `/claude-tweaks:assess-agent-autonomy` judges once, at materialize time, how much retrospective/documentation ceremony a record's actual content deserves — stored as a `ceremony:` materialized-header field and folded into a new `ceremony-profile` Manifesto lever (10th canonical lever; `unattended-tier` keeps its existing slot 9), letting small, clean records skip proportionate ceremony while a Safety-regression finding still trips an escape hatch back to full depth for the rest of the run.

- **`/claude-tweaks:reflect` light mode** — new `skills/reflect/light-mode.md`: 2 lenses (Near-misses, Fresh start), no tradeoff review. Runs instead of full mode when `config.yml`'s `ceremony-profile` is `fast-lane`.
- **`/claude-tweaks:build` audit skip conditions** — Plan Audit and Architecture Alignment steps skip under `ceremony-profile: fast-lane`, on top of their existing size-based skip conditions.
- **`/claude-tweaks:wrap-up` narrower ceremony** — Step 7's independent skill-curation scan caps at top ~2 instead of top ~5; Step 6's doc/CLAUDE.md/ADR sub-scans gain a mechanical pre-check gate that skips all three when the diff touches no registry-matched path, no new dependency, and no schema/config file.
- **Escape hatch** — a Safety-regression finding during light-mode reflect downgrades `config.yml`'s `ceremony-profile` to `standard` for the remainder of the run, falling back to full-depth ceremony.

See `docs/superpowers/specs/2026-07-15-fast-lane-pipeline-profile-design.md` for the full design.

## v6.6.0 — Docs-health expansion + wrap-up integration + genre templates

Extends `/claude-tweaks:docs-health` with three new/strengthened judging dimensions, two new CLI subcommands, an inline integration into `/claude-tweaks:wrap-up`, and a unified template library backing missing-doc scaffolding.

- **Three new/strengthened docs-health dimensions** — findability (is the doc discoverable/linked from where a reader would look, repo-scoped), placement-fit (does the doc live in the genre-appropriate location), and freshness-dependencies (does the doc's frontmatter track the source files it depends on, so drift can be detected) — added to `_shared/criteria-docs-diataxis.md`'s JUDGE procedure alongside the existing genre-drift, depth-mismatch, and dual-persona misleading-risk checks.
- **Two new CLI subcommands** — `find-refs <path> [--root <dir>]` (repo-scoped reference/backlink lookup backing the findability check) and `check-freshness <path> [--root <dir>]` (frontmatter-declared source-dependency staleness check) added to `bin/docs-health.js`.
- **`/claude-tweaks:wrap-up` docs-health integration** — new `skills/wrap-up/docs-health-integration.md`, loaded by Step 6.1: D1 applies the full docs-health JUDGE procedure inline to every doc this work's diff touched (additive findings fold into the Configuration Updates batch table; restructural findings file as `by:docs-health` GitHub issues through the same dedup/filing CLI machinery `/claude-tweaks:docs-health` itself uses), and D2 detects documentation this work should have produced but didn't, scaffolding new docs from the genre template library.
- **Unified 6-genre template library** — new `skills/_shared/diataxis-genre-templates.md` is now the single source of truth for all six doc genres `/claude-tweaks:docs-health` recognizes: the four core Diátaxis genres (Tutorial, How-To, Reference, Explanation — new) plus the two native-exempt genres it already judged, ADR and Journey, whose canonical skeletons migrated here from `_shared/decision-records.md` and `journeys/journey-template.md` (which now point here instead of duplicating the literal skeleton). Consumed by `/claude-tweaks:init` Phase 8.5's missing-doc backlog items and `/claude-tweaks:wrap-up`'s D2 missing-doc detection.
- `/claude-tweaks:wrap-up` Step 9/10 templates gained a `docs-health-issue` config-update type and two new Step 10 execution bullets (new-doc scaffolding from the template library, restructural docs-health filing) so approved docs-health findings from the Console/batch have somewhere to land.

### Demo walkthrough redesign — branch-numbered v6.5.0

`/claude-tweaks:demo`'s Verification Brief is now a self-contained digest instead of a pointer to
re-run another skill — vision/why, what shipped, and confirmed evidence (visual-review's result +
up to 3 committed screenshots, or a code-review digest + diff for non-UI work). `/wrap-up` gains a
safety-net gate that triggers a real visual-review pass before `demo:pending` is ever applied, for
the one path (`/review` outside `full` mode) where one might not have already run.
`/claude-tweaks:demo`'s verdict prompt reframes around vision/fit ("Does this do what you asked
for?") and gains an on-demand "Show me live" option for a live look via `agent-browser`.

## v6.4.0 — Unattended tier: fewer clicks in `auto` mode

A new opt-in policy lever, `unattended-tier` (off by default), lets three narrow, low-stakes
decision points — floor-clearing ledger residue, queue-write record creation, and ops-item
acknowledgment — resolve without a live click, everywhere `auto`/`hybrid` mode runs (headless
`/claude-tweaks:dispatch` firings or local `/claude-tweaks:flow` runs alike). Every action is
still logged to `decisions.md` and rolled into one consolidated push notification; HARD-GATEs,
merge conflicts, and every `Fix anyway`/`Accept`/`Drop` ledger disposition stay fully
human-gated regardless of the lever's state. See `skills/_shared/unattended-tier.md`.

### Human acceptance sign-off (`/claude-tweaks:demo`) — branch-numbered v6.3.0

A new seventh work-record axis (`demo:pending` / `demo:approved` / `demo:changes-requested`)
closes the gap between tests passing, spec completion, and an actual human verifying a built
feature does what was asked. `/claude-tweaks:wrap-up` applies `demo:pending` and writes a
Verification Brief (what changed, why, how to verify) while it still has full build context;
the new `/claude-tweaks:demo` skill aggregates every pending record — across parallel threads,
regardless of merge timing — and captures your verdict.

## v6.1.0 — assess-agent-autonomy, and one digest transport (2026-07-15)

- A new `/claude-tweaks:assess-agent-autonomy` skill brings content-aware judgment to
  `/triage` and `/dispatch`, replacing `tier.js`'s `recommendGrants`/`recommendTier` and the
  legacy label adapters, which were retired in the same release (skill catalog 29 → 30).
- The per-skill digest formats were unified into one transport, and the auto-merge-gate and
  failure-revocation prose was reconciled across the canonical contracts, which had drifted
  apart between `_shared/` and the skills quoting them.
- `merge-sensitive-paths` documented, and `harness-health`'s triage description corrected.

## v6.0.0 — The unified work record

Every captured idea, health-skill finding, and human-filed issue is now the same thing: **one durable work record** (a GitHub issue, or its `local-files` twin — a plain markdown file), tracked through a single spine instead of the old two-file backlog design and per-artifact frontmatter:

```
BACKLOG ──/specify shapes──► READY ──human grants──► AUTHORIZED ──/dispatch claims──► BUILDING ──user merges──► CLOSED
```

with `parked` (on hold, wakes on a trigger) and not-planned (wontfix/duplicate/absorbed) exits at any stage. Two storage drivers back the same taxonomy — `work-backend: github-issues` (labels + native Issue Types) or `work-backend: local-files` (frontmatter on a tracked file) — set once by `/init`, read identically by every consumer skill. See "Work Records" in README.md and `skills/_shared/work-record.md` for the full contract.

Human-granted `auto:build`/`auto:merge` labels replace the retired `tier:approved`/`tier:fast-track`/`tier:needs-review` three-way split — `/claude-tweaks:triage` is now the interactive grant gate only. A new skill, **`/claude-tweaks:dispatch`**, is the queue consumer: it claims an authorized record's whole file-overlap group and hands it to `/flow` — the `triage dispatch` headless subcommand no longer exists.

`/claude-tweaks:specify` and `/claude-tweaks:build`/`/flow` now **materialize** a record reference (`#N`) into a build-time header + spec-shaped body file rather than requiring a pre-existing numbered spec file — the legacy `specs/{n}-*.md` path still works as an alias for projects that haven't migrated. `/claude-tweaks:tidy` and `/claude-tweaks:help` scan the live record queue directly; the former INBOX scan, Deferred-Work scan, and the separate spec index they used to read are retired.

See "Migrating from 5.x" in README.md if a project still carries pre-6.0 state (live `tier:*`/`status:*` labels, `specs/backlog/` files, or the old `backlog-backend` flag name).

## v5.29.0 — The unified work record, in progress (2026-07-13)

Ninety-one commits building the unified work record that GA'd as 6.0.0:
consolidating user-facing docs onto the single record, regenerating the
lifecycle diagram around the spine, six axes, grants and dispatch, and deleting
the compatibility module once it had no callers.

## v5.28.0 — Routine setup friction reduction, planned (2026-07-13)

The implementation plan for reducing routine setup friction in `/init` and
`/routine`.

## v5.27.2 — Routine setup friction reduced (2026-07-12)

`/routine`'s CREATE flow collapsed its review gate into one preview+confirm with
a `--defaults` skip path, resolved the environment silently, cut the cadence
picker to four options, and moved the picker behind an explicit Customize
choice — the front-door-confirm pattern that is now house style. `/init`
Step 13 batches routine setup into a single multiSelect picklist.

## v5.27.1 — Document the upstream worktree/resume limitation (2026-07-12)

Recorded that a session vanishing from `claude --resume` after entering a
worktree is an upstream limitation, not a plugin bug. The version also carries
the GitHub-issues consistency pass: a reopen branch in dedup, harness-health
tiering via a kind-adapter chain, the gh-availability Detection Ladder wired
into `/triage`, `/wrap-up` and the multi-spec console, and the 4x-duplicated
label bootstrap loop extracted into `_shared/label-bootstrap.md`.

## v5.27.0 — Native diagram generation replaces the Diagram Design companion

**`/claude-tweaks:visualize`** replaces the external `diagram-design` companion-plugin integration introduced in v4.7 with a fully native skill — no separate plugin install. It generates self-contained HTML+SVG diagrams (architecture, flowchart, sequence, state, ER, timeline, swimlane, quadrant, nested, tree, org chart, layers, venn, pyramid), themed from the project's own `DESIGN.md` tokens (or a neutral default skin when Impeccable isn't set up). An optional D2-backed enhanced rendering path handles diagrams-as-code source generation for types with a native D2 construct. The same three soft-hook call sites — `/journeys` Step 3.6, `/specify` Step 2.5d, `/review` Lens 3i-diagram — now suggest invoking it directly, gated by `diagram-suggestions: enabled` in CLAUDE.md (renamed from `diagram-integration:`), written by `/init` Step 11. Diagrams co-locate with what they illustrate (`docs/journeys/`, `docs/plans/`) rather than a single central folder; `docs/diagrams/` is the fallback for context-free, direct invocations.

## v5.26.0 — journey-health deep-tier cursor fix (2026-07-11)

Fixed deep-tier cursor advancement on the QA-satisfied path.

## v5.25.1 — watchman-core extraction (2026-07-11)

The cache, run-log, fingerprint and dedup primitives that code-health,
harness-health and journey-health had each implemented separately were extracted
into a shared `watchman-core` and all three refactored onto it. journey-health
also gained a severity field, a deletion force-select phase, and a QA-evidence
module for its deep tier.

## v5.25.0 — Fix a stale reviewer description in build-options.md (2026-07-11)

`subagent-driven-development`'s reviewer description had drifted.

## v5.24.0 — /claude-tweaks:triage and the status lifecycle (2026-07-11)

Sixty commits. The scheduled headless routine moved out of `/flow`, leaving
`/flow` a pure executor, and landed in a new `/claude-tweaks:triage` skill —
bare for interactive authorization, `dispatch` for headless. Adds the unified
`status:*` tier lifecycle, a fast-track auto-merge short-circuit in the Review
Console (with a main-checkout branch check before it merges), retry-ceiling
comment tracking, and pending-authorization/blocked/auto-merged counts on
`/help`'s dashboard. `journey-health` shipped here too — CLI, scope selection,
light and deep tiers, coverage scan and routine template — and harness-health
became report-only, dropping its auto-apply path.

## v5.23.0 — Impeccable design-plugin integration batch (2026-07-09)

Score trend, harness-health design artifacts, a `/tidy` extract recommendation,
and a CLI schema-drift fix. Also `/routine --variant` for multi-instance
routines, `/tidy --scope` for partial sweeps, and `/init` Step 13 discovering
template variants rather than only skills.

## v5.22.0 — Renumbered from 5.21.0 after a collision (2026-07-09)

A concurrent session claimed 5.21.0 first, so the harness-health v2
budget/memory work was renumbered onto 5.22.0 — one of the collisions that
`[IL-12]` came from.

## v5.21.0 — harness-health memory-kind (2026-07-09)

Version bump and doc sync for the memory-kind feature.

## v5.20.0 — harness-health v2 + GitHub-issues backlog backend, Phase 2 (2026-07-08)

harness-health v2: self-declared tiered budgets, unscoped-rule structural
detection, a self-referential count check, a narrative-density heuristic, and
local-only memory health via `--kind memory --memory-dir`. Alongside it,
`/claude-tweaks:capture` and `/claude-tweaks:tidy` became backend-aware, filing
and sweeping GitHub issues under `backlog-backend: github-issues`.

## v5.19.1 — /init Step 15 (backlog-backend flag) (2026-07-08)

Added the backend flag and set it on this repo, added
`bin/lib/issues/backlog.js`, reworked the label taxonomy, and fixed a
GitHub Enterprise false negative in three `github.com` string-match checks.

## v5.19.0 — Browser backend policy + isolation guardrail (2026-07-08)

Established `agent-browser` as the only backend that works both interactively
and in hosted Routines, with a narrow `claude-in-chrome` escape hatch in
`/browse` and a CLAUDE.md guardrail against calling it directly.

## v5.18.0 — shadcn/ui bootstrap + Phase 0 step renumbering

`/init` gains a new Optional Enhancement step: on a detected frontend project without `components.json`, it offers to bootstrap [shadcn/ui](https://ui.shadcn.com/) — CLI init, plus wiring shadcn's own first-party MCP server into `.mcp.json` and installing shadcn's official Skill (`skills add shadcn/ui`), both of which give Claude Code live project context so it stops guessing at component APIs. Writes a `shadcn-integration: enabled | cli-only | disabled` flag to CLAUDE.md's `## Design integration` section (currently write-only — no other skill reads it yet). See `/init` Step 12.

Also folded in: Phase 0's internal step numbering (previously `Step 0.1`–`Step 0.97`, an ad-hoc decimal scheme approaching its practical ceiling) is now two clean sequential groups — Core Bootstrap (Steps 1–8) and Optional Enhancements (Steps 9–14, order-agnostic and append-only). Every cross-reference in README and the plugin's skill files was updated to match.

## v5.17.1 — Close three gaps from another project's process-feedback audit (2026-07-08)

Three gaps surfaced by running the plugin's own feedback audit from a different
project.

## v5.17.0 — Impeccable re-baseline + automatic hook integration (2026-07-08)

Re-baselined the Impeccable docs and wired its hook integration to happen
automatically.

## v5.16.0 — AskUserQuestion adoption (2026-07-08)

Version bump for adopting `AskUserQuestion` at the plugin's interaction points —
the decision surface every skill now uses.

## v5.15.0 — code-health: risk-based triage + closing-keyword safety net

`/claude-tweaks:recon` is renamed to `/claude-tweaks:code-health` (bare rename, no migration shim — the fingerprint-marker convention this rename introduced has since been unified into the single `work-fingerprint` marker every filing skill writes; see `skills/_shared/work-record.md`'s Fingerprint marker section). Findings now carry a `likelihood` and `effort` alongside `severity`; a new deterministic helper (`bin/lib/code-health/risk.js`) computes a `risk` tier (`severity × likelihood`, product-bucketed) the same way `dedup.js#decide()` already computes decisions — never LLM-judged. GitHub labels move from `code-health:{severity}` to `code-health:risk-{tier}` + `code-health:effort-{tier}` (criterion labels are kept, now with real descriptions); filing and CI gates move from `--min-severity`/`--fail-on critical` to `--min-risk`/`--fail-on risk-high`. Downstream, `/build` reads the `code-health-effort:` frontmatter to pick its implementer's model tier. (The `/flow --from-code-health`/`--quick-wins` batch-selection flags described here at v5.15.0 were later removed — issue selection and dispatch now live in `/claude-tweaks:triage` (grants authorization) and `/claude-tweaks:dispatch` (claims and executes); `/flow` itself never selects records.) Separately, a new harness-wide PostToolUse hook (warn tier, not gated on a resolved pipeline run) flags any commit that references a bare `#N` issue number without an immediately-preceding GitHub closing keyword — catching ad hoc fix commits that would otherwise silently leave the issue open.

## v5.14.0 — Commit-time closing-keyword safety net (2026-07-07)

A warn-tier `post-tool-use` hook that fires when a commit lands without an issue
closing keyword, anchored to avoid a false negative on comma-separated
multi-issue commits. The version also adds the `--quick-wins` selector
(`risk:high` AND `effort:low`), stamps `code-health-effort` onto derived specs,
and reads it in `/build` to pick the implementer model tier.

## v5.13.0 — recon renamed to code-health (2026-07-07)

Completed the `/recon` -> `/claude-tweaks:code-health` rename, including 17
files the original pass's literal-token grep missed — the incident behind
`[IL-21]`. Also drops `severity:critical` in favour of a deterministic
severity x likelihood risk matrix, and normalizes `med` to `medium`.

## v5.12.0 — skill-health generalized into harness-health (2026-07-07)

`/claude-tweaks:skill-health` became `/claude-tweaks:harness-health`, widening
its scope from `.claude/skills/*.md` to rules and CLAUDE.md as well, with
`--target`/`--kind` flags and a unified target pool.

## v5.11.0 — Always-worktree enforcement (2026-07-06)

The `worktree.always` policy landed: a run-independent PreToolUse gate requiring
an isolated worktree before any edit. This repo has run under it since.

## v5.10.0 — Fix silent GitHub issue-closure gaps (2026-07-06)

Issues that should have closed on merge were silently staying open.

## v5.9.0 — code-health signal-quality and granularity hardening (2026-07-06)

Workspace-aware slicing, a severity filter that files only high and critical by
default, `relatedAnchors` rendered as an "Also affects" list, a hard fail when
`validate-findings` runs without `--slice`, and a bundling rule for recurring
root-cause findings.

## v5.8.0 — Severity-filter validation (2026-07-05)

`pull-issues --min-severity` is validated against known severities, so a typo
can no longer silently disable the filter and suppress critical findings.

## v5.7.0 — The dispatch phase, documented across consumers (2026-07-04)

Issue-claims Phases 2-4 wrapped up: `agent:go` removal wired through,
unattended-console semantics, decline handling, and a statusline fallback to the
actual cwd so the project segment is never dropped.

## v5.6.0 — The issue dispatcher (2026-07-04)

A `/flow` routine template with the `agent:go`/`agent:eligible` lifecycle, a
`--from-milestone` selector, a `--require-eligible` gate, and a `requireLabels`
AND-filter — labels as maintainer signatures for dispatch authorization.

## v5.5.0 — Generic issue ingestion, documented across consumers (2026-07-04)

Wires translation staging and the current-branch carrier end to end.

## v5.4.0 — Generic issue ingestion (2026-07-04)

`issuesToBriefs` with shape detection, three selectors (`--from-label`,
`--from-issues`, `--from-milestone`) with `--from-recon` as an alias, a
GitHub issue form template offered at `/init` so human-filed issues arrive
pipeline-ready, and the current-branch closing carrier.

## v5.3.0 — Close issues via merge keywords (2026-07-04)

Issue closure moved from explicit close commands to `Fixes` lines riding the
merge artifact, with a mapping table surfaced at the Review Console,
ownership-checked claim releases, and blocked-checkpoint comments as resumable
breadcrumbs on claimed issues.

## v5.2.0 — The issue-claims contract (2026-07-04)

An atomic `refs/claims` lock with a comment mirror, TTL staleness folding that
fails closed on unreadable claims, and a stale-claim sweep in `/tidy` Step 4.7.
`parseClaimMarker` was hardened so a derived kind wins over marker JSON rather
than trusting it.

## v5.1.1 — /claude-tweaks:routine (2026-07-04)

The routine skill arrived with CREATE, UPDATE and STATUS workflows, backed by
`routine-template-schema` — the canonical schema for plugin templates and
project records — with code-health as its first consumer. Also scopes E1
enforcement to the owning session, fixing a foreign-session false deny.

## v5.1.0 — Hook surface: pipeline continuity + working-directory enforcement

A dispatcher-based hook surface (`bin/hooks.js`, registered via `hooks/hooks.json`) adds two things with no skill-level opt-in required:

- **Pipeline-run continuity across sessions and compaction** — SessionStart/SessionEnd/PreCompact hooks track the active pipeline run and re-surface it after a session restart or context compaction.
- **Mechanical working-directory enforcement during worktree runs** — PreToolUse/PostToolUse/SubagentStop hooks deny commits that land in the wrong checkout (scoped since v5.1.1 to the session that owns the run — commits from other sessions are allowed with a warning), log commit breadcrumbs, and flag Subagent Contract status-line violations.

Near-inert outside pipeline runs: SessionStart's dependency check always runs regardless of a resolved run directory, and each matched git command pays a ~30ms no-op spawn to check for one. With no run directory, there is no state to write or enforce — except three deliberate, run-independent exceptions added since this hook surface first shipped: a PostToolUse check warns (non-blocking) whenever a commit references a bare issue number without a recognized GitHub closing keyword immediately before it, since that gap matters most for ad hoc fix commits made outside any pipeline run; the `worktree.always` PreToolUse policy gate blocks Edit/Write/NotebookEdit/commit outside an isolated worktree, since its job is to require one even before any pipeline run exists; and a PostToolUse check warns on any write to a `docs/superpowers/specs/*-design.md` brainstorming artifact, since a session that hasn't reached `/specify` yet has no pipeline run to gate on either. See CLAUDE.md Conventions → Hooks for the full contract.

## v5.0.0 — Code-health v2: LLM-as-judge + scheduled Routine

Code-health v2 replaces the v1 mechanical-lens spine with an LLM-as-judge model: the LLM evaluates the repo against a criteria catalog, calling deterministic tool checks as evidence. Area-type routing, content-hash skip, hotspot priority, fingerprinting, and dedup are handled by deterministic helpers. The v1 subagent dance and `plan-judgment` / `ingest-judgment` phases are removed. Code-health now runs as a scheduled Routine for continuous, hands-off coverage — no manual invocation needed.

## v4.20.0 — /recon: an LLM-as-code-judge scheduled Routine (2026-06-15)

The largest release of the 4.x line. `/recon` — later renamed
`/claude-tweaks:code-health` — arrived as a proactive repo-improvement finder
built on an LLM judge with deterministic scaffolding around it: an area-type
classifier, a universal and domain criteria catalog (resilience, observability,
security-logic, scalability, a11y, i18n, api-stability, migration-safety,
iac-security, privacy-pii, concurrency), fingerprinting and dedup, a
confidence-floor gate, and issue-payload rendering. Mid-version the whole spine
was rewritten from v1 to v2: plan-judgment, ingest-judgment and the mechanical
lens were removed in favour of SCOPE -> JUDGE -> validate-findings -> file, with
content-hash scope rotation and a `next-slice` CLI.

## v4.17.0 — Pocock-inspired discipline skills (2026-06-14)

Added systematic debugging, ADRs, `/claude-tweaks:deepen`, and a depth survey
in `/flow`. Also documented the two-repo release process in CLAUDE.md — the
`Versioning` section that this release note's own convention now extends.

## v4.15.0 — Research delegates to the built-in /deep-research

`/claude-tweaks:research` no longer ships a vendored Python engine. It now delegates to Claude Code's built-in `/deep-research` Dynamic Workflow when available, and falls back to a lean inline model-driven method otherwise.

- **Removed** the vendored `skills/research/scripts/` (10 Python modules), `schemas/`, `templates/`, the Python `tests/`, `requirements.txt`, `UPSTREAM.md`, and `LICENSE-UPSTREAM` — ~6,800 lines.
- **`skills/research/SKILL.md`** rewritten: availability pre-check → delegate to `/deep-research` → inline fallback → write `report.md` + `sources.json` under `.claude-tweaks/research/`. Adds an "Enabling the built-in path" setup note and a Component-Skill Contract.
- **`skills/research/reference/methodology.md`** rewritten as the lean inline fallback (decompose → parallel `WebSearch`/`WebFetch` → adversarial-verify subagents → synthesize) with the salvaged citation-discipline rules.
- **Regressions accepted:** HTML/PDF report generation, deterministic Python citation/DOI validation, continuation/resume state, and source-credibility scoring are dropped. Citation validation is now a model self-check; output is markdown + `sources.json`.
- The built-in path requires Claude Code ≥ 2.1.154 with Dynamic Workflows enabled (Pro: enable via `/config`). When unavailable, the inline fallback runs automatically.

## v4.14.0 — Remove the bash-output filter + savings meter

The v4.2 "token-saver" — a `PostToolUse[Bash]` hook that compacted noisy command output and a statusline `saved: ↓Nk` meter that reported the reclaimed tokens — has been removed. The observed savings never justified the surface area, and the harness already manages context.

- **Deleted** `bin/filter-bash-output.js` (the parser), `bin/lib/jsonl.js` and `bin/lib/paths.js` (telemetry plumbing used only by the filter and the savings meter), and `tests/filter-bash-output.test.js`.
- **`hooks/hooks.json`** drops the `PostToolUse[Bash]` block. Only the `SessionStart` dependency check remains.
- **Statusline** loses `renderSavings`/`formatK` and the `saved:` segment. Everything else (project, model, `ctx:`, effort, git, rate limits, active spec, open-ledger count) is unchanged.
- No migration needed. Stale `~/.claude-tweaks/logs/` files (raw bash logs + `filter.jsonl`) are now inert and can be deleted by hand.
- The **Subagent Contract** (clean-room input, Templates A/B/C, model-tier selection) is unaffected — it's dispatch discipline, not part of the filter.

## v4.13.1 — Fix a stale research SKILL.md test (2026-06-13)

`Next Actions` had moved from `###` to `##` and the test still asserted the old
level.

## v4.13.0 — Filter compaction + universal Working Approach

Two additions, both folded in together: smarter bash-output compaction, and a standard task-execution guardrail block in every generated CLAUDE.md.

- **Bash filter now groups, not just clips.** `compactExcerpt` gained three shape-aware modes ahead of the old head/tail clip: file listings (git status / ls / find) collapse into a **by-directory histogram**, lint findings (ruff / flake8 / pylint / clippy / eslint stylish) collapse into a **by-rule histogram**, and identical adjacent runs **dedupe** into `line  (×N)`. Grouping only triggers when a clear majority of lines match the expected shape (ratio gates: 0.6 for paths, 0.5 for rules, min 8 lines) — otherwise it falls back to dedupe + clip, so prose output is never mangled. A new `Test summary:` section surfaces aggregate test-runner result lines (cargo `test result:`, jest `Tests:`/`Test Suites:`, pytest `N passed … in`, mocha `N passing`) that dedupe/clip would otherwise bury under per-test noise. New unit coverage for `dedupeLines`, `testSummaryLines`, `groupByDirectory`, `groupByRule`, and the `summarize` integration paths.
- **`/init` emits a `## Working Approach` block.** Every generated CLAUDE.md now carries a standard, non-adaptive block of universal task-execution guardrails — think-before-coding, simplicity-first, surgical-changes, goal-driven, read-before-write, checkpoint-multi-step, fail-loud — so ad-hoc work outside the pipeline (where no skill gate fires) gets the same discipline the lifecycle skills enforce. It complements the maturity-adaptive Philosophy section rather than repeating it, and **deliberately omits a token-budget rule** (context management is the harness's job; `_shared/auto-mode-contract.md` forbids the model from inserting context-window stop prompts).

## v4.12.0 — wrap-up generates skill candidates (2026-06-04)

`/claude-tweaks:wrap-up` began proposing skill candidates rather than only
filtering ones already tagged.

## v4.11.0 — Ephemeral worktree dev server for visual review (2026-05-25)

In `auto` mode, visual review starts its own throwaway dev server in the
worktree instead of requiring one to be running.

## v4.10.0 — Worktree base ref fix; one worktree per multi-spec flow (2026-05-25)

Corrected which ref a worktree branches from, and made a multi-spec `/flow`
share a single worktree across its specs instead of one each.

## v4.9.0 — Spec-committed pre-flight gate (2026-05-24)

`/flow` gained a pre-flight gate requiring the spec to be committed, and
`/claude-tweaks:specify` became terminal at its commit.

## v4.8.0 — /flow defaults to auto with an FYI Manifesto (2026-05-24)

`/flow` defaulted to `auto`, showing the Pipeline Config Manifesto as
information rather than a prompt, with a confirm gate ahead of it.

## v4.7.1 — Statusline ledger fix

- **Statusline `ledger` segment now sums open rows across *all* `-ledger.md` files in the current checkout's `docs/plans`**, instead of reading only the most-recently-modified file. The old "newest file wins" logic both undercounted (open items in older ledgers were invisible) and relied on mtimes that are unreliable right after a worktree checkout. Worktree isolation is preserved — the scan is relative to the session's `cwd`, so side-by-side worktrees never see each other's uncommitted ledgers. Added `findOpenLedger` test coverage (previously none).

## v4.7.0 — Deep web research + Diagram Design companion

`/claude-tweaks:research` was built by vendoring
`199-biotechnologies/claude-deep-research-skill` at `f2f2c0f`, kept with its
`UPSTREAM.md` and upstream licence, with output paths repatched to
`.claude-tweaks/research/`.

**`/claude-tweaks:research`** adds citation-audited deep web research to the plugin. Four runtime modes trade depth for time:

- **quick** (~2-5 min, 5+ sources) — fast scan
- **standard** (~5-10 min, 10+ sources) — balanced default
- **deep** (~10-20 min, 15+ sources) — comprehensive synthesis with broader source pool
- **ultradeep** (~20-45 min) — multi-persona red-team with adversarial review

As of v4.15.0 this delegates to Claude Code's built-in `/deep-research` Dynamic Workflow when available, with a lean inline fallback otherwise. Reports land under `.claude-tweaks/research/`.

**`/claude-tweaks:visualize`** — native diagram generation, replacing the former `diagram-design` companion-plugin integration. Generates self-contained HTML+SVG diagrams (architecture, flowchart, sequence, state, ER, timeline, swimlane, quadrant, nested, tree, org chart, layers, venn, pyramid), themed from the project's own `DESIGN.md` tokens (or a neutral default skin when Impeccable isn't set up), with an optional D2-backed enhanced rendering path. Soft-hook nudges in `/journeys` Step 3.6, `/specify` Step 2.5d, and `/review` Lens 3i-diagram suggest invoking it — gated by `diagram-suggestions: enabled` in CLAUDE.md, written by `/init` Step 11. Diagrams co-locate with what they illustrate (`docs/journeys/`, `docs/plans/`) rather than a single central folder; `docs/diagrams/` is the fallback for context-free, direct invocations.

## v4.6.4 — Multi-spec ordering, conflict detection, keep-going (2026-05-16)

Multi-spec runs gained ordering, conflict detection between specs, and a
keep-going posture on failure.

## v4.6.3 — Consolidated multi-spec Review Console (2026-05-16)

One Review Console for a whole multi-spec run rather than one per spec.

## v4.6.2 — Manifesto UX: pipeline preview + inline options (2026-05-15)

The Pipeline Config Manifesto gained a preview of what would run, with options
inline.

## v4.6.1 — Lazy-load entry points + /init contract-drift check (2026-05-15)

Entry points became lazy-loaded, and `/init` gained a check for drift against
the pipeline contract.

## v4.6.0 — Bookend Architecture + Auto-Mode Contract

The pipeline now has at most **two user-facing stops in `auto` mode**, regardless of how many decisions it makes:

- **Pipeline Config Manifesto** at the start (`/flow` Step 3) — one structured table pre-fills every policy lever (scope-creep, overlap, design-intent, leftover-routing, auto-fix-threshold, review-severity-floor, tidy-aggressiveness) with recommended defaults. Hit "Approve all recommendations" or override specific items.
- **Wrap-Up Review Console** at the end (`/wrap-up` Step 8.6) — one consolidated batch surfacing every auto-decided item, every staged item, skill updates, and config changes. Hit "Approve all" or override specific items.
- **Mid-flow** — pure automation. Every decision is logged to `.claude-tweaks/pipelines/{run-id}/decisions.md` with status (AUTO / STAGED / KEPT-PROMPT), rationale, and reversibility. The Review Console reads this log.

New shared files:
- `skills/_shared/auto-mode-contract.md` — single source of truth for what `auto` silences AND what it does not (ledger resolve Phase 2, INBOX/DEFERRED writes, `/challenge` lenses, governance gates, HARD-GATEs). Defines reversibility/confidence/severity floors and decision precedence.
- `skills/_shared/auto-decision-log.md` — audit-trail spec. Every auto-resolution logs a one-liner. The user reviews the log at wrap-up rather than upfront.

Per-pipeline state lives in `.claude-tweaks/pipelines/{ISO-timestamp}-{spec-slug}/` (config.yml + decisions.md + staged/) — collision-safe for parallel agents in the same checkout.

Per-skill rewrites: `/review` Step 3g (severity-based routing), `/tidy` (aggressiveness-based routing), `/init` Phase 3 (confidence-gated), `/build` Common Step 1.5 (scope-creep policy), `/specify` Step 1 + 2.5b + 2.5c (overlap + shape + design-intent policies), `/stories` Step 1 + 6 (legacy + journey-link auto), `/test` Step 3 (auto-fix-threshold), `/visual-review` Step 1 + 2 (auto-skip + log), `/capture` (`--route` arg), `/reflect` Step 3 (auto-route safety findings + stage rest), `/wrap-up` Step 4 + 7.5 (policy lookup + stage).

**Strict rule:** skills MUST NOT invent new mid-flow stops in `auto`. Mid-flow stops are reserved for HARD-GATEs and the explicit "not silenced" list.

## v4.5.2 — Pipeline contract: 2-tier taxonomy, shape gate, auto-mode (2026-05-03)

The pipeline contract took its two-tier taxonomy, a shape gate, and auto-mode
handling.

## v4.5.1 — Fix Impeccable install instructions; namespace slash commands (2026-05-03)

Corrected the Impeccable install instructions and namespaced every slash-command
reference.

## v4.5.0 — Impeccable Integration

Phases 1 and 2 were published as their own builds — `4.5.0-phase1` and
`4.5.0-phase2` — before Phase 3 and GA landed under 4.5.0 itself. Those are the
only two versions this plugin has ever shipped that are not plain `X.Y.Z`, and
they cannot carry their own heading here: the changelog parser requires a strict
three-component version, so `bin/lib/changelog.js` treats a prerelease build as
covered by its base version's entry.

Three-phase rollout of the `/claude-tweaks:design` wrapper for the [Impeccable](https://github.com/pbakaus/impeccable) frontend-design plugin:

- **Phase 1** — wrapper skeleton + read-only integration. The `/claude-tweaks:design` skill exposes 6 mode signatures; `test` (CLI gate) and `review` (advisory critique + audit) are active. `/init` Step 0.9 walks the user through Impeccable plugin install, CLI install, and `/impeccable teach` setup. `/test` Step 1.5 is the deterministic CLI gate; `/review` Step 6.5 surfaces "Design Quality" findings advisorily.
- **Phase 2** — code-modifying integration. `/build` Common Step 1.7 lazy-loads Impeccable reference files into the implementer subagent's context (`pre-build` mode). `/specify` accepts polymorphic input (topic name → invokes `/superpowers:brainstorming`; design doc path → existing behavior), runs the Impeccable `shape` pre-step on frontend design docs, asks the design-intent question, and writes `surface:` + `design-intent:` frontmatter on every generated spec. `/flow` adds a `polish` phase between review and wrap-up that dispatches Impeccable's auto-fit + issue-driven commands; a re-verify gate (`/test skip-qa`, one-cycle cap) catches polish-broke-verification cases. New `no-polish` flag on `/flow` and `skip-qa` flag on `/test` are the user-facing controls.
- **Phase 3** — creative surfacing system. Intent-driven dispatch lights up in `polish` mode (reads `design-intent:` frontmatter and dispatches `bolder`, `quieter`, `distill`, `delight`+`animate`, `onboard` per the value). The `survey` mode goes active and produces ranked Creative Opportunities recommendations rendered as **three independent anchors** so creative commands cannot get buried:
  - **Anchor 1 — `polish` mode intent dispatch.** Auto-runs the matching creative command(s) when intent is declared (no decline tracking — explicit frontmatter is consent).
  - **Anchor 2 — `/visual-review` Creative Opportunities block.** Survey runs against captured screenshots; recommendations rendered after the findings table. Read-only.
  - **Anchor 3 — `/flow` pipeline summary Creative Opportunities block.** Survey runs against the full diff; recommendations rendered before Next Actions. Read-only. Decline tracking suppresses recommendations the user repeatedly ignored (2-decline threshold; reset via `/claude-tweaks:design reset-recommendations <spec>`).

The manual-only commands (`colorize`, `extract`, `overdrive`) are surfaced via `survey` recommendations only — they remain user-invoked to avoid creative drift. All v4.5 changes are gated by Phase 1's 3-layer detection — non-frontend specs and projects without Impeccable installed skip cleanly. The integration is opt-in via `/init` Step 0.9.

**Caches written by the wrapper** live alongside the open items ledger at `docs/plans/YYYY-MM-DD-{feature}-{audit|recommendations|declined}.json`. All three are cleaned up by `/wrap-up` Step 5 alongside the ledger.

## v4.4.0 — Per-item consent for INBOX/DEFERRED writes (2026-05-03)

Writing an item to INBOX or DEFERRED required explicit per-item user consent.
Carries the Impeccable integration design spec and its decomposition into three
phase documents.

## v4.3.2 — Statusline survives plugin upgrades (2026-05-03)

The statusline is invoked through a stable wrapper at `~/.claude-tweaks/bin/`,
so a plugin upgrade no longer breaks a configured `statusLine.command`.

## v4.3.1 — /init Step 0.8 writes a literal `${CLAUDE_PLUGIN_ROOT}` (2026-05-03)

Step 0.8 had been expanding the variable at write time, baking one machine's
path into the config; it now writes the literal and migrates old paths.

## v4.3.0 — Statusline schema fix + /version skill (2026-05-03)

Fixed the statusline schema and added `/claude-tweaks:version`.

## v4.2.0 — Token Saver

Three additions that reduce token consumption with no behavior change to skills:

- **Bash output filter** — a `PostToolUse[Bash]` hook compacts noisy test/build/CI output (>16KB) while preserving failure lines. Matches governor's logic: head + tail clipping, failure-marker regex, threshold-based decision. Filtered output ends with `[full output: ~/.claude-tweaks/logs/bash-{ts}.log]` — `Read` that path for unfiltered detail. No bypass command; the saved log is the escape hatch.
- **Statusline** — a self-sufficient 9-segment line: `model · ctx% · effort · git · session · weekly · saved · spec · ledger`. Auto-hides empty segments. Semantic ANSI 8-color (red/yellow/green) with `NO_COLOR` respect. Wired up by `/claude-tweaks:init` Step 0.8 — never overwrites an existing `statusLine.command`. Cross-platform (macOS, Windows, Linux best-effort).
- **Subagent output contract** — `skills/_shared/subagent-output-contract.md` defines Templates A/B/C for parallel-dispatched Task agents. Used today by `/browse`, `/help`, `/review` (review-lens dispatch + parallel-fix dispatch), and `/tidy`.

**New dependency:** Node 18+ (used by the bash filter hook and statusline). `/claude-tweaks:init` Step 0.8 detects missing Node and offers to install via the platform's package manager (brew / winget / scoop on macOS+Windows; manual sudo command printed for Linux). Git CLI is optional; the `git` statusline segment hides when absent.

To disable color: `export NO_COLOR=1`. To inspect raw bash output: `cat ~/.claude-tweaks/logs/bash-{ts}.log` (path appears in the filter footer).

## v4.1.0 — Quality-of-life follow-through on the v4.0 migration

Quality-of-life improvements that emerged from doing the v4.0 migration. Non-breaking; opt in by adding the relevant settings to your project's `CLAUDE.md`.

- **Project-level defaults** — new `Worktree`, `Subagent`, `Brainstorm`, `Pre-flight`, and `Plan audit` sections in CLAUDE.md let you set defaults that claude-tweaks reads before invoking sub-skills (worktree directory, subagent pattern for markdown projects, section-batching behavior, merge-check toggle, scope-keyword enforcement).
- **`/build` Plan Audit step** — verifies plan-referenced paths exist; when the plan declares `Scope keywords:`, greps the repo and lists files outside the plan that match. Catches "remove X" plans that miss a file.
- **Pre-flight merge check** — `/build worktree` and `/flow` fetch `origin/main` before creating a worktree and warn on divergence. Surfaces "main shipped while you were working in a worktree" early instead of at branch finish.
- **Scope-aware `/flow` routing** — when a design doc / plan touches 10+ files, ships a major version bump, or runs 300+ lines, `/flow` surfaces a warning suggesting `/specify` decomposition first. Bypassed in `auto` mode.
- **`/flow auto` keyword** — symmetrical with `/build auto`. Silences the merge-check and scope-check prompts (each auto-acknowledged in the ledger), making `/flow … auto` a single-decision invocation.
- **Adaptive section batching** — when a multi-section approval flow gets 2 consecutive yeses, remaining sections are batched into one approval. Configurable via `Brainstorm / section-confirmation` (`adaptive` | `per-section` | `batch`).

### Breaking changes — branch-numbered v4.0

`main`'s tip went 3.23.0 straight to 4.1.0: the agent-browser migration and the
follow-up fixes merged together, so no install ever reported 4.0.0.

Two changes affect users upgrading from v3:

1. **Browser tooling switched to agent-browser.** Install: `npm install -g agent-browser`. Uninstall is optional but recommended: `npm uninstall -g @playwright/cli`. Chrome MCP support is removed entirely.
2. **`/stories` schema bumped to v2.** Existing v1 story files (with CSS selectors) are detected on first run and you'll be prompted to regenerate — `/stories <url>` reuses your existing story names, descriptions, and journey assignments while replacing CSS selectors with semantic locators (role / text / testid). No silent breakage.

Run `/claude-tweaks:init` against your existing project to refresh the configuration after upgrading.

## v3.23.0 — /build defaults to worktree mode (2026-05-01)

Worktree isolation became the default for `/claude-tweaks:build` rather than an
opt-in argument.

## v3.22.0 — Worktree cleanup hard-stop and visual-review skip bias (2026-03-09)

Fixed a hard-stop in worktree cleanup and a bias that let visual review skip
itself. Carries the design spec and implementation plan for the agent-browser
migration that became v4.0, and a `.gitignore` for `.worktrees` and `.DS_Store`.

## v3.21.0 — Superpowers transition friction, flow worktree default, init scope (2026-03-07)

Reduced friction in the handoffs to Superpowers skills, defaulted `/flow` to
worktree mode, and added scope selection to `/init`.

## v3.20.1 — Automatic worktree cleanup in wrap-up (2026-03-07)

`/claude-tweaks:wrap-up` began cleaning up its worktree without being asked.

## v3.20.0 — visual-review becomes a standalone component skill (2026-03-07)

Extracted `/claude-tweaks:visual-review` out of its callers, following the
same split v3.19.0 applied to reflect, simplify and journeys.

## v3.19.0 — reflect, simplify and journeys become standalone component skills (2026-03-07)

Three behaviors that had been inlined in larger skills became separately
invocable skills, callable both directly and as pipeline steps.

## v3.18.0 — Cross-reference drift, contradictions, missing error paths (2026-03-06)

A consistency pass across the skill set: fixed drifted cross-references,
resolved contradictions between skills, and added error paths that were
documented nowhere.

## v3.16.0 — Visual review optimization + reconnaissance pre-step (2026-03-04)

Added a reconnaissance pre-step to visual review and optimized the rest of it.
The bulk of the version is a README rewrite that cycled through ASCII and
Mermaid diagram layouts before settling, plus a switch to full
plugin-prefixed skill names throughout the README and reference card.

## v3.14.0 — Version bump and manifest fix (2026-03-01)

A version bump and a manifest correction, with no other content.

## v3.13.0 — Ledger skill, dev-URL persistence, flow resume (2026-03-01)

Added `/claude-tweaks:ledger`, persisted the dev URL between runs, and made
`/flow` resumable. Also a general interaction-efficiency pass.

## v3.12.0 — Journeys integrated into stories (2026-02-28)

Story generation became journey-aware: coverage tracking against documented
journeys, and detection of stories orphaned from any journey.

## v3.11.0 — Auth profiles for QA stories (2026-02-27)

QA stories gained credential discovery and named auth profiles, replacing
guesswork about how to log a persona in.

## v3.10.0 — Contextual Next Actions + Actions Performed table (2026-02-27)

Every skill gained a context-derived `Next Actions` block and an
`Actions Performed` table — the interaction conventions that still govern the
plugin.

## v3.9.0 — Skill updates redesigned across the lifecycle (2026-02-26)

Reworked how skill files get updated at each lifecycle stage.

## v3.8.0 — /test splits from /review; QA pipeline overhaul (2026-02-26)

Separated the mechanical "does it work" gate (`/claude-tweaks:test`) from the
judgment gate (`/claude-tweaks:review`), overhauled the QA pipeline, and fed QA
results into visual review inside `/flow`.

## v3.5.0 — QA story execution automated (2026-02-25)

Dev-URL detection, auto-trigger in `/flow`, and auto-validation in `/review`,
so stories ran without being invoked by hand.

## v3.4.0 — Drop the /superpowers: prefix from skill references (2026-02-25)

Skill references lost the `/superpowers:` prefix, and `/flow`'s worktree
default was corrected. Also standardized the worktree directory on
`.claude/worktrees/`.

## v3.3.0 — Windows compatibility (2026-02-25)

Fixed Windows incompatibilities across skills, hooks and agents.

## v3.2.0 — Tidy action vocabulary, verification step, help handoff gate (2026-02-25)

`/claude-tweaks:tidy` gained its action vocabulary and a verification step, and
`/help` gained a handoff gate.

## v3.1.1 — Build option prompts (2026-02-25)

Version bump for the build-option prompting added in 3.1.0.

## v3.1.0 — All Superpowers skills integrated via a 2x2 build matrix (2026-02-24)

`/claude-tweaks:build` routed to the full Superpowers skill set through a 2x2
matrix, prompted for build options when they weren't passed as arguments, and
renumbered its steps 1-7.

## v3.0.1 — Fix duplicate hooks error on install (2026-02-24)

Installing hit a duplicate-hooks error; the redundant manifest field causing it
was removed.

## v3.0.0 — browser-pilot merges into claude-tweaks (2026-02-24)

Absorbed the separate browser-pilot plugin. Also enforced one batch decision
table per message across all skills, fixed the agents manifest field to take an
array of paths, and dropped the redundant `hooks` field now that
`hooks/hooks.json` loads by convention.

## v2.9.0 — Correct Superpowers command names; /capture promote options split (2026-02-22)

Fixed wrong Superpowers command names and split `/capture`'s promote options.

## v2.8.0 — Parallel execution directives + multi-spec flow (2026-02-22)

Added the parallel-execution directives that skills still use to signal
concurrent work, and multi-spec support in `/flow`. Journey capture widened
from end users to all personas.

## v2.7.0 — Cross-spec intelligence (2026-02-22)

Pattern detection, journey regression checks and dependency awareness across
specs. Routing was biased toward fixing now — close small gaps early rather
than deferring them — with the hierarchy stated as fix now -> defer -> INBOX.

## v2.6.0 — Workflow friction reduction (2026-02-22)

Batched decisions, removed navigation menus, and fixed cross-references — the
first pass at the interaction conventions that became house style. Added design
mode to `/flow` (brainstorming straight to pipeline, skipping `/specify`) and
gave the plugin repo its own CLAUDE.md.

## v2.5.0 — Journey discovery mode for brownfield projects (2026-02-22)

Journeys could be discovered from an existing codebase rather than only written
for new work.

## v2.4.0 — Explicit routing gates (2026-02-21)

Every skill got explicit routing gates so nothing could be silently dropped —
the ancestor of the current "every surfaced item must be explicitly resolved"
rule.

## v2.3.0 — browser-review skill, user journeys, browser setup (2026-02-21)

Added the browser-review skill, user journey documentation, and browser setup.

## v2.2.0 — Build modes, help and flow skills (2026-02-21)

Added build modes (autonomous by default, plus guided and branched), the
`/help` and `/flow` skills, and lazy-loaded codebase onboarding. Also an audit
follow-up removing dead references and resolving contradictions.

## v2.0.0 — The workflow system replaces the hello skill (2026-02-21)

The placeholder skill gave way to the full workflow system: design mode in
`/build` (build straight from a design doc, skipping `/specify`), numbered
options for choices and skill transitions, and the `claude-tweaks:` prefix on
every skill name and cross-reference.

## v1.0.0 — Initial scaffold (2026-02-20)

The first commit: plugin scaffold.
