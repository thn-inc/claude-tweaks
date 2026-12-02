'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readText } = require('../../helpers/read-skill');
const { runCliSync, spawnCli } = require('../../helpers/run-cli');
const { readStatus } = require('../../../plugin/bin/lib/design-session/status');
const { PERSPECTIVES } = require('../../../plugin/bin/lib/design-session/notes');

const CLI = path.resolve(__dirname, '..', '..', '..', 'plugin', 'bin', 'design-session.js');
const NOW = new Date(2026, 10, 27, 12);
// Strings absent from the reader-brief prose, so the printed prompt carries them only when the session's frame and storyboard do.
const FRAME_SENTINEL = 'FRAME-SENTINEL-7f3a';
const BOARD_SENTINEL = 'BOARD-SENTINEL-9c1d';

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'design-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const call = (argv, cwd, extra = {}) => runCliSync(CLI, argv, { cwd, deps: { now: () => NOW, ...extra } });

function notes(n, { pending = false } = {}) {
  const lines = [`# Perspective notes — round ${n}`, '', 'Status: done', ''];
  PERSPECTIVES.forEach((p, i) => {
    lines.push(`## ${n}.${i + 1} — ${p} — ${i === 0 ? 'serious' : 'none'}`);
    if (i === 0) lines.push('> a note', pending ? 'Outcome: pending' : 'Outcome: changed — fixed');
    lines.push('');
  });
  return lines.join('\n');
}

function session(t, files = {}) {
  const dir = scratch(t);
  const design = `# T — design\n\n## Frame\n\nStatus: done\n\n${FRAME_SENTINEL}\n\n## Storyboard\n\nStatus: done\n\nRound: 1\nFile: storyboard.md\n`;
  const all = { 'design.md': design, 'storyboard.md': BOARD_SENTINEL, 'evidence.md': '# Evidence\n\nStatus: done\n\n- a claim — source: #6352\n', ...files };
  for (const [n, text] of Object.entries(all)) fs.writeFileSync(path.join(dir, n), text);
  return dir;
}

test('--help lists every flag and exits 0', (t) => {
  const r = call(['--help'], scratch(t));
  assert.strictEqual(r.code, 0);
  for (const flag of ['--topic', '--root', '--create', '--folder', '--round', '--reader']) {
    assert.ok(r.stdout.includes(flag), flag);
  }
});

test('folder prints the dated path, creates only with --create, and reuses an existing one', (t) => {
  const root = scratch(t);
  const want = path.join(root, 'docs', 'superpowers', 'specs', '2026-11-27-ordering-flow');
  const dry = call(['folder', '--topic', 'Ordering flow', '--root', root], root);
  assert.strictEqual(dry.code, 0);
  assert.strictEqual(dry.stdout.trim(), want);
  assert.ok(!fs.existsSync(want));
  const made = call(['folder', '--topic', 'Ordering flow', '--root', root, '--create'], root);
  assert.strictEqual(made.stdout.trim(), want);
  assert.ok(fs.statSync(want).isDirectory());
  const later = runCliSync(CLI, ['folder', '--topic', 'Ordering flow', '--root', root], { cwd: root, deps: { now: () => new Date(2026, 11, 5) } });
  assert.strictEqual(later.stdout.trim(), want);
});

test('folder resolves a relative --root against the injected cwd', (t) => {
  const cwd = scratch(t);
  fs.mkdirSync(path.join(cwd, 'repo'));
  const r = call(['folder', '--topic', '#6352', '--root', 'repo'], cwd);
  assert.strictEqual(r.stdout.trim(), path.join(cwd, 'repo', 'docs', 'superpowers', 'specs', '2026-11-27-issue-6352'));
});

test('status prints readStatus\'s object', (t) => {
  const dir = session(t);
  const r = call(['status', '--folder', dir], '/');
  assert.strictEqual(r.code, 0);
  assert.deepStrictEqual(JSON.parse(r.stdout), JSON.parse(JSON.stringify(readStatus(dir))));
});

test('a relative --folder resolves against the injected cwd', (t) => {
  const dir = session(t);
  const r = call(['status', '--folder', path.basename(dir)], path.dirname(dir));
  assert.strictEqual(r.code, 0);
  assert.strictEqual(JSON.parse(r.stdout).steps[1], 'done');
});

test('check-evidence exits 0 when done and sourced, 1 naming unsourced claims and fences', (t) => {
  const ok = call(['check-evidence', '--folder', session(t)], '/');
  assert.strictEqual(ok.code, 0);
  assert.deepStrictEqual(JSON.parse(ok.stdout), { done: true, unsourced: [], unclosedFence: false });

  const bad = call(['check-evidence', '--folder', session(t, { 'evidence.md': '# E\n\nStatus: done\n\n- no source here\n' })], '/');
  assert.strictEqual(bad.code, 1);
  assert.strictEqual(JSON.parse(bad.stdout).unsourced.length, 1);

  const open = call(['check-evidence', '--folder', session(t, { 'evidence.md': '# E\n\nStatus: done\n\n```\n- a claim — source: #1\n' })], '/');
  assert.strictEqual(open.code, 1);
  assert.strictEqual(JSON.parse(open.stdout).unclosedFence, true);

  const wip = call(['check-evidence', '--folder', session(t, { 'evidence.md': '# E\n\nStatus: in-progress\n\n- a claim — source: #1\n' })], '/');
  assert.strictEqual(wip.code, 1);
});

test('check-notes passes round N as the expected round and names pending ids', (t) => {
  const ok = call(['check-notes', '--folder', session(t, { 'notes-round-1.md': notes(1) }), '--round', '1'], '/');
  assert.strictEqual(ok.code, 0);
  assert.strictEqual(JSON.parse(ok.stdout).ok, true);
  assert.deepStrictEqual(JSON.parse(ok.stdout).serious, ['1.1']);

  const pending = call(['check-notes', '--folder', session(t, { 'notes-round-1.md': notes(1, { pending: true }) }), '--round', '1'], '/');
  assert.strictEqual(pending.code, 1);
  const p = JSON.parse(pending.stdout);
  assert.deepStrictEqual(p.pending, ['1.1']);
  for (const k of ['serious', 'missingPerspectives', 'malformed']) assert.ok(Array.isArray(p[k]), k);

  const wrong = call(['check-notes', '--folder', session(t, { 'notes-round-2.md': notes(1) }), '--round', '2'], '/');
  assert.strictEqual(wrong.code, 1);
  assert.ok(JSON.parse(wrong.stdout).malformed[0].startsWith('line 1:'));
});

test('brief prints the prompt, and a refusal exits 1 with its reason on stdout', (t) => {
  const dir = session(t);
  const ok = call(['brief', '--folder', dir, '--reader', 'user', '--round', '1'], '/');
  assert.strictEqual(ok.code, 0);
  assert.ok(ok.stdout.includes(FRAME_SENTINEL), 'the session frame is in the printed prompt');
  assert.ok(ok.stdout.includes(BOARD_SENTINEL), 'the session storyboard is in the printed prompt');

  const builder = call(['brief', '--folder', dir, '--reader', 'builder'], '/');
  assert.strictEqual(builder.code, 0);

  const cap = call(['brief', '--folder', dir, '--reader', 'user', '--round', '5'], '/');
  assert.strictEqual(cap.code, 1);
  assert.strictEqual(JSON.parse(cap.stdout).reason, 'round-cap');

  const stale = call(['brief', '--folder', session(t, { 'notes-round-1.md': notes(1) }), '--reader', 'user', '--round', '2'], '/');
  assert.strictEqual(stale.code, 1);
  assert.strictEqual(JSON.parse(stale.stdout).reason, 'stale-storyboard');

  const pending = call(['brief', '--folder', session(t, { 'notes-round-1.md': notes(1, { pending: true }) }), '--reader', 'user', '--round', '2'], '/');
  assert.strictEqual(JSON.parse(pending.stdout).reason, 'pending-outcomes');

  const noFrame = call(['brief', '--folder', session(t, { 'design.md': '# T\n' }), '--reader', 'user', '--round', '1'], '/');
  assert.strictEqual(JSON.parse(noFrame.stdout).reason, 'no-frame');

  const noBoard = call(['brief', '--folder', session(t, { 'design.md': '# T\n\n## Frame\n\nStatus: done\n\nf\n' }), '--reader', 'user', '--round', '1'], '/');
  assert.strictEqual(JSON.parse(noBoard.stdout).reason, 'no-storyboard');
});

test('malformed invocations exit 2 with a stderr message', (t) => {
  const dir = session(t);
  const cases = [
    [],
    ['nonsense'],
    ['folder'],
    ['folder', '--topic', '!!!', '--root', dir],
    ['status'],
    ['status', '--folder', path.join(dir, 'absent')],
    ['status', '--folder'],
    ['status', '--folder', dir, '--bogus'],
    ['check-evidence', '--folder', scratch(t)],
    ['check-notes', '--folder', dir],
    ['check-notes', '--folder', dir, '--round', '0'],
    ['check-notes', '--folder', dir, '--round', '1'],
    ['brief', '--folder', dir],
    ['brief', '--folder', dir, '--reader', 'user'],
    ['brief', '--folder', dir, '--reader', 'user', '--round', 'x'],
    ['constructor', 'x'],
  ];
  for (const argv of cases) {
    const r = call(argv, '/');
    assert.strictEqual(r.code, 2, JSON.stringify(argv));
    assert.ok(r.stderr.includes('design-session.js:'), JSON.stringify(argv));
  }
});

test('an unknown reader is refused as data', (t) => {
  const r = call(['brief', '--folder', session(t), '--reader', 'nobody', '--round', '1'], '/');
  assert.strictEqual(r.code, 1);
  assert.strictEqual(JSON.parse(r.stdout).reason, 'unknown-reader');
});

test('script entry: shebang, exit code and the real reader-briefs file', (t) => {
  const dir = session(t);
  const r = spawnCli(CLI, ['brief', '--folder', dir, '--reader', 'smallest', '--round', '1'], { env: {} });
  assert.strictEqual(r.code, 0, r.stderr);
  assert.ok(r.stdout.includes('the smallest version that would do'));
  const bad = spawnCli(CLI, ['status'], { env: {} });
  assert.strictEqual(bad.code, 2);
  assert.ok(readText(CLI).startsWith('#!/usr/bin/env node'));
});

test('fix6: --create on any verb but folder is a usage error', (t) => {
  const dir = session(t);
  for (const argv of [['status', '--folder', dir, '--create'], ['check-evidence', '--folder', dir, '--create'],
    ['check-notes', '--folder', dir, '--round', '1', '--create'], ['brief', '--folder', dir, '--reader', 'builder', '--create']]) {
    const r = call(argv, '/');
    assert.strictEqual(r.code, 2, JSON.stringify(argv));
    assert.ok(r.stderr.includes('--create'), JSON.stringify(argv));
  }
});

test('fix1: a symlinked storyboard refuses through the CLI with exit 1', (t) => {
  const dir = session(t);
  const outside = path.join(scratch(t), 'o.md');
  fs.writeFileSync(outside, 'OUTSIDE');
  fs.rmSync(path.join(dir, 'storyboard.md'));
  fs.symlinkSync(outside, path.join(dir, 'storyboard.md'));
  const r = call(['brief', '--folder', dir, '--reader', 'user', '--round', '1'], '/');
  assert.strictEqual(r.code, 1);
  assert.strictEqual(JSON.parse(r.stdout).reason, 'symlink');
  assert.ok(!r.stdout.includes('OUTSIDE'));
});

// --- parts, digest, check-approval, mark-filed (#6353) ---
const { TABLE_HEADER, approvalLine, partsDigest, estimate, parseParts } = require('../../../plugin/bin/lib/design-session/parts');

const REPO = 'thn-inc/claude-tweaks';
const REMOTE = 'git@github.com:thn-inc/claude-tweaks.git';
const partRow = (n, name, size, waits, issue = '') => `| ${n} | ${name} | ${size} | ${REPO} | ${waits} | ${issue} |`;
const FOUR_ROWS = [
  partRow(1, 'Parser', 'size:low', '—'),
  partRow(2, 'Decomposition branch', 'size:medium', 'Parser'),
  partRow(3, 'Skill steps', 'size:medium', 'Parser'),
  partRow(4, 'Docs and help', 'size:low', 'Decomposition branch, Skill steps'),
];

function orderDesign(approval) {
  return [
    '# Design', '',
    '## Frame', '', 'Status: done', '', 'Measure: weekly orders filed — for 4 weeks', '',
    '## Approaches', '', 'Status: done', '', 'Chosen: A', '',
    '## Parts', '', 'Status: done', '', `| ${TABLE_HEADER.join(' | ')} |`, `|${TABLE_HEADER.map(() => '---').join('|')}|`,
    ...FOUR_ROWS, '',
    ...(approval === undefined ? [] : ['## Approval', '', 'Status: done', '', ...(approval ? [approval] : []), '']),
  ].join('\n');
}
const UNAPPROVED = orderDesign(null);
const APPROVED_LINE = approvalLine('2026-11-28', partsDigest(UNAPPROVED));
const APPROVED = orderDesign(APPROVED_LINE);

function orderFolder(t, text = APPROVED, name = '2026-11-27-factory-v7-slice1') {
  const dir = path.join(scratch(t), name);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'design.md'), text);
  return dir;
}
// The gate reads GH_HOST and ~/.config/gh/hosts.yml unless told otherwise: pin both so the verdict is the fixture's, whatever the shell exports.
const GATE = { env: {}, readFile: () => { throw new Error('no hosts.yml'); } };
const withRemote = (url, gateDeps = GATE) => ({
  remoteUrl: () => { if (url instanceof Error) throw url; return url; },
  gateDeps,
});
const writeMarks = (t, value) => {
  const file = path.join(scratch(t), 'marks.json');
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  return file;
};

test('parts prints the table, its errors and the estimate; exit 0 only when present and clean', (t) => {
  const r = call(['parts', '--folder', orderFolder(t)], '/');
  assert.strictEqual(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.present, true);
  assert.deepStrictEqual(out.errors, []);
  assert.strictEqual(out.parts.length, 4);
  assert.strictEqual(out.estimate.line, estimate(out.parts).line);
  assert.match(out.estimate.line, /^Estimate: 4 parts/);

  const bad = call(['parts', '--folder', orderFolder(t, APPROVED.replace('size:low', 'size:huge'))], '/');
  assert.strictEqual(bad.code, 1);
  assert.ok(JSON.parse(bad.stdout).errors.length > 0);

  const none = call(['parts', '--folder', orderFolder(t, '# Design\n')], '/');
  assert.strictEqual(none.code, 1);
  assert.strictEqual(JSON.parse(none.stdout).present, false);
});

test('digest prints the 64-hex digest, or exit 1 missing-sections', (t) => {
  const r = call(['digest', '--folder', orderFolder(t)], '/');
  assert.strictEqual(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.ok, true);
  assert.match(out.digest, /^[0-9a-f]{64}$/);
  assert.strictEqual(out.digest, partsDigest(APPROVED));

  const missing = call(['digest', '--folder', orderFolder(t, '# Design\n\n## Frame\n\nx\n')], '/');
  assert.strictEqual(missing.code, 1);
  assert.deepStrictEqual(JSON.parse(missing.stdout), { ok: false, reason: 'missing-sections' });
});

test('check-approval: approved fixture passes with the filing plan, slug and repository', (t) => {
  const r = call(['check-approval', '--folder', orderFolder(t)], '/', withRemote(REMOTE));
  assert.strictEqual(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.approved, true);
  assert.strictEqual(out.designSlug, 'factory-v7-slice1');
  assert.strictEqual(out.thisRepository, 'thn-inc/claude-tweaks');
  assert.deepStrictEqual(out.filing.file.map((p) => p.name), ['Parser', 'Decomposition branch', 'Skill steps', 'Docs and help']);
});

test('AC3.1: check-approval refuses with not-approved once the Approved: line is removed', (t) => {
  const r = call(['check-approval', '--folder', orderFolder(t, UNAPPROVED)], '/', withRemote(REMOTE));
  assert.strictEqual(r.code, 1);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.reason, 'not-approved');
  assert.strictEqual(out.filing, undefined);
});

test('check-approval: an unresolved remote is no-repository, exit 1, however it fails', (t) => {
  for (const remote of [new Error('fatal: not a git repository'), 'not a url', '']) {
    const r = call(['check-approval', '--folder', orderFolder(t)], '/', withRemote(remote));
    assert.strictEqual(r.code, 1, String(remote));
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.reason, 'no-repository');
    assert.strictEqual(out.thisRepository, null);
    assert.strictEqual(out.filing, undefined);
  }
});

test('check-approval: an origin on an unknown host is refused as no-repository, with the gate\'s reason', (t) => {
  const r = call(['check-approval', '--folder', orderFolder(t)], '/', withRemote('git@git.corp.invalid:thn-inc/claude-tweaks.git'));
  assert.strictEqual(r.code, 1);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.reason, 'no-repository');
  assert.strictEqual(out.thisRepository, null);
  assert.match(out.repositoryRefusal, /git\.corp\.invalid/);
});

test('check-approval hands the folder to the remote seam', (t) => {
  const dir = orderFolder(t);
  const seen = [];
  const r = call(['check-approval', '--folder', dir], '/', { remoteUrl: (d) => { seen.push(d); return REMOTE; }, gateDeps: GATE });
  assert.strictEqual(r.code, 0);
  assert.deepStrictEqual(seen, [dir]);
});

test('mark-filed writes the mark in place, keeps the approval, and reports marked names (AC7.3)', (t) => {
  const dir = orderFolder(t);
  const r = call(['mark-filed', '--folder', dir, '--marks', writeMarks(t, { Parser: `${REPO}#7001` })], '/');
  assert.strictEqual(r.code, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), { marked: ['Parser'], unknown: [], conflicts: [] });
  const text = fs.readFileSync(path.join(dir, 'design.md'), 'utf8');
  assert.ok(text.includes(`| 1 | Parser | size:low | ${REPO} | — | ${REPO}#7001 |`));
  assert.strictEqual(parseParts(text).parts[0].issue, `${REPO}#7001`);
  const again = call(['check-approval', '--folder', dir], '/', withRemote(REMOTE));
  assert.strictEqual(again.code, 0);
});

test('mark-filed resolves a relative --marks against the injected cwd', (t) => {
  const dir = orderFolder(t);
  const marks = writeMarks(t, { Parser: `${REPO}#7001` });
  const r = call(['mark-filed', '--folder', dir, '--marks', path.basename(marks)], path.dirname(marks));
  assert.strictEqual(r.code, 0, r.stderr);
});

test('mark-filed refuses unknown names and conflicts, writing nothing', (t) => {
  const dir = orderFolder(t);
  const unknown = call(['mark-filed', '--folder', dir, '--marks', writeMarks(t, { Nope: `${REPO}#7001`, Parser: `${REPO}#7002` })], '/');
  assert.strictEqual(unknown.code, 1);
  assert.deepStrictEqual(JSON.parse(unknown.stdout).unknown, ['Nope']);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'design.md'), 'utf8'), APPROVED);

  const marked = call(['mark-filed', '--folder', dir, '--marks', writeMarks(t, { Parser: `${REPO}#7001` })], '/');
  assert.strictEqual(marked.code, 0);
  const after = fs.readFileSync(path.join(dir, 'design.md'), 'utf8');
  const conflict = call(['mark-filed', '--folder', dir, '--marks', writeMarks(t, { Parser: `${REPO}#7002`, 'Skill steps': `${REPO}#7003` })], '/');
  assert.strictEqual(conflict.code, 1);
  assert.deepStrictEqual(JSON.parse(conflict.stdout).conflicts, ['Parser']);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'design.md'), 'utf8'), after);
});

test('mark-filed exits 1 on a value that is not a repository-qualified mark, writing nothing', (t) => {
  const dir = orderFolder(t);
  for (const value of ['#7001', 'TBD', 'left for nowhere', 7001, null]) {
    const r = call(['mark-filed', '--folder', dir, '--marks', writeMarks(t, { Parser: value })], '/');
    assert.strictEqual(r.code, 1, String(value));
  }
  assert.strictEqual(fs.readFileSync(path.join(dir, 'design.md'), 'utf8'), APPROVED);
});

test('mark-filed: an unreadable or malformed --marks file is exit 2', (t) => {
  const dir = orderFolder(t);
  for (const marks of [writeMarks(t, 'not json'), writeMarks(t, '[1]'), writeMarks(t, 'null'), path.join(scratch(t), 'absent.json')]) {
    const r = call(['mark-filed', '--folder', dir, '--marks', marks], '/');
    assert.strictEqual(r.code, 2, marks);
    assert.ok(r.stderr.includes('design-session.js:'));
  }
  const missingFlag = call(['mark-filed', '--folder', dir], '/');
  assert.strictEqual(missingFlag.code, 2);
});

test('a missing design.md is exit 2 for parts, digest, check-approval and mark-filed', (t) => {
  const dir = scratch(t);
  const marks = writeMarks(t, { Parser: `${REPO}#7001` });
  for (const argv of [['parts'], ['digest'], ['check-approval'], ['mark-filed', '--marks', marks]]) {
    const r = call([argv[0], '--folder', dir, ...argv.slice(1)], '/', withRemote(REMOTE));
    assert.strictEqual(r.code, 2, argv[0]);
    assert.ok(r.stderr.includes('design.md'), argv[0]);
  }
});

test('--help names the four new verbs and --marks', (t) => {
  const r = call(['--help'], scratch(t));
  for (const word of ['parts', 'digest', 'check-approval', 'mark-filed', '--marks']) assert.ok(r.stdout.includes(word), word);
});

test('check-approval: an exported GH_HOST decides the host, on purpose', (t) => {
  const r = call(['check-approval', '--folder', orderFolder(t)], '/', withRemote('git@git.corp.invalid:thn-inc/claude-tweaks.git', { ...GATE, env: { GH_HOST: 'github.com' } }));
  assert.strictEqual(r.code, 0, r.stdout);
  assert.strictEqual(JSON.parse(r.stdout).thisRepository, 'thn-inc/claude-tweaks');
});

test('check-approval --repository is thisRepository and skips the origin read', (t) => {
  const boom = { remoteUrl: () => { throw new Error('origin must not be read'); }, gateDeps: GATE };
  const r = call(['check-approval', '--folder', orderFolder(t), '--repository', REPO], '/', boom);
  assert.strictEqual(r.code, 0, r.stderr + r.stdout);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.thisRepository, REPO);
  assert.strictEqual(out.filing.file.length, 4);
  const other = call(['check-approval', '--folder', orderFolder(t), '--repository', 'thn-inc/other'], '/', boom);
  assert.strictEqual(other.code, 0);
  assert.strictEqual(JSON.parse(other.stdout).filing.file.length, 0);
});

test('--repository: a malformed value or another verb is exit 2', (t) => {
  const dir = orderFolder(t);
  for (const argv of [['check-approval', '--folder', dir, '--repository', 'nope'], ['check-approval', '--folder', dir, '--repository', 'a/b/c'],
    ['parts', '--folder', dir, '--repository', REPO], ['status', '--folder', dir, '--repository', 'nope']]) {
    const r = call(argv, '/', withRemote(REMOTE));
    assert.strictEqual(r.code, 2, JSON.stringify(argv));
    assert.ok(r.stderr.includes('--repository'), JSON.stringify(argv));
  }
});

test('mark-filed reports only the cells it changed; re-marking and an empty file leave design.md untouched', (t) => {
  const dir = orderFolder(t);
  const file = path.join(dir, 'design.md');
  const first = call(['mark-filed', '--folder', dir, '--marks', writeMarks(t, { Parser: `${REPO}#7001` })], '/');
  assert.deepStrictEqual(JSON.parse(first.stdout).marked, ['Parser']);
  const before = fs.statSync(file).mtimeMs;
  const again = call(['mark-filed', '--folder', dir, '--marks', writeMarks(t, { Parser: `${REPO}#7001` })], '/');
  assert.strictEqual(again.code, 0);
  assert.deepStrictEqual(JSON.parse(again.stdout).marked, []);
  const empty = call(['mark-filed', '--folder', dir, '--marks', writeMarks(t, {})], '/');
  assert.strictEqual(empty.code, 0);
  assert.deepStrictEqual(JSON.parse(empty.stdout), { marked: [], unknown: [], conflicts: [] });
  assert.strictEqual(fs.statSync(file).mtimeMs, before);
});

test('a symlinked design.md is exit 2 for every parts verb, and nothing is written through it', (t) => {
  const dir = orderFolder(t);
  const outside = path.join(scratch(t), 'o.md');
  fs.writeFileSync(outside, APPROVED);
  fs.rmSync(path.join(dir, 'design.md'));
  fs.symlinkSync(outside, path.join(dir, 'design.md'));
  const marks = writeMarks(t, { Parser: `${REPO}#7001` });
  for (const argv of [['parts'], ['digest'], ['check-approval'], ['mark-filed', '--marks', marks]]) {
    const r = call([argv[0], '--folder', dir, ...argv.slice(1)], '/', withRemote(REMOTE));
    assert.strictEqual(r.code, 2, argv[0]);
    assert.ok(r.stderr.includes('design.md') && r.stderr.includes('symlink'), argv[0]);
  }
  assert.strictEqual(fs.readFileSync(outside, 'utf8'), APPROVED);
});

// --- status in the repository a part was left for (#6353 final review) ---
const OTHER = 'thn-inc/other';
const OTHER_REMOTE = 'git@github.com:thn-inc/other.git';

// A whole session through step 10 in REPO: Parser filed there, Skill steps left for OTHER.
function filedSession(t) {
  const done = (h, extra = []) => [`## ${h}`, '', 'Status: done', '', ...extra, 'body', ''].join('\n');
  const head = [`| ${TABLE_HEADER.join(' | ')} |`, `|${TABLE_HEADER.map(() => '---').join('|')}|`];
  const parts = (issues) => ['## Parts', '', 'Status: done', '', ...head,
    `| 1 | Parser | size:low | ${REPO} | — | ${issues[0]} |`,
    `| 2 | Skill steps | size:medium | ${OTHER} | Parser | ${issues[1]} |`, '', 'Estimate: 2 parts', ''].join('\n');
  const before = ['# T — design', '', done('Frame', ['Measure: fewer stops']), done('Storyboard', ['Round: 1', 'File: storyboard.md']),
    done('Perspectives'), done('Approaches'), done('Pre-mortem'), done('Builder check')];
  const digest = partsDigest([...before, parts(['', ''])].join('\n'));
  const design = [...before, parts([`${REPO}#7001`, `left for ${OTHER}`]),
    ['## Approval', '', 'Status: done', '', approvalLine('2026-11-28', digest), ''].join('\n'), done('Filing', [`Parent: ${REPO}#7000`])].join('\n');
  return session(t, { 'design.md': design, 'notes-round-1.md': notes(1).replace(/ — serious$/m, ' — minor') });
}
const statusOf = (r) => { assert.strictEqual(r.code, 0, r.stderr); const s = JSON.parse(r.stdout); return [s.resumeAt, s.action]; };

test('status --repository: the folder copied into the left-for repository resumes at step 10, skipping the origin read', (t) => {
  const dir = filedSession(t);
  const boom = { remoteUrl: () => { throw new Error('origin must not be read'); }, gateDeps: GATE };
  assert.deepStrictEqual(statusOf(call(['status', '--folder', dir, '--repository', OTHER], '/', boom)), [10, 'continue']);
  assert.deepStrictEqual(statusOf(call(['status', '--folder', dir, '--repository', REPO], '/', boom)), ['complete', null]);
});

test('status reads the origin through the gate: the left-for repository resumes at 10; a gated or absent origin keeps today\'s reading', (t) => {
  const dir = filedSession(t);
  const seen = [];
  const r = call(['status', '--folder', dir], '/', { remoteUrl: (d) => { seen.push(d); return OTHER_REMOTE; }, gateDeps: GATE });
  assert.deepStrictEqual(statusOf(r), [10, 'continue']);
  assert.deepStrictEqual(seen, [dir]);
  assert.deepStrictEqual(statusOf(call(['status', '--folder', dir], '/', withRemote(REMOTE))), ['complete', null]);
  for (const remote of ['git@git.corp.invalid:thn-inc/other.git', new Error('fatal: not a git repository'), '']) {
    assert.deepStrictEqual(statusOf(call(['status', '--folder', dir], '/', withRemote(remote))), ['complete', null], String(remote));
  }
});

test('status: a gated or absent origin on a complete session prints unresolvedLeftFor; a resolved repository does not', (t) => {
  const dir = filedSession(t);
  for (const remote of ['git@github.com-work:thn-inc/other.git', 'git@git.corp.invalid:thn-inc/other.git', new Error('fatal: not a git repository')]) {
    const out = JSON.parse(call(['status', '--folder', dir], '/', withRemote(remote)).stdout);
    assert.strictEqual(out.resumeAt, 'complete', String(remote));
    assert.deepStrictEqual(out.unresolvedLeftFor, [OTHER], String(remote));
  }
  for (const argv of [['status', '--folder', dir], ['status', '--folder', dir, '--repository', REPO]]) {
    const out = JSON.parse(call(argv, '/', withRemote(REMOTE)).stdout);
    assert.strictEqual(out.resumeAt, 'complete');
    assert.ok(!('unresolvedLeftFor' in out), JSON.stringify(argv));
  }
  // a session with no left-for mark names nothing, whatever the origin
  const plain = call(['status', '--folder', session(t)], '/', withRemote(new Error('no origin')));
  assert.ok(!('unresolvedLeftFor' in JSON.parse(plain.stdout)));
});

// --- the blockers table in the parts and check-approval verbs ---
const { BLOCKERS_HEADER } = require('../../../plugin/bin/lib/design-session/parts');
const blockersLines = (rows) => ['', `| ${BLOCKERS_HEADER.join(' | ')} |`, `|${BLOCKERS_HEADER.map(() => '---').join('|')}|`, ...rows];
const brow = (part, other, kind, blocks, why = '', needs = '') => `| ${part} | ${other} | ${kind} | ${blocks} | ${why} | ${needs} |`;
function blockersDesign(partRows, rows, approval) {
  return orderDesign(approval).replace(FOUR_ROWS.join('\n'), [...partRows, ...blockersLines(rows)].join('\n'));
}
const AC9_PART_ROWS = [
  partRow(1, 'Parser', 'size:low', '—'),
  partRow(2, 'Decomposition branch', 'size:medium', 'Parser'),
  partRow(3, 'Skill steps', 'size:medium', 'Parser'),
  partRow(4, 'Docs and help', 'size:low', 'Decomposition branch'),
];
const AC9_BROWS = [
  brow('Decomposition branch', 'Parser', 'code', 'yes', 'calls the parser'),
  brow('Skill steps', 'Parser', 'code', 'yes', 'reads parsed parts'),
  brow('Docs and help', 'Decomposition branch', 'code', 'yes', 'documents it'),
  brow('Docs and help', 'Skill steps', 'overlap', 'no', '', 'adds a section beside it'),
];

test('AC1.2: parts exits 1 on a blockers mismatch and the error names the row and the part', (t) => {
  const text = blockersDesign(FOUR_ROWS, [
    brow('Decomposition branch', 'Parser', 'code', 'yes', 'why'),
    brow('Skill steps', 'Parser', 'code', 'yes', 'why'),
    brow('Docs and help', 'Decomposition branch', 'code', 'yes', 'why'),
  ]);
  const r = call(['parts', '--folder', orderFolder(t, text)], '/');
  assert.strictEqual(r.code, 1);
  const out = JSON.parse(r.stdout);
  assert.ok(out.errors.some((e) => e.includes('row 4') && e.includes("'Skill steps'")), out.errors.join('\n'));
});

test('AC3.2: parts on a design with no blockers table exits 0 and prints the order lines', (t) => {
  const r = call(['parts', '--folder', orderFolder(t)], '/');
  assert.strictEqual(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.deepStrictEqual(out.errors, []);
  assert.strictEqual(out.blockers.present, false);
  assert.ok(out.lines.chain.startsWith('Longest chain: '), out.lines.chain);
  for (const k of ['chain', 'waves', 'waitsForInAll', 'loosenable', 'sideBySide', 'blockers', 'estimate']) assert.ok(k in out, k);
});

test('parts prints the order of the recut fixture', (t) => {
  const fixture = readText(path.resolve(__dirname, '..', '..', 'fixtures', 'design-session', 'order-6381-recut.md'));
  const r = call(['parts', '--folder', orderFolder(t, fixture)], '/');
  assert.strictEqual(r.code, 0, r.stdout);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.chain.length, 6);
  assert.strictEqual(out.lines.waves, 'Waves: 6 waves of 1, 5, 3, 5, 3, 3 parts');
  assert.strictEqual(out.sideBySide.length, 3);
});

test('parts on an empty blockers table does not throw', (t) => {
  const r = call(['parts', '--folder', orderFolder(t, blockersDesign(FOUR_ROWS, []))], '/');
  assert.strictEqual(r.code, 1, r.stdout);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.blockers.present, true);
  assert.ok(out.errors.some((x) => /has no blockers row with Blocks: yes/.test(x)), out.errors.join('\n'));
});

test('AC9.2: check-approval hands filing the rows, and blockers stay from Waits for', (t) => {
  const unapproved = blockersDesign(AC9_PART_ROWS, AC9_BROWS, null);
  const approved = blockersDesign(AC9_PART_ROWS, AC9_BROWS, approvalLine('2026-11-28', partsDigest(unapproved)));
  const r = call(['check-approval', '--folder', orderFolder(t, approved), '--repository', REPO], '/');
  assert.strictEqual(r.code, 0, r.stdout);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.approved, true);
  const docs = out.filing.file.find((e) => e.name === 'Docs and help');
  assert.deepStrictEqual(docs.rows.map((x) => [x.blocks, x.otherPart]), [['yes', 'Decomposition branch'], ['no', 'Skill steps']]);
  assert.deepStrictEqual(docs.blockers, [{ kind: 'sibling', ref: 'Decomposition branch' }]);
  assert.deepStrictEqual(out.filing.file.find((e) => e.name === 'Parser').rows, []);
});

// --- check-blockers (#6404) ---
const unit = (name, keyFiles, extra = {}) => ({ name, risk: 'low', body: '', keyFiles, ...extra });
const writeUnits = (t, value) => {
  const file = path.join(scratch(t), 'units.json');
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  return file;
};
const COLLIDING_UNITS = [
  unit('Docs and help', [{ path: 'plugin/a.js', change: 'modify' }]),
  unit('Skill steps', [{ path: 'plugin/a.js', change: 'modify' }]),
];
const blockersFolder = (t) => orderFolder(t, blockersDesign(AC9_PART_ROWS, AC9_BROWS));

test('check-blockers prints the flags for a drafted units file', (t) => {
  const r = call(['check-blockers', '--folder', blockersFolder(t), '--units', writeUnits(t, COLLIDING_UNITS)], '/');
  assert.strictEqual(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.checked, 1);
  assert.strictEqual(out.flagged, 1);
  assert.deepStrictEqual(out.flags.map((f) => f.flag), ['collide']);
  for (const k of ['noKeyFiles', 'unmatched', 'uncarried']) assert.ok(Array.isArray(out[k]), k);
});

test('AC4.1: check-blockers on a folder with no blockers table exits 1 naming the reason and writes nothing', (t) => {
  const folder = orderFolder(t);
  const before = fs.readFileSync(path.join(folder, 'design.md'));
  const listing = fs.readdirSync(folder);
  const r = call(['check-blockers', '--folder', folder, '--units', writeUnits(t, COLLIDING_UNITS)], '/');
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(JSON.parse(r.stdout), { ok: false, reason: 'no-blockers-table' });
  assert.ok(before.equals(fs.readFileSync(path.join(folder, 'design.md'))));
  assert.deepStrictEqual(fs.readdirSync(folder), listing);
});

test('check-blockers on a folder with no blockers table exits 1 even when the units file is malformed', (t) => {
  const r = call(['check-blockers', '--folder', orderFolder(t), '--units', writeUnits(t, '{not json')], '/');
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(JSON.parse(r.stdout), { ok: false, reason: 'no-blockers-table' });
});

test('AC5.1: check-blockers writes nothing and calls no remote', (t) => {
  const folder = blockersFolder(t);
  const bare = orderFolder(t);
  const units = writeUnits(t, COLLIDING_UNITS);
  const MUTATORS = ['writeFile', 'appendFile', 'mkdir', 'mkdtemp', 'rm', 'rmdir', 'unlink', 'rename', 'copyFile', 'cp', 'symlink', 'link', 'truncate', 'open', 'createWriteStream'];
  const recorded = [];
  const trapFs = { ...fs };
  for (const name of MUTATORS) {
    for (const n of [name, `${name}Sync`]) trapFs[n] = () => { recorded.push(`fs.${n}`); throw new Error(`fs.${n} called`); };
  }
  trapFs.promises = new Proxy({}, { get: (_, k) => () => { recorded.push(`fs.promises.${String(k)}`); throw new Error('promises called'); } });
  const deps = { fs: trapFs, remoteUrl: () => { recorded.push('remoteUrl'); throw new Error('remote called'); } };
  const codes = [
    call(['check-blockers', '--folder', folder, '--units', units], '/', deps).code,
    call(['check-blockers', '--folder', bare, '--units', units], '/', deps).code,
    call(['check-blockers', '--folder', folder, '--units', path.join(folder, 'missing.json')], '/', deps).code,
  ];
  assert.deepStrictEqual(recorded, []);
  assert.deepStrictEqual(codes, [0, 1, 2]);
  // Positive control: a verb that does write trips the same trap, so an empty record above is not a dead trap.
  call(['mark-filed', '--folder', bare, '--marks', writeMarks(t, { Parser: `${REPO}#7001` })], '/', deps);
  assert.ok(recorded.some((n) => /^fs\.writeFileSync$/.test(n)), JSON.stringify(recorded));
});

test('malformed --units exits 2 naming the field', (t) => {
  const folder = blockersFolder(t);
  const good = () => unit('Skill steps', [{ path: 'a.js', change: 'new' }]);
  const cases = [
    ['{not json', /not valid JSON/],
    [{ name: 'x' }, /array/],
    [[good(), { ...good(), name: undefined }], /entry 1: name must be a non-empty string/],
    [[{ ...good(), name: '  ' }], /entry 0: name must be a non-empty string/],
    [[{ ...good(), risk: undefined }], /entry 0: risk must be low, medium or high/],
    [[{ ...good(), keyFiles: ['a.js'] }], /entry 0: keyFiles\[0\]\.path must be a string/],
    [[{ ...good(), body: 3 }], /entry 0: body must be a string/],
    [[{ ...good(), keyFiles: undefined }], /entry 0: keyFiles must be an array/],
    [[good(), good(), { ...good(), risk: 'urgent' }], /entry 2: risk must be low, medium or high/],
    [[{ ...good(), keyFiles: [{ path: 'a.js', change: 'edit' }] }], /entry 0: keyFiles\[0\]\.change must be new or modify/],
    [[{ ...good(), keyFiles: [{ path: 4, change: 'new' }] }], /entry 0: keyFiles\[0\]\.path must be a string/],
    [[{ ...good(), keyFiles: [null] }], /entry 0: keyFiles\[0\]\.path must be a string/],
  ];
  for (const [value, want] of cases) {
    const r = call(['check-blockers', '--folder', folder, '--units', writeUnits(t, value)], '/');
    assert.strictEqual(r.code, 2, JSON.stringify(value));
    assert.match(r.stderr, want);
    assert.strictEqual(r.stdout, '');
  }
});

test('--units on another verb and a missing --units are exit 2', (t) => {
  const folder = blockersFolder(t);
  const units = writeUnits(t, COLLIDING_UNITS);
  const other = call(['parts', '--folder', folder, '--units', units], '/');
  assert.strictEqual(other.code, 2);
  assert.match(other.stderr, /--units applies only to the check-blockers verb/);
  assert.strictEqual(call(['folder', '--topic', 'x', '--root', scratch(t), '--units', units], '/').code, 2);
  const missing = call(['check-blockers', '--folder', folder], '/');
  assert.strictEqual(missing.code, 2);
  assert.match(missing.stderr, /--units is required/);
});

test('--help names check-blockers and --units and still lists every earlier verb', (t) => {
  const r = call(['--help'], scratch(t));
  assert.strictEqual(r.code, 0);
  for (const word of ['folder', 'status', 'check-evidence', 'check-notes', 'brief', 'parts', 'digest', 'check-approval', 'mark-filed', '--marks', 'check-blockers', '--units']) {
    assert.ok(r.stdout.includes(word), word);
  }
});

test('AC7.1: status reads a ## Filing section that carries the Blockers check line', (t) => {
  const dir = filedSession(t);
  const file = path.join(dir, 'design.md');
  const text = fs.readFileSync(file, 'utf8');
  const line = 'Blockers check: 3 rows checked, 1 flagged — kept';
  const withLine = text.replace(/(## Filing\n\nStatus: done\n\nParent: [^\n]*\n)/, `$1${line}\n`);
  assert.notStrictEqual(withLine, text);
  fs.writeFileSync(file, withLine);
  const r = call(['status', '--folder', dir], '/', withRemote(REMOTE));
  assert.strictEqual(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.resumeAt, 'complete');
  assert.strictEqual(out.steps[10], 'done');
});

// --- part-check brief and check-parts (#6399) ---
const PC_DIR = path.resolve(__dirname, '..', '..', 'fixtures', 'design-session', 'part-check');
const pc = (name) => path.join(PC_DIR, name);

test('brief --reader part-check prints the prompt with each unit as a part section', (t) => {
  const r = call(['brief', '--folder', PC_DIR, '--reader', 'part-check', '--units', pc('units-disagree.json')], scratch(t));
  assert.strictEqual(r.code, 0, r.stderr);
  assert.ok(r.stdout.includes('### Part: Event log'));
});

test('--units on a reader other than part-check is exit 2, and part-check without --units too', (t) => {
  const other = call(['brief', '--folder', PC_DIR, '--reader', 'builder', '--units', pc('units-disagree.json')], scratch(t));
  assert.strictEqual(other.code, 2);
  assert.match(other.stderr, /--units applies only to/);
  const missing = call(['brief', '--folder', PC_DIR, '--reader', 'part-check'], scratch(t));
  assert.strictEqual(missing.code, 2);
  assert.match(missing.stderr, /--units is required/);
});

test('brief --reader part-check with every unit filed exits 1 with no-parts', (t) => {
  const units = writeUnits(t, [{ name: 'Event log', body: 'x', filed: 'acme/tool#1' }]);
  const r = call(['brief', '--folder', PC_DIR, '--reader', 'part-check', '--units', units], scratch(t));
  assert.strictEqual(r.code, 1);
  assert.strictEqual(JSON.parse(r.stdout).reason, 'no-parts');
});

test('check-parts with every unit filed exits 1 with no-parts, even over NO FINDINGS', (t) => {
  const units = writeUnits(t, [{ name: 'Event log', body: 'x', filed: 'acme/tool#1' }]);
  const reply = path.join(scratch(t), 'reply.txt');
  fs.writeFileSync(reply, 'NO FINDINGS\n\nSTATUS: DONE\n');
  const r = call(['check-parts', '--folder', PC_DIR, '--units', units, '--reply', reply], scratch(t));
  assert.strictEqual(r.code, 1);
  assert.strictEqual(JSON.parse(r.stdout).reason, 'no-parts');
});

test('check-parts over the fixtures reports the checked count and the findings', (t) => {
  const r = call(['check-parts', '--folder', PC_DIR, '--units', pc('units-disagree.json'), '--reply', pc('reply-disagree.txt')], scratch(t));
  assert.strictEqual(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.checked, 1);
  assert.strictEqual(out.findings.length, 2);
  assert.strictEqual(out.whereUnchecked, false);
});

test('check-parts with a reply lacking STATUS exits 1 with malformed-reply', (t) => {
  const reply = path.join(scratch(t), 'reply.txt');
  fs.writeFileSync(reply, 'NO FINDINGS\n');
  const r = call(['check-parts', '--folder', PC_DIR, '--units', pc('units-disagree.json'), '--reply', reply], '/');
  assert.strictEqual(r.code, 1);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.reason, 'malformed-reply');
  assert.ok(out.malformed.length > 0);
});

for (const status of ['BLOCKED', 'NEEDS_CONTEXT']) {
  test(`check-parts refuses a ${status} reader with reader-not-done, even over NO FINDINGS`, (t) => {
    const reply = path.join(scratch(t), 'reply.txt');
    fs.writeFileSync(reply, `NO FINDINGS\n\nSTATUS: ${status}\n`);
    const r = call(['check-parts', '--folder', PC_DIR, '--units', pc('units-agree.json'), '--reply', reply], '/');
    assert.strictEqual(r.code, 1);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.ok, false);
    assert.strictEqual(out.reason, 'reader-not-done');
    assert.strictEqual(out.status, status);
  });
}

for (const status of ['BLOCKED', 'NEEDS_CONTEXT']) {
  test(`check-parts: prose plus STATUS: ${status} is reader-not-done, not malformed-reply`, (t) => {
    const reply = path.join(scratch(t), 'reply.txt');
    fs.writeFileSync(reply, `I could not read the storyboard file.\n\nSTATUS: ${status}\n`);
    const r = call(['check-parts', '--folder', PC_DIR, '--units', pc('units-agree.json'), '--reply', reply], '/');
    assert.strictEqual(r.code, 1);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.reason, 'reader-not-done');
    assert.strictEqual(out.status, status);
  });
}

test('check-parts: prose plus STATUS: DONE is still malformed-reply', (t) => {
  const reply = path.join(scratch(t), 'reply.txt');
  fs.writeFileSync(reply, 'I looked and all is well.\n\nSTATUS: DONE\n');
  const r = call(['check-parts', '--folder', PC_DIR, '--units', pc('units-agree.json'), '--reply', reply], '/');
  assert.strictEqual(r.code, 1);
  assert.strictEqual(JSON.parse(r.stdout).reason, 'malformed-reply');
});

test('check-parts still passes DONE_WITH_CONCERNS, findings or not', (t) => {
  const reply = path.join(scratch(t), 'reply.txt');
  fs.writeFileSync(reply, 'NO FINDINGS\n\nSTATUS: DONE_WITH_CONCERNS\n');
  const r = call(['check-parts', '--folder', PC_DIR, '--units', pc('units-agree.json'), '--reply', reply], '/');
  assert.strictEqual(r.code, 0, r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).ok, true);
});

test('check-parts on a folder with no design.md exits 1 with no-frame', (t) => {
  const r = call(['check-parts', '--folder', scratch(t), '--units', pc('units-disagree.json'), '--reply', pc('reply-disagree.txt')], '/');
  assert.strictEqual(r.code, 1);
  assert.strictEqual(JSON.parse(r.stdout).reason, 'no-frame');
});

test('check-parts accepts a filed unit with no risk or keyFiles, and counts only the unfiled', (t) => {
  const units = writeUnits(t, [
    { name: 'Event log', body: 'x' },
    { name: 'Shipped', body: 'y', filed: 'acme/tool#2' },
  ]);
  const reply = path.join(scratch(t), 'reply.txt');
  fs.writeFileSync(reply, 'NO FINDINGS\n\nSTATUS: DONE\n');
  const r = call(['check-parts', '--folder', PC_DIR, '--units', units, '--reply', reply], '/');
  assert.strictEqual(r.code, 0, r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).checked, 1);
});

test('check-parts exits 2 on a missing --reply file, a bad units shape, and a missing flag', (t) => {
  const missing = call(['check-parts', '--folder', PC_DIR, '--units', pc('units-disagree.json'), '--reply', path.join(scratch(t), 'none.txt')], '/');
  assert.strictEqual(missing.code, 2);
  const reply = pc('reply-disagree.txt');
  const bad = call(['check-parts', '--folder', PC_DIR, '--units', writeUnits(t, [{ name: 'A' }]), '--reply', reply], '/');
  assert.strictEqual(bad.code, 2);
  assert.match(bad.stderr, /body must be a string/);
  const noReply = call(['check-parts', '--folder', PC_DIR, '--units', pc('units-disagree.json')], '/');
  assert.strictEqual(noReply.code, 2);
  assert.match(noReply.stderr, /--reply is required/);
  const stray = call(['parts', '--folder', PC_DIR, '--reply', reply], '/');
  assert.strictEqual(stray.code, 2);
  assert.match(stray.stderr, /--reply applies only to the check-parts verb/);
});

test('check-parts rejects an empty or blank filed mark with exit 2', (t) => {
  for (const filed of ['', '  ']) {
    const units = writeUnits(t, [{ name: 'Event log', body: 'x', filed }]);
    const r = call(['check-parts', '--folder', PC_DIR, '--units', units, '--reply', pc('reply-disagree.txt')], '/');
    assert.strictEqual(r.code, 2);
    assert.match(r.stderr, /filed must be a non-empty string/);
  }
});

test('check-parts over a non-markdown storyboard sets whereUnchecked and leaves WHERE unchecked', (t) => {
  const dir = scratch(t);
  fs.writeFileSync(path.join(dir, 'design.md'), readText(pc('design.md')).replace('File: storyboard.md', 'File: storyboard.txt'));
  fs.writeFileSync(path.join(dir, 'storyboard.txt'), 'plain text storyboard\n');
  const reply = path.join(dir, 'reply.txt');
  fs.writeFileSync(reply, [
    'FINDING', 'PART: Event log', 'AGAINST: storyboard', 'WHERE: No such heading',
    'PART-SAYS: a', 'SOURCE-SAYS: b', 'SETTLE: source', '', 'STATUS: DONE_WITH_CONCERNS', '',
  ].join('\n'));
  const r = call(['check-parts', '--folder', dir, '--units', pc('units-disagree.json'), '--reply', reply], '/');
  assert.strictEqual(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.whereUnchecked, true);
  assert.strictEqual(out.findings[0].whereChecked, false);
});

test('--help lists check-parts and --reply', (t) => {
  const r = call(['--help'], scratch(t));
  assert.ok(r.stdout.includes('check-parts'));
  assert.ok(r.stdout.includes('--reply'));
});
