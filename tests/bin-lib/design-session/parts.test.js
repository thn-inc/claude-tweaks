'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const {
  parseParts, partsDigest, approvalLine, checkApproval, estimate, measure, unitSlug, designSlug, markFiled,
  planFiling, TABLE_HEADER, SIZES, BLOCKERS_HEADER, KINDS, locateBlockers,
  waitsForInAll, waves, longestChain, loosenable, sideBySide, orderLines, legacyPartsDigest,
} = require('../../../plugin/bin/lib/design-session/parts');

const REPO = 'thn-inc/claude-tweaks';
const OTHER = 'thn-inc/other';
const HEADER = `| ${TABLE_HEADER.join(' | ')} |`;
const SEPARATOR = `|${TABLE_HEADER.map(() => '---').join('|')}|`;

function row(n, name, size, repository, waits, issue = '') {
  return `| ${n} | ${name} | ${size} | ${repository} | ${waits} | ${issue} |`;
}

const FRAME = [
  '## Frame', '', 'Status: done', '',
  'Problem: orders are filed by hand',
  'Measure: weekly orders filed — for 4 weeks', '',
];
const APPROACHES = ['## Approaches', '', 'Status: done', '', 'Chosen: A — file from the parts table', ''];

function designWith(rows, { approval = null, header = HEADER } = {}) {
  const lines = [
    '# Design', '', ...FRAME, ...APPROACHES,
    '## Builder check', '', 'Status: done', '',
    '## Parts', '', 'Status: done', '', header, SEPARATOR, ...rows, '',
    'Estimate: 4 parts — 2 size:low, 2 size:medium, 0 size:high.', '',
  ];
  if (approval !== null) lines.push('## Approval', '', 'Status: done', '', ...(approval ? [approval] : []), '');
  lines.push('## Decisions', '', '- none', '');
  return lines.join('\n');
}

const FOUR_ROWS = [
  row(1, 'Parser', 'size:low', REPO, '—'),
  row(2, 'Decomposition branch', 'size:medium', REPO, 'Parser'),
  row(3, 'Skill steps', 'size:medium', REPO, 'Parser'),
  row(4, 'Docs and help', 'size:low', REPO, 'Decomposition branch, Skill steps'),
];
const UNAPPROVED_FOUR = designWith(FOUR_ROWS, { approval: '' });
const APPROVED_FOUR = designWith(FOUR_ROWS, { approval: approvalLine('2026-11-28', partsDigest(UNAPPROVED_FOUR)) });
const APPROVED_LINE = approvalLine('2026-11-28', partsDigest(UNAPPROVED_FOUR));

function TWO_REPO_ROWS(marks = {}) {
  return [
    row(1, 'Parser', 'size:low', REPO, '—', marks.Parser || ''),
    row(2, 'Skill steps', 'size:medium', OTHER, 'Parser', marks['Skill steps'] || ''),
    row(3, 'Docs and help', 'size:low', REPO, 'Parser, Skill steps', marks['Docs and help'] || ''),
  ];
}

test('AC1.1/AC1.2: four parts parse with their names and blockers, in table order', () => {
  const p = parseParts(APPROVED_FOUR);
  assert.equal(p.present, true);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.parts.map((x) => x.name), ['Parser', 'Decomposition branch', 'Skill steps', 'Docs and help']);
  assert.deepEqual(p.parts[3].waitsFor, ['Decomposition branch', 'Skill steps']);
  assert.deepEqual(p.parts[0].waitsFor, []);
  assert.deepEqual(p.parts[1], {
    n: 2, name: 'Decomposition branch', slug: 'decomposition-branch', size: 'size:medium', repository: REPO,
    waitsFor: ['Parser'], issue: null,
  });
  const c = checkApproval(APPROVED_FOUR);
  assert.equal(c.approved, true);
  assert.equal(c.reason, 'approved');
  assert.match(c.digest, /^[0-9a-f]{64}$/);
});

test('AC3.1: no status line → not-approved', () => {
  const c = checkApproval(UNAPPROVED_FOUR);
  assert.equal(c.approved, false);
  assert.equal(c.reason, 'not-approved');
  const noSection = designWith(FOUR_ROWS);
  assert.equal(checkApproval(noSection).reason, 'not-approved');
  const misshapen = APPROVED_FOUR.replace(' — digest sha256:', ' digest sha256:');
  assert.equal(checkApproval(misshapen).reason, 'not-approved');
});

test('AC7.1/AC7.4: the digest covers frame, approach and parts; editing one cell after approval refuses', () => {
  const cell = APPROVED_FOUR.replace(row(2, 'Decomposition branch', 'size:medium', REPO, 'Parser'),
    row(2, 'Decomposition branch', 'size:high', REPO, 'Parser'));
  assert.notEqual(cell, APPROVED_FOUR);
  assert.equal(checkApproval(cell).reason, 'digest-mismatch');
  assert.equal(checkApproval(cell).approved, false);
  const edits = [
    [row(4, 'Docs and help', 'size:low', REPO, 'Decomposition branch, Skill steps'),
      row(4, 'Docs and helps', 'size:low', REPO, 'Decomposition branch, Skill steps')],
    [row(3, 'Skill steps', 'size:medium', REPO, 'Parser'), row(3, 'Skill steps', 'size:medium', OTHER, 'Parser')],
    [row(3, 'Skill steps', 'size:medium', REPO, 'Parser'), row(3, 'Skill steps', 'size:medium', REPO, '—')],
  ];
  for (const [from, to] of edits) {
    const edited = APPROVED_FOUR.replace(from, to);
    assert.notEqual(edited, APPROVED_FOUR);
    assert.equal(checkApproval(edited).reason, 'digest-mismatch', to);
  }
  const frame = APPROVED_FOUR.replace('Problem: orders are filed by hand', 'Problem: orders are filed by mail');
  assert.equal(checkApproval(frame).reason, 'digest-mismatch');
  const approach = APPROVED_FOUR.replace('Chosen: A — file from', 'Chosen: B — file from');
  assert.equal(checkApproval(approach).reason, 'digest-mismatch');
});

test('the digest ignores Status: lines and cell padding', () => {
  const statuses = APPROVED_FOUR.replace(/Status: done/g, 'Status: in-progress');
  assert.equal(checkApproval(statuses).reason, 'approved');
  const padded = APPROVED_FOUR.replace('| 1 | Parser |', '|  1  |   Parser |');
  assert.equal(checkApproval(padded).reason, 'approved');
});

test('AC7.2/AC7.3: filed-issue marks are left out of the digest', () => {
  const r = markFiled(APPROVED_FOUR, { Parser: `${REPO}#7001` });
  assert.deepEqual(r.unknown, []);
  assert.deepEqual(r.conflicts, []);
  const c = checkApproval(r.text);
  assert.equal(c.approved, true);
  assert.equal(c.parts[0].issue, `${REPO}#7001`);
  assert.equal(c.parts[1].issue, null);
});

test('markFiled conflicts', () => {
  const once = markFiled(APPROVED_FOUR, { Parser: `${REPO}#7001` }).text;
  const conflict = markFiled(once, { Parser: `${REPO}#7002` });
  assert.deepEqual(conflict.conflicts, ['Parser']);
  assert.equal(conflict.text, once);
  const same = markFiled(once, { Parser: `${REPO}#7001` });
  assert.deepEqual(same.conflicts, []);
  assert.equal(same.text, once);
  const twoRepo = designWith(TWO_REPO_ROWS());
  const left = markFiled(twoRepo, { 'Skill steps': `left for ${OTHER}` }).text;
  assert.equal(parseParts(left).parts[1].issue, `left for ${OTHER}`);
  const over = markFiled(left, { 'Skill steps': `${OTHER}#5` });
  assert.deepEqual(over.conflicts, []);
  assert.equal(parseParts(over.text).parts[1].issue, `${OTHER}#5`);
  const wrongRepo = markFiled(twoRepo, { Parser: `left for ${OTHER}` });
  assert.deepEqual(wrongRepo.conflicts, ['Parser']);
  assert.equal(wrongRepo.text, twoRepo);
  const unknown = markFiled(APPROVED_FOUR, { Nope: `${REPO}#1` });
  assert.deepEqual(unknown.unknown, ['Nope']);
  assert.equal(unknown.text, APPROVED_FOUR);
  assert.throws(() => markFiled(APPROVED_FOUR, { Parser: '#7001' }), /mark/);
});

test('markFiled leaves a row whose cell count is not the table\'s as a conflict', () => {
  const full = row(1, 'Parser', 'size:low', REPO, '—');
  for (const bad of [`| 1 | Parser | size:low | ${REPO} |`, `| 1 | Parser | size:low | ${REPO} | —`]) {
    const text = designWith(FOUR_ROWS).replace(full, bad);
    assert.notEqual(text, designWith(FOUR_ROWS));
    const r = markFiled(text, { Parser: `${REPO}#7001` });
    assert.deepEqual([r.marked, r.unknown, r.conflicts], [[], [], ['Parser']], bad);
    assert.equal(r.text, text);
  }
});

test('markFiled keeps CRLF line endings', () => {
  const crlf = APPROVED_FOUR.replace(/\n/g, '\r\n');
  const r = markFiled(crlf, { Parser: `${REPO}#7001` });
  assert.equal(r.text, markFiled(APPROVED_FOUR, { Parser: `${REPO}#7001` }).text.replace(/\n/g, '\r\n'));
});

test('planFiling compares the repository case-insensitively and keeps each cell\'s own spelling', () => {
  const parts = parseParts(designWith(TWO_REPO_ROWS())).parts;
  const plan = planFiling(parts, REPO.toUpperCase());
  assert.deepEqual(plan.file.map((p) => p.name), ['Parser', 'Docs and help']);
  assert.equal(plan.file[0].repository, REPO);
  assert.deepEqual(plan.leftFor, [{ name: 'Skill steps', repository: OTHER }]);
  const left = parseParts(designWith(TWO_REPO_ROWS({ Parser: `left for ${REPO}` }))).parts;
  assert.deepEqual(planFiling(left, REPO.toUpperCase()).file.map((p) => p.name), ['Parser', 'Docs and help']);
});

test('every repository comparison ignores case: a differently-cased mark parses, marks and counts as filed', () => {
  const MIXED = 'Thn-Inc/Claude-Tweaks';
  const rows = (issue1, issue3 = '') => [
    row(1, 'Parser', 'size:low', MIXED, '—', issue1),
    row(2, 'Skill steps', 'size:medium', OTHER, 'Parser'),
    row(3, 'Docs and help', 'size:low', MIXED, 'Parser', issue3),
  ];
  // the mark names the lower-cased origin spelling of the row's own repository
  const filed = parseParts(designWith(rows(`${REPO}#7001`)));
  assert.deepEqual(filed.errors, []);
  const left = parseParts(designWith(rows('', `left for ${REPO}`)));
  assert.deepEqual(left.errors, []);
  const other = parseParts(designWith(rows(`${OTHER}#7001`)));
  assert.equal(other.errors.length, 1);

  // markFiled writes the mark with the caller's spelling, with no conflict, over empty and left-for cells
  const text = designWith(rows('', `left for ${REPO}`));
  const r = markFiled(text, { Parser: `${REPO}#7001`, 'Docs and help': `${REPO}#7002` });
  assert.deepEqual([r.marked, r.unknown, r.conflicts], [['Parser', 'Docs and help'], [], []]);
  assert.deepEqual(parseParts(r.text).errors, []);
  assert.deepEqual(parseParts(r.text).parts.map((p) => p.issue), [`${REPO}#7001`, null, `${REPO}#7002`]);
  // the same mark in the other case is already there, not a conflict
  const again = markFiled(r.text, { Parser: `${MIXED}#7001` });
  assert.deepEqual([again.marked, again.conflicts], [[], []]);
  assert.equal(again.text, r.text);

  // a differently-cased filed mark counts as filed, and a differently-cased left-for as fileable
  const plan = planFiling(parseParts(r.text).parts, OTHER.toUpperCase());
  assert.deepEqual(plan.skipped, ['Parser', 'Docs and help']);
  assert.deepEqual(plan.file.map((p) => p.name), ['Skill steps']);
  assert.deepEqual(plan.file[0].blockers, [{ kind: 'issue', ref: `${REPO}#7001` }]);
  const leftPlan = planFiling(left.parts, REPO.toUpperCase());
  assert.deepEqual(leftPlan.file.map((p) => p.name), ['Parser', 'Docs and help']);
});

test('markFiled reports the names it changed', () => {
  const text = designWith(TWO_REPO_ROWS());
  const first = markFiled(text, { Parser: `${REPO}#7001` });
  assert.deepEqual(first.marked, ['Parser']);
  assert.deepEqual(markFiled(first.text, { Parser: `${REPO}#7001` }).marked, []);
  assert.deepEqual(markFiled(text, { Nope: `${REPO}#7001` }).marked, []);
});

test('planFiling', () => {
  const first = planFiling(parseParts(designWith(TWO_REPO_ROWS())).parts, REPO);
  assert.deepEqual(first.file.map((p) => p.name), ['Parser', 'Docs and help']);
  assert.deepEqual(first.file[0].blockers, []);
  assert.deepEqual(first.file[1].blockers, [
    { kind: 'sibling', ref: 'Parser' },
    { kind: 'symbolic', ref: `Skill steps (left for ${OTHER})` },
  ]);
  assert.deepEqual(first.leftFor, [{ name: 'Skill steps', repository: OTHER }]);
  assert.deepEqual(first.skipped, []);
  assert.deepEqual(first.writeBack, []);

  const marked = designWith(TWO_REPO_ROWS({
    Parser: `${REPO}#7001`, 'Docs and help': `${REPO}#7004`, 'Skill steps': `left for ${OTHER}`,
  }));
  const second = planFiling(parseParts(marked).parts, OTHER);
  assert.deepEqual(second.file.map((p) => p.name), ['Skill steps']);
  assert.deepEqual(second.file[0].blockers, [{ kind: 'issue', ref: `${REPO}#7001` }]);
  assert.deepEqual(second.skipped, ['Parser', 'Docs and help']);
  assert.deepEqual(second.leftFor, []);
  assert.deepEqual(second.writeBack, [{ issue: `${REPO}#7004`, waitsOn: 'Skill steps', line: `Blocked by: Skill steps (left for ${OTHER})` }]);
});

test('the write-back line is the symbolic line the earlier run wrote, in the table\'s spelling', () => {
  const CELL = 'Thn-Inc/Other';
  const rows = (marks = {}) => TWO_REPO_ROWS(marks).map((r) => r.replace(`| ${OTHER} |`, `| ${CELL} |`));
  const first = planFiling(parseParts(designWith(rows())).parts, REPO);
  const symbolic = first.file[1].blockers.find((b) => b.kind === 'symbolic');
  assert.equal(symbolic.ref, `Skill steps (left for ${CELL})`);
  const marked = designWith(rows({ Parser: `${REPO}#7001`, 'Docs and help': `${REPO}#7004`, 'Skill steps': `left for ${CELL}` }));
  // the later run's origin spells the repository in lower case; the line keeps the cell's spelling
  const second = planFiling(parseParts(marked).parts, OTHER);
  assert.deepEqual(second.writeBack.map((w) => w.line), [`Blocked by: ${symbolic.ref}`]);
  assert.notEqual(second.writeBack[0].line, `Blocked by: Skill steps (left for ${OTHER})`);
});

test('planFiling keeps external blockers as written', () => {
  const text = designWith([
    row(1, 'Parser', 'size:low', REPO, `${OTHER}#12, #40`),
  ]);
  const p = parseParts(text);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(planFiling(p.parts, REPO).file[0].blockers, [
    { kind: 'issue', ref: `${OTHER}#12` }, { kind: 'issue', ref: '#40' },
  ]);
});

test('AC5.1: the measure is read word for word', () => {
  assert.equal(measure(APPROVED_FOUR), 'weekly orders filed — for 4 weeks');
  assert.equal(checkApproval(APPROVED_FOUR).measure, 'weekly orders filed — for 4 weeks');
  assert.equal(measure('# Design\n\n## Frame\n\nStatus: done\n'), null);
});

test('no parts section → no-parts', () => {
  const text = ['# Design', '', ...FRAME, ...APPROACHES].join('\n');
  assert.equal(parseParts(text).present, false);
  assert.equal(partsDigest(text), null);
  const c = checkApproval(text);
  assert.equal(c.reason, 'no-parts');
  assert.equal(c.approved, false);
});

test('a missing Frame or Approaches section is invalid-parts', () => {
  const noFrame = designWith(FOUR_ROWS).replace('## Frame', '## Framing');
  assert.equal(partsDigest(noFrame), null);
  const c = checkApproval(noFrame);
  assert.equal(c.reason, 'invalid-parts');
  assert.ok(c.errors.some((e) => e.includes('Frame')), c.errors.join('; '));
  const noApproaches = designWith(FOUR_ROWS).replace('## Approaches', '## Alternatives');
  assert.equal(partsDigest(noApproaches), null);
  const a = checkApproval(noApproaches);
  assert.equal(a.reason, 'invalid-parts');
  assert.ok(a.errors.some((e) => e.includes('Approaches')), a.errors.join('; '));
});

test('invalid-parts', () => {
  const cases = [
    [designWith(FOUR_ROWS, { header: '| # | Part | Repository | Size | Waits for | Issue |' }), /header/],
    [designWith([row(1, 'Parser', 'small', REPO, '—')]), /row 1/],
    [designWith([row(1, 'Parser', 'size:low', REPO, '—'), row(2, '', 'size:low', REPO, '—')]), /row 2/],
    [designWith([row(1, 'Parser', 'size:low', 'claude-tweaks', '—')]), /row 1/],
    [designWith([row(2, 'Parser', 'size:low', REPO, '—')]), /row 1/],
  ];
  for (const [text, re] of cases) {
    const p = parseParts(text);
    assert.equal(p.errors.length, 1, p.errors.join('; '));
    assert.match(p.errors[0], re);
    assert.equal(checkApproval(text).reason, 'invalid-parts');
  }
});

test('the allowed size labels', () => {
  assert.deepEqual(SIZES, ['size:low', 'size:medium', 'size:high']);
});

test('waits-for errors', () => {
  const cases = [
    [row(1, 'Parser', 'size:low', REPO, 'Nothing'), row(2, 'Skill steps', 'size:low', REPO, '—')],
    [row(1, 'Parser', 'size:low', REPO, 'Parser'), row(2, 'Skill steps', 'size:low', REPO, '—')],
    [row(1, 'Parser', 'size:low', REPO, 'Skill steps'), row(2, 'Skill steps', 'size:low', REPO, '—')],
  ];
  for (const rows of cases) {
    const p = parseParts(designWith(rows));
    assert.equal(p.errors.length, 1, p.errors.join('; '));
    assert.match(p.errors[0], /row 1/);
  }
  const external = parseParts(designWith([row(1, 'Parser', 'size:low', REPO, `${OTHER}#3, #9`)]));
  assert.deepEqual(external.errors, []);
  assert.deepEqual(external.parts[0].waitsFor, [`${OTHER}#3`, '#9']);
});

test('slug collision', () => {
  const p = parseParts(designWith([
    row(1, 'Docs & help', 'size:low', REPO, '—'),
    row(2, 'Docs help', 'size:low', REPO, '—'),
  ]));
  assert.equal(p.errors.length, 1, p.errors.join('; '));
  assert.match(p.errors[0], /row 2/);
  const parent = parseParts(designWith([row(1, 'Parent', 'size:low', REPO, '—')]));
  assert.equal(parent.errors.length, 1);
  assert.equal(unitSlug('Docs and help'), 'docs-and-help');
  assert.equal(unitSlug('  --Docs & Help!-- '), 'docs-help');
  assert.equal(designSlug('2026-11-27-factory-v7-slice1'), 'factory-v7-slice1');
  assert.equal(designSlug('factory-v7'), 'factory-v7');
});

test('estimate', () => {
  const e = estimate(parseParts(APPROVED_FOUR).parts);
  assert.equal(e.count, 4);
  assert.deepEqual(e.bySize, { 'size:low': 2, 'size:medium': 2, 'size:high': 0 });
  assert.equal(e.tokens, null);
  assert.equal(e.basis, 'v6 records no per-size token use in its timing or model-profile data.');
  assert.equal(e.line, 'Estimate: 4 parts — 2 size:low, 2 size:medium, 0 size:high. Tokens: not estimated — v6 records no per-size token use in its timing or model-profile data.');
});

test('approvalLine', () => {
  assert.equal(approvalLine('2026-11-28', 'a'.repeat(64)), 'Approved: 2026-11-28 — digest sha256:' + 'a'.repeat(64));
});

test('fences', () => {
  const fencedParts = ['```', '## Parts', '', HEADER, SEPARATOR, row(1, 'Fake', 'size:low', REPO, '—'), '```', ''];
  const text = ['# Design', '', ...FRAME.slice(0, -1), ...fencedParts, ...APPROACHES].join('\n');
  assert.equal(parseParts(text).present, false);
  assert.equal(checkApproval(text).reason, 'no-parts');
});

test('a fenced example table inside the Parts section is ignored', () => {
  const fake = ['```', '| Fake | Header |', '|---|---|', row(1, 'Fake', 'size:low', REPO, '—'), '```', ''];
  const plain = designWith(FOUR_ROWS);
  const before = plain.replace(`\n${HEADER}\n`, `\n${fake.join('\n')}\n${HEADER}\n`);
  const after = plain.replace('\nEstimate: ', `\n${fake.join('\n')}\nEstimate: `);
  for (const text of [before, after]) {
    assert.notEqual(text, plain);
    const p = parseParts(text);
    assert.deepEqual(p.errors, []);
    assert.deepEqual(p.parts.map((x) => x.name), ['Parser', 'Decomposition branch', 'Skill steps', 'Docs and help']);
    assert.equal(partsDigest(text), partsDigest(plain));
  }
});

test('a malformed Issue cell is a row error, never a part missing from the filing plan', () => {
  for (const issue of ['#7001', 'TBD', `left for ${OTHER}`]) {
    const text = designWith([
      row(1, 'A', 'size:low', REPO, '—', issue),
      row(2, 'B', 'size:low', REPO, 'A'),
    ]);
    const p = parseParts(text);
    assert.equal(p.errors.length, 1, `${issue}: ${p.errors.join('; ')}`);
    assert.match(p.errors[0], /^row 1: .*Issue/);
    assert.equal(checkApproval(text).reason, 'invalid-parts');
  }
  const own = parseParts(designWith([row(1, 'A', 'size:low', REPO, '—', `left for ${REPO}`)]));
  assert.deepEqual(own.errors, []);
  assert.deepEqual(planFiling(own.parts, REPO).file.map((x) => x.name), ['A']);
  const dash = parseParts(designWith([row(1, 'A', 'size:low', REPO, '—', '—')]));
  assert.deepEqual(dash.errors, []);
  assert.equal(dash.parts[0].issue, null);
});

test('planFiling throws on parts a parse would have rejected', () => {
  const a = { n: 1, name: 'A', slug: 'a', size: 'size:low', repository: REPO, waitsFor: [], issue: 'TBD' };
  const b = { n: 2, name: 'B', slug: 'b', size: 'size:low', repository: REPO, waitsFor: ['A'], issue: null };
  assert.throws(() => planFiling([a, b], REPO), /part 'A' .*neither fileable nor filed/);
  const c = { ...b, waitsFor: ['Ghost'] };
  assert.throws(() => planFiling([c], REPO), /unknown part 'Ghost'/);
  assert.throws(() => planFiling([a], REPO), /part 'A' .*neither fileable nor filed/);
  const foreign = { ...a, issue: `${OTHER}#5` };
  assert.throws(() => planFiling([foreign], REPO), /part 'A' .*neither fileable nor filed/);
});

test('a filed mark must name the row own repository', () => {
  const text = designWith([row(1, 'A', 'size:low', REPO, '—', `${OTHER}#5`)]);
  const p = parseParts(text);
  assert.equal(p.errors.length, 1, p.errors.join('; '));
  assert.match(p.errors[0], /^row 1: .*Issue/);
  assert.equal(checkApproval(text).reason, 'invalid-parts');
  const clean = designWith([row(1, 'A', 'size:low', REPO, '—')]);
  const r = markFiled(clean, { A: `${OTHER}#5` });
  assert.deepEqual(r.conflicts, ['A']);
  assert.equal(r.text, clean);
  // the repository check comes before the already-marked check: a cell already holding the
  // same foreign mark is a conflict, never a silent no-op
  const same = markFiled(text, { A: `${OTHER}#5` });
  assert.deepEqual([same.marked, same.conflicts], [[], ['A']]);
  assert.equal(same.text, text);
  const sameLeft = designWith([row(1, 'A', 'size:low', REPO, '—', `left for ${OTHER}`)]);
  assert.deepEqual(markFiled(sameLeft, { A: `left for ${OTHER}` }).conflicts, ['A']);
});

test('fenced Approved: and Measure: lines are not read', () => {
  const fencedApproval = designWith(FOUR_ROWS, { approval: ['```', APPROVED_LINE, '```'].join('\n') });
  assert.equal(checkApproval(fencedApproval).reason, 'not-approved');
  const fencedMeasure = APPROVED_FOUR.replace('Measure: weekly orders filed — for 4 weeks',
    ['```', 'Measure: fenced example', '```', 'Measure: weekly orders filed — for 4 weeks'].join('\n'));
  assert.equal(measure(fencedMeasure), 'weekly orders filed — for 4 weeks');
  const onlyFenced = APPROVED_FOUR.replace('Measure: weekly orders filed — for 4 weeks',
    ['```', 'Measure: fenced example', '```'].join('\n'));
  assert.equal(measure(onlyFenced), null);
});

test('more than one Approved: line is not-approved', () => {
  const twice = designWith(FOUR_ROWS, { approval: [APPROVED_LINE, APPROVED_LINE].join('\n') });
  assert.equal(checkApproval(twice).reason, 'not-approved');
  const stale = designWith(FOUR_ROWS, { approval: [approvalLine('2026-11-27', 'b'.repeat(64)), APPROVED_LINE].join('\n') });
  assert.equal(checkApproval(stale).reason, 'not-approved');
});

// --- the blockers table ---
const BLOCKERS_HEADER_LINE = `| ${BLOCKERS_HEADER.join(' | ')} |`;
const BLOCKERS_SEPARATOR = `|${BLOCKERS_HEADER.map(() => '---').join('|')}|`;
const blockersTable = (rows) => ['', BLOCKERS_HEADER_LINE, BLOCKERS_SEPARATOR, ...rows];
const brow = (part, other, kind, blocks, why = '', needs = '') => `| ${part} | ${other} | ${kind} | ${blocks} | ${why} | ${needs} |`;
const withBlockers = (rows, partRows = FOUR_ROWS) => designWith([...partRows, ...blockersTable(rows)]);
const FULL = [
  brow('Decomposition branch', 'Parser', 'code', 'yes', 'calls the parser'),
  brow('Skill steps', 'Parser', 'code', 'yes', 'reads its output'),
  brow('Docs and help', 'Decomposition branch', 'code', 'yes', 'documents it'),
  brow('Docs and help', 'Skill steps', 'code', 'yes', 'documents them'),
];
const without = (rows, i) => rows.filter((_, k) => k !== i);
const replaced = (rows, i, r) => rows.map((x, k) => (k === i ? r : x));
const errorsOf = (text) => parseParts(text).errors;

test('blockers: KINDS and the exact header', () => {
  assert.deepEqual(KINDS, ['code', 'interface', 'overlap']);
  assert.deepEqual(BLOCKERS_HEADER, ['Part', 'Other part', 'Kind', 'Blocks', 'Why', 'Needs']);
});

test('AC3.1: no blockers table has no errors and an absent table', () => {
  const p = parseParts(APPROVED_FOUR);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.blockers, { present: false, rows: [], errors: [] });
});

test('blockers: a valid table parses its rows', () => {
  const p = parseParts(withBlockers(FULL));
  assert.deepEqual(p.errors, []);
  assert.equal(p.parts.length, 4);
  assert.equal(p.blockers.present, true);
  assert.equal(p.blockers.rows.length, 4);
  assert.deepEqual(p.blockers.rows[0], {
    part: 'Decomposition branch', other: 'Parser', kind: 'code', blocks: 'yes', why: 'calls the parser', needs: '',
  });
  const loc = locateBlockers(withBlockers(FULL));
  assert.equal(loc.present, true);
  assert.equal(loc.exact, true);
  assert.equal(loc.inPartsRun, false);
  assert.equal(loc.rows.length, 4);
});

test('blockers: a none value in Why or Needs reads as empty', () => {
  const rows = replaced(FULL, 0, brow('Decomposition branch', 'Parser', 'overlap', 'no', '—', 'merge second'));
  const t = withBlockers(replaced(rows, 1, brow('Skill steps', 'Parser', 'code', 'yes', 'reads it', '-')));
  const p = parseParts(t);
  assert.equal(p.blockers.rows[0].why, '');
  assert.equal(p.blockers.rows[1].needs, '');
});

test('AC1.1: a Waits for entry with no yes row', () => {
  const e = errorsOf(withBlockers(without(FULL, 3)));
  assert.equal(e.length, 1);
  assert.match(e[0], /row 4: Waits for entry 'Skill steps' has no blockers row with Blocks: yes/);
});

test('AC2.1: a yes row with no Waits for entry', () => {
  const e = errorsOf(withBlockers([...FULL, brow('Skill steps', 'Decomposition branch', 'code', 'yes', 'why')]));
  assert.ok(e.some((x) => /blockers row \d+: Blocks: yes but 'Skill steps' does not wait for 'Decomposition branch'/.test(x)), e.join('\n'));
});

test('AC2.2: a no row whose pair has an entry', () => {
  const e = errorsOf(withBlockers(replaced(FULL, 3, brow('Docs and help', 'Skill steps', 'interface', 'no', '', 'merge second'))));
  assert.ok(e.some((x) => /Blocks: no but 'Docs and help' waits for 'Skill steps'/.test(x)), e.join('\n'));
});

test('AC2.3: a code row with Blocks: no', () => {
  const e = errorsOf(withBlockers([...FULL, brow('Skill steps', 'Decomposition branch', 'code', 'no', '', 'merge')]));
  assert.ok(e.some((x) => /a code row is always Blocks: yes/.test(x)), e.join('\n'));
});

test('AC2.4: a no row with an empty Needs', () => {
  for (const needs of ['', '—']) {
    const e = errorsOf(withBlockers([...FULL, brow('Skill steps', 'Decomposition branch', 'overlap', 'no', '', needs)]));
    assert.ok(e.some((x) => /Blocks: no needs a non-empty Needs/.test(x)), e.join('\n'));
  }
});

test('planning decision: a yes row with an empty Why', () => {
  for (const why of ['', '—']) {
    const e = errorsOf(withBlockers(replaced(FULL, 0, brow('Decomposition branch', 'Parser', 'code', 'yes', why))));
    assert.ok(e.some((x) => /Blocks: yes needs a non-empty Why/.test(x)), e.join('\n'));
  }
});

test('AC2.5: an unknown part name', () => {
  const e = errorsOf(withBlockers([...FULL, brow('Nope', 'Parser', 'code', 'yes', 'why')]));
  assert.deepEqual(e, ["blockers row 5: Part names unknown part 'Nope'"]);
  const o = errorsOf(withBlockers([...FULL, brow('Skill steps', 'Nope', 'code', 'yes', 'why')]));
  assert.deepEqual(o, ["blockers row 5: Other part names unknown part 'Nope'"]);
});

test('AC2.6: Part is the earlier row', () => {
  const e = errorsOf(withBlockers([...FULL, brow('Parser', 'Skill steps', 'code', 'yes', 'why')]));
  assert.deepEqual(e, [
    "blockers row 5: 'Parser' is the earlier row; Part must be the later row",
    "blockers row 5: a second row for the pair 'Skill steps' and 'Parser'",
  ]);
});

test('AC2.7: an unknown Kind or Blocks', () => {
  const k = errorsOf(withBlockers(replaced(FULL, 0, brow('Decomposition branch', 'Parser', 'shape', 'yes', 'why'))));
  assert.ok(k.some((x) => /Kind 'shape' is not one of code, interface, overlap/.test(x)), k.join('\n'));
  const b = errorsOf(withBlockers(replaced(FULL, 0, brow('Decomposition branch', 'Parser', 'code', 'maybe', 'why'))));
  assert.ok(b.some((x) => /Blocks 'maybe' is not yes or no/.test(x)), b.join('\n'));
});

test('AC2.8: two rows for one pair, either orientation', () => {
  const same = errorsOf(withBlockers([...FULL, brow('Docs and help', 'Skill steps', 'overlap', 'yes', 'again')]));
  assert.ok(same.some((x) => /a second row for the pair 'Docs and help' and 'Skill steps'/.test(x)), same.join('\n'));
  const flipped = errorsOf(withBlockers([...FULL, brow('Skill steps', 'Docs and help', 'overlap', 'yes', 'again')]));
  assert.ok(flipped.some((x) => /a second row for the pair 'Docs and help' and 'Skill steps'/.test(x)), flipped.join('\n'));
});

test('AC2.9: a Why cell holding a pipe splits the row', () => {
  const e = errorsOf(withBlockers(replaced(FULL, 0, brow('Decomposition branch', 'Parser', 'code', 'yes', 'a | b'))));
  assert.ok(e.some((x) => /blockers row \d+: expected 6 cells, found 7 — a '\|' inside Why or Needs splits the row/.test(x)), e.join('\n'));
  const n = errorsOf(withBlockers(replaced(FULL, 0, brow('Decomposition branch', 'Parser', 'code', 'yes', 'why', 'a | b'))));
  assert.ok(n.some((x) => /blockers row \d+: expected 6 cells, found 7 — a '\|' inside Why or Needs splits the row/.test(x)), n.join('\n'));
});

test('F1: a near-miss blockers header is a row error, never absent, and moves the digest', () => {
  const near = [
    '| part | other part | Kind | Blocks | Why | Needs |',
    '| PART | OTHER PART | Kind | Blocks | Why | Needs |',
    '| Other part | Part | Kind | Blocks | Why | Needs |',
    '| Part |  Other   part | Kind | Blocks | Why | Needs |',
  ];
  for (const h of near) {
    const t = withBlockers(FULL).replace(BLOCKERS_HEADER_LINE, h);
    assert.notEqual(t, withBlockers(FULL));
    const p = parseParts(t);
    assert.equal(p.blockers.present, true, h);
    assert.deepEqual(p.errors, [`blockers header '${h}' is not '${BLOCKERS_HEADER_LINE}'`], h);
    const removed = t.split('\n').filter((l) => l !== h).join('\n');
    assert.notEqual(partsDigest(t), partsDigest(removed), h);
    assert.equal(checkApproval(t).reason, 'invalid-parts', h);
  }
});

test('F1: a near-miss header directly under the parts rows is still the in-run row error', () => {
  const t = designWith([...FOUR_ROWS, '| part | other part | Kind | Blocks | Why | Needs |', BLOCKERS_SEPARATOR, ...FULL]);
  const p = parseParts(t);
  assert.equal(p.parts.length, 4);
  assert.equal(p.blockers.present, true);
  assert.ok(p.errors.some((x) => /sits directly under the parts table/.test(x)), p.errors.join('\n'));
});

test('AC2.10: the blockers header directly under the parts table', () => {
  const t = designWith([...FOUR_ROWS, BLOCKERS_HEADER_LINE, BLOCKERS_SEPARATOR, ...FULL]);
  const p = parseParts(t);
  assert.deepEqual(p.errors, ['row 5: the blockers table header sits directly under the parts table — keep a non-table line between them']);
  assert.equal(p.parts.length, 4);
  assert.equal(p.blockers.present, true);
  assert.equal(locateBlockers(t).inPartsRun, true);
  assert.deepEqual(locateBlockers(t).rows, []);
});

test('AC2.11: a header that is not exact is an error, never absent', () => {
  const bad = [
    '| Part | Other part | Kind | Block | Why | Needs |',
    '| Part | Other part | Kind | Blocks | Needs | Why |',
    '| Part | Other part | Kind | Blocks | Why |',
  ];
  for (const h of bad) {
    const t = withBlockers(FULL).replace(BLOCKERS_HEADER_LINE, h);
    assert.notEqual(t, withBlockers(FULL));
    const p = parseParts(t);
    assert.equal(p.blockers.present, true, h);
    assert.ok(p.errors.some((x) => /blockers header '\| Part \| Other part .*' is not '\| Part \| Other part \| Kind \| Blocks \| Why \| Needs \|'/.test(x)), `${h}: ${p.errors.join('\n')}`);
  }
});

test('blockers: a second table and a missing separator are errors', () => {
  const two = designWith([...FOUR_ROWS, ...blockersTable(FULL), ...blockersTable([])]);
  assert.ok(errorsOf(two).some((x) => /a second blockers table/.test(x)));
  const noSep = designWith([...FOUR_ROWS, '', BLOCKERS_HEADER_LINE, ...FULL]);
  assert.ok(errorsOf(noSep).some((x) => /blockers header: not followed by a separator row/.test(x)));
});

test('blockers: a fenced header-shaped line is not a table', () => {
  const t = designWith([...FOUR_ROWS, '', '```', BLOCKERS_HEADER_LINE, '```']);
  assert.deepEqual(parseParts(t).blockers, { present: false, rows: [], errors: [] });
});

test('external refs need no blockers row', () => {
  const rows = [
    row(1, 'Parser', 'size:low', REPO, '#7001'),
    row(2, 'Skill steps', 'size:medium', REPO, 'Parser, thn-inc/other#5'),
  ];
  const t = designWith([...rows, ...blockersTable([brow('Skill steps', 'Parser', 'code', 'yes', 'why')])]);
  assert.deepEqual(errorsOf(t), []);
});

test('checkApproval returns the parsed blockers, additively', () => {
  assert.deepEqual(checkApproval(withBlockers(FULL)).blockers, parseParts(withBlockers(FULL)).blockers);
  assert.deepEqual(checkApproval(APPROVED_FOUR).blockers, { present: false, rows: [], errors: [] });
});

test('checkApproval: a blockers agreement error is invalid-parts', () => {
  const c = checkApproval(withBlockers(without(FULL, 3)));
  assert.equal(c.reason, 'invalid-parts');
  assert.match(c.errors[0], /Waits for entry 'Skill steps' has no blockers row/);
});

test('blockers rows never become part rows: markFiled and the part count ignore them', () => {
  const t = withBlockers(FULL);
  assert.equal(parseParts(t).parts.length, 4);
  const r = markFiled(t, { Parser: `${REPO}#7001` });
  assert.deepEqual(r.conflicts, []);
  assert.equal(r.text, t.replace('| 1 | Parser | size:low | thn-inc/claude-tweaks | — |  |', `| 1 | Parser | size:low | thn-inc/claude-tweaks | — | ${REPO}#7001 |`));
});

// --- order functions: chain, waves, totals — over frozen copies of #6381's order ---

const FIXTURES = path.join(__dirname, '..', '..', 'fixtures', 'design-session');
const APPROVED_6381 = readText(path.join(FIXTURES, 'order-6381-approved.md'));
const RECUT_6381 = readText(path.join(FIXTURES, 'order-6381-recut.md'));
const approved = parseParts(APPROVED_6381);
const recut = parseParts(RECUT_6381);
const nm = (parsed, ...ns) => ns.map((n) => parsed.parts[n - 1].name);

test('the #6381 fixtures parse clean, with twenty parts', () => {
  for (const p of [approved, recut]) {
    assert.deepEqual(p.errors, []);
    assert.deepEqual(p.blockers.errors, []);
    assert.equal(p.parts.length, 20);
  }
});

test('AC4.1: the approved order has a chain of nine, six medium and three high', () => {
  assert.deepEqual(longestChain(approved.parts), {
    length: 9,
    parts: nm(approved, 1, 2, 3, 4, 5, 6, 15, 17, 19),
    bySize: { 'size:low': 0, 'size:medium': 6, 'size:high': 3 },
  });
});

test('AC4.2: the recut order has a chain of six, ties to the earliest start then the earliest next part', () => {
  assert.deepEqual(longestChain(recut.parts), {
    length: 6,
    parts: nm(recut, 1, 2, 3, 4, 6, 18),
    bySize: { 'size:low': 1, 'size:medium': 3, 'size:high': 2 },
  });
});

test('AC5.1/AC5.2: the recut loses waits for rows 5, 15, 16 and 17 only, and gains none', () => {
  const before = waitsForInAll(approved.parts);
  const after = waitsForInAll(recut.parts);
  const lost = {};
  for (const p of approved.parts) {
    lost[p.name] = before[p.name].filter((x) => !after[p.name].includes(x));
    assert.deepEqual(after[p.name].filter((x) => !before[p.name].includes(x)), [], `${p.name} gained a wait`);
  }
  assert.deepEqual(approved.parts.map((p) => p.name).filter((n) => lost[n].length), nm(approved, 5, 15, 16, 17));
  assert.deepEqual(lost[approved.parts[4].name], nm(approved, 4));
  assert.deepEqual(lost[approved.parts[14].name], nm(approved, 6));
  assert.deepEqual(lost[approved.parts[15].name], nm(approved, 6));
  assert.deepEqual(lost[approved.parts[16].name], nm(approved, 4, 5, 6, 7, 11, 12, 15));
});

test('AC6.1: the recut has six waves of 1, 5, 3, 5, 3, 3 parts', () => {
  const w = waves(recut.parts);
  assert.deepEqual(w.map((x) => x.length), [1, 5, 3, 5, 3, 3]);
  assert.equal(orderLines(longestChain(recut.parts), w).waves, 'Waves: 6 waves of 1, 5, 3, 5, 3, 3 parts');
});

test('chain line: the recut chain is named in table order, blocker first', () => {
  assert.equal(
    orderLines(longestChain(recut.parts), waves(recut.parts)).chain,
    "Longest chain: 6 parts — 1 size:low, 3 size:medium, 2 size:high: Fix the engine's file shapes as tested examples → Launch a sandboxed worker and count its tokens → Run one named item from Schedule through Test → Review an item and keep its findings → Ask for acceptance and carry out the three answers → Give Dispatch its project card",
  );
});

test('orderLines: singular chain and wave words', () => {
  const one = [{ n: 1, name: 'Only', size: 'size:low', waitsFor: [] }];
  assert.deepEqual(orderLines(longestChain(one), waves(one)), {
    chain: 'Longest chain: 1 part — 1 size:low, 0 size:medium, 0 size:high: Only',
    waves: 'Waves: 1 wave of 1 parts',
  });
});

test('loosenable: a Blocks: yes interface row on the longest chain is listed, whole; all code gives none', () => {
  assert.deepEqual(loosenable(recut.parts, recut.blockers.rows), []);
  const t = RECUT_6381
    .replace('| Run one named item from Schedule through Test | |\n| 6 |', '| Run one named item from Schedule through Test, Review an item and keep its findings | |\n| 6 |')
    .replace('| interface | no | — | Merge needs only Review\'s findings-file shape |', '| interface | yes | Merge needs the findings-file shape | — |');
  const p = parseParts(t);
  assert.deepEqual(p.errors, []);
  assert.equal(longestChain(p.parts).length, 7);
  const l = loosenable(p.parts, p.blockers.rows);
  assert.equal(l.length, 5);
  assert.deepEqual(l[0], nm(p, 1, 2, 3, 4, 5, 6, 18));
  for (const chain of l) {
    assert.equal(chain.length, 7);
    assert.equal(chain.indexOf(nm(p, 4)[0]) + 1, chain.indexOf(nm(p, 5)[0]));
  }
});

test('loosenable: an interface no row on a longest-chain edge whose pair still waits gives none', () => {
  const t = withBlockers(replaced(FULL, 3, brow('Docs and help', 'Skill steps', 'interface', 'no', '', 'merge second')));
  const p = parseParts(t);
  assert.ok(p.errors.length > 0);
  assert.equal(longestChain(p.parts).length, 3);
  assert.deepEqual(loosenable(p.parts, p.blockers.rows), []);
});

test('sideBySide: the recut has three no rows, pairs (5,4), (15,6), (17,15)', () => {
  const s = sideBySide(recut.blockers.rows);
  assert.deepEqual(s.map((r) => [r.part, r.other]), [
    [nm(recut, 5)[0], nm(recut, 4)[0]], [nm(recut, 15)[0], nm(recut, 6)[0]], [nm(recut, 17)[0], nm(recut, 15)[0]],
  ]);
  assert.ok(s.every((r) => r.blocks === 'no'));
});

test('external refs add nothing to chain or waves', () => {
  const parts = parseParts(designWith([row(1, 'Alone', 'size:low', REPO, '#7001')])).parts;
  assert.deepEqual(waves(parts), [['Alone']]);
  assert.equal(longestChain(parts).length, 1);
  assert.deepEqual(waitsForInAll(parts), { Alone: [] });
});

test('order functions ignore unresolvable Waits for entries', () => {
  const parts = [
    { n: 1, name: 'First', size: 'size:low', waitsFor: ['Nope', 'Later'] },
    { n: 2, name: 'Later', size: 'size:low', waitsFor: [] },
  ];
  assert.doesNotThrow(() => { waves(parts); longestChain(parts); waitsForInAll(parts); });
  assert.deepEqual(waves(parts), [['First', 'Later']]);
  assert.equal(longestChain(parts).length, 1);
});

test('empty parts: chain of zero parts and no waves', () => {
  assert.deepEqual(longestChain([]), { parts: [], length: 0, bySize: { 'size:low': 0, 'size:medium': 0, 'size:high': 0 } });
  assert.deepEqual(orderLines(longestChain([]), waves([])), { chain: 'Longest chain: 0 parts.', waves: 'Waves: none.' });
});

// --- the approval digest covers the blockers table ---
test('AC7.1: a design with no blockers table keeps its pre-change digest', () => {
  assert.equal(partsDigest(UNAPPROVED_FOUR), '95fbd390681e1992d4e0b11188deb449e74b0de8d12a305cd8620abffd703755');
  assert.equal(partsDigest(UNAPPROVED_FOUR), legacyPartsDigest(UNAPPROVED_FOUR));
});

test('AC7.2: changing any one cell of a blockers row changes the digest', () => {
  const base = partsDigest(withBlockers(FULL));
  const cells = ['Skill steps', 'Decomposition branch', 'overlap', 'no', 'other why', 'other needs'];
  cells.forEach((value, col) => {
    const parts = ['Decomposition branch', 'Parser', 'code', 'yes', 'calls the parser', ''];
    parts[col] = value;
    const changed = replaced(FULL, 0, `| ${parts.join(' | ')} |`);
    assert.notEqual(partsDigest(withBlockers(changed)), base, `cell ${col}`);
  });
});

test('AC7.2: a none value is hashed as written, so a dash and a hyphen differ', () => {
  const a = partsDigest(withBlockers(replaced(FULL, 0, brow('Decomposition branch', 'Parser', 'code', 'yes', 'calls the parser', '—'))));
  const b = partsDigest(withBlockers(replaced(FULL, 0, brow('Decomposition branch', 'Parser', 'code', 'yes', 'calls the parser', '-'))));
  assert.notEqual(a, b);
});

test('AC7.3: Issue marks, the Estimate line and the order lines leave the digest unchanged', () => {
  const t = withBlockers(FULL);
  const base = partsDigest(t);
  const marked = designWith([
    row(1, 'Parser', 'size:low', REPO, '—', `${REPO}#7001`), ...FOUR_ROWS.slice(1), ...blockersTable(FULL),
  ]);
  assert.equal(partsDigest(marked), base);
  assert.equal(partsDigest(t.replace('Estimate: 4 parts', 'Estimate: 9 parts')), base);
  const withOrder = t.replace('Estimate:', 'Longest chain: Parser, Skill steps\nWaves: 1\nEstimate:');
  assert.equal(partsDigest(withOrder), base);
});

test('AC8.1: a table-present digest is not the legacy digest, so a previous release refuses it', () => {
  const unapproved = withBlockers(FULL);
  const digest = partsDigest(unapproved);
  assert.notEqual(legacyPartsDigest(unapproved), digest);
  const approvedText = unapproved.replace('## Decisions', `## Approval\n\nStatus: done\n\n${approvalLine('2026-11-30', digest)}\n\n## Decisions`);
  assert.equal(checkApproval(approvedText).reason, 'approved');
  const lines = approvedText.split('\n');
  const start = lines.indexOf(BLOCKERS_HEADER_LINE);
  const previous = lines.filter((_, i) => i < start || i >= start + 2 + FULL.length).join('\n');
  assert.equal(checkApproval(previous).reason, 'digest-mismatch');
});

test('AC2.11 digest: a malformed header is never the no-table digest', () => {
  const bad = withBlockers(FULL).replace(BLOCKERS_HEADER_LINE, '| Part | Other part | Kind | Block | Why | Needs |');
  const removed = bad.split('\n').filter((l) => !l.startsWith('| Part | Other part |')).join('\n');
  assert.notEqual(partsDigest(bad), partsDigest(removed));
});

// --- filing rows ---
const AC9_PARTS = [
  row(1, 'Parser', 'size:low', REPO, '—'),
  row(2, 'Decomposition branch', 'size:medium', REPO, 'Parser'),
  row(3, 'Skill steps', 'size:medium', REPO, 'Parser'),
  row(4, 'Docs and help', 'size:low', REPO, 'Decomposition branch'),
];
const AC9_ROWS = [
  brow('Decomposition branch', 'Parser', 'code', 'yes', 'calls the parser'),
  brow('Skill steps', 'Parser', 'code', 'yes', 'reads parsed parts'),
  brow('Docs and help', 'Decomposition branch', 'code', 'yes', 'documents it'),
  brow('Docs and help', 'Skill steps', 'overlap', 'no', '', 'adds a section beside it'),
];

test('AC9.1: each filed part carries its yes rows, then the no rows it is on either side of; blockers stay from Waits for', () => {
  const p = parseParts(withBlockers(AC9_ROWS, AC9_PARTS));
  assert.deepEqual(p.errors, []);
  const plan = planFiling(p.parts, REPO, p.blockers.rows);
  const by = Object.fromEntries(plan.file.map((e) => [e.name, e]));
  assert.deepEqual(by['Docs and help'].rows, [
    { ...p.blockers.rows[2], otherPart: 'Decomposition branch', otherRepository: REPO },
    { ...p.blockers.rows[3], otherPart: 'Skill steps', otherRepository: REPO },
  ]);
  assert.deepEqual(by['Skill steps'].rows.map((r) => [r.part, r.other, r.blocks]), [
    ['Skill steps', 'Parser', 'yes'], ['Docs and help', 'Skill steps', 'no'],
  ]);
  assert.equal(by['Skill steps'].rows[1].otherPart, 'Docs and help');
  assert.deepEqual(by.Parser.rows, []);
  assert.deepEqual(by['Docs and help'].blockers, [{ kind: 'sibling', ref: 'Decomposition branch' }]);
});

test('AC9.3: a no row whose other part is left for another repository is still carried, naming that part and its repository', () => {
  const partRows = AC9_PARTS.map((r) => (r.includes('| Docs and help |') ? r.replace(REPO, OTHER) : r));
  const p = parseParts(withBlockers(AC9_ROWS, partRows));
  assert.deepEqual(p.errors, []);
  const plan = planFiling(p.parts, REPO, p.blockers.rows);
  const skill = plan.file.find((e) => e.name === 'Skill steps');
  const no = skill.rows.find((r) => r.blocks === 'no');
  assert.equal(no.otherPart, 'Docs and help');
  assert.equal(no.otherRepository, OTHER);
});

test('planFiling without rows gives every entry an empty rows list', () => {
  const plan = planFiling(parseParts(APPROVED_FOUR).parts, REPO);
  assert.ok(plan.file.every((e) => Array.isArray(e.rows) && e.rows.length === 0));
});
