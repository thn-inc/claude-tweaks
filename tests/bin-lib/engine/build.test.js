'use strict';
// The engine's Build step (#6384, Task 7): the three inputs, the limits before the worker, the card the worker leaves
// and the checks after it. A fake `launchWorker` stands in for the launcher except where a case says it runs the real one
// over a fake spawn (the seam worker.test.js uses).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const cp = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const build = require(path.join(LIB, 'engine', 'build'));
const { loadProcess, workerSteps, BRIEFS_DIR, parseProjectCard, NEEDS_WORDS } = require(path.join(LIB, 'engine', 'shapes'));
const { workerSettings } = require(path.join(LIB, 'engine', 'sandbox'));
const { readCheckpoint, writeCheckpoint } = require(path.join(LIB, 'engine', 'checkpoint'));
const { run } = require(path.join(LIB, 'engine-exec', 'exec'));

const POSIX = { skip: process.platform === 'win32' && 'the launcher\'s sandbox path rules are POSIX' };
const PROC = loadProcess();
const STEP = workerSteps(PROC).get('build.implement');
const EXAMPLE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'plugin', 'engine', 'examples', 'checkpoint.json'), 'utf8'));
const BRIEF = readText(path.join(BRIEFS_DIR, 'implement.md'));
const REPO_CARD = parseProjectCard(readText(path.join(__dirname, '..', '..', '..', '.claude-tweaks', 'project-card.yml')));
const CARD_FILE = 'HANDOFF-CARD.txt';
const SKILL_DOC = 'docs/workers/skill-text.md';
const HOOKS_DOC = 'docs/workers/hooks.md';
const PROJECT = {
  tests: { affected: 'npm test' },
  conventions: [{ paths: 'plugin/skills/**', read: SKILL_DOC }, { paths: 'plugin/bin/lib/hooks/**', read: HOOKS_DOC }],
  screens: ['ui/**'],
};

// ---- fixtures ----

const roots = [];
test.after(() => roots.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function world() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-build-')));
  roots.push(root);
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const itemDir = path.join(root, 'engine', 'items', 'widgets-7');
  const workDir = path.join(itemDir, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  const sh = (...args) => {
    const r = run('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=trunk', '-c', 'commit.gpgsign=false', ...args], { cwd: workDir, env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
    assert.strictEqual(r.code, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  sh('init');
  for (const f of ['a.txt', 'ui/screen.txt', 'plugin/skills/x.md', 'plugin/bin/lib/hooks/h.js']) {
    fs.mkdirSync(path.dirname(path.join(workDir, f)), { recursive: true });
    fs.writeFileSync(path.join(workDir, f), `${f}\n`);
  }
  sh('add', '-A');
  sh('commit', '-m', 'seed');
  const calls = [];
  const exec = (file, args, o) => { calls.push(args.find((a) => !a.startsWith('-') && !a.includes('=')) || ''); return run(file, args, o); };
  const github = { gitEnv: () => ({ PATH: process.env.PATH, HOME: home }), scrub: (s) => String(s), host: 'github.test' };
  const launches = [];
  const w = {
    root, home, itemDir, workDir, sh, calls, exec, github, launches, base: sh('rev-parse', 'HEAD'),
    ctx: (extra = {}) => ({
      proc: PROC, projectCard: PROJECT, itemDir, workDir, settingsDir: path.join(root, 'settings'), number: 7, title: 'Add a thing',
      account: 'primary', model: 'sonnet', exec, github, base: w.base, ...extra,
    }),
    // the checkpoint on disk, as the loop leaves it before a launch: startCard null (the visit began with no card)
    seed: (patch = {}) => writeCheckpoint(itemDir, { ...(readCheckpoint(itemDir) || { ...EXAMPLE, item: 'acme/widgets#7', startCard: null }), ...patch }),
    // what the loop does with a new startTree: the card then in the item folder becomes the card the try starts from
    takeStart: () => w.seed({ startCard: fs.existsSync(path.join(itemDir, 'handoff-card.txt')) ? fs.readFileSync(path.join(itemDir, 'handoff-card.txt'), 'utf8') : null }),
  };
  w.seed();
  return w;
}

const LABELS = ['CARD 1', 'Item: #7 Add a thing', 'Did: d', 'Changed: a.txt', 'Decided: x', 'For the next step: n'];
const cardText = (status = 'done', open = 'nothing', eol = '\n') => `${[...LABELS, `Open: ${open}`, `STATUS: ${status}`].join(eol)}${eol}`;
// A done card whose text, with \r\n read as \n, is exactly `size` characters long.
function cardOfSize(size, eol = '\n') {
  const base = cardText('done', '', '\n').length;
  return cardText('done', 'x'.repeat(size - base), eol);
}

const readLine = (id, file) => ({ type: 'assistant', parent_tool_use_id: null, message: { id, model: 'm-a', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'tool_use', id: `t${id}`, name: 'Read', input: { file_path: file } }] } });
const bashLine = (id, command) => ({ type: 'assistant', parent_tool_use_id: null, message: { id, model: 'm-a', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'tool_use', id: `t${id}`, name: 'Bash', input: { command } }] } });
const RESULT = { type: 'result', subtype: 'success', is_error: false };
const jsonl = (objs) => objs.map((o) => `${JSON.stringify(o)}\n`).join('');
const streamFile = (w, objs, name = 'stream.out.jsonl', tail = '') => { const f = path.join(w.itemDir, name); fs.writeFileSync(f, jsonl(objs) + tail); return f; };

// A launcher that leaves what a worker would: a card in the working copy and an output file.
function fakeLauncher(w, { card, result = { outcome: 'ended', reason: null }, stream = [RESULT], onLaunch } = {}) {
  return async (opts) => {
    w.launches.push(opts);
    if (onLaunch) onLaunch(opts);
    if (card !== undefined && card !== null) fs.writeFileSync(path.join(opts.workingCopy, CARD_FILE), card);
    const outputFile = path.join(opts.outDir, `${opts.name}.out.jsonl`);
    fs.mkdirSync(opts.outDir, { recursive: true });
    fs.writeFileSync(outputFile, jsonl(stream));
    return { ...result, detail: null, block: { turns: 1, byModel: {}, rewritten: 0 }, tallyFile: path.join(opts.outDir, `${opts.name}.tally.jsonl`), outputFile };
  };
}

const startsOf = (w) => readCheckpoint(w.itemDir).starts;
const runWith = (w, launcher, extra = {}, args = {}) => build.runBuild({ ctx: w.ctx({ launchWorker: launcher, ...extra }), try: 1, material: { issue: 'the body' }, ...args });

// ---- limits ----

test('AC5.1: a card over 4000 characters is refused; 4000 passes; \\r\\n counts as \\n', async () => {
  const w = world();
  const over = await runWith(w, fakeLauncher(w, { card: cardOfSize(4001) }));
  assert.strictEqual(over.card.status, 'too-long');
  assert.strictEqual(over.card.text, null);
  const at = await runWith(w, fakeLauncher(w, { card: cardOfSize(4000) }));
  assert.strictEqual(at.card.status, 'done');
  const crlf = await runWith(w, fakeLauncher(w, { card: cardOfSize(4000, '\r\n') }));
  assert.ok(Buffer.byteLength(cardOfSize(4000, '\r\n')) > 4000);
  assert.strictEqual(crlf.card.status, 'done');
  const crlfOver = await runWith(w, fakeLauncher(w, { card: cardOfSize(4001, '\r\n') }));
  assert.strictEqual(crlfOver.card.status, 'too-long');
});

test('limits: an issue body over material.issue is refused before the worker starts, naming kind, size and limit', async () => {
  const w = world();
  const limit = STEP.material.issue;
  const refused = await runWith(w, fakeLauncher(w, { card: cardText() }), {}, { material: { issue: 'x'.repeat(limit + 1) } });
  assert.deepStrictEqual(refused.refused, ['issue']);
  assert.deepStrictEqual(refused.over, [{ kind: 'issue', size: limit + 1, limit }]);
  assert.strictEqual(w.launches.length, 0);
  assert.deepStrictEqual(build.checkLimits({ issue: 'x'.repeat(limit) }, STEP.material), { ok: true, over: [] });
  assert.strictEqual(startsOf(w), undefined, 'a refusal writes no start');
});

test('limits: a failing output is handed as its last characters with a first line saying so; an earlier try the same; a convention set is never cut', () => {
  const lim = STEP.material;
  const tail = 'z'.repeat(lim['failing-output']);
  const failing = `${'a'.repeat(25000 - lim['failing-output'])}${tail}`;
  assert.strictEqual(failing.length, 25000);
  assert.deepStrictEqual(build.checkLimits({ 'failing-output': failing, 'earlier-try': 'e'.repeat(lim['earlier-try'] + 500) }, lim), { ok: true, over: [] });
  const { text, sizes } = build.buildInput({ proc: PROC, brief: BRIEF, card: 'title', material: { 'failing-output': failing, 'earlier-try': `1${'e'.repeat(lim['earlier-try'] + 499)}` }, projectCard: PROJECT });
  const section = text.slice(text.indexOf('### failing-output\n') + '### failing-output\n'.length);
  const [first, ...rest] = section.split('\n');
  assert.match(first, /cut/);
  assert.match(first, new RegExp(String(25000 - lim['failing-output'])));
  assert.ok(rest.join('\n').startsWith(tail), 'the last characters follow the first line');
  assert.ok(!text.includes('a'.repeat(50)), 'nothing of the cut part is handed');
  assert.strictEqual(sizes.material['failing-output'], lim['failing-output']);
  assert.strictEqual(sizes.material['earlier-try'], lim['earlier-try']);
  assert.ok(!/1e/.test(text), 'the earlier try is cut to its last characters');
  // a convention set over its limit is named, not cut
  const docs = [{ read: SKILL_DOC, text: 'd'.repeat(lim.convention) }, { read: HOOKS_DOC, text: 'e' }];
  assert.deepStrictEqual(build.checkLimits({ convention: docs }, lim), { ok: false, over: [{ kind: 'convention', size: lim.convention + 1, limit: lim.convention }] });
  assert.deepStrictEqual(build.checkLimits({ finding: 'f'.repeat(lim.finding + 1), note: 'n'.repeat(lim.note + 1) }, lim).over.map((o) => o.kind), ['finding', 'note']);
  assert.throws(() => build.buildInput({ proc: PROC, brief: BRIEF, card: 'c', material: { convention: docs }, projectCard: PROJECT }), /convention.*limit/);
});

test('a failing-output over its limit keeps its failure blocks first', () => {
  const lim = STEP.material['failing-output'];
  const block = 'not ok 1 - first thing breaks\n  ---\n  location: \'tests/a.test.js:3:1\'\n  error: \'boom\'\n  ...';
  const failing = `${block}\n${'ok 2 - fine\n'.repeat(2100)}`;
  assert.ok(failing.length > lim + 4000);
  const { text, sizes } = build.buildInput({ proc: PROC, brief: BRIEF, card: 'c', material: { 'failing-output': failing }, projectCard: PROJECT });
  const section = text.slice(text.indexOf('### failing-output\n') + '### failing-output\n'.length);
  assert.ok(section.includes(block), 'the not ok block is kept');
  assert.ok(section.indexOf(block) < section.indexOf('ok 2 - fine'), 'the failure leads');
  const own = require('../../../plugin/bin/lib/engine/worker-material').materialSections({ limits: { 'failing-output': lim }, material: { 'failing-output': failing } });
  const header = '### failing-output\n';
  assert.ok(own.sections[0].length - header.length <= lim, `cut text within ${lim}`);
  assert.ok(sizes.material['failing-output'] <= lim);
});

test('a re-cut composed failing-output keeps its more-count', () => {
  const blocks = ['a', 'b', 'c'].map((n) => `not ok 1 - ${n} fails\n  ---\n  location: 'tests/${n}.test.js:1:1'\n  error: '${'x'.repeat(300)}'\n  ...`);
  const composed = `${blocks.join('\n')}\n[7 more failed, in: tests/c.test.js]\n[the last 100 characters of the output]\n${'ok 9 - fine\n'.repeat(60)}`;
  const limit = 500;
  const section = require('../../../plugin/bin/lib/engine/worker-material').materialSections({ limits: { 'failing-output': limit }, material: { 'failing-output': composed } }).sections[0];
  const more = section.match(/\[(\d+) more failed, in: ([^\]]*)\]/);
  assert.ok(more, `a more line in: ${section}`);
  // The three composed blocks and the 7 already counted: each is either kept or counted in the more line, once.
  const kept = Number(/\[failing tests: (\d+) failure block\(s\)/.exec(section)[1]);
  assert.strictEqual(kept + Number(more[1]), 10);
  assert.ok(more[2].includes('tests/c.test.js'));
});

test('a failing-output over its limit is cut to its tail when the failure lead throws', () => {
  const root = '../../../plugin/bin/lib/engine/';
  const stubbed = require('../../helpers/load-with-stub').loadWithStub(require.resolve(root + 'worker-material'), {
    [require.resolve(root + 'failing-output')]: { leadWithFailures: () => { throw new Error('collector broke'); } },
  });
  const limit = 500;
  const text = `not ok 1 - first thing breaks\n  ---\n  error: 'boom'\n  ...\n${'ok 2 - fine\n'.repeat(200)}`;
  const section = stubbed.materialSections({ limits: { 'failing-output': limit }, material: { 'failing-output': text } }).sections[0];
  assert.ok(section.includes(`[failing-output: the first ${text.length - limit} characters are cut; the last ${limit} follow]\n${text.slice(-limit)}`));
});

// ---- the input ----

test('buildInput orders brief (with the convention map), card, material; the first visit\'s card slot holds the issue title', () => {
  const { text, sizes } = build.buildInput({ proc: PROC, brief: BRIEF, card: 'Add a thing', material: { issue: 'ISSUE-BODY', note: 'NOTE-TEXT' }, projectCard: PROJECT });
  const at = (s) => text.indexOf(s);
  assert.ok(at('You build one GitHub issue') === 0);
  assert.ok(at(`- plugin/skills/**: read ${SKILL_DOC}`) > 0);
  assert.ok(at('Add a thing') > at(`read ${HOOKS_DOC}`));
  assert.ok(at('ISSUE-BODY') > at('Add a thing'));
  assert.ok(at('NOTE-TEXT') > at('ISSUE-BODY'));
  assert.deepStrictEqual(Object.keys(sizes.material), ['issue', 'note']);
  assert.strictEqual(sizes.card, 'Add a thing'.length);
  const withCard = build.buildInput({ proc: PROC, brief: BRIEF, card: cardText('partial'), material: {}, projectCard: PROJECT }).text;
  assert.ok(withCard.includes('STATUS: partial'));
});

test('{turns}, {test} and {card} are read from the process data and the project card, never typed in the brief', () => {
  assert.ok(!/\b60\b|4,?000|npm test/.test(BRIEF), 'the brief types none of the three numbers or the command');
  for (const token of ['{turns}', '{test}', '{card}']) assert.ok(BRIEF.includes(token), token);
  const { text } = build.buildInput({ proc: PROC, brief: BRIEF, card: 't', material: {}, projectCard: PROJECT });
  assert.ok(text.includes(`You have ${STEP.turns} turns.`));
  assert.ok(text.includes('The test command is: npm test'));
  assert.ok(text.includes(`At most ${PROC.handoffCard} characters`));
  assert.ok(!/\{(turns|test|card)\}/.test(text));
  const other = build.buildInput({ proc: { ...PROC, handoffCard: 1234, stations: { ...PROC.stations, build: [{ ...STEP, turns: 17 }, ...PROC.stations.build.slice(1)] } }, brief: BRIEF, card: 't', material: {}, projectCard: { ...PROJECT, tests: { affected: 'make check' } } }).text;
  assert.ok(other.includes('You have 17 turns.') && other.includes('The test command is: make check') && other.includes('At most 1234 characters'));
});

test('an unknown {token} left in the brief is an error; braces in the material and in the substituted values are not', () => {
  assert.throws(() => build.buildInput({ proc: PROC, brief: `${BRIEF}\nRead {file}`, card: 't', material: {}, projectCard: PROJECT }), /\{file\}/);
  const ok = build.buildInput({ proc: PROC, brief: BRIEF, card: 'c {x}', material: { issue: 'body with {braces} and {turns}' }, projectCard: { ...PROJECT, tests: { affected: 'echo {y}' }, conventions: [{ paths: 'src/{a,b}/**', read: 'd.md' }] } });
  assert.ok(ok.text.includes('{braces}') && ok.text.includes('echo {y}') && ok.text.includes('src/{a,b}/**'));
});

test('the convention map has one whole line per convention of the card: no cap, no cut, control characters collapsed', () => {
  const many = Array.from({ length: 25 }, (_, i) => ({ paths: `p${i}/**`, read: `docs/d${i}.md` }));
  const { text } = build.buildInput({ proc: PROC, brief: BRIEF, card: 't', material: {}, projectCard: { ...PROJECT, conventions: many } });
  assert.strictEqual(text.split('\n').filter((l) => /^- p\d+\/\*\*: read /.test(l)).length, 25);
  assert.match(text, /Conventions \(read the document before you edit under its paths\):/);
  const long = `docs/${'d'.repeat(300)}.md`;
  const wide = build.buildInput({ proc: PROC, brief: BRIEF, card: 't', material: {}, projectCard: { ...PROJECT, conventions: [{ paths: 'a/**', read: long }, { paths: 'b\u001b[31m/**\nx', read: 'e.md' }] } }).text;
  assert.ok(wide.includes(`- a/**: read ${long}\n`), 'a long path is not cut');
  const longGlob = `${'g'.repeat(300)}/**`;
  assert.ok(build.buildInput({ proc: PROC, brief: BRIEF, card: 't', material: {}, projectCard: { ...PROJECT, conventions: [{ paths: longGlob, read: 'e.md' }] } }).text.includes(`- ${longGlob}: read e.md\n`), 'a long glob is not cut');
  assert.ok(wide.includes('- b [31m/** x: read e.md'), 'control characters and line breaks become spaces');
  const none = build.buildInput({ proc: PROC, brief: BRIEF, card: 't', material: {}, projectCard: { ...PROJECT, conventions: [] } }).text;
  assert.ok(!/Conventions \(/.test(none));
});

test('every tool the brief names is one of the step\'s tools', () => {
  const named = new Set(BRIEF.match(/\b(?:Read|Write|Edit|Bash|Grep|Glob|WebFetch|WebSearch|Agent|NotebookEdit)\b/g) || []);
  assert.ok(named.size > 0);
  for (const tool of named) assert.ok(STEP.tools.includes(tool), `the brief names ${tool}, which the step does not have`);
});

test('an unknown token of any spelling in the brief is an error', () => {
  for (const bad of ['{max_turns}', '{ x }', '{1}', '{}', '{constructor}', '{toString}', '{__proto__}']) {
    assert.throws(() => build.buildInput({ proc: PROC, brief: `${BRIEF}\n${bad}`, card: 't', material: {}, projectCard: PROJECT }), /unknown/, bad);
  }
});

test('build.js holds no invisible or non-ASCII character in its source', () => {
  const src = readText(path.join(LIB, 'engine', 'build.js'));
  assert.deepStrictEqual([...src].filter((c) => c.charCodeAt(0) > 126).map((c) => c.charCodeAt(0).toString(16)), []);
});

test('the brief says the three statements and what #6383\'s trial workers needed', () => {
  assert.ok(BRIEF.includes('You have {turns} turns.'));
  assert.ok(BRIEF.includes('Search a large file and read only the part you need.'));
  assert.ok(BRIEF.includes('failing output, earlier try'), 'the opening line lists every material kind');
  assert.ok(BRIEF.includes('After your first edit, write the card to HANDOFF-CARD.txt'));
  assert.ok(BRIEF.includes('Change files with Edit or Write, never with a shell redirect.'));
  assert.ok(BRIEF.includes('- The test command is: {test}'));
  assert.ok(!BRIEF.includes('until the work is finished'));
  assert.ok(BRIEF.includes('Read a convention document with the Read tool, never a shell command.'));
  assert.ok(BRIEF.includes('CARD 1\nItem:') && BRIEF.includes('STATUS: done|partial|gap'));
  assert.ok(BRIEF.includes('Reading: your suggested reading'));
  assert.ok(!BRIEF.includes('the whole suite included'));
});

const RULES = [
  'Bash runs only the test command and git status, git diff, git log, git show and git ls-files, each alone in its call: no pipe, ;, &&, redirect, cd or other program. A refused command is refused in any shape: do not retry it in another.',
  `Run the test command in this form, with the test files you changed, or that cover your change, added at the end: ${REPO_CARD.tests.affected} <test file> <test file>`,
  // Removal condition (#7005, IL-85): the sentence "Some tests fail inside your sandbox with or without your change" goes when no
  // repository the engine works in leaves a suite out of its card's tests.affected (tests/sandbox-refused-suites.txt, #6489;
  // tests/loopback-suites.txt, #6453; #6945). Removing it means rescoring the brief and editing this entry.
  'The whole suite is not yours to prove. Some tests fail inside your sandbox with or without your change; the Test step runs the command as the card gives it and is the judge. Show each done-when line by its own tests. A failure in a file the item does not touch goes in Open: and is no reason for partial.',
  'If that run shows the runner ignored or refused them, do not run the test command again: the Test step will, and your criteria rest on it.',
  'Do not run the test command without test files added: after you finish, the Test step runs it as given.',
  'STATUS: done when the item\'s own criteria are shown with the commands you may run, or rest on the Test step. STATUS: partial, with what is left in Open:, only for work left undone.',
];
test('AC1.1: the rendered brief for this repository\'s card holds every Deliverable 1 rule, with {test} filled in', () => {
  const { text } = build.buildInput({ proc: PROC, brief: BRIEF, card: 't', material: {}, projectCard: REPO_CARD });
  for (const rule of RULES) assert.ok(text.includes(rule), rule);
  assert.ok(text.includes(`- The test command is: ${REPO_CARD.tests.affected}\n`));
  assert.ok(!REPO_CARD.tests.affected.includes('#'), 'the card comment is not part of the command');
  assert.ok(!/\{test\}/.test(text));
});
test('AC1.1, AC2.1, AC3.1: the rendered brief opens with the limits block, before Rules, with the moved Rules wording gone from Rules', () => {
  const { text } = build.buildInput({ proc: PROC, brief: BRIEF, card: 't', material: {}, projectCard: REPO_CARD });
  const lines = text.split('\n');
  const head = lines.indexOf('Limits of this working copy');
  const rules = lines.indexOf('Rules');
  assert.ok(head > 0 && head < rules, 'the heading line comes before the Rules line');
  assert.ok(lines[head + 1].startsWith('- Bash runs only the test command'));
  assert.ok(lines[head + 2].startsWith('- Run the test command in this form,'));
  assert.ok(lines[head + 3].startsWith('- The whole suite is not yours to prove.'));
  // AC1.1: once, and before every other rule line of the brief (the convention map after the brief is not a rule)
  assert.strictEqual(text.split('Bash runs only the test command').length - 1, 1);
  const mapAt = lines.findIndex((l) => l.startsWith('Conventions ('));
  const own = (mapAt === -1 ? lines : lines.slice(0, mapAt)).filter((l) => l.startsWith('- '));
  assert.ok(own[0].startsWith('- Bash runs only the test command'), 'the Bash line is the first rule line');
  // AC2.1
  assert.strictEqual(text.split('Open: and is no reason for partial').length - 1, 1);
  assert.ok(text.includes(`${REPO_CARD.tests.affected} <test file> <test file>`));
  // AC3.1
  const afterRules = lines.slice(rules + 1).join('\n');
  assert.ok(!afterRules.includes('To check your change, run the test command'));
  assert.ok(!afterRules.includes('An acceptance criterion that asks for the whole suite'));
});

// The brief's Bash line and workerSettings' Bash rules are twins: full equality, both ways.
// The line's list (between "Bash runs only " and ", each alone in its call") is closed: every item is
// "the test command", "git <verb>", or another program, which lands in `other` and fails the pin unless
// an allow rule names the same program. The brief has one phrase for both test-command rules.
function bashShapeOfBrief(brief) {
  const line = brief.split('\n').find((l) => l.startsWith('- Bash runs only '));
  assert.ok(line, 'the brief has a line starting "- Bash runs only "');
  const list = /^- Bash runs only (.+?), each alone in its call/.exec(line);
  assert.ok(list, 'the brief\'s Bash line ends its list with ", each alone in its call"');
  const shape = { testBare: false, testOperands: false, git: [], other: [] };
  for (const item of list[1].split(/, | and /)) {
    const verb = /^git ([a-z][a-z-]*)$/.exec(item);
    if (item === 'the test command') {
      shape.testBare = true;
      shape.testOperands = true;
    } else if (verb) shape.git.push(verb[1]);
    else shape.other.push(item);
  }
  shape.git.sort();
  shape.other.sort();
  return shape;
}
function bashShapeOfAllow(allow, testCommand) {
  const shape = { testBare: false, testOperands: false, git: [], other: [] };
  for (const rule of allow.filter((r) => r.startsWith('Bash('))) {
    const verb = /^Bash\(git ([a-z][a-z-]*) \*\)$/.exec(rule);
    if (rule === `Bash(${testCommand})`) shape.testBare = true;
    else if (rule === `Bash(${testCommand} *)`) shape.testOperands = true;
    else if (verb) shape.git.push(verb[1]);
    else shape.other.push(/^Bash\((.*?)(?: \*)?\)$/.exec(rule)[1]);
  }
  shape.git.sort();
  shape.other = [...new Set(shape.other)].sort();
  return shape;
}
function assertBriefMatchesAllow(brief, allow, testCommand) {
  assert.deepStrictEqual(bashShapeOfBrief(brief), bashShapeOfAllow(allow, testCommand));
}
function engineAllow(testCommand) {
  return workerSettings({ tools: STEP.tools, testCommand, readPaths: [], denyWrite: ['/w/.git'], denyRead: ['/t'] }).permissions.allow;
}
test('Deliverable 3: the brief\'s Bash line still matches the allow list when the worker reads a package home', () => {
  const allow = workerSettings({ tools: STEP.tools, testCommand: REPO_CARD.tests.affected, readPaths: ['/w/workers/test-packages-0123456789abcdef/home'], denyWrite: ['/w/.git'], denyRead: ['/t'] }).permissions.allow;
  assertBriefMatchesAllow(BRIEF, allow, REPO_CARD.tests.affected);
});
test('AC2.1: the brief\'s Bash line matches the Build worker\'s allow list for this repository\'s card, both ways', () => {
  assertBriefMatchesAllow(BRIEF, engineAllow(REPO_CARD.tests.affected), REPO_CARD.tests.affected);
});
test('AC2.1 go-red: a new allow rule with no brief line, or a brief line with no rule, fails the pin', () => {
  const cmd = REPO_CARD.tests.affected;
  const allow = engineAllow(cmd);
  function fails(brief, rules) {
    assert.throws(() => assertBriefMatchesAllow(brief, rules, cmd), assert.AssertionError);
  }
  fails(BRIEF, [...allow, 'Bash(git blame *)']);
  fails(BRIEF, [...allow, 'Bash(npm run lint *)']);
  fails(BRIEF.replace('git show and ', ''), allow);
  fails(BRIEF, allow.filter((r) => !r.startsWith(`Bash(${cmd}`)));
  fails(BRIEF.replace(/^- Bash runs only .*\n/m, ''), allow);
  fails(BRIEF, allow.filter((r) => r !== `Bash(${cmd} *)`));
  fails(BRIEF, allow.filter((r) => r !== `Bash(${cmd})`));
  const noTest = BRIEF.replace('- Bash runs only the test command and ', '- Bash runs only ');
  assert.notStrictEqual(noTest, BRIEF);
  fails(noTest, allow);
  const lint = BRIEF.replace('git show and ', 'git show, npm run lint and ');
  assert.notStrictEqual(lint, BRIEF);
  fails(lint, allow);
  assertBriefMatchesAllow(lint, [...allow, 'Bash(npm run lint *)'], cmd);
});

// ---- the card ----

test('card.status classifies from the card and from its absence; outcome and reason pass through the launcher verbatim', async () => {
  const w = world();
  const status = async (card) => (await runWith(w, fakeLauncher(w, { card }))).card.status;
  assert.strictEqual(await status(cardText('done')), 'done');
  assert.strictEqual(await status(cardText('partial', 'two things left')), 'partial');
  assert.strictEqual(await status(cardText('gap', 'Which API?\nReading: docs/api.md')), 'gap');
  assert.strictEqual(await status(undefined), 'none');
  assert.strictEqual(await status('not a card\n'), 'invalid');
  assert.strictEqual(await status(cardText('finished')), 'invalid');
  const ends = [['ended', null], ['died', 'launch-error'], ['died', 'exit'], ['ceiling', 'turns'], ['ceiling', 'context'], ['interrupted', 'silence']];
  for (const [outcome, reason] of ends) {
    const r = await runWith(w, fakeLauncher(w, { card: cardText('partial'), result: { outcome, reason } }));
    assert.deepStrictEqual([r.outcome, r.reason], [outcome, reason]);
    assert.strictEqual(r.card.status, 'partial', 'the card is its own word');
  }
});

test('a gap card\'s question and suggested reading are returned, collapsed to one line', async () => {
  const w = world();
  const r = await runWith(w, fakeLauncher(w, { card: cardText('gap', 'Which API\u001b[31m should\nthe handler use?\nReading: docs/api.md section 2') }));
  assert.strictEqual(r.card.status, 'gap');
  assert.strictEqual(r.card.question, 'Which API [31m should the handler use?');
  assert.strictEqual(r.card.reading, 'docs/api.md section 2');
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(r.card.question));
});

test('a trip back whose worker writes no card has status none though an earlier done card is in the item folder', async () => {
  const w = world();
  const first = await runWith(w, fakeLauncher(w, { card: cardText('done', 'earlier-card-mark') }));
  assert.strictEqual(first.card.status, 'done');
  assert.strictEqual(fs.readFileSync(path.join(w.itemDir, 'handoff-card.txt'), 'utf8'), cardText('done', 'earlier-card-mark'));
  assert.ok(!fs.existsSync(path.join(w.workDir, CARD_FILE)), 'the card is in no diff');
  w.takeStart(); // the loop's new startTree: the card then in the folder is the card the try starts from
  fs.writeFileSync(path.join(w.workDir, CARD_FILE), cardText('partial', 'stale-card-mark')); // one a survivor left
  let seen;
  const second = await runWith(w, fakeLauncher(w, { onLaunch: (o) => { seen = fs.existsSync(path.join(o.workingCopy, CARD_FILE)); } }));
  assert.strictEqual(seen, false, 'a stale card in the working copy is deleted before each launch');
  assert.strictEqual(second.card.status, 'none');
  assert.ok(w.launches[1].input.includes('earlier-card-mark'), 'the earlier card is handed over in the input');
  assert.ok(!w.launches[1].input.includes('stale-card-mark'));
});

test('the card is read without following a link, a directory or a large file: each is invalid, its target is not read, and none stays in the working copy', async () => {
  const w = world();
  const secret = path.join(w.root, 'secret.txt');
  fs.writeFileSync(secret, `${cardText('done')}SECRET-MARK\n`);
  const link = await runWith(w, async (opts) => {
    fs.symlinkSync(secret, path.join(opts.workingCopy, CARD_FILE));
    return fakeLauncher(w)(opts);
  });
  assert.strictEqual(link.card.status, 'invalid');
  assert.ok(!JSON.stringify(link).includes('SECRET-MARK'));
  assert.strictEqual(fs.lstatSync(path.join(w.workDir, CARD_FILE), { throwIfNoEntry: false }), undefined, 'the link is removed');
  assert.ok(fs.existsSync(secret), 'the link\'s target is left alone');
  const dir = await runWith(w, async (opts) => { fs.mkdirSync(path.join(opts.workingCopy, CARD_FILE, 'inner'), { recursive: true }); return fakeLauncher(w)(opts); });
  assert.strictEqual(dir.card.status, 'invalid');
  assert.strictEqual(fs.lstatSync(path.join(w.workDir, CARD_FILE), { throwIfNoEntry: false }), undefined);
  const big = await runWith(w, fakeLauncher(w, { card: `${cardText('done')}${'x'.repeat(70 * 1024)}` }));
  assert.strictEqual(big.card.status, 'invalid');
  assert.strictEqual(fs.lstatSync(path.join(w.workDir, CARD_FILE), { throwIfNoEntry: false }), undefined);
});

test('a card that is a link is not read with a no-follow open even when the lstat says file: O_NOFOLLOW is used', () => {
  const w = world();
  const secret = path.join(w.root, 's.txt');
  fs.writeFileSync(secret, cardText('done'));
  const link = path.join(w.workDir, CARD_FILE);
  fs.symlinkSync(secret, link);
  assert.deepStrictEqual(build.readCardFile(link), { kind: 'invalid', why: 'is a link' });
  // a link swapped in after the lstat: the open itself refuses to follow it
  const real = fs.lstatSync;
  fs.lstatSync = (p, o) => real(p === link ? secret : p, o);
  try { assert.deepStrictEqual(build.readCardFile(link), { kind: 'invalid', why: 'is a link' }); } finally { fs.lstatSync = real; }
  const direct = path.join(w.root, 'd.txt');
  fs.writeFileSync(direct, 'abc');
  assert.deepStrictEqual(build.readCardFile(direct), { kind: 'text', text: 'abc' });
  assert.deepStrictEqual(build.readCardFile(path.join(w.root, 'missing.txt')), { kind: 'none' });
});

test('a tracked HANDOFF-CARD.txt is a setup fault and no worker starts; a launch that throws is a setup fault too', async () => {
  const w = world();
  const thrown = await runWith(w, async () => { throw Object.assign(new Error('the sandbox is not available: linux was not probed'), { code: 'SANDBOX_UNAVAILABLE' }); });
  assert.strictEqual(thrown.setupFault, true);
  assert.match(thrown.detail, /sandbox is not available/);
  fs.writeFileSync(path.join(w.workDir, CARD_FILE), 'x');
  w.sh('add', CARD_FILE);
  const before = w.launches.length;
  const tracked = await runWith(w, fakeLauncher(w, { card: cardText() }));
  assert.strictEqual(tracked.setupFault, true);
  assert.match(tracked.detail, /tracked/);
  assert.strictEqual(w.launches.length, before);
});

test('the launch options: account, commandOutput, testCommand from the card, no denyWrite, a name per start, the start written before the launch', async () => {
  const w = world();
  const first = await runWith(w, fakeLauncher(w, { card: cardText() }));
  const second = await runWith(w, fakeLauncher(w, { card: cardText() }));
  const [a, b] = w.launches;
  assert.strictEqual(a.account, 'primary');
  assert.strictEqual(a.worker.commandOutput, PROC.worker.commandOutput);
  assert.strictEqual(a.testCommand, 'npm test');
  assert.strictEqual(a.step.turns, STEP.turns);
  assert.strictEqual(a.workingCopy, w.workDir);
  assert.ok(!('denyWrite' in a));
  assert.deepStrictEqual([a.name, b.name], ['build-7-1', 'build-7-2']);
  assert.deepStrictEqual([first.starts, second.starts], [1, 2]);
  assert.strictEqual(startsOf(w), 2);
  let during;
  await runWith(w, fakeLauncher(w, { onLaunch: () => { during = readCheckpoint(w.itemDir).starts; } }));
  assert.strictEqual(during, 3, 'the counter is on disk when the worker starts');
  assert.strictEqual(w.launches[2].name, 'build-7-3');
});

// ---- fix round 1 ----

test('the first visit\'s card slot holds the issue number and title', async () => {
  const w = world();
  await runWith(w, fakeLauncher(w, { card: cardText() }));
  assert.ok(w.launches[0].input.includes('## Task so far\n#7 Add a thing\n'));
});

test('a card is kept for the next launch only when the worker ended or hit a ceiling; a dead or stopped worker leaves the hand-over card alone', async () => {
  const cases = [['ended', null, true], ['ceiling', 'turns', true], ['ceiling', 'context', true], ['died', 'exit', false], ['died', 'launch-error', false], ['interrupted', 'silence', false], ['interrupted', 'pause', false], ['interrupted', 'engine-restart', false]];
  for (const [outcome, reason, kept] of cases) {
    const w = world();
    await runWith(w, fakeLauncher(w, { card: cardText('partial', 'VISIT1') }));
    const r = await runWith(w, fakeLauncher(w, { card: cardText('partial', 'DEAD-EDIT'), result: { outcome, reason } }));
    assert.strictEqual(r.card.status, 'partial', `${outcome}/${reason}: the reading is still returned`);
    const onDisk = fs.readFileSync(path.join(w.itemDir, 'handoff-card.txt'), 'utf8');
    assert.strictEqual(onDisk.includes('DEAD-EDIT'), kept, `${outcome}/${reason}`);
    assert.strictEqual(onDisk.includes('VISIT1'), !kept, `${outcome}/${reason}`);
  }
});

test('the card handed over is the checkpoint\'s startCard, whatever handoff-card.txt has become: a repeat of try 1 and of try 2 each get theirs', async () => {
  const w = world();
  w.seed({ startCard: cardText('partial', 'HAND-OVER-A') }); // the loop's startTree for try 1
  await runWith(w, fakeLauncher(w, { card: cardText('partial', 'TRY-ONE') }));
  assert.ok(w.launches[0].input.includes('HAND-OVER-A'));
  assert.ok(fs.readFileSync(path.join(w.itemDir, 'handoff-card.txt'), 'utf8').includes('TRY-ONE'));
  // a repeat of try 1 (a restart after the card was saved): the checkpoint still says HAND-OVER-A
  await runWith(w, fakeLauncher(w, { card: cardText('partial', 'TRY-TWO') }));
  assert.ok(w.launches[1].input.includes('HAND-OVER-A') && !w.launches[1].input.includes('TRY-ONE'));
  // try 2 after a partial: the loop takes a new startTree and startCard, the card the try-1 worker left
  fs.writeFileSync(path.join(w.itemDir, 'handoff-card.txt'), cardText('partial', 'TRY-ONE'));
  w.takeStart();
  await runWith(w, fakeLauncher(w, { card: cardText('partial', 'TRY-TWO') }));
  assert.ok(w.launches[2].input.includes('TRY-ONE') && !w.launches[2].input.includes('HAND-OVER-A'));
  // a repeat of try 2: the file holds TRY-TWO now, the checkpoint's card is still TRY-ONE
  assert.ok(fs.readFileSync(path.join(w.itemDir, 'handoff-card.txt'), 'utf8').includes('TRY-TWO'));
  await runWith(w, fakeLauncher(w));
  assert.ok(w.launches[3].input.includes('TRY-ONE') && !w.launches[3].input.includes('TRY-TWO'));
});

test('startCard null hands the issue number and title even when handoff-card.txt exists', async () => {
  const w = world();
  fs.writeFileSync(path.join(w.itemDir, 'handoff-card.txt'), cardText('partial', 'LEFT-OVER-CARD'));
  await runWith(w, fakeLauncher(w));
  assert.ok(w.launches[0].input.includes('## Task so far\n#7 Add a thing\n'));
  assert.ok(!w.launches[0].input.includes('LEFT-OVER-CARD'));
});

test('a checkpoint with no startCard key, or none on disk, is a setup fault before anything is counted', async () => {
  const w = world();
  const { startCard, ...without } = readCheckpoint(w.itemDir);
  assert.strictEqual(startCard, null);
  fs.writeFileSync(path.join(w.itemDir, 'checkpoint.json'), JSON.stringify({ ...without, starts: 5 }));
  const r = await runWith(w, fakeLauncher(w, { card: cardText() }));
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /startCard/);
  assert.strictEqual(w.launches.length, 0);
  assert.strictEqual(readCheckpoint(w.itemDir).starts, 5, 'starts unchanged');
  fs.rmSync(path.join(w.itemDir, 'checkpoint.json'));
  const none = await runWith(w, fakeLauncher(w, { card: cardText() }));
  assert.strictEqual(none.setupFault, true);
  assert.match(none.detail, /no checkpoint/);
  assert.strictEqual(w.launches.length, 0);
  assert.strictEqual(readCheckpoint(w.itemDir), null, 'nothing was written');
});

test('cardResult carries the need', async () => {
  const w = world();
  const withNeed = (status, open) => cardText(status, open).replace(`STATUS: ${status}`, `Needs: github mark #1; done-when: yes\nSTATUS: ${status}`);
  const has = await runWith(w, fakeLauncher(w, { card: withNeed('partial', 'nothing') }));
  assert.deepStrictEqual(has.card.need, { need: 'github', words: 'mark #1', doneWhen: true });
  const none = await runWith(w, fakeLauncher(w, { card: cardText('partial') }));
  assert.strictEqual(none.card.need, null);
  const gap = await runWith(w, fakeLauncher(w, { card: withNeed('gap', 'Which API?\nReading: docs/api.md') }));
  assert.strictEqual(gap.card.question, 'Which API?');
  assert.strictEqual(gap.card.reading, 'docs/api.md');
});

test('a gap card needs a question; a suggested reading that wraps stays out of the question', async () => {
  const w = world();
  for (const open of ['', 'Reading: docs/a.md']) {
    const r = await runWith(w, fakeLauncher(w, { card: cardText('gap', open) }));
    assert.strictEqual(r.card.status, 'invalid', JSON.stringify(open));
    assert.match(r.card.why, /question/);
  }
  const wrapped = await runWith(w, fakeLauncher(w, { card: cardText('gap', 'Which API?\nReading: docs/api.md\nsection 2') }));
  assert.strictEqual(wrapped.card.status, 'gap');
  assert.strictEqual(wrapped.card.question, 'Which API?');
  assert.strictEqual(wrapped.card.reading, 'docs/api.md section 2');
});

test('an already aborted signal is an interrupted result: no start counted, no worker, nothing refused or faulted', async () => {
  for (const [reason, want] of [['pause', 'pause'], ['engine-restart', 'engine-restart'], [undefined, 'engine-restart']]) {
    const w = world();
    const ctl = new AbortController();
    ctl.abort(reason);
    const r = await runWith(w, fakeLauncher(w, { card: cardText() }), {}, { signal: ctl.signal, material: { issue: 'x'.repeat(STEP.material.issue + 1) } });
    assert.deepStrictEqual([r.outcome, r.reason], ['interrupted', want]);
    assert.strictEqual(w.launches.length, 0);
    assert.strictEqual(startsOf(w), undefined);
    assert.strictEqual(r.checkpoint, null, 'an aborted call writes no checkpoint');
  }
});

test('the start counter is written into the on-disk checkpoint, the only key that changes, and a setup fault returns the written one', async () => {
  const w = world();
  const disk = w.seed({ roundTrips: 3, starts: 2, pending: { key: 'k1', kind: 'x' } });
  const r = await runWith(w, fakeLauncher(w, { card: cardText() }));
  const after = readCheckpoint(w.itemDir);
  assert.deepStrictEqual({ ...after, starts: disk.starts, at: disk.at }, disk, 'every other key is as it was');
  assert.strictEqual(after.starts, 3);
  assert.deepStrictEqual(r.checkpoint, after);
  const thrown = await runWith(w, async () => { throw new Error('refused'); });
  assert.strictEqual(thrown.setupFault, true);
  assert.strictEqual(thrown.checkpoint.starts, 4);
  assert.strictEqual(readCheckpoint(w.itemDir).starts, 4);
});

test('a card read from a FIFO swapped in after the lstat does not block: the open is non-blocking and the file kind is checked', POSIX, () => {
  const w = world();
  const fifo = path.join(w.root, 'fifo');
  cp.execFileSync('mkfifo', [fifo]);
  const reg = path.join(w.root, 'reg.txt');
  fs.writeFileSync(reg, 'abc');
  const script = `const fs=require('fs');const b=require(${JSON.stringify(path.join(LIB, 'engine', 'build'))});const real=fs.lstatSync;fs.lstatSync=(p,o)=>real(p===process.argv[1]?process.argv[2]:p,o);console.log(JSON.stringify(b.readCardFile(process.argv[1])));`;
  const r = cp.spawnSync(process.execPath, ['-e', script, fifo, reg], { timeout: 10000, encoding: 'utf8' });
  assert.strictEqual(r.error, undefined, 'the read blocked');
  assert.deepStrictEqual(JSON.parse(r.stdout), { kind: 'invalid', why: 'is not a regular file' });
});

test('readsFromStream: a Read whose result is an error is not a read; afterBuild reports its document missing', () => {
  const w = world();
  const real = fs.realpathSync(w.workDir);
  const errored = (id) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${id}`, is_error: true, content: 'File does not exist.' }] } });
  const ok = (id) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${id}`, content: 'text' }] } });
  const f = streamFile(w, [readLine('1', path.join(real, SKILL_DOC)), errored('1'), readLine('2', path.join(real, 'a.txt')), ok('2'), RESULT]);
  const r = build.readsFromStream(f, { workDir: w.workDir });
  assert.deepStrictEqual([...r.reads], ['a.txt']);
  assert.strictEqual(r.calls, 2);
  edit(w, 'plugin/skills/x.md');
  assert.deepStrictEqual(after(w, f).missingConventions.map((m) => m.read), [SKILL_DOC]);
});

test('afterBuild reads every stream of the item: a document read on an earlier visit counts; an incomplete earlier stream counts only its finished Reads; the last one must be whole', () => {
  const w = world();
  const real = fs.realpathSync(w.workDir);
  const visit1 = streamFile(w, [readLine('1', path.join(real, SKILL_DOC)), RESULT], 'v1.out.jsonl');
  const dead = streamFile(w, [readLine('2', path.join(real, HOOKS_DOC))], 'dead.out.jsonl');
  const visit2 = streamFile(w, [RESULT], 'v2.out.jsonl');
  edit(w, 'plugin/skills/x.md');
  edit(w, 'plugin/bin/lib/hooks/h.js');
  const r = build.afterBuild({ ctx: w.ctx(), workerStreams: [visit1, dead, visit2] });
  assert.deepStrictEqual(r.missingConventions.map((m) => m.read), [HOOKS_DOC], 'the skill document was read on visit 1; the dead worker\'s Read has no result, so it is not counted');
  assert.deepStrictEqual(build.afterBuild({ ctx: w.ctx(), workerStreams: [visit1, visit2] }).missingConventions.map((m) => m.read), [HOOKS_DOC]);
  assert.deepStrictEqual(build.afterBuild({ ctx: w.ctx(), workerStreams: [visit1, dead] }), { incompleteStream: true });
  assert.deepStrictEqual(build.afterBuild({ ctx: w.ctx(), workerStreams: [] }), { incompleteStream: true });
});

// ---- fix round 2 ----

const result = (id, isError = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${id}`, ...(isError ? { is_error: true } : {}), content: 'x' }] } });

test('a card file that cannot be removed before the launch is a setup fault and no worker starts', async () => {
  const w = world();
  const file = path.join(w.workDir, CARD_FILE);
  fs.writeFileSync(file, 'stale');
  const real = fs.unlinkSync;
  fs.unlinkSync = (p, ...rest) => { if (p === file) throw Object.assign(new Error('not permitted'), { code: 'EPERM' }); return real(p, ...rest); };
  let r;
  try { r = await runWith(w, fakeLauncher(w, { card: cardText() })); } finally { fs.unlinkSync = real; }
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /could not be removed from the working copy \(EPERM\)/);
  assert.strictEqual(w.launches.length, 0);
  assert.strictEqual(startsOf(w), undefined, 'no start counted');
});

test('afterBuild: a card file that cannot be removed from the working copy throws, and nothing is staged', () => {
  const w = world();
  const file = path.join(w.workDir, CARD_FILE);
  fs.writeFileSync(file, cardText());
  const real = fs.unlinkSync;
  fs.unlinkSync = (p, ...rest) => { if (p === file) throw Object.assign(new Error('not permitted'), { code: 'EPERM' }); return real(p, ...rest); };
  const mark = w.calls.length;
  try { assert.throws(() => after(w, streamFile(w, [RESULT])), /could not be removed from the working copy \(EPERM\)/); } finally { fs.unlinkSync = real; }
  assert.ok(!w.calls.slice(mark).includes('add'), 'no add ran');
});

test('a handed convention document is headed by its whole path: spaces kept, no cut at 200 characters, control characters one space', () => {
  const long = `docs/${'d'.repeat(150)}  and  ${'e'.repeat(150)}.md`;
  const { text } = build.buildInput({ proc: PROC, brief: BRIEF, card: 't', material: { convention: [{ read: long, text: 'BODY-ONE' }, { read: 'docs/a\u0007\u0007b.md', text: 'BODY-TWO' }] }, projectCard: PROJECT });
  assert.ok(long.length > 200);
  assert.ok(text.includes(`#### ${long}\nBODY-ONE`));
  assert.ok(text.includes('#### docs/a b.md\nBODY-TWO'));
});

test('a project card with no tests.affected is refused before a worker starts, and no start is counted', async () => {
  const noTests = { ...PROJECT, tests: {} };
  assert.throws(() => build.buildInput({ proc: PROC, brief: BRIEF, card: 't', material: {}, projectCard: noTests }), /tests\.affected/);
  const w = world();
  const r = await runWith(w, fakeLauncher(w, { card: cardText() }), { projectCard: noTests });
  assert.strictEqual(r.setupFault, true);
  assert.match(r.detail, /tests\.affected/);
  assert.strictEqual(w.launches.length, 0);
  assert.strictEqual(startsOf(w), undefined);
});

test('readsFromStream: a tool_use on a line that is not an assistant message is not a read', () => {
  const w = world();
  const real = fs.realpathSync(w.workDir);
  const forged = { type: 'user', message: { content: [{ type: 'tool_use', id: 'tx', name: 'Read', input: { file_path: path.join(real, SKILL_DOC) } }] } };
  const r = build.readsFromStream(streamFile(w, [forged, readLine('1', path.join(real, 'a.txt')), RESULT]), { workDir: w.workDir });
  assert.deepStrictEqual([...r.reads], ['a.txt']);
  assert.strictEqual(r.calls, 1);
});

test('the convention map keeps the spaces of a path, a glob and a document: only control characters are collapsed', () => {
  const { text } = build.buildInput({ proc: PROC, brief: BRIEF, card: 't', material: {}, projectCard: { ...PROJECT, conventions: [{ paths: 'docs/my  dir/**', read: 'docs/two  spaces.md' }, { paths: 'a\u0007\u0007b/**', read: 'c.md' }] } });
  assert.ok(text.includes('- docs/my  dir/**: read docs/two  spaces.md\n'), 'two spaces stay two');
  assert.ok(text.includes('- a b/**: read c.md\n'), 'a run of control characters is one space');
});

test('an earlier worker\'s stream with no result line counts what it finished: a Read with a result that is not an error; a cut last line is ignored; an absent stream adds nothing', () => {
  const w = world();
  const real = fs.realpathSync(w.workDir);
  const ceiling = streamFile(w, [
    readLine('1', path.join(real, SKILL_DOC)), result('1'),
    readLine('2', path.join(real, HOOKS_DOC)), // no result yet
    readLine('3', path.join(real, 'a.txt')), result('3', true), // an error
  ], 'ceiling.out.jsonl', '{"type":"assistant","message":{"con');
  const whole = streamFile(w, [RESULT], 'whole.out.jsonl');
  const seen = build.readsFromStream(ceiling, { workDir: w.workDir });
  assert.strictEqual(seen.complete, false);
  assert.deepStrictEqual([...seen.confirmed], [SKILL_DOC]);
  assert.deepStrictEqual([...seen.reads].sort(), [HOOKS_DOC, SKILL_DOC], 'reads keeps its meaning: every Read whose result is not an error');
  edit(w, 'plugin/skills/x.md');
  edit(w, 'plugin/bin/lib/hooks/h.js');
  assert.deepStrictEqual(build.afterBuild({ ctx: w.ctx(), workerStreams: [ceiling, whole] }).missingConventions.map((m) => m.read), [HOOKS_DOC], 'the finished Read counts, the one with no result does not');
  const absent = path.join(w.itemDir, 'absent.out.jsonl');
  assert.deepStrictEqual(build.afterBuild({ ctx: w.ctx(), workerStreams: [absent, whole] }).missingConventions.map((m) => m.read), [SKILL_DOC, HOOKS_DOC]);
  assert.deepStrictEqual(build.afterBuild({ ctx: w.ctx(), workerStreams: [whole, ceiling] }), { incompleteStream: true }, 'the last worker\'s stream must still be whole');
});

// ---- the real launcher over a fake spawn ----

function realLauncherDeps(w, { card, lines, spawns }) {
  return {
    spawn: (file, args, opts) => {
      spawns.push({ file, args, opts });
      const child = Object.assign(new EventEmitter(), { pid: 4242, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), unref() {} });
      child.stdin.resume();
      setImmediate(async () => {
        if (card) fs.writeFileSync(path.join(opts.cwd, CARD_FILE), card);
        child.stdout.write(jsonl(lines));
        for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
        child.emit('exit', 0, null);
        child.stdout.end();
        child.stderr.end();
        child.emit('close', 0, null);
      });
      return child;
    },
    listProcesses: () => [{ pid: 4242, ppid: 1, started: 's' }],
    sandboxExecPresent: () => true,
    toolchain: { lookup: () => null, realpath: (p) => p, firstLine: () => '', isExecutable: () => false },
  };
}

test('two launches of one visit through the real launcher use two names; the stream it writes is the one readsFromStream reads, and an independent count agrees', POSIX, async () => {
  const w = world();
  const spawns = [];
  const docRead = path.join(w.workDir, SKILL_DOC);
  const lines = [readLine('m1', docRead), readLine('m2', path.join(w.workDir, 'a.txt')), readLine('m3', docRead), bashLine('m4', `cat ${HOOKS_DOC}`), RESULT];
  const ctx = (extra) => w.ctx({ deps: realLauncherDeps(w, { card: cardText('partial'), lines, spawns }), platform: 'darwin', env: { PATH: '/usr/bin', HOME: path.join(w.home) }, bin: '/opt/claude-fake', ...extra });
  const first = await build.runBuild({ ctx: ctx(), try: 1, material: { issue: 'b' } });
  const second = await build.runBuild({ ctx: ctx(), try: 2, material: { issue: 'b' } });
  assert.deepStrictEqual([first.outcome, first.reason, first.card.status], ['ended', null, 'partial']);
  assert.notStrictEqual(first.outputFile, second.outputFile);
  assert.ok(first.outputFile.endsWith('build-7-1.out.jsonl') && second.outputFile.endsWith('build-7-2.out.jsonl'));
  assert.ok(first.block.byModel && 'rewritten' in first.block);
  assert.strictEqual(spawns.length, 2);
  const read = build.readsFromStream(first.outputFile, { workDir: w.workDir });
  assert.strictEqual(read.complete, true);
  assert.deepStrictEqual([...read.reads].sort(), ['a.txt', SKILL_DOC], 'a Read through Bash is not counted; the repeat is one');
  // the independent count: occurrences of the tool name in the file, not the reader's JSON walk
  const text = readText(first.outputFile);
  assert.strictEqual((text.match(/"name":"Read"/g) || []).length, 3);
  assert.strictEqual(read.calls, 3);
});

// ---- readsFromStream ----

test('readsFromStream: normalises Read paths to repo-relative, ignores paths outside the copy, and says when the stream is not whole', () => {
  const w = world();
  const real = fs.realpathSync(w.workDir);
  const ok = streamFile(w, [readLine('1', path.join(real, 'x/../a.txt')), readLine('2', '/etc/hosts'), readLine('3', 'plugin/skills/x.md'), RESULT]);
  const r = build.readsFromStream(ok, { workDir: w.workDir });
  assert.strictEqual(r.complete, true);
  assert.deepStrictEqual([...r.reads].sort(), ['a.txt', 'plugin/skills/x.md']);
  const cut = streamFile(w, [readLine('1', path.join(real, 'a.txt')), RESULT], 'cut.out.jsonl', '{"type":"assistant","message":{"con');
  assert.strictEqual(build.readsFromStream(cut, { workDir: w.workDir }).complete, false);
  const noResult = streamFile(w, [readLine('1', path.join(real, 'a.txt'))], 'nr.out.jsonl');
  assert.strictEqual(build.readsFromStream(noResult, { workDir: w.workDir }).complete, false);
  assert.strictEqual(build.readsFromStream(path.join(w.itemDir, 'absent.jsonl'), { workDir: w.workDir }).complete, false);
});

// ---- afterBuild ----

const edit = (w, rel, text = 'changed\n') => { fs.mkdirSync(path.dirname(path.join(w.workDir, rel)), { recursive: true }); fs.writeFileSync(path.join(w.workDir, rel), text); };
const after = (w, stream, extra = {}) => build.afterBuild({ ctx: w.ctx(extra), workerStreams: [stream] });

test('afterBuild: the change list and the tree are one snapshot, and a change under a screens glob is reported in screens', () => {
  const w = world();
  edit(w, 'ui/screen.txt');
  edit(w, 'a.txt');
  const r = after(w, streamFile(w, [RESULT]));
  assert.deepStrictEqual(r.changed, ['a.txt', 'ui/screen.txt']);
  assert.deepStrictEqual(r.screens, ['ui/screen.txt']);
  assert.match(r.tree, /^[0-9a-f]{40}/);
  assert.deepStrictEqual(r.missingConventions, []);
  assert.strictEqual(w.sh('rev-parse', `${r.tree}^{tree}`), r.tree);
  edit(w, 'late.txt'); // written after the tree: not in the list, not in the tree
  assert.ok(!r.changed.includes('late.txt'));
});

test('afterBuild: a change under a convention\'s paths whose document was neither handed nor read is missing', () => {
  const w = world();
  edit(w, 'plugin/skills/x.md');
  const r = after(w, streamFile(w, [RESULT]));
  assert.deepStrictEqual(r.missingConventions, [{ read: SKILL_DOC, paths: ['plugin/skills/x.md'] }]);
});

test('afterBuild: a document the worker was handed is not missing', () => {
  const w = world();
  edit(w, 'plugin/skills/x.md');
  const r = after(w, streamFile(w, [RESULT]), { material: { convention: [{ read: SKILL_DOC, text: 'the document' }] } });
  assert.deepStrictEqual(r.missingConventions, []);
});

test('afterBuild: a document read with the Read tool is not missing; one read through a Bash cat is', () => {
  const w = world();
  edit(w, 'plugin/skills/x.md');
  edit(w, 'plugin/bin/lib/hooks/h.js');
  const real = fs.realpathSync(w.workDir);
  const viaRead = after(w, streamFile(w, [readLine('1', path.join(real, SKILL_DOC)), bashLine('2', `cat ${HOOKS_DOC}`), RESULT]));
  assert.deepStrictEqual(viaRead.missingConventions, [{ read: HOOKS_DOC, paths: ['plugin/bin/lib/hooks/h.js'] }]);
  const viaCatOnly = after(w, streamFile(w, [bashLine('1', `cat ${SKILL_DOC}`), RESULT], 'cat.out.jsonl'));
  assert.deepStrictEqual(viaCatOnly.missingConventions.map((m) => m.read), [SKILL_DOC, HOOKS_DOC]);
});

test('afterBuild: a stream cut mid-line returns incompleteStream and reports no conventions', () => {
  const w = world();
  edit(w, 'plugin/skills/x.md');
  const r = after(w, streamFile(w, [RESULT], 'cut.out.jsonl', '{"type":"assis'));
  assert.deepStrictEqual(r, { incompleteStream: true });
});

test('afterBuild: assertNoNestedRepo runs first, before any add; the card file is removed; no change is said', () => {
  const w = world();
  fs.mkdirSync(path.join(w.workDir, 'nested', '.git'), { recursive: true });
  const mark = w.calls.length;
  assert.throws(() => after(w, streamFile(w, [RESULT])), { code: 'nested-repository' });
  assert.ok(!w.calls.slice(mark).includes('add'), 'no add ran over a nested repository');
  fs.rmSync(path.join(w.workDir, 'nested'), { recursive: true, force: true });
  fs.writeFileSync(path.join(w.workDir, CARD_FILE), cardText());
  const none = after(w, streamFile(w, [RESULT]));
  assert.deepStrictEqual(none.changed, [], 'the card is in no diff');
  assert.strictEqual(none.noChange, true);
  edit(w, 'a.txt');
  assert.strictEqual(after(w, streamFile(w, [RESULT])).noChange, false);
});

test('builtTree: the tree, its changes and whether the last stream is whole, with no project card and no material', () => {
  const w = world();
  const { exec, github, workDir, base } = w.ctx();
  const ctx = { exec, github, workDir, base };
  const whole = streamFile(w, [RESULT]);
  assert.deepStrictEqual([build.builtTree({ ctx, workerStreams: [whole] }).noChange, build.builtTree({ ctx, workerStreams: [] })], [true, { incompleteStream: true }]);
  edit(w, 'a.txt');
  const built = build.builtTree({ ctx, workerStreams: [whole] });
  assert.deepStrictEqual([built.changed, built.noChange], [['a.txt'], false]);
  assert.strictEqual(built.tree, after(w, whole).tree);
  assert.deepStrictEqual(build.builtTree({ ctx, workerStreams: [whole, path.join(workDir, 'no-such-stream')] }), { incompleteStream: true });
});

test('runBuild hands ctx.packages.home to the launch, and no packages without it', async () => {
  const w = world();
  await runWith(w, fakeLauncher(w, { card: cardText() }));
  await runWith(w, fakeLauncher(w, { card: cardText() }), { packages: { store: '/s', home: '/h', close() {} } });
  assert.ok(!('packages' in w.launches[0]));
  assert.deepStrictEqual(w.launches[1].packages, { home: '/h' });
});

// ---- #7026: the order a part belongs to ----

const ORDER_HEAD = '### The order this part belongs to';
const inputOf = (material) => build.buildInput({ proc: PROC, brief: BRIEF, card: 'title', material: { convention: [], ...material }, projectCard: PROJECT });

test('AC5.1: a part build input holds its own body, then "The order this part belongs to" and the order body', () => {
  const { text } = inputOf({ issue: 'PART BODY', order: '#7000 Order\n\nORDER BODY' });
  assert.ok(text.indexOf('PART BODY') < text.indexOf(ORDER_HEAD), 'the part first');
  assert.ok(text.indexOf(ORDER_HEAD) < text.indexOf('ORDER BODY'), 'the heading before the order');
  assert.ok(!text.includes('### order'), 'the kind name is not the heading');
  assert.ok(!inputOf({ issue: 'PART BODY' }).text.includes(ORDER_HEAD), 'no order, no section');
});

test('AC5.2: an order body over the limit is cut, its first line saying how much', () => {
  const limit = STEP.material.order;
  assert.strictEqual(limit, 4000);
  const { text } = inputOf({ issue: 'PART BODY', order: 'A'.repeat(limit) + 'B'.repeat(500) });
  const section = text.slice(text.indexOf(ORDER_HEAD + '\n') + ORDER_HEAD.length + 1).split('\n');
  assert.strictEqual(section[0], '[order: the last 500 characters are cut; the first 4000 follow]');
  assert.strictEqual(section[1], 'A'.repeat(limit));
  assert.ok(!section.join('\n').includes('B'), 'nothing of the cut tail is handed');
});

test('AC5.3: the visit size counts the order material', () => {
  const limit = STEP.material.order;
  const without = inputOf({ issue: 'PART BODY' }).sizes;
  const { sizes } = inputOf({ issue: 'PART BODY', order: 'A'.repeat(limit + 500) });
  assert.strictEqual(sizes.material.order, limit);
  assert.strictEqual(sizes.total, without.total + limit);
  assert.strictEqual(inputOf({ order: 'short' }).sizes.material.order, 5);
});

test('an order material is never refused for its length', () => {
  const limit = STEP.material.order;
  assert.deepStrictEqual(build.checkLimits({ order: 'x'.repeat(limit * 3) }, STEP.material), { ok: true, over: [] });
});

test('the cut line of an order is a banner the engine wrote, not a line of the material', () => {
  const { isBannerLine, CUT_KINDS } = require(path.join(LIB, 'engine', 'worker-material'));
  assert.ok(isBannerLine('[order: the last 500 characters are cut; the first 4000 follow]'));
  assert.ok(!isBannerLine('[order: the last x characters are cut; the first 4000 follow]'));
  assert.ok(CUT_KINDS.includes('order'));
});

// ---- the Needs brief fragment (#7016) ----

const NEEDS_FRAGMENT = readText(path.join(BRIEFS_DIR, 'needs.md'));
const FILLED_FIXTURE = readText(path.join(__dirname, 'fixtures', 'implement-brief-filled.txt'));
const FILLED_ARGS = {
  proc: PROC, brief: BRIEF, card: '#7016 Limits table and the Needs line', material: { issue: 'ISSUE-BODY' },
  projectCard: { tests: { affected: 'npm test --' }, conventions: [{ paths: 'docs/**', read: 'docs/a.md' }] },
};

test('with wider off the builder\'s input is byte-identical to the committed fixture', () => {
  assert.strictEqual(build.buildInput(FILLED_ARGS).text, FILLED_FIXTURE);
});

test('with wider on the input is the fixture\'s brief followed by the fragment', () => {
  const { text } = build.buildInput({ ...FILLED_ARGS, needs: NEEDS_FRAGMENT });
  const cut = FILLED_FIXTURE.indexOf('\n\nConventions');
  assert.ok(cut > 0);
  assert.ok(text.startsWith(FILLED_FIXTURE.slice(0, cut) + '\n\n' + NEEDS_FRAGMENT.trim() + '\n\nConventions'));
  assert.strictEqual(text, FILLED_FIXTURE.slice(0, cut) + '\n\n' + NEEDS_FRAGMENT.trim() + FILLED_FIXTURE.slice(cut));
});

test('runBuild appends the fragment only when ctx.wider is true', async () => {
  const first = NEEDS_FRAGMENT.split('\n')[0];
  assert.ok(first.trim() !== '');
  const inputOf = async (extra) => {
    const w = world();
    await runWith(w, fakeLauncher(w, { card: cardText() }), extra);
    return w.launches[0].input;
  };
  assert.ok((await inputOf({ wider: true })).split('\n').includes(first));
  assert.ok(!(await inputOf({ wider: false })).split('\n').includes(first));
  assert.ok(!(await inputOf({})).split('\n').includes(first));
  assert.ok((await inputOf({ wider: true, needsBrief: 'OTHER FRAGMENT' })).includes('OTHER FRAGMENT'));
});

test('the fragment names every word of the closed list and the guarded suite list', () => {
  for (const word of NEEDS_WORDS) assert.ok(NEEDS_FRAGMENT.includes('Needs: ' + word), word);
  assert.ok(NEEDS_FRAGMENT.includes('done-when: yes'));
  assert.ok(NEEDS_FRAGMENT.includes('add a suite to tests/sandbox-refused-suites.txt'));
});
