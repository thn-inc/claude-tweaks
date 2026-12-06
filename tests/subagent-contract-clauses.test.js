const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readText } = require('./helpers/read-skill');
const { lineStartingWith } = require('./helpers/conformance-asserts');

// Two records landed in one change, in the same two files and largely the same
// paragraphs: #124 supplied the *why* (the Subagent Contract is dispatch-correctness
// discipline, not the "token-saving infrastructure" it was once labelled) and #153
// the *who* (third-party agents are exempt, on a structural condition).
//
// They are mutually load-bearing, which is why the check guards both rather than
// either alone. The exemption argues *from* the correctness framing — "the contract
// buys dispatch correctness for agents we author, so a delegation adapts at the
// boundary instead" — and reads as arbitrary the moment the surrounding prose calls
// the contract a cost optimization again. In the other direction, the correctness
// framing loses its one worked example if the exemption goes.
//
// #153's acceptance criterion 8 asks for a durable artifact rather than a one-time
// instruction, on the grounds that "read #124 before editing" protects only the
// person who reads it. This is that artifact: an unrelated future edit that drops
// either clause fails the suite instead of silently leaving the file arguing against
// itself.

const ROOT = path.join(__dirname, '..');

const FILES = {
  'skills/_shared/subagent-output-contract.md': readText(
    path.join(ROOT, 'plugin', 'skills', '_shared', 'subagent-output-contract.md'),
  ),
  'CLAUDE.md': readText(path.join(ROOT, 'CLAUDE.md')),
};

// The fan-out section ("How to integrate at a dispatch site") and its "single assistant
// message" sentence moved to subagent-dispatch-core.md at #2019 — read separately since the
// clause-presence loop above (dispatch correctness / third-party exemption) still targets the
// parent contract file, which keeps those two clauses.
const DISPATCH_CORE = readText(
  path.join(ROOT, 'plugin', 'skills', '_shared', 'subagent-dispatch-core.md'),
);

// The exemption's own text, isolated from the rest of the file, so the
// structural-signal assertions below prove the condition sits *inside* the
// exemption rather than somewhere unrelated that happens to mention `agents/`.
// The _shared file carries a dedicated section; CLAUDE.md carries one paragraph.
function sectionRegion(text, heading) {
  const start = text.indexOf(heading);
  if (start === -1) return '';
  const next = text.indexOf('\n## ', start + 1);
  return text.slice(start, next === -1 ? text.length : next);
}

function exemptionRegion(text) {
  const section = sectionRegion(text, '## Exemption: third-party agents');
  if (section) return section;
  const para = text.search(/\*\*Third-party agents are exempt\*\*/);
  if (para === -1) return '';
  const end = text.indexOf('\n\n', para);
  return text.slice(para, end === -1 ? text.length : end);
}

// Both clauses must be readable from EITHER entry point: a reader arriving at
// CLAUDE.md and a reader arriving at the _shared file have to land on the same rule
// ([IL-17] — correcting one occurrence is never enough, the fact recurs reworded).
for (const [name, text] of Object.entries(FILES)) {
  test(`${name}: the contract's rationale is stated as dispatch correctness (#124)`, () => {
    assert.match(
      text,
      /dispatch correctness/i,
      `${name} must name "dispatch correctness" as what the Subagent Contract buys. That is ` +
        "#124's reframing — the contract's load-bearing value is correctness (status protocol, " +
        'working-directory discipline, output templates), not unmeasured token savings. Do not ' +
        "delete the framing: #153's third-party exemption argues directly from it.",
    );
  });

  test(`${name}: third-party agents are exempt, on a structural condition (#153)`, () => {
    assert.match(
      text,
      /third-party agents[^.]{0,80}exempt|exemption:\s*third-party agents/i,
      `${name} must state that third-party agents are exempt from this contract. Without it, ` +
        'the next reader concludes the impeccable-finish-reviewer dispatch ' +
        '(skills/design-wrapper/modes/review.md Step 3.7) is non-compliant and "fixes" it.',
    );

    // AC1: the condition is where the agent's definition lives — never a judgment
    // call about whose output is convenient to parse.
    const region = exemptionRegion(text);
    assert.ok(region.length > 0, `${name} must carry a locatable third-party exemption passage`);
    // Both spellings of the same directory are accepted: the payload cites it
    // payload-relative (`agents/`), CLAUDE.md repo-root-relative since the #418
    // cutover moved the payload under `plugin/` (`plugin/agents/`).
    assert.match(
      region,
      /`(?:plugin\/)?agents\/`/,
      `${name}'s exemption must name its structural condition inside the exemption itself: the ` +
        "agent's definition lives outside the `agents/` directory this plugin owns. " +
        '"Any agent whose output is inconvenient" must not be a readable interpretation.',
    );
    // Emphasis stripped first: both files bold parts of this sentence ("is **never**
    // exempt"), and a pattern that spans the markers matches the rendering rather
    // than the claim.
    assert.match(
      region.replace(/\*/g, ''),
      /never exempt/i,
      `${name}'s exemption must say a claude-tweaks-authored agent is NEVER exempt. A carve-out ` +
        'that only says who is released, and not who is not, is the judgment-shaped reading ' +
        'AC1 rules out.',
    );
  });
}

test('the exemption releases the agent but not the caller (#153 AC2)', () => {
  const region = exemptionRegion(FILES['skills/_shared/subagent-output-contract.md']);

  // Exempting the agent from the protocol does not exempt the dispatcher from
  // handling its outcomes — the status line is gone, so the caller carries what it
  // would have routed.
  const obligations = [
    [/normaliz/i, 'normalizing the foreign output at the boundary'],
    [/availability/i, 'checking availability at the agent level, not the plugin level'],
    [/returned nothing|empty|unparseable/i, 'handling an agent that fails or returns nothing'],
  ];
  for (const [pattern, what] of obligations) {
    assert.match(
      region,
      pattern,
      `The exemption must still bind the caller to ${what}. Exempting the agent from the ` +
        'protocol does not exempt the caller from its outcomes.',
    );
  }
});

test('the rationale section itself leads with correctness, not cost (#124)', () => {
  const contract = FILES['skills/_shared/subagent-output-contract.md'];
  const start = contract.indexOf('## Why this exists');
  assert.notStrictEqual(start, -1, 'the contract must keep a "Why this exists" section');
  const why = contract.slice(start, contract.indexOf('\n## ', start + 1));

  assert.match(
    why,
    /dispatch correctness/i,
    'The rationale section — not merely some later paragraph — must be the one that names ' +
      'dispatch correctness. #124\'s root cause was a cost label sitting where the reason ' +
      'should be, which made a removal\'s scope ambiguous.',
  );
  assert.doesNotMatch(
    why,
    /60-80%|token-saving infrastructure/i,
    'The unmeasured "cuts output by 60-80%" claim and the "token-saving infrastructure" label ' +
      'are exactly what #124 removed. Cost may appear as an acknowledged side effect; it must ' +
      'not return as the justification.',
  );
});

test('the exempt dispatch names itself in both the contract and the call site (#153)', () => {
  // A carve-out with no named instance drifts into a general licence. The contract
  // names the one dispatch it covers; the call site names the carve-out it relies on.
  assert.match(
    FILES['skills/_shared/subagent-output-contract.md'],
    /impeccable-finish-reviewer/,
    'The exemption must name its one current exempt dispatch, so the carve-out stays a ' +
      'specific delegation rather than a general licence.',
  );

  const reviewMode = readText(
    path.join(ROOT, 'plugin', 'skills', 'design-wrapper', 'modes', 'review.md'),
  );
  assert.match(
    reviewMode,
    /Exemption: third-party agents/,
    'review.md Step 3.7 must cite the exemption section by name, so a reader who arrives at ' +
      'the dispatch and wonders why it carries no status line lands on the carve-out in one hop.',
  );
});

// #649: the fan-out prose said "parallel" but never stated the mechanism (emit every
// Agent/Task call of a fan-out as tool_use blocks in one assistant message) — an
// evaluated /specify run serialized 18 persona dispatches into 18 separate messages,
// 7s apart, because nothing in the plugin's text said otherwise. These tests pin the
// one canonical sentence (never duplicated) and every named fan-out site's citation of
// it (never a restatement of the mechanism).

test('the fan-out section states the single-assistant-message rule exactly once (#649 AC1)', () => {
  const matches = DISPATCH_CORE.match(/single assistant message/g) || [];
  assert.strictEqual(
    matches.length,
    1,
    'skills/_shared/subagent-dispatch-core.md must contain the exact phrase ' +
      '"single assistant message" exactly once — the canonical fan-out sentence (#649). A ' +
      'second occurrence means the sentence was duplicated instead of cited; zero means it ' +
      'was dropped or reworded away from the pinned phrase.',
  );

  const section = sectionRegion(DISPATCH_CORE, '## How to integrate at a dispatch site');
  assert.notStrictEqual(
    section,
    '',
    'subagent-dispatch-core.md must keep its "How to integrate at a dispatch site" section — ' +
      'the fan-out sentence lives there (moved from subagent-output-contract.md at #2019)',
  );
  assert.match(
    section,
    /single assistant message/,
    'the "single assistant message" sentence must live inside the fan-out section itself, not ' +
      'somewhere unrelated that happens to mention it',
  );
});

const FAN_OUT_SITES = {
  '/browse': 'skills/browse/SKILL.md',
  '/dispatch': 'skills/dispatch/task-prompt.md',
  '/help': 'skills/help/status-scan.md',
  '/init': 'skills/init/SKILL.md',
  '/review': 'skills/review/step3-lens-dispatch.md',
  '/specify': 'skills/specify/red-team.md',
  '/test': 'skills/test/qa-prompts.md',
  '/tidy': 'skills/tidy/scan-execution.md',
  '/visual-review': 'skills/visual-review/page-mode.md',
};

function readSite(relPath) {
  return readText(path.join(ROOT, 'plugin', relPath));
}

for (const [skillName, relPath] of Object.entries(FAN_OUT_SITES)) {
  test(`${skillName} cites the fan-out single-assistant-message rule (#649)`, () => {
    assert.match(
      readSite(relPath),
      /single-assistant-message rule/,
      `${relPath} must cite the fan-out rule by name ("single-assistant-message rule") rather ` +
        "than leaving the fan-out mechanism unstated. Cite _shared/subagent-dispatch-core.md's " +
        'fan-out section — do not restate the mechanism text itself (#649).',
    );
  });
}

// red-team is the one site whose batching unit is not "the whole fan-out": personas
// batch per sub-issue, so the citation alone underdetermines the dispatch.
test('red-team.md states its own per-sub-issue batching unit (#649)', () => {
  const redTeam = readSite(FAN_OUT_SITES['/specify']);
  assert.match(
    redTeam,
    /one message per sub-issue/,
    "red-team.md must state its own dispatch batching unit: one message per sub-issue's " +
      "persona set (#649's Deliverables)",
  );
  assert.match(
    redTeam,
    /fast-lane[^.]*joins the next/i,
    "red-team.md must state that a fast-lane sub-issue's single Skeptical Reviewer call joins " +
      'the next sub-issue\'s message rather than spending a whole message on one agent',
  );
});

test('subagent-output-contract.md states the Scratch rule inside Input Discipline (#2022)', () => {
  const contract = FILES['skills/_shared/subagent-output-contract.md'];
  const section = sectionRegion(contract, '## Input Discipline');
  assert.notStrictEqual(section, '', 'contract must keep its Input Discipline section');
  assert.match(
    section,
    /\*\*Scratch rule\.\*\*/,
    'Input Discipline must state the Scratch rule as a bold-led paragraph, matching the ' +
      'section\'s existing "**A file allowlist...**" / "**Inherited project context...**" style',
  );
  assert.match(
    section,
    /never under the repository tree/,
    'the Scratch rule must say an agent-created verification file never goes under the ' +
      'repository tree',
  );
  assert.match(
    section,
    /deletes what it created/,
    'the Scratch rule must require the agent to delete what it created before its status word',
  );
});

// #3519: the scratch-write recipe is a shell-shape-safe sequence — one plain command per
// Bash call, no heredoc, no && chain — because the harness Bash guard refuses both by shape.
// Four prose sites carry it; each must state the canonical fragment verbatim and none may
// keep the pre-#3519 "mkdir -p + a redirect/heredoc" wording.
const SHELL_SAFE_RECIPE = 'via Bash, one plain command per call — `mkdir -p` as its own call, the file written by one plain `printf` redirect or `node -e` call, `rm` as its own call; never a heredoc or an `&&` chain, a convention that avoids every shape the worktree guard refuses';

function assertShellSafeScratchRecipe(text, label, expectedCount) {
  assert.strictEqual(
    text.split(SHELL_SAFE_RECIPE).length - 1,
    expectedCount,
    `${label} must state the shell-shape-safe scratch recipe verbatim ${expectedCount} time(s) (#3519)`,
  );
  assert.doesNotMatch(
    text,
    /redirect\/heredoc/,
    `${label} must not keep the pre-#3519 "redirect/heredoc" wording (#3519)`,
  );
  assert.doesNotMatch(
    text,
    /`mkdir -p` \+ a/,
    `${label} must not keep the pre-#3519 "mkdir -p + a" wording (#3519)`,
  );
}

test('scratch-write recipe is shell-shape-safe at every site (#3519)', () => {
  const reviewDir = path.join(ROOT, 'plugin', 'skills', 'review');
  assertShellSafeScratchRecipe(
    FILES['skills/_shared/subagent-output-contract.md'],
    'subagent-output-contract.md',
    1,
  );
  assertShellSafeScratchRecipe(
    readText(path.join(reviewDir, 'step3-lens-dispatch.md')),
    'review/step3-lens-dispatch.md',
    1,
  );
  assertShellSafeScratchRecipe(
    readText(path.join(reviewDir, 'step3-debate-and-refutation.md')),
    'review/step3-debate-and-refutation.md',
    2,
  );
});

// #3675: the one-plain-command-per-Bash-call rule is named once in the dispatch contract
// (subagent-dispatch-core.md's Working Directory Discipline), so every dispatch site inherits
// it, and the lens dispatch's Scratch path cites it together with scratch-worktree.md §7.
const PLAIN_COMMAND_RULE = '**One plain command per Bash call.**';
const PLAIN_COMMAND_CITATION = "`_shared/subagent-dispatch-core.md`'s **One plain command per Bash call** rule";
const SHELL_SHAPES_CITATION = '`_shared/scratch-worktree.md` §7';

function scratchPathParagraph(text) {
  const start = text.indexOf('**Scratch path (per dispatch).**');
  assert.notStrictEqual(start, -1, 'step3-lens-dispatch.md must keep its Scratch path paragraph');
  const end = text.indexOf('\n>\n', start);
  return end === -1 ? text.slice(start) : text.slice(start, end);
}

function assertScratchPathCitesRule(paragraph) {
  assert.ok(
    paragraph.includes(PLAIN_COMMAND_CITATION),
    'the lens Scratch path must cite the dispatch contract\'s one-plain-command rule (#3675)',
  );
  assert.ok(
    paragraph.includes(SHELL_SHAPES_CITATION),
    'the lens Scratch path must cite _shared/scratch-worktree.md §7 for the refused shapes (#3675)',
  );
}

test('dispatch contract names the one-plain-command rule exactly once, in Working Directory Discipline (#3675)', () => {
  assert.strictEqual(
    DISPATCH_CORE.split(PLAIN_COMMAND_RULE).length - 1,
    1,
    'subagent-dispatch-core.md must name the one-plain-command rule exactly once (#3675)',
  );
  const wdd = DISPATCH_CORE.slice(
    DISPATCH_CORE.indexOf('## Working Directory Discipline'),
    DISPATCH_CORE.indexOf('## Foreground Execution Discipline'),
  );
  assert.ok(wdd.includes(PLAIN_COMMAND_RULE), 'the rule must sit in the Working Directory Discipline section (#3675)');
  assert.ok(wdd.includes(SHELL_SHAPES_CITATION), 'the rule must cite _shared/scratch-worktree.md §7 (#3675)');
});

test('lens dispatch Scratch path cites the one-plain-command rule and scratch-worktree §7 (#3675)', () => {
  const lens = readText(path.join(ROOT, 'plugin', 'skills', 'review', 'step3-lens-dispatch.md'));
  assertScratchPathCitesRule(scratchPathParagraph(lens));
});

// #3876: the lens Scratch path also forbids a `;` sequence and a shell variable carried
// between calls — #3809's lens agents were refused on `S=… && mkdir -p "$S" && cat > "$S/probe.js"`.
test('lens dispatch Scratch path forbids a ; sequence and a carried shell variable (#3876)', () => {
  const paragraph = scratchPathParagraph(
    readText(path.join(ROOT, 'plugin', 'skills', 'review', 'step3-lens-dispatch.md')),
  );
  assert.ok(paragraph.includes('nor a `;` sequence'), 'the lens Scratch path must forbid a ; sequence (#3876)');
  assert.ok(
    paragraph.includes('no shell variable carried between calls'),
    'the lens Scratch path must forbid carrying a shell variable between calls (#3876)',
  );
  assert.ok(
    paragraph.includes('literal absolute path'),
    'the lens Scratch path must require a literal absolute path in every call (#3876)',
  );
});

// #3876: the refutation and gap-sweep SCRATCH lines are the other two agent prompts that
// state the recipe, so they carry the same ban rather than drifting from the lens paragraph.
test('refutation and gap-sweep SCRATCH lines forbid a ; sequence and a carried shell variable (#3876)', () => {
  const debate = readText(path.join(ROOT, 'plugin', 'skills', 'review', 'step3-debate-and-refutation.md'));
  const clause = 'nor a `;` sequence, and no shell variable carried between calls: spell the scratch path out as a literal absolute path in every call';
  // One slice per template, each by its own start and end anchors, so a copy that lands in
  // the wrong template cannot satisfy the other's assertion.
  const regions = [
    ['refutation', 'You are trying to FALSIFY this finding', '[Use: Capable — refutation agent'],
    ['gap-sweep', 'You are a fresh-eyes reviewer', '[Use: Frontier — gap-sweep agent'],
  ];
  for (const [label, startAnchor, endAnchor] of regions) {
    const start = debate.indexOf(startAnchor);
    const end = debate.indexOf(endAnchor, start);
    assert.ok(start !== -1 && end !== -1, `the ${label} template anchors must resolve in step3-debate-and-refutation.md (#3876)`);
    assert.strictEqual(
      debate.slice(start, end).split(clause).length - 1,
      1,
      `the ${label} SCRATCH line must carry the ; / carried-variable ban exactly once (#3876)`,
    );
  }
});

// #3822: scratch-worktree.md §7's table is the source of truth for what the guard refuses. A
// dispatch prompt must not claim a shape §7 marks `passes` is refused. The passing shapes are
// read from the table's Verdict column; each keyword below stands for one table row, and the
// test fails if its row is gone or no longer `passes` (so the keyword list follows the table).
const SECTION7_SHAPE_KEYWORDS = [
  ['`;`-separated sequence', /`;` (chain|sequence)s?/],
  ['`for` / `while` loop', /\bloops?\b/],
  ['assign-then-use', /(variable assigned and then used|assign-then-use)/],
  ['Standalone heredoc', /heredocs?/],
  ['2-command `&&` chain', /`&&` (chain|sequence)s?/],
];

function section7PassingShapes() {
  const doc = readText(path.join(ROOT, 'plugin', 'skills', '_shared', 'scratch-worktree.md'));
  const s7 = doc.slice(doc.indexOf('## 7. Shell constraint'));
  return s7
    .split('\n')
    .filter((l) => l.startsWith('|'))
    .map((l) => l.replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim()))
    .filter((cells) => cells.length === 6 && cells[2] === 'passes')
    .map((cells) => cells[0]);
}

// Sentences of `text` that claim a shape is refused: the shape pattern and a refusal word together.
function refusedShapeClaims(text) {
  const passing = section7PassingShapes();
  const claims = [];
  for (const [rowKey, pattern] of SECTION7_SHAPE_KEYWORDS) {
    if (!passing.some((s) => s.includes(rowKey))) continue;
    for (const sentence of text.split(/(?<=[.;])\s+/)) {
      if (pattern.test(sentence) && /refused by shape|guard refuses by shape|are refused|is refused|harness refuses/.test(sentence)) {
        claims.push(`${rowKey}: ${sentence.slice(0, 120)}`);
      }
    }
  }
  return claims;
}

test('§7 table still marks the shapes the dispatch prompts must not call refused as passes (#3822)', () => {
  const passing = section7PassingShapes();
  for (const [rowKey] of SECTION7_SHAPE_KEYWORDS) {
    assert.ok(passing.some((s) => s.includes(rowKey)), `§7 has no passes row for ${rowKey}; update SECTION7_SHAPE_KEYWORDS`);
  }
});

test('no dispatch prompt lists a §7-passing shape as refused (#3822)', () => {
  const skills = path.join(ROOT, 'plugin', 'skills');
  const files = [
    ['_shared', 'subagent-dispatch-core.md'],
    ['_shared', 'subagent-output-contract.md'],
    ['dispatch', 'task-prompt.md'],
    ['flow', 'context-handoff.md'],
    ['review', 'step3-lens-dispatch.md'],
    ['review', 'step3-debate-and-refutation.md'],
    ['review', 'step3-tiebreak.md'],
  ];
  for (const parts of files) {
    const claims = refusedShapeClaims(readText(path.join(skills, ...parts)));
    assert.deepStrictEqual(claims, [], `${parts.join('/')} calls a §7-passing shape refused`);
  }
});

test('go-red control: a pre-#3822 refused-shape claim is caught (#3822)', () => {
  const OLD = '`&&`/`;` chains, a variable assigned and then used in the same call, loops, and heredocs are refused by shape, not just discouraged.';
  assert.ok(refusedShapeClaims(OLD).length > 0);
});

test('dispatch rule says a dispatched agent may be guard-isolated, not that every one is (#3822)', () => {
  const start = DISPATCH_CORE.indexOf(PLAIN_COMMAND_RULE);
  const rule = DISPATCH_CORE.slice(start, DISPATCH_CORE.indexOf('\n', start));
  assert.doesNotMatch(rule, /as every dispatch under `worktree-always` does/);
  assert.match(rule, /\*\*may\*\* be guard-isolated/);
  assert.ok(rule.includes(SHELL_SHAPES_CITATION));
});

test('go-red control: the pre-#3675 Scratch path fails the citation assertion (#3675)', () => {
  // Frozen tail of the pre-#3675 paragraph: shell-safe recipe present, no contract citation.
  const OLD =
    `**Scratch path (per dispatch).** ... instruct the agent inline to create and delete that file ${SHELL_SAFE_RECIPE} — and never \`Write\`/\`Edit\`**, which the harness's worktree-pinning guard refuses outright for a path outside the agent's worktree (\`_shared/subagent-output-contract.md\`'s Scratch rule, #2245/#2595).`;
  assert.throws(() => assertScratchPathCitesRule(scratchPathParagraph(OLD)), /one-plain-command rule/);
  assert.throws(
    () => assertScratchPathCitesRule(scratchPathParagraph(`${OLD} ${PLAIN_COMMAND_CITATION}`)),
    /scratch-worktree\.md §7/,
  );
});

test('go-red control: the pre-#3519 recipe wording fails the shell-safe assertion (#3519)', () => {
  const OLD =
    'create and delete the file via Bash (`mkdir -p` + a shell redirect/heredoc, then `rm`), never the `Write`/`Edit` tools.';
  assert.throws(() => assertShellSafeScratchRecipe(OLD, 'frozen pre-#3519 excerpt', 1));
  // The old-wording guards must also go red on their own: the canonical fragment present once
  // (count assertion satisfied) plus a leftover pre-#3519 phrase leaves only doesNotMatch to fail.
  assert.throws(
    () => assertShellSafeScratchRecipe(`${SHELL_SAFE_RECIPE} (redirect/heredoc)`, 'redirect/heredoc leftover', 1),
    /redirect\/heredoc/,
  );
  assert.throws(
    () => assertShellSafeScratchRecipe(`${SHELL_SAFE_RECIPE} (\`mkdir -p\` + a redirect)`, 'mkdir -p + a leftover', 1),
    /mkdir -p/,
  );
});

// #5599: a /review lens fan-out may run through the plugin workflow
// plugin/workflows/review-lens-fanout.js. The contract states, rule by rule, how each
// Subagent Contract rule is kept on that path, and CLAUDE.md names the dispatch site.
const WORKFLOW_SECTION_HEADING = '## Workflow-dispatched agents';
const WORKFLOW_ROW_LABELS = [
  'Input discipline',
  'Status line',
  'Output template',
  'Model profile',
  'Working-directory, read-only, foreground and shell rules',
  'Re-prompt on violation',
  'Failed, empty or unparseable',
];

const GATE_RULE_CLAUSE = "does not see a workflow agent's prompt";

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function assertWorkflowSection(text) {
  const section = sectionRegion(text, WORKFLOW_SECTION_HEADING);
  assert.ok(section.length > 0, `the contract must carry a "${WORKFLOW_SECTION_HEADING}" section (#5599)`);
  for (const label of WORKFLOW_ROW_LABELS) {
    assert.match(
      section,
      new RegExp(`^\\| ${escapeRegExp(label)} \\|`, 'm'),
      `the workflow section must keep a table row for the rule "${label}" (#5599)`,
    );
  }
  assert.ok(
    section.includes('plugin/workflows/review-lens-fanout.js'),
    'the workflow section must name plugin/workflows/review-lens-fanout.js (#5599)',
  );
  assert.ok(
    section.includes('computed task'),
    'the workflow section must state the harness frame (`computed task`) a workflow agent receives (#5599)',
  );
  const repromptRow = lineStartingWith(section, '| Re-prompt on violation |');
  assert.ok(
    repromptRow.includes('`SubagentStop` hook'),
    'the Re-prompt on violation row must name the plugin\'s `SubagentStop` hook as what re-prompts a workflow agent (#5599)',
  );
  assert.ok(
    section.includes(GATE_RULE_CLAUSE),
    'the workflow section must say a gate rule written for Agent and Task calls does not see a workflow agent\'s prompt (#5599)',
  );
}

test('the contract states how each rule is kept under a workflow (#5599)', () => {
  assertWorkflowSection(FILES['skills/_shared/subagent-output-contract.md']);
});

test('the workflow section check fails when a row is removed', () => {
  const live = FILES['skills/_shared/subagent-output-contract.md'];
  for (const label of WORKFLOW_ROW_LABELS) {
    const rowStart = `| ${label} |`;
    const mutated = live
      .split('\n')
      .filter((line) => !line.startsWith(rowStart))
      .join('\n');
    assert.ok(mutated !== live, `the "${label}" row must exist in the live file before it can be removed`);
    assert.throws(
      () => assertWorkflowSection(mutated),
      { message: new RegExp(`the rule "${escapeRegExp(label)}"`) },
      `removing the "${label}" row must fail the workflow section check on that row's own assertion`,
    );
  }
});

test('the workflow section check fails when the re-prompt row drops the SubagentStop hook', () => {
  const live = FILES['skills/_shared/subagent-output-contract.md'];
  const mutated = live
    .split('\n')
    .map((line) => (line.startsWith('| Re-prompt on violation |') ? line.replace('`SubagentStop` hook', 'hook') : line))
    .join('\n');
  assert.ok(mutated !== live, 'the Re-prompt on violation row must name the `SubagentStop` hook before it can be removed');
  assert.throws(
    () => assertWorkflowSection(mutated),
    { message: /`SubagentStop` hook as what re-prompts/ },
    'dropping SubagentStop from the re-prompt row must fail on the re-prompt row assertion',
  );
});

test('the workflow section check fails when the gate-rule sentence is removed', () => {
  const live = FILES['skills/_shared/subagent-output-contract.md'];
  const section = sectionRegion(live, WORKFLOW_SECTION_HEADING);
  const paragraphs = section.split('\n\n');
  const gate = paragraphs.filter((p) => p.includes(GATE_RULE_CLAUSE));
  assert.strictEqual(gate.length, 1, 'exactly one paragraph of the workflow section must carry the gate-rule sentence');
  const mutated = live.replace(section, paragraphs.filter((p) => !p.includes(GATE_RULE_CLAUSE)).join('\n\n'));
  assert.ok(mutated !== live, 'removing the gate-rule paragraph must change the text');
  assert.throws(
    () => assertWorkflowSection(mutated),
    { message: /does not see a workflow agent's prompt/ },
    'removing the gate-rule sentence must fail on the gate-rule assertion',
  );
});

test('CLAUDE.md names the workflow lens dispatch site (#5599)', () => {
  const paragraph = lineStartingWith(FILES['CLAUDE.md'], 'Skills that dispatch parallel Task agents');
  assert.ok(paragraph.length > 0, 'CLAUDE.md must keep its Subagent Contract dispatch-site paragraph');
  assert.ok(
    paragraph.includes('review-lens-fanout'),
    "CLAUDE.md's dispatch-site paragraph must name /review's opt-in review-lens-fanout workflow path (#5599)",
  );
});
