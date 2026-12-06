'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { scratchDir } = require('../../helpers/tmp-dir');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const CLI = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'console-resolve.js');
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..', '..', 'plugin');
const { run, parseArgs, ghReadGrants, checkPatchStack } = require(CLI);
const { gitEnv } = require('../../../plugin/bin/lib/staged-patch/stack-check');
const { chmodDenialSkip } = require('../../helpers/root');
const { initRepo, writeIdentity } = require('../../helpers/git-fixtures');

function mainCheckoutWithRun({ autonomy = 'unattended', staged = {}, decisions = '', policyExtra = '', writePolicy = true, runConfig = null, consoleJson = null } = {}) {
  const root = fs.realpathSync(scratchDir('console-resolve-cli-'));
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  initRepo(root, { name: 't', email: 't@example.invalid', cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); git('commit', '-q', '--allow-empty', '-m', 'init');
  fs.mkdirSync(path.join(root, '.claude-tweaks'), { recursive: true });
  if (writePolicy) fs.writeFileSync(path.join(root, '.claude-tweaks', 'policy.yml'), `autonomy: ${autonomy}\n${policyExtra}`);
  const runDir = path.join(root, '.claude-tweaks', 'pipelines', '2026-09-06T000000-record-7');
  fs.mkdirSync(path.join(runDir, 'staged'), { recursive: true });
  fs.mkdirSync(path.join(runDir, 'work'), { recursive: true });
  fs.writeFileSync(path.join(runDir, 'work', '7-spec.md'), '---\nrecord: 7\n---\n');
  fs.writeFileSync(path.join(runDir, 'decisions.md'), decisions);
  for (const [n, b] of Object.entries(staged)) fs.writeFileSync(path.join(runDir, 'staged', n), b);
  if (runConfig !== null) fs.writeFileSync(path.join(runDir, 'config.yml'), runConfig);
  if (consoleJson !== null) fs.writeFileSync(path.join(runDir, 'console.json'), consoleJson);
  return { root, runDir };
}

const THREE = { 'reflect-1.md': 'r', 'wrap-up-memory-1.md': 'm', 'wrap-up-upstream-1.md': 'u' };

// The ceiling read runs `git rev-parse --show-toplevel` through the same execFile
// seam, so the fake must answer it with the fixture root — otherwise
// resolvePolicyConfig falls back to process.cwd() and reads THIS repo's policy.yml.
function fakeExec(calls, root) {
  return (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === 'git' && args[0] === 'rev-parse') return `${root}\n`;
    if (cmd === 'gh' && args[0] === 'issue' && args[1] === 'view') return JSON.stringify({ labels: [{ name: 'auto:build' }, { name: 'auto:merge' }], comments: [] });
    if (cmd === 'git' && args[0] === 'apply') return '';
    throw new Error(`unexpected exec: ${cmd} ${args.join(' ')}`);
  };
}

function baseDeps(fx, calls, over = {}) {
  let out = '';
  let err = '';
  const d = { cwd: () => fx.root, mainRoot: fx.root, stdout: (s) => { out += s; }, stderr: (s) => { err += s; }, now: () => Date.parse('2026-09-06T12:00:00Z'), execFile: fakeExec(calls, fx.root), ...over };
  return { d, out: () => out, err: () => err };
}

test('unattended: exit 0, one decisions block of items+1 lines, console.json resolved, one table row per item (#1932 AC5)', async () => {
  const fx = mainCheckoutWithRun({ staged: THREE });
  const calls = [];
  const { d, out } = baseDeps(fx, calls);
  const code = await run(['--run', fx.runDir, '--policy', 'console-auto'], d);
  assert.strictEqual(code, 0);
  const decisions = fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8');
  const block = decisions.split('\n').filter((l) => /^- AUTO .*Console/.test(l));
  assert.strictEqual(block.length, 3 + 1, 'header + one line per item');
  assert.match(block[0], /Console auto-resolved 3 item\(s\) at unattended \(console-resolve\.js\)\. Reversibility: per item\./);
  const cj = JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'));
  assert.strictEqual(cj.resolved, true);
  assert.strictEqual(cj.mode, 'auto-resolve');
  assert.strictEqual(cj.ceiling, 'unattended');
  assert.strictEqual(cj.items.length, 3);
  assert.deepStrictEqual(cj.merge, { resolution: 'merge', reason: 'every member carries auto:build with auto:merge or a matured auto:merge-pending; no needs-human verdict' });
  const rows = out().split('\n').filter((l) => /AUTO-RESOLVED/.test(l));
  assert.strictEqual(rows.length, 3 + 1, 'one row per item plus the cleanup row');
  // #1932 M2: the closed reversibility vocabulary, and the stage path on every
  // item that is backed by a staged/ file.
  for (const line of block.slice(1)) assert.match(line, /Reversibility: (high|med|low|n\/a)\.$/, line);
  assert.ok(block.some((l) => /Console item reflect-1\.md \(Queue writes\): apply — .*\(staged\/reflect-1\.md\)\. Reversibility: med\.$/.test(l)), block.join('\n'));
});

test('a dismissed shadow-dup duplicate logs reversibility n/a (#3946)', async () => {
  const fx = mainCheckoutWithRun({ staged: { 'wrap-up-memory-1.md': 'same', 'wrap-up-memory-1.md.shadow-dup': 'same' } });
  const { d } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  const decisions = fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8');
  assert.match(decisions, /Console item wrap-up-memory-1\.md\.shadow-dup \(Dismissed duplicates\): dismissed — shadow-dup-duplicate .*Reversibility: n\/a\.$/m);
});

// A refuted-drop verdict line built through the real resolver and the sanctioned formatter, never typed by hand.
function drop(over, severity) {
  const { resolveTiebreak } = require(path.join(PLUGIN_ROOT, 'bin', 'lib', 'tiebreak'));
  const { formatEntry } = require(path.join(PLUGIN_ROOT, 'bin', 'lib', 'log-decision', 'append'));
  const tbNow = new Date(2026, 9, 24, 10, 0, 0);
  const file = Array.from({ length: 300 }, () => 'quote text here').join('\n');
  const finding = { lens: '3a', path: 'src/a.js', line: 9, claim: 'claim', reporterSeverity: severity, kind: 'unconfirmed', ...over };
  const r = resolveTiebreak(finding, `Verdict: refuted\nEvidence: ${finding.path}:${finding.line} \`quote text here\`\nSeverity: ${severity}\nSTATUS: DONE`, { readFile: () => file, now: tbNow });
  return { r, entry: formatEntry({ status: r.logStatus, now: tbNow, step: r.logStep, text: r.logText, reversibility: 'high' }) };
}

test('console.json records droppedByTiebreak and a re-render shows the block (#3949 AC4)', async () => {
  const high = drop({}, 'high');
  const low = drop({ path: 'src/b.js', claim: 'other' }, 'low');
  const fx = mainCheckoutWithRun({ staged: THREE, decisions: `${high.entry}\n${low.entry}\n` });
  const first = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], first.d), 0);
  const cj = JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'));
  assert.deepStrictEqual(cj.droppedByTiebreak, [{ id: high.r.id, lens: '3a', path: 'src/a.js', line: 9, severity: 'high', evidence: 'src/a.js:9 "quote text here"' }]);
  assert.match(first.out(), /#### Dropped by tiebreak \(read-only — no decision\)/);
  assert.match(first.out(), /\| src\/a\.js:9 \| 3a \| high \| src\/a\.js:9 "quote text here" \|/);
  assert.ok(!first.out().includes('src/b.js'), 'a low drop never reaches the console');
  const second = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], second.d), 0);
  assert.match(second.out(), /already records a resolved console/);
  assert.match(second.out(), /#### Dropped by tiebreak \(read-only — no decision\)[\s\S]*\| src\/a\.js:9 \| 3a \| high \|/);
  const none = mainCheckoutWithRun({ staged: THREE });
  assert.strictEqual(await run(['--run', none.runDir, '--policy', 'console-auto'], baseDeps(none, []).d), 0);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(none.runDir, 'console.json'), 'utf8')).droppedByTiebreak, [], 'always written');
});

test('a dropped item logs reversibility n/a (#3949)', async () => {
  const v = drop({ reporterSeverity: 'low' }, 'low');
  const staged = '- STAGED 09:59:00 — Debate: lens "3a" cross-lens disagreement on src/a.js:9 inconclusive (positions differ). Both verdicts staged. Stage path: staged/review-contested-1.md. Reversibility: high.';
  const fx = mainCheckoutWithRun({ decisions: `${staged}\n${v.entry}\n`, staged: { 'review-contested-1.md': 'x' } });
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], baseDeps(fx, []).d), 0);
  const decisions = fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8');
  assert.match(decisions, /Console item review-contested-1\.md \(Contested findings\): dropped — refuted by tiebreak \(staged\/review-contested-1\.md\)\. Reversibility: n\/a\.$/m);
});

test('console.json and --json carry filings as {item, fingerprint, title} with no proposal text (#3949 AC5)', async () => {
  const { resolveTiebreak } = require(path.join(PLUGIN_ROOT, 'bin', 'lib', 'tiebreak'));
  const { formatEntry } = require(path.join(PLUGIN_ROOT, 'bin', 'lib', 'log-decision', 'append'));
  const tbNow = new Date(2026, 9, 24, 10, 0, 0);
  const finding = { lens: '3a', path: 'src/a.js', line: 9, claim: 'claim one', reporterSeverity: 'medium', kind: 'unconfirmed' };
  const r = resolveTiebreak(finding, 'Verdict: cant-tell\nSeverity: medium\nRecommendation: file\nSTATUS: DONE', { readFile: () => '', now: tbNow });
  const entry = formatEntry({ status: r.logStatus, now: tbNow, step: r.logStep, text: r.logText, reversibility: 'high' });
  const fx = mainCheckoutWithRun({ decisions: `${entry}\n` });
  const json = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto', '--json'], json.d), 0);
  const cj = JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'));
  assert.strictEqual(cj.filings.length, 1);
  assert.deepStrictEqual(Object.keys(cj.filings[0]).sort(), ['fingerprint', 'item', 'title']);
  assert.strictEqual(cj.filings[0].item, `tiebreak:${r.id}`);
  assert.match(cj.filings[0].fingerprint, /^consolefinding-[0-9a-f]{8}$/);
  assert.deepStrictEqual(JSON.parse(json.out()).filings, cj.filings, '--json prints the same');
  assert.ok(!json.out().includes('work-fingerprint'), 'no proposal text in --json');
  assert.ok(!JSON.stringify(cj).includes('work-fingerprint'), 'no proposal text in console.json');
  assert.deepStrictEqual(cj.items.map((i) => i.resolution), ['filed']);
  assert.deepStrictEqual(cj.digests, [], 'a file recommendation plans no digest entry');
  const none = mainCheckoutWithRun({ staged: THREE });
  assert.strictEqual(await run(['--run', none.runDir, '--policy', 'console-auto'], baseDeps(none, []).d), 0);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(none.runDir, 'console.json'), 'utf8')).filings, [], 'always written');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(none.runDir, 'console.json'), 'utf8')).digests, [], 'always written');
});

test('a drop-recommended can\'t-tell item digests: console.json and --json carry digests as {item, fingerprint}, no filing, reversibility n/a (#4679)', async () => {
  const { resolveTiebreak } = require(path.join(PLUGIN_ROOT, 'bin', 'lib', 'tiebreak'));
  const { formatEntry } = require(path.join(PLUGIN_ROOT, 'bin', 'lib', 'log-decision', 'append'));
  const tbNow = new Date(2026, 9, 24, 10, 0, 0);
  const finding = { lens: '3a', path: 'src/a.js', line: 9, claim: 'claim one', reporterSeverity: 'medium', kind: 'unconfirmed' };
  const r = resolveTiebreak(finding, 'Verdict: cant-tell\nSeverity: medium\nRecommendation: drop\nSTATUS: DONE', { readFile: () => '', now: tbNow });
  const entry = formatEntry({ status: r.logStatus, now: tbNow, step: r.logStep, text: r.logText, reversibility: 'high' });
  const fx = mainCheckoutWithRun({ decisions: `${entry}\n` });
  const json = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto', '--json'], json.d), 0);
  const cj = JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'));
  assert.deepStrictEqual(cj.items.map((i) => i.resolution), ['digested']);
  assert.deepStrictEqual(cj.filings, []);
  assert.strictEqual(cj.digests.length, 1);
  assert.deepStrictEqual(Object.keys(cj.digests[0]).sort(), ['fingerprint', 'item']);
  assert.strictEqual(cj.digests[0].item, `tiebreak:${r.id}`);
  assert.match(cj.digests[0].fingerprint, /^consolefinding-[0-9a-f]{8}$/);
  assert.deepStrictEqual(JSON.parse(json.out()).digests, cj.digests, '--json prints the same');
  assert.ok(!json.out().includes('<!-- console-finding'), 'no digest line text in --json');
  assert.ok(!JSON.stringify(cj).includes('<!-- console-finding'), 'no digest line text in console.json');
  const decisions = fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8');
  assert.match(decisions, /Console item tiebreak:[0-9a-f]+ \(Low-confidence findings\): digested — .*Reversibility: n\/a\.$/m);
});

// grant-veto-window-hours only reaches evaluateMaturation if the CLI resolves
// it: 30h-old pending grant, matured under the 24h default, still inside a 72h
// window. Same fixture, two policies, opposite merge halves.
const PENDING_30H = JSON.stringify({
  labels: [{ name: 'auto:build' }, { name: 'auto:merge-pending' }],
  comments: [{ body: 'Grant recorded.\n<!-- grant-mode-audit: date=2026-09-05T06:00:00Z auto-merge=pending -->', authorAssociation: 'MEMBER' }],
});

function pendingGrantExec(root) {
  return (cmd, args) => {
    if (cmd === 'git' && args[0] === 'rev-parse') return `${root}\n`;
    if (cmd === 'gh' && args[0] === 'issue' && args[1] === 'view') return PENDING_30H;
    if (cmd === 'git' && args[0] === 'apply') return '';
    throw new Error(`unexpected exec: ${cmd} ${args.join(' ')}`);
  };
}

test('grant-veto-window-hours is resolved and passed to the maturation check, never left at the 24h default (#1932 C2)', async () => {
  const wide = mainCheckoutWithRun({ staged: THREE, policyExtra: 'grant-veto-window-hours: 72\n' });
  const a = baseDeps(wide, [], { execFile: pendingGrantExec(wide.root) });
  assert.strictEqual(await run(['--run', wide.runDir, '--policy', 'console-auto'], a.d), 0);
  const wideMerge = JSON.parse(fs.readFileSync(path.join(wide.runDir, 'console.json'), 'utf8')).merge;
  assert.strictEqual(wideMerge.resolution, 'leave-open');
  assert.match(wideMerge.reason, /veto window is 72h/);

  const dflt = mainCheckoutWithRun({ staged: THREE });
  const b = baseDeps(dflt, [], { execFile: pendingGrantExec(dflt.root) });
  assert.strictEqual(await run(['--run', dflt.runDir, '--policy', 'console-auto'], b.d), 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dflt.runDir, 'console.json'), 'utf8')).merge.resolution, 'merge');
});

// #3358 AC3: a `grant-mode-audit` marker is plantable by anyone who can comment on
// the issue -- a backdated NONE-authored one must not mature a pending grant. The
// comment is passed over (same path as "no marker"), so the grant reads unknown-age.
const PLANTED_PENDING = (association) => JSON.stringify({
  labels: [{ name: 'auto:build' }, { name: 'auto:merge-pending' }],
  comments: [{
    body: '<!-- grant-mode-audit: date=2020-01-01T00:00:00Z auto-merge=pending -->',
    url: 'https://x/issues/7#c1', author: { login: 'eve' }, authorAssociation: association,
  }],
});

test('a planted backdated pending-grant marker does not mature a grant (#3358)', async () => {
  const fx = mainCheckoutWithRun({ staged: THREE });
  const exec = (cmd, args) => {
    if (cmd === 'git' && args[0] === 'rev-parse') return `${fx.root}\n`;
    if (cmd === 'gh' && args[0] === 'issue' && args[1] === 'view') return PLANTED_PENDING('NONE');
    if (cmd === 'git' && args[0] === 'apply') return '';
    throw new Error(`unexpected exec: ${cmd} ${args.join(' ')}`);
  };
  const { d } = baseDeps(fx, [], { execFile: exec });
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  const merge = JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8')).merge;
  assert.strictEqual(merge.resolution, 'leave-open');
  assert.match(merge.reason, /timestamp could not be determined/, 'the planted marker is passed over, so the grant reads unknown-age');
});

test('ghReadGrants: an untrusted pending-grant marker leaves pendingSince null and is named in skippedUntrusted (#3358)', () => {
  const g = ghReadGrants(() => PLANTED_PENDING('NONE'), '/unused')([7])[7];
  assert.deepStrictEqual(g.labels, ['auto:build', 'auto:merge-pending']);
  assert.strictEqual(g.pendingSince, null);
  assert.deepStrictEqual(g.skippedUntrusted, ['skipped marker comment https://x/issues/7#c1 by eve (NONE) — not an owner, member, or collaborator']);
});

test('ghReadGrants: the same marker authored MEMBER is that date, with nothing skipped (#3358)', () => {
  const g = ghReadGrants(() => PLANTED_PENDING('MEMBER'), '/unused')([7])[7];
  assert.strictEqual(g.pendingSince.toISOString(), '2020-01-01T00:00:00.000Z');
  assert.deepStrictEqual(g.skippedUntrusted, []);
});

test('ghReadGrants: a trusted marker counts when a later untrusted one is passed over; a non-marker NONE comment is silent (#3358)', () => {
  const raw = JSON.stringify({
    labels: ['auto:build', 'auto:merge-pending'],
    comments: [
      { body: '<!-- grant-mode-audit: date=2026-09-05T06:00:00Z auto-merge=pending -->', authorAssociation: 'OWNER' },
      { body: '<!-- grant-mode-audit: date=2026-09-06T06:00:00Z auto-merge=pending -->', url: 'https://x/c2', author: { login: 'eve' } },
      { body: 'unrelated chatter', url: 'https://x/c3', author: { login: 'eve' }, authorAssociation: 'NONE' },
    ],
  });
  const g = ghReadGrants(() => raw, '/unused')([7])[7];
  assert.strictEqual(g.pendingSince.toISOString(), '2026-09-05T06:00:00.000Z', 'the later untrusted marker must not win');
  assert.deepStrictEqual(g.skippedUntrusted, ['skipped marker comment https://x/c2 by eve (no association) — not an owner, member, or collaborator']);
});

test('a console.json already recording resolved: true re-renders and appends nothing (#1932 I3a)', async () => {
  const stored = {
    resolved: true, mode: 'auto-resolve', at: '2026-09-06T11:00:00.000Z', ceiling: 'unattended',
    items: [{ id: 'reflect-1.md', section: 'Queue writes', resolution: 'apply', reason: 'pre-checked Apply default (batched-item-drill.md)' }],
    merge: { resolution: 'merge', reason: 'every member carries auto:merge' },
  };
  const fx = mainCheckoutWithRun({ staged: THREE, consoleJson: `${JSON.stringify(stored, null, 2)}\n` });
  const rawBefore = fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8');
  const decisionsBefore = fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8');
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  assert.match(out(), /already records a resolved console/);
  assert.match(out(), /reflect-1\.md \| AUTO-RESOLVED: apply/);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), rawBefore, 'console.json is not rewritten');
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), decisionsBefore, 'nothing appended to decisions.md');
});

test('a console.json rendered on the PR and awaiting a human exits 5 and writes nothing (#1932 I3b)', async () => {
  const stored = {
    commentIds: ['IC_kwDO_primary'], prNumber: 42,
    items: [{ id: 'staged-5', kind: 'staged', summary: '2 severity:medium findings', stagedHash: 'a1b2c3' }],
    mergeCheckVerdict: 'needs-human',
  };
  const fx = mainCheckoutWithRun({ staged: THREE, consoleJson: `${JSON.stringify(stored, null, 2)}\n` });
  const rawBefore = fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8');
  const decisionsBefore = fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8');
  const { d, err } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 5);
  assert.match(err(), /rendered on PR #42/);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), rawBefore);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), decisionsBefore);
});

test('a PR-rendered console the reconciler already executed is reported, never re-resolved or rendered as undefined (#1932 N3)', async () => {
  const stored = {
    resolved: true, prNumber: 42, commentIds: ['IC_kwDO_primary'],
    items: [{ id: 'staged-5', kind: 'staged', summary: '2 severity:medium findings', stagedHash: 'a1b2c3', commentId: 'IC_kwDO_primary' }],
  };
  const fx = mainCheckoutWithRun({ staged: THREE, consoleJson: `${JSON.stringify(stored, null, 2)}\n` });
  const rawBefore = fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8');
  const decisionsBefore = fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8');
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  assert.match(out(), /rendered on PR #42 and already resolved there/);
  assert.match(out(), /staged-5/);
  assert.ok(!/undefined/.test(out()), out());
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), rawBefore);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), decisionsBefore);
});

test('--dry-run against a PR-rendered console warns instead of exiting 5, and still previews (#1932 N4)', async () => {
  const stored = { prNumber: 42, commentIds: ['IC_kwDO_primary'], items: [{ id: 'staged-5', kind: 'staged', summary: '2 findings' }], mergeCheckVerdict: 'needs-human' };
  const fx = mainCheckoutWithRun({ staged: THREE, consoleJson: `${JSON.stringify(stored, null, 2)}\n` });
  const rawBefore = fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8');
  const decisionsBefore = fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8');
  const { d, out, err } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto', '--dry-run'], d), 0);
  assert.match(err(), /awaiting a human — refusing to overwrite it/);
  assert.match(err(), /--dry-run — previewing anyway/);
  assert.match(out(), /AUTO-RESOLVED/, 'the preview still renders');
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), rawBefore);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), decisionsBefore);
});

test('an unparseable console.json fails closed with exit 5 rather than being clobbered (#1932 I3c)', async () => {
  const fx = mainCheckoutWithRun({ staged: THREE, consoleJson: '{ "resolved": true,' });
  const { d, err } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 5);
  assert.match(err(), /does not parse as JSON/);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), '{ "resolved": true,');
});

test('run config beats project policy: config.yml unattended over policy.yml trusted resolves (#1932 M9)', async () => {
  const fx = mainCheckoutWithRun({ autonomy: 'trusted', staged: THREE, runConfig: 'autonomy: unattended\n' });
  const { d } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8')).ceiling, 'unattended');
});

test('no policy.yml at all falls to the supervised default: exit 4, nothing written (#1932 M9)', async () => {
  const fx = mainCheckoutWithRun({ staged: THREE, writePolicy: false });
  const { d, err } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 4);
  assert.match(err(), /consoleAutoResolve/);
  assert.ok(!fs.existsSync(path.join(fx.runDir, 'console.json')));
});

test('trusted: exit 4 and nothing written (#1932 AC5)', async () => {
  const fx = mainCheckoutWithRun({ autonomy: 'trusted', staged: THREE });
  const before = fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8');
  const { d, err } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 4);
  assert.match(err(), /consoleAutoResolve/);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), before);
  assert.ok(!fs.existsSync(path.join(fx.runDir, 'console.json')));
});

// #3949 AC6: below `unattended` with no human, the resolver files nothing, drops
// nothing, and leaves every item unresolved — no console.json, so the archive
// guard (readConsoleState 'none' with staged items) refuses with
// console-never-rendered-staged-pending, a structurally-stuck reason reconcile
// escalates to a human (escalate-residue.js).
test('AC6: console-resolve.js below unattended exits 4, writes no console.json, and archival refuses', async () => {
  const { readConsoleState, decideArchiveCore, STRUCTURALLY_STUCK_REASONS } = require(path.join(PLUGIN_ROOT, 'bin', 'lib', 'reconcile', 'archive-merged.js'));
  for (const autonomy of ['supervised', 'trusted']) {
    const fx = mainCheckoutWithRun({ autonomy, staged: NEEDS });
    const calls = [];
    const { d, err } = baseDeps(fx, calls);
    assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 4, autonomy);
    assert.match(err(), /consoleAutoResolve/);
    assert.ok(!fs.existsSync(path.join(fx.runDir, 'console.json')), autonomy);
    assert.ok(!calls.some((c) => c[0] === 'gh'), 'no gh call');
    for (const [n, b] of Object.entries(NEEDS)) {
      assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'staged', n), 'utf8'), b, `${autonomy}: ${n} untouched`);
    }
    const consoleState = readConsoleState(fx.runDir);
    assert.strictEqual(consoleState, 'none', autonomy);
    const hasStagedPending = fs.readdirSync(path.join(fx.runDir, 'staged')).some((n) => !n.startsWith('.'));
    const decision = decideArchiveCore({ state: 'MERGED' }, consoleState, hasStagedPending);
    assert.deepStrictEqual(decision, { action: 'skip', reason: 'console-never-rendered-staged-pending' }, `${autonomy}: a merged run still refuses archival`);
    assert.ok(STRUCTURALLY_STUCK_REASONS.has(decision.reason), 'the refusal escalates to a human');
  }
});

test('--dry-run at unattended prints the table and writes nothing (#1932 AC5)', async () => {
  const fx = mainCheckoutWithRun({ staged: THREE });
  const before = fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8');
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto', '--dry-run'], d), 0);
  assert.match(out(), /AUTO-RESOLVED/);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), before);
  assert.ok(!fs.existsSync(path.join(fx.runDir, 'console.json')));
});

test('--json prints the result object instead of the table (#1932)', async () => {
  const fx = mainCheckoutWithRun({ staged: THREE });
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto', '--json'], d), 0);
  const parsed = JSON.parse(out());
  assert.strictEqual(parsed.items.length, 3);
  assert.ok(!('snapshot' in parsed), 'the snapshot is internal');
});

test('malformed: a policy other than console-auto exits 2 (#1932 Gotcha)', async () => {
  const fx = mainCheckoutWithRun();
  const { d } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'manual'], d), 2);
});

test('malformed: a --run that is not a directory exits 2 (#1932 Gotcha)', async () => {
  const fx = mainCheckoutWithRun();
  const { d } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', path.join(fx.runDir, 'nope'), '--policy', 'console-auto'], d), 2);
});

test('malformed: a missing --run exits 2 (#1932 Gotcha)', async () => {
  const fx = mainCheckoutWithRun();
  const { d } = baseDeps(fx, []);
  assert.strictEqual(await run(['--policy', 'console-auto'], d), 2);
});

test('a --run outside the main checkout exits 3 and writes nothing (#1932 AC5)', async () => {
  const fx = mainCheckoutWithRun();
  const shadow = scratchDir('console-resolve-shadow-');
  fs.mkdirSync(path.join(shadow, 'staged'));
  fs.writeFileSync(path.join(shadow, 'decisions.md'), '');
  const { d, err } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', shadow, '--policy', 'console-auto'], d), 3);
  assert.match(err(), /not anchored|missing/);
  assert.ok(!fs.existsSync(path.join(shadow, 'console.json')));
});

test('the merge is computed, never executed: no gh pr merge / git merge across a full run (#1932 Gotcha)', async () => {
  const fx = mainCheckoutWithRun({ staged: THREE });
  const calls = [];
  const { d } = baseDeps(fx, calls);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  for (const c of calls) {
    assert.ok(!(c[0] === 'gh' && c[1] === 'pr' && c[2] === 'merge'), `gh pr merge invoked: ${c.join(' ')}`);
    assert.ok(!(c[0] === 'git' && c[1] === 'merge'), `git merge invoked: ${c.join(' ')}`);
  }
  assert.ok(calls.some((c) => c[0] === 'gh' && c[1] === 'issue' && c[2] === 'view'), 'grants were read live');
});

test('a gh failure while reading grants leaves the PR open with reason grants-unreadable (#1932 AC3)', async () => {
  const fx = mainCheckoutWithRun({ staged: THREE });
  const { d } = baseDeps(fx, [], { execFile: (cmd, args) => { if (cmd === 'gh') throw new Error('gh: not logged in'); if (cmd === 'git' && args[0] === 'rev-parse') return `${fx.root}\n`; return ''; } });
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  const cj = JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'));
  assert.deepStrictEqual(cj.merge, { resolution: 'leave-open', reason: 'grants-unreadable' });
});

// #2007: flow/multispec-review-console.md's short-circuit fans this CLI out over one
// `--run {dir}` call per spec-{N}/ subdirectory plus the parent — never a single call over
// the whole tree. Each call is an independent process invocation over its own directory with
// no shared state, so one directory's failure (here: an unparseable console.json, the same
// exit-5 fail-closed case pinned above) cannot affect a sibling directory's own call. This is
// the mechanism the skill prose's "per-call isolation" instruction relies on — proved directly
// against the real CLI rather than asserted only in prose.
test('multi-spec fan-out isolation: one spec dir\'s unparseable console.json does not affect a sibling spec dir\'s own resolution (#2007)', async () => {
  const fx = mainCheckoutWithRun({ staged: THREE });
  // Build a second, independent run dir under the SAME main checkout root, simulating a
  // sibling `spec-{N}/` directory in a multi-spec parent run — same root, same policy.yml,
  // different `.claude-tweaks/pipelines/{id}` directory, so it is anchored under $RUN_ROOT
  // exactly as spec-1's fixture dir already is.
  const okDir = path.join(fx.root, '.claude-tweaks', 'pipelines', '2026-09-06T000000-record-8');
  fs.mkdirSync(path.join(okDir, 'staged'), { recursive: true });
  fs.mkdirSync(path.join(okDir, 'work'), { recursive: true });
  fs.writeFileSync(path.join(okDir, 'work', '8-spec.md'), '---\nrecord: 8\n---\n');
  fs.writeFileSync(path.join(okDir, 'decisions.md'), '');
  fs.writeFileSync(path.join(okDir, 'staged', 'wrap-up-memory-1.md'), 'm');

  // Mark the FIRST fixture dir's console.json as already-unparseable — this is what makes
  // that one directory's call fail with exit 5.
  fs.writeFileSync(path.join(fx.runDir, 'console.json'), '{ not json');

  const { d: badDeps, err: badErr } = baseDeps(fx, []);
  const badCode = await run(['--run', fx.runDir, '--policy', 'console-auto'], badDeps);
  assert.strictEqual(badCode, 5, 'the malformed directory fails closed');
  assert.match(badErr(), /does not parse as JSON/);

  // The sibling directory's own call is a separate process invocation with no shared state —
  // it must resolve normally regardless of the other call's failure, whichever order they run in.
  const { d: okDeps } = baseDeps(fx, []);
  const okCode = await run(['--run', okDir, '--policy', 'console-auto'], okDeps);
  assert.strictEqual(okCode, 0, 'the sibling directory is unaffected by the other call\'s failure');
  const okConsole = JSON.parse(fs.readFileSync(path.join(okDir, 'console.json'), 'utf8'));
  assert.strictEqual(okConsole.resolved, true);
  assert.strictEqual(okConsole.items.length, 1);

  // And the failed directory's own console.json is untouched (never clobbered) by the sibling's
  // successful call — each call only ever writes its own `--run` directory.
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), '{ not json');
});

// --- #3370: unresolved items survive the run's own final stop ---------------
// The 'Needs a human' block follows the table (never inside it), so the
// per-row AUTO-RESOLVED counts above stay valid.
const NEEDS = { 'review-13-record.md': 'x', 'review-debate-deviation.md': 'y', 'wrap-up-memory-1.md': 'm' };

test('unattended: an unmapped-prefix item and a contested item print a Needs a human block naming both (#3370)', async () => {
  const fx = mainCheckoutWithRun({ staged: NEEDS });
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  assert.match(out(), /Needs a human — 2 item\(s\)/);
  const after = out().slice(out().indexOf('Needs a human'));
  assert.ok(after.includes('review-13-record.md'), after);
  assert.ok(after.includes('review-debate-deviation.md'), after);
  assert.ok(after.includes('--ack --run'), after);
  const tail = after.trimEnd().split('\n');
  assert.strictEqual(tail[tail.length - 1], `  paths move when the run is archived; current paths: node "${PLUGIN_ROOT}/bin/console-residue.js" --run "${fx.runDir}"`);
  assert.ok(tail[tail.length - 2].includes('--ack --run'), 'the paths line follows the formatter lines');
  assert.ok(!after.includes('wrap-up-memory-1.md'), 'a resolved item is not residue');
  const tableOnly = out().slice(0, out().indexOf('Needs a human'));
  assert.ok(tableOnly.includes('wrap-up-memory-1.md'), 'the table still lists every item');
});

test('unattended: nothing is applied — pending/keep-staged stay, staged files are byte-identical (#3370 AC3.1)', async () => {
  const fx = mainCheckoutWithRun({ staged: NEEDS });
  const { d } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  const cj = JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'));
  assert.strictEqual(cj.items.find((i) => i.id === 'review-13-record.md').resolution, 'pending');
  assert.strictEqual(cj.items.find((i) => i.id === 'review-debate-deviation.md').resolution, 'keep-staged');
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'staged', 'review-13-record.md'), 'utf8'), 'x');
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'staged', 'review-debate-deviation.md'), 'utf8'), 'y');
});

test('unattended: no unresolved items prints no Needs a human block (#3370)', async () => {
  const fx = mainCheckoutWithRun({ staged: THREE });
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  assert.ok(!/Needs a human/.test(out()), out());
});

test('--dry-run prints the Needs a human block too and writes nothing (#3370)', async () => {
  const fx = mainCheckoutWithRun({ staged: NEEDS });
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto', '--dry-run'], d), 0);
  assert.match(out(), /Needs a human — 2 item\(s\)/);
  assert.ok(!fs.existsSync(path.join(fx.runDir, 'console.json')));
});

test('--json carries unresolved: the two items when present, [] when none (#3370)', async () => {
  const withResidue = mainCheckoutWithRun({ staged: NEEDS });
  const a = baseDeps(withResidue, []);
  assert.strictEqual(await run(['--run', withResidue.runDir, '--policy', 'console-auto', '--json'], a.d), 0);
  assert.deepStrictEqual(JSON.parse(a.out()).unresolved.map((i) => i.id).sort(), ['review-13-record.md', 'review-debate-deviation.md']);
  const clean = mainCheckoutWithRun({ staged: THREE });
  const b = baseDeps(clean, []);
  assert.strictEqual(await run(['--run', clean.runDir, '--policy', 'console-auto', '--json'], b.d), 0);
  assert.deepStrictEqual(JSON.parse(b.out()).unresolved, []);
});

test('an already-resolved console.json re-renders the Needs a human block too, and only for unresolved items (#3370)', async () => {
  const stored = {
    resolved: true, mode: 'auto-resolve', at: '2026-09-06T11:00:00.000Z', ceiling: 'unattended',
    items: [
      { id: 'wrap-up-memory-1.md', section: 'Memory updates', resolution: 'apply', reason: 'pre-checked Apply default (batched-item-drill.md)' },
      { id: 'review-13-record.md', section: 'Pending review', resolution: 'pending', reason: 'unmapped-prefix' },
    ],
    merge: { resolution: 'leave-open', reason: 'lacks auto:merge' },
  };
  const fx = mainCheckoutWithRun({ staged: NEEDS, consoleJson: `${JSON.stringify(stored, null, 2)}\n` });
  const rawBefore = fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8');
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  assert.match(out(), /already records a resolved console/);
  assert.match(out(), /Needs a human — 1 item\(s\)/);
  const after = out().slice(out().indexOf('Needs a human'));
  assert.ok(after.includes('review-13-record.md') && after.includes('--ack --run'), after);
  assert.ok(!after.includes('wrap-up-memory-1.md'), 'a resolved item is not residue');
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), rawBefore, 'console.json is not rewritten');
});

// #3772: a fresh resolve builds its items from the current staged/ listing, so only a
// re-rendered console.json can carry an unresolved item whose staged file has vanished.
function storedConsole(ids) {
  return `${JSON.stringify({
    resolved: true, mode: 'auto-resolve', at: '2026-09-06T11:00:00.000Z', ceiling: 'unattended',
    items: ids.map((id) => ({ id, section: 'Pending review', resolution: 'pending', reason: 'unmapped-prefix' })),
    merge: { resolution: 'leave-open', reason: 'lacks auto:merge' },
  }, null, 2)}\n`;
}

test('AC3.6: a re-rendered console counts only items whose staged file still exists (#3772)', async () => {
  const fx = mainCheckoutWithRun({ staged: { 'review-13-record.md': 'x' }, consoleJson: storedConsole(['review-13-record.md', 'review-14-record.md']) });
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  assert.match(out(), /Needs a human — 1 item\(s\)/);
  const after = out().slice(out().indexOf('Needs a human'));
  assert.ok(after.includes('review-13-record.md'), after);
  const notCounted = after.split('\n').filter((l) => l.startsWith('  not counted — '));
  assert.strictEqual(notCounted.length, 1, after);
  assert.ok(notCounted[0].includes('review-14-record.md'), notCounted[0]);
});

test('AC3.6: a re-rendered console whose every unresolved item is missing prints no Needs a human block (#3772)', async () => {
  const fx = mainCheckoutWithRun({ staged: {}, consoleJson: storedConsole(['review-13-record.md', 'review-14-record.md']) });
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  assert.match(out(), /already records a resolved console/);
  assert.ok(!/Needs a human/.test(out()), out());
});

// #3679: the stacked check (#3290) is wired into resolveAll via checkPatchStack(cwd()). Both
// patches are real `git diff` captures of f.txt in throwaway fixture repos — never hand-typed hunks.
const STACK_BASE = ['l1', 'l2', 'l3', 'l4', 'anchor', 'a1', 'a2', 'a3'].join('\n') + '\n';
const STACK_ENV = gitEnv();

function captureInsertAboveAnchor(tag) {
  const dir = scratchDir('console-resolve-capture-');
  try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', env: STACK_ENV, stdio: ['ignore', 'pipe', 'ignore'] });
    git('init', '-q'); writeIdentity(dir, { name: 't', email: 't@example.invalid' });
    fs.writeFileSync(path.join(dir, 'f.txt'), STACK_BASE);
    git('add', 'f.txt'); git('commit', '-q', '-m', 'base');
    fs.writeFileSync(path.join(dir, 'f.txt'), STACK_BASE.replace('anchor\n', `${tag}a\n${tag}b\nanchor\n`));
    return git('diff');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('AC1.1: run() wires the stacked check — a same-anchor pair the per-patch check passes resolves the second to stale (#3290)', async () => {
  const preamble = 'Target: f.txt\nInvariant: x\nFinding: low x — y\nStaged-at: abc\n\n';
  const fx = mainCheckoutWithRun({ staged: {
    'review-1.patch': preamble + captureInsertAboveAnchor('new1'),
    'review-2.patch': preamble + captureInsertAboveAnchor('new2'),
  } });
  fs.writeFileSync(path.join(fx.root, 'f.txt'), STACK_BASE);
  // Without the wiring, the per-patch fallback (`gitApplyCheck`, answered ok by fakeExec) passes both
  // patches, so only the stacked check can flag review-2. In the wired run the solo check is never
  // called (resolve.js:247-249).
  const { d } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  const cj = JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'));
  const resolution = (id) => cj.items.find((i) => i.id === id).resolution;
  assert.strictEqual(resolution('review-1.patch'), 'apply');
  assert.strictEqual(resolution('review-2.patch'), 'stale');
});

test('AC1.1: checkPatchStack fails closed when the walk cannot run', () => {
  const v = checkPatchStack(path.join(os.tmpdir(), 'no-such-worktree-3679'))(['/x/staged/a.patch', '/x/staged/b.patch']);
  assert.deepStrictEqual(Object.keys(v), ['a.patch', 'b.patch']);
  for (const k of Object.keys(v)) {
    assert.strictEqual(v[k].ok, false);
    assert.match(v[k].error, /^stacked check could not run: /);
  }
  assert.deepStrictEqual(checkPatchStack('anything')([]), {});
});

// #4170: a Queue-writes item resolved `apply` whose write then failed is rewritten keep-staged, so it
// re-surfaces as residue; a planned can't-tell filing that never ran re-surfaces as filing-pending.
const { readRunResidue, formatResidueLines } = require('../../../plugin/bin/lib/console/residue');
const QUEUE_WRITE = { 'leftover-1.md': 'Title: x\n\nbody\n' };
const SET_ITEM = (runDir, over = []) => ['--run', runDir, '--set-item', 'leftover-1.md', '--resolution', 'keep-staged', '--reason', 'record create failed (exit 1)', ...over];
const readConsole = (runDir) => JSON.parse(fs.readFileSync(path.join(runDir, 'console.json'), 'utf8'));

test('AC1.1: a Queue-writes item whose execution failed ends keep-staged in console.json and readRunResidue reports it (#4170)', async () => {
  const fx = mainCheckoutWithRun({ staged: QUEUE_WRITE });
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], baseDeps(fx, []).d), 0);
  assert.strictEqual(readConsole(fx.runDir).items[0].resolution, 'apply');
  const set = baseDeps(fx, []);
  assert.strictEqual(await run(SET_ITEM(fx.runDir), set.d), 0);
  assert.match(set.out(), /^console-resolve\.js: leftover-1\.md rewritten apply → keep-staged in .*console\.json$/m);
  const item = readConsole(fx.runDir).items[0];
  assert.strictEqual(item.resolution, 'keep-staged');
  assert.strictEqual(item.rewrittenFrom, 'apply');
  const decisions = fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8');
  assert.match(decisions, /Console item leftover-1\.md \(Queue writes\): rewritten apply → keep-staged after execution — record create failed \(exit 1\)\. Reversibility: n\/a\.$/m);
  const found = readRunResidue(fx.runDir);
  assert.deepStrictEqual(found.consoles[0].items.map((i) => i.id), ['leftover-1.md']);
  const lines = formatResidueLines({ dir: fx.runDir, consoles: found.consoles, missingOnly: found.missingOnly }, { pluginRoot: PLUGIN_ROOT });
  assert.ok(lines.includes(`    cat "${path.join(fx.runDir, 'staged', 'leftover-1.md')}"`), lines.join('\n'));
});

test('AC4.1: a successful Queue write keeps apply and leaves no residue (#4170)', async () => {
  const fx = mainCheckoutWithRun({ staged: QUEUE_WRITE });
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], baseDeps(fx, []).d), 0);
  assert.strictEqual(readConsole(fx.runDir).items[0].resolution, 'apply');
  assert.deepStrictEqual(readRunResidue(fx.runDir).consoles, []);
});

test('AC3.1: a console whose can\'t-tell filings never ran reports the planned filing, and the re-render names the default-selection re-run (#4170)', async () => {
  const { resolveTiebreak } = require(path.join(PLUGIN_ROOT, 'bin', 'lib', 'tiebreak'));
  const { formatEntry, appendEntry } = require(path.join(PLUGIN_ROOT, 'bin', 'lib', 'log-decision', 'append'));
  const tbNow = new Date(2026, 9, 24, 10, 0, 0);
  const finding = { lens: '3a', path: 'src/a.js', line: 9, claim: 'claim one', reporterSeverity: 'medium', kind: 'unconfirmed' };
  const r = resolveTiebreak(finding, 'Verdict: cant-tell\nSeverity: medium\nRecommendation: file\nSTATUS: DONE', { readFile: () => '', now: tbNow });
  const entry = formatEntry({ status: r.logStatus, now: tbNow, step: r.logStep, text: r.logText, reversibility: 'high' });
  const fx = mainCheckoutWithRun({ decisions: `${entry}\n` });
  const first = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], first.d), 0);
  assert.ok(!/Needs a human/.test(first.out()), first.out());
  const cj = readConsole(fx.runDir);
  const pending = readRunResidue(fx.runDir).consoles[0].items;
  assert.strictEqual(pending.length, 1);
  assert.strictEqual(pending[0].id, `tiebreak:${r.id}`);
  assert.strictEqual(pending[0].resolution, 'filing-pending');
  const second = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], second.d), 0);
  assert.match(second.out(), /Needs a human — 1 item\(s\)/);
  assert.ok(second.out().includes('--out-dir <dir> --digest-comments <comments.json>') && !second.out().includes('--only'), second.out());
  appendEntry({ runDir: fx.runDir, section: '/wrap-up', entry: formatEntry({ status: 'AUTO', now: tbNow, step: 'Review Console', text: `tiebreak:${r.id} filed as #501 (work-fingerprint ${cj.filings[0].fingerprint})`, reversibility: 'high' }) });
  assert.deepStrictEqual(readRunResidue(fx.runDir).consoles, []);
});

test('AC3.1 (old shape): a previous-release console with a drop item in `filings` stays filing-pending, then clears on the digested line (#4679)', () => {
  const { formatEntry, appendEntry } = require(path.join(PLUGIN_ROOT, 'bin', 'lib', 'log-decision', 'append'));
  const consoleJson = `${JSON.stringify({
    resolved: true,
    mode: 'auto-resolve',
    items: [{ id: 'tiebreak:a1', section: 'Low-confidence findings', resolution: 'filed', reason: 'r', tiebreak: { recommendation: 'drop' } }],
    filings: [{ item: 'tiebreak:a1', fingerprint: 'consolefinding-0123abcd', title: 't' }],
  })}\n`;
  const fx = mainCheckoutWithRun({ consoleJson });
  assert.deepStrictEqual(readRunResidue(fx.runDir).consoles[0].items.map((i) => i.resolution), ['filing-pending']);
  appendEntry({ runDir: fx.runDir, section: '/wrap-up', entry: formatEntry({ status: 'AUTO', now: new Date(2026, 9, 24, 10, 0, 0), step: 'Queue write', text: 'tiebreak:a1 digested (work-fingerprint consolefinding-0123abcd)', reversibility: 'n/a' }) });
  assert.deepStrictEqual(readRunResidue(fx.runDir).consoles, []);
});

test('--set-item needs no unattended ceiling (#4170)', async () => {
  const fx = mainCheckoutWithRun({ autonomy: 'trusted', consoleJson: `${JSON.stringify({ resolved: true, mode: 'auto-resolve', items: [{ id: 'leftover-1.md', section: 'Queue writes', resolution: 'apply', reason: 'r' }] })}\n` });
  assert.strictEqual(await run(SET_ITEM(fx.runDir), baseDeps(fx, []).d), 0);
  assert.strictEqual(readConsole(fx.runDir).items[0].resolution, 'keep-staged');
});

test('--set-item on an item already keep-staged says so, logs nothing, exits 0 (#4170)', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: `${JSON.stringify({ resolved: true, mode: 'auto-resolve', items: [{ id: 'leftover-1.md', section: 'Queue writes', resolution: 'keep-staged', reason: 'r' }] })}\n` });
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(SET_ITEM(fx.runDir), d), 0);
  assert.match(out(), /already keep-staged — nothing rewritten/);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), '');
});

const REF_ITEM = (over = {}) => `${JSON.stringify({ resolved: true, mode: 'auto-resolve', items: [{ id: 'wrap-up-reference-1.md', section: 'Reference repairs', resolution: 'approve', reason: 'stance', ...over }] })}\n`;
const SET_PENDING = (runDir, id = 'wrap-up-reference-1.md') => ['--run', runDir, '--set-item', id, '--resolution', 'pending', '--reason', 'reference-repair-stale'];

test('#4636: --set-item rewrites a Reference repairs approve to pending after its diff stopped applying, and logs it', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: REF_ITEM() });
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(SET_PENDING(fx.runDir), d), 0);
  assert.match(out(), /^console-resolve\.js: wrap-up-reference-1\.md rewritten approve → pending in .*console\.json$/m);
  const item = readConsole(fx.runDir).items[0];
  assert.strictEqual(item.resolution, 'pending');
  assert.strictEqual(item.reason, 'reference-repair-stale');
  assert.strictEqual(item.rewrittenFrom, 'approve');
  assert.match(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), /Console item wrap-up-reference-1\.md \(Reference repairs\): rewritten approve → pending after execution — reference-repair-stale\. Reversibility: n\/a\.$/m);
});

test('#4636: --set-item refuses pending for an approve item outside Reference repairs, exit 5, console.json untouched', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: REF_ITEM({ id: 'wrap-up-skill-1.md', section: 'Skill updates' }) });
  const before = fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8');
  const { d, err } = baseDeps(fx, []);
  assert.strictEqual(await run(SET_PENDING(fx.runDir, 'wrap-up-skill-1.md'), d), 5);
  assert.match(err(), /in section Skill updates, not rewritable to pending \(only a Reference repairs item\) — nothing written/);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), before);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), '');
});

const DD_ITEM = (id = 'design-decision-3.md') => `${JSON.stringify({ resolved: true, mode: 'auto-resolve', items: [{ id, section: 'Pending review', resolution: 'pending', reason: 'design-decision-human-remedy' }] })}\n`;
const SET_DISMISSED = (runDir, id = 'design-decision-3.md', reason = 'no-record-needed') => ['--run', runDir, '--set-item', id, '--resolution', 'dismissed', '--reason', reason];

test('AC9.1/AC9.2: --set-item dismisses a pending design-decision item and console-residue no longer lists it (#6749)', async () => {
  const fx = mainCheckoutWithRun({ staged: { 'design-decision-3.md': 'x' }, consoleJson: DD_ITEM() });
  assert.deepStrictEqual(readRunResidue(fx.runDir).consoles[0].items.map((i) => [i.id, i.resolution]), [['design-decision-3.md', 'pending']]);
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(SET_DISMISSED(fx.runDir), d), 0);
  assert.match(out(), /^console-resolve\.js: design-decision-3\.md rewritten pending → dismissed in .*console\.json$/m);
  const item = readConsole(fx.runDir).items[0];
  assert.strictEqual(item.resolution, 'dismissed');
  assert.strictEqual(item.reason, 'no-record-needed');
  // One entry, KEPT-PROMPT: a human decided, so never AUTO (final review M3).
  const entries = fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8').split('\n').filter((l) => l.startsWith('- '));
  assert.strictEqual(entries.length, 1);
  assert.match(entries[0], /^- KEPT-PROMPT \d{2}:\d{2}:\d{2} — Review Console: Console item design-decision-3\.md \(Pending review\): dismissed by a human — no-record-needed\./);
  assert.deepStrictEqual(readRunResidue(fx.runDir).consoles, []);
});

test('AC9.2: --set-item dismissed on another prefix exits 5 and writes nothing (#6749)', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: DD_ITEM('sdd-ruling-1.md') });
  const before = fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8');
  const { d, err } = baseDeps(fx, []);
  assert.strictEqual(await run(SET_DISMISSED(fx.runDir, 'sdd-ruling-1.md'), d), 5);
  assert.match(err(), /not a design-decision-\* item, not rewritable to dismissed .* — nothing written/);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), before);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), '');
});

test('#6749: --set-item dismissed with a reason other than no-record-needed exits 5 and writes nothing', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: DD_ITEM() });
  const before = fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8');
  const { d, err } = baseDeps(fx, []);
  assert.strictEqual(await run(SET_DISMISSED(fx.runDir, 'design-decision-3.md', 'other'), d), 5);
  assert.match(err(), /a dismissed rewrite takes only reason no-record-needed — nothing written/);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), before);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), '');
});

test('--set-item whose decisions.md entry cannot be written exits 3 naming the landed rewrite (#4170)', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: `${JSON.stringify({ resolved: true, mode: 'auto-resolve', items: [{ id: 'leftover-1.md', section: 'Queue writes', resolution: 'apply', reason: 'r' }] })}\n` });
  fs.rmSync(path.join(fx.runDir, 'decisions.md'));
  fs.mkdirSync(path.join(fx.runDir, 'decisions.md'));
  const { d, err } = baseDeps(fx, []);
  assert.strictEqual(await run(SET_ITEM(fx.runDir), d), 3);
  assert.match(err(), /^console-resolve\.js: leftover-1\.md rewritten apply → keep-staged in .*console\.json, but the decisions\.md entry could not be written \(.+\)$/m);
  assert.strictEqual(readConsole(fx.runDir).items[0].resolution, 'keep-staged');
});

const NO_POSIX_PERMISSIONS = chmodDenialSkip('a root runner ignores directory mode bits');
test('--set-item whose console.json write throws exits 3 naming the file and leaves it untouched (#4170)', NO_POSIX_PERMISSIONS, async (t) => {
  const fx = mainCheckoutWithRun({ consoleJson: `${JSON.stringify({ resolved: true, mode: 'auto-resolve', items: [{ id: 'leftover-1.md', section: 'Queue writes', resolution: 'apply', reason: 'r' }] })}\n` });
  const consolePath = path.join(fx.runDir, 'console.json');
  const before = fs.readFileSync(consolePath, 'utf8');
  fs.chmodSync(fx.runDir, 0o555);
  t.after(() => fs.chmodSync(fx.runDir, 0o755));
  const { d, err } = baseDeps(fx, []);
  assert.strictEqual(await run(SET_ITEM(fx.runDir), d), 3);
  assert.match(err(), /^console-resolve\.js: could not write .*console\.json: .+$/m);
  assert.strictEqual(fs.readFileSync(consolePath, 'utf8'), before);
});

test('--set-item refusals exit 5 and write nothing (#4170)', async () => {
  const none = mainCheckoutWithRun();
  const a = baseDeps(none, []);
  assert.strictEqual(await run(SET_ITEM(none.runDir), a.d), 5);
  assert.match(a.err(), /no console\.json — nothing written/);
  assert.ok(!fs.existsSync(path.join(none.runDir, 'console.json')));
  const fx = mainCheckoutWithRun({ staged: QUEUE_WRITE });
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], baseDeps(fx, []).d), 0);
  const bytes = fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8');
  const decisions = fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8');
  const b = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--set-item', 'nope.md', '--resolution', 'keep-staged', '--reason', 'x'], b.d), 5);
  assert.match(b.err(), /no item nope\.md — nothing written/);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), bytes);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), decisions);
});

test('--set-item malformed invocations exit 2 (#4170)', async () => {
  const fx = mainCheckoutWithRun({ staged: QUEUE_WRITE });
  const shapes = [
    ['--run', fx.runDir, '--set-item', 'leftover-1.md', '--resolution', 'keep-staged'],
    ['--run', fx.runDir, '--set-item', 'leftover-1.md', '--reason', 'x'],
    ['--run', fx.runDir, '--set-item', 'leftover-1.md', '--resolution', 'keep-staged', '--reason', ''],
    ['--run', fx.runDir, '--set-item', '', '--resolution', 'keep-staged', '--reason', 'x'],
    ['--run', fx.runDir, '--set-item', 'leftover-1.md', '--resolution', 'apply', '--reason', 'x'],
    SET_ITEM(fx.runDir, ['--policy', 'console-auto']),
    SET_ITEM(fx.runDir, ['--dry-run']),
    SET_ITEM(fx.runDir, ['--json']),
    ['--run', fx.runDir, '--policy', 'console-auto', '--resolution', 'keep-staged'],
    ['--run', fx.runDir, '--policy', 'console-auto', '--reason', 'x'],
  ];
  for (const argv of shapes) {
    const { d, err } = baseDeps(fx, []);
    assert.strictEqual(await run(argv, d), 2, argv.join(' '));
    assert.match(err(), /usage: console-resolve\.js --run <dir> --policy console-auto/, argv.join(' '));
  }
  assert.ok(!fs.existsSync(path.join(fx.runDir, 'console.json')));
});

test('--set-item with a --run outside the main checkout exits 3 (#4170)', async () => {
  const fx = mainCheckoutWithRun();
  const shadow = scratchDir('console-resolve-shadow-');
  fs.mkdirSync(path.join(shadow, 'staged'));
  fs.writeFileSync(path.join(shadow, 'decisions.md'), '');
  fs.writeFileSync(path.join(shadow, 'console.json'), `${JSON.stringify({ mode: 'auto-resolve', items: [{ id: 'leftover-1.md', resolution: 'apply' }] })}\n`);
  const { d, err } = baseDeps(fx, []);
  assert.strictEqual(await run(SET_ITEM(shadow), d), 3);
  assert.match(err(), /not anchored|missing/);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(shadow, 'console.json'), 'utf8')).items[0].resolution, 'apply');
});

test('AC1.1: an unattended needs-human-decision ruling lands in console.json as pending and appears in console-residue.js --run output (#4587)', async () => {
  const ruling = 'Title: ruling\nKind: sdd-ruling\nRuling: Task 2: Ruling: wait on a human — cheaper — costs a re-read\nDefers: yes\nDefer-reason: needs-human-decision\nStaged-at: abc123\nLedger: docs/plans/x-ledger.md#5\n\nratify / reverse\n';
  const fx = mainCheckoutWithRun({ staged: { 'sdd-ruling-1.md': ruling } });
  const { d } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  const cj = JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'));
  const item = cj.items.find((i) => i.id === 'sdd-ruling-1.md');
  assert.strictEqual(item.resolution, 'pending');
  assert.strictEqual(item.reason, 'sdd-ruling-needs-human-decision');
  let residueOut = '';
  const residueCode = require(path.join(PLUGIN_ROOT, 'bin', 'console-residue.js')).run(['--run', fx.runDir], {
    cwd: () => fx.root, mainRoot: fx.root, now: () => Date.parse('2026-09-06T12:00:00Z'), pluginRoot: '/plug',
    stdout: (s) => { residueOut += s; }, stderr: () => {},
  });
  assert.strictEqual(residueCode, 0, residueOut);
  assert.ok(residueOut.includes('  - sdd-ruling-1.md — Pending review: pending (sdd-ruling-needs-human-decision)'), residueOut);
});

test('#4636: console-resolve.js reads merge-sensitive-paths from policy and holds a repair the diff shows on one', async () => {
  const text = 'Hold: no\n\ndiff --git a/docs/a.md b/docs/a.md\n--- a/docs/a.md\n+++ b/docs/a.md\n@@ -1 +1 @@\n-old\n+new\n';
  const outcome = async (policyExtra) => {
    const fx = mainCheckoutWithRun({ staged: { 'wrap-up-reference-1.md': text }, policyExtra });
    fs.writeFileSync(path.join(fx.runDir, 'engine-state.json'), JSON.stringify({ results: { references: { result: 'findings', findings: [{ targetPath: 'docs/a.md', action: 'staged', stagePath: path.join(fx.runDir, 'staged', 'wrap-up-reference-1.md'), hold: false }] } } }));
    const { d } = baseDeps(fx, []);
    assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
    return JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8')).items.find((i) => i.id === 'wrap-up-reference-1.md');
  };
  assert.strictEqual((await outcome('')).resolution, 'approve');
  assert.strictEqual((await outcome('merge-sensitive-paths: plugin/**\n')).resolution, 'approve');
  const held = await outcome('merge-sensitive-paths: plugin/**,docs/**\n');
  assert.strictEqual(held.resolution, 'pending');
  assert.strictEqual(held.reason, 'reference-repair-held');
});

test('#4636: --check-repair runs the floor on a named file, writing nothing', async () => {
  const fx = mainCheckoutWithRun({ staged: {}, policyExtra: 'merge-sensitive-paths: plugin/**\n' });
  const file = (name, text) => { const p = path.join(fx.runDir, name); fs.writeFileSync(p, text); return p; };
  const diff = (p) => `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1 +1 @@\n-old\n+new\n`;
  const check = async (p) => { const { d, out } = baseDeps(fx, []); const code = await run(['--run', fx.runDir, '--check-repair', p], d); return { code, out: out() }; };
  const clean = await check(file('clean.md', `Hold: no\n\n${diff('docs/a.md')}`));
  assert.strictEqual(clean.code, 0);
  assert.match(clean.out, /console-resolve\.js: .*clean\.md clear/);
  const sensitive = await check(file('sensitive.md', diff('plugin/a.md')));
  assert.strictEqual(sensitive.code, 5);
  assert.match(sensitive.out, /reference-repair-held/);
  assert.match(sensitive.out, /hit plugin\/a\.md \(merge-sensitive\)/, 'names the path and why');
  const test_ = await check(file('test.md', diff('tests/a.test.js')));
  assert.strictEqual(test_.code, 5);
  assert.match(test_.out, /reference-repair-held/);
  assert.match(test_.out, /hit tests\/a\.test\.js \(test file\)/, 'names the path and why');
  const none = await check(file('none.md', 'no diff'));
  assert.strictEqual(none.code, 5);
  assert.match(none.out, /reference-repair-unclassified/);
  assert.doesNotMatch(none.out, /\bhit /, 'an unclassified file names no hit');
  const gone = await check(path.join(fx.runDir, 'absent.md'));
  assert.strictEqual(gone.code, 5);
  assert.match(gone.out, /reference-repair-unreadable/);
  assert.ok(!fs.existsSync(path.join(fx.runDir, 'console.json')), 'writes no console');
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), '', 'logs nothing');
});

test('#4636: --check-repair needs no unattended ceiling', async () => {
  const fx = mainCheckoutWithRun({ autonomy: 'supervised' });
  const p = path.join(fx.runDir, 'clean.md');
  fs.writeFileSync(p, 'diff --git a/docs/a.md b/docs/a.md\n--- a/docs/a.md\n+++ b/docs/a.md\n@@ -1 +1 @@\n-old\n+new\n');
  assert.strictEqual(await run(['--run', fx.runDir, '--check-repair', p], baseDeps(fx, []).d), 0);
});

test('#4636: --check-repair holds a clean diff as unclassified when the policy read throws', async () => {
  const fx = mainCheckoutWithRun({ staged: {} });
  const p = path.join(fx.runDir, 'clean.md');
  fs.writeFileSync(p, 'Hold: no\n\ndiff --git a/docs/a.md b/docs/a.md\n--- a/docs/a.md\n+++ b/docs/a.md\n@@ -1 +1 @@\n-old\n+new\n');
  const control = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--check-repair', p], control.d), 0, 'the same file is clear when the policy reads');
  // run() reads the cwd dep once to anchor --run; the second read is the policy read's own.
  let reads = 0;
  const { d, out } = baseDeps(fx, [], { cwd: () => { reads += 1; if (reads > 1) throw new Error('simulated policy read failure'); return fx.root; } });
  assert.strictEqual(await run(['--run', fx.runDir, '--check-repair', p], d), 5);
  assert.ok(reads > 1, 'the policy read was reached');
  assert.match(out(), /reference-repair-unclassified/);
  assert.match(out(), /merge-sensitive-paths policy could not be read/, 'the unreadable policy is named, not left to look like a bad diff');
  assert.doesNotMatch(control.out(), /could not be read/, 'a readable policy prints no such note');
});

test('#4636: --check-repair --full re-runs the whole hold rule on a staged file', async () => {
  const fx = mainCheckoutWithRun({ staged: {}, policyExtra: '' });
  const diff = 'diff --git a/docs/a.md b/docs/a.md\n--- a/docs/a.md\n+++ b/docs/a.md\n@@ -1 +1 @@\n-old\n+new\n';
  const stagedPath = path.join(fx.runDir, 'staged', 'wrap-up-reference-1.md');
  fs.mkdirSync(path.dirname(stagedPath), { recursive: true });
  const state = (hold) => fs.writeFileSync(path.join(fx.runDir, 'engine-state.json'), JSON.stringify({ results: { references: { result: 'findings', findings: [{ targetPath: 'docs/a.md', action: 'staged', stagePath: stagedPath, hold }] } } }));
  const check = async (args) => { const { d, out } = baseDeps(fx, []); const code = await run(['--run', fx.runDir, '--check-repair', ...args], d); return { code, out: out() }; };
  state(false);
  fs.writeFileSync(stagedPath, `Hold: no\n\n${diff}`);
  assert.strictEqual((await check([stagedPath, '--full'])).code, 0, 'header, JSON and floor all clear');
  fs.writeFileSync(stagedPath, `Hold: yes\nHeld: causal set\n\n${diff}`);
  assert.strictEqual((await check([stagedPath])).code, 0, 'the floor alone reads a clean diff as clear');
  const rewritten = await check([stagedPath, '--full']);
  assert.strictEqual(rewritten.code, 5, 'a rewrite to Hold: yes over a clean diff is not clear');
  assert.match(rewritten.out, /reference-repair-held/);
  fs.writeFileSync(stagedPath, `Hold: no\n\n${diff}`);
  state(true);
  assert.strictEqual((await check([stagedPath, '--full'])).code, 5, 'a JSON hold of true holds');
  fs.rmSync(path.join(fx.runDir, 'engine-state.json'));
  const noState = await check([stagedPath, '--full']);
  assert.strictEqual(noState.code, 5);
  assert.match(noState.out, /reference-repair-unclassified/);
  fs.writeFileSync(path.join(fx.runDir, 'engine-state.json'), '{not json');
  const badState = await check([stagedPath, '--full']);
  assert.strictEqual(badState.code, 5, 'an unparseable engine-state.json reads as absent');
  assert.match(badState.out, /reference-repair-unclassified/);
  const outside = path.join(fx.runDir, 'wrap-up-reference-1.md');
  fs.writeFileSync(outside, `Hold: no\n\n${diff}`);
  assert.strictEqual((await check([outside, '--full'])).code, 2, '--full reads only a file in the run\'s staged/');
  assert.throws(() => parseArgs(['--run', 'd', '--full']), /--full/);
});

test('#4636: --check-repair refuses the other shapes\' flags', () => {
  for (const extra of [['--policy', 'console-auto'], ['--dry-run'], ['--json'], ['--set-item', 'x'], ['--set-item', 'x', '--resolution', 'pending', '--reason', 'r'], ['--resolution', 'pending'], ['--reason', 'r']]) {
    assert.throws(() => parseArgs(['--run', 'd', '--check-repair', 'f', ...extra]), /--check-repair/);
  }
  assert.throws(() => parseArgs(['--run', 'd', '--check-repair', '']), /--check-repair/);
});

test('#4636: --check-repair with a --run outside the main checkout exits 3', async () => {
  const fx = mainCheckoutWithRun();
  const shadow = scratchDir('console-resolve-shadow-');
  const p = path.join(shadow, 'x.md');
  fs.writeFileSync(p, 'diff --git a/docs/a.md b/docs/a.md\n--- a/docs/a.md\n+++ b/docs/a.md\n@@ -1 +1 @@\n-old\n+new\n');
  const { d, out } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', shadow, '--check-repair', p], d), 3);
  assert.strictEqual(out(), '', 'a refused anchor never prints clear');
});

// ---- #5833: --recheck-merge ----

const { verdictText } = require('../../../plugin/bin/lib/dispatch/merge-verdict');
const { formatEntry } = require('../../../plugin/bin/lib/log-decision/append');

const RM_NOW = new Date(2026, 8, 6, 12, 0, 0);
const rmLine = (n, verdict) => formatEntry({ status: 'AUTO', now: RM_NOW, step: 'Auto-merge short-circuit', text: verdictText(n, verdict), reversibility: 'n/a' });
const rmUnparsed = (n) => rmLine(n).replace(/\. Reversibility: n\/a\./, ' — extra. Reversibility: n/a.');
const MERGE_JSON = (extra = {}) => `${JSON.stringify({ resolved: true, mode: 'auto-resolve', merge: { resolution: 'merge', reason: 'every member carries auto:build with auto:merge; no needs-human verdict' }, ...extra }, null, 2)}\n`;
const recheckLines = (fx) => fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8').split('\n').filter((l) => /Merge re-check:/.test(l));

async function recheck(fx) {
  const { d, out, err } = baseDeps(fx, []);
  const code = await run(['--run', fx.runDir, '--recheck-merge'], d);
  return { code, out: out(), err: err() };
}

test('AC1.1: a needs-human verdict logged after console.json recorded merge — --recheck-merge resolves leave-open, rewrites console.json, logs one line', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: MERGE_JSON(), decisions: `${rmLine(7, 'needs-human')}\n` });
  const r = await recheck(fx);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /recheck-merge leave-open — /);
  const data = JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'));
  assert.strictEqual(data.merge.resolution, 'leave-open');
  assert.strictEqual(data.merge.recheckedFrom, 'merge');
  assert.strictEqual(data.merge.recheckedAt, '2026-09-06T12:00:00.000Z');
  assert.strictEqual(recheckLines(fx).length, 1);
});

test('AC2.1 (CLI): the resolve shape names the stale merge half on stderr, leaves console.json without mergeStale, and --recheck-merge then prints leave-open', async () => {
  const fx = mainCheckoutWithRun({ staged: THREE });
  const { d, err } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  const data = JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'));
  assert.strictEqual(data.merge.resolution, 'merge');
  assert.strictEqual('mergeStale' in data, false);
  assert.match(err(), /console-resolve\.js: merge half stale — #7: no confirmed merge-check verdict/);
  const r = await recheck(fx);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /recheck-merge leave-open — /);
});

test('the resolve shape prints no stale line when a pass verdict is logged', async () => {
  const fx = mainCheckoutWithRun({ staged: THREE, decisions: `${rmLine(7)}\n` });
  const { d, err } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--policy', 'console-auto'], d), 0);
  assert.doesNotMatch(err(), /merge half stale/);
});

test('--recheck-merge is idempotent for every hit kind: a second run prints leave-open and logs nothing more', async () => {
  const fixtures = {
    'needs-human': mainCheckoutWithRun({ consoleJson: MERGE_JSON(), decisions: `${rmLine(7, 'needs-human')}\n` }),
    unparsed: mainCheckoutWithRun({ consoleJson: MERGE_JSON(), decisions: `${rmUnparsed(7)}\n` }),
    unconfirmed: mainCheckoutWithRun({ consoleJson: MERGE_JSON() }),
  };
  for (const [kind, fx] of Object.entries(fixtures)) {
    const a = await recheck(fx);
    assert.strictEqual(a.code, 0, `${kind}: ${a.err}`);
    assert.match(a.out, /recheck-merge leave-open — /, kind);
    const b = await recheck(fx);
    assert.strictEqual(b.code, 0, `${kind}: ${b.err}`);
    assert.match(b.out, /recheck-merge leave-open — /, kind);
    assert.strictEqual(recheckLines(fx).length, 1, kind);
  }
});

test('--recheck-merge with no late verdict prints merge and writes nothing', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: MERGE_JSON(), decisions: `${rmLine(7)}\n` });
  const before = fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8');
  const r = await recheck(fx);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /recheck-merge merge — .*\(stored: merge\)\n$/);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), before);
  assert.strictEqual(recheckLines(fx).length, 0);
});

test('--recheck-merge with no console.json (local-merge) judges decisions.md alone', async () => {
  const clean = mainCheckoutWithRun({ decisions: `${rmLine(7)}\n` });
  const a = await recheck(clean);
  assert.strictEqual(a.code, 0, a.err);
  assert.match(a.out, /recheck-merge merge — .*\(stored: none\)\n$/);
  const late = mainCheckoutWithRun({ decisions: `${rmLine(7, 'needs-human')}\n` });
  const b = await recheck(late);
  assert.strictEqual(b.code, 0, b.err);
  assert.match(b.out, /recheck-merge leave-open — /);
  assert.strictEqual(recheckLines(late).length, 1);
  assert.strictEqual(fs.existsSync(path.join(late.runDir, 'console.json')), false);
});

test('--recheck-merge fails closed: unparsable console.json is exit 5, an unreadable decisions.md is exit 3, nothing written', async () => {
  const bad = mainCheckoutWithRun({ consoleJson: '{not json', decisions: `${rmLine(7, 'needs-human')}\n` });
  const a = await recheck(bad);
  assert.strictEqual(a.code, 5);
  assert.doesNotMatch(a.out, /recheck-merge (merge|leave-open)/);
  assert.strictEqual(recheckLines(bad).length, 0);
  assert.strictEqual(fs.readFileSync(path.join(bad.runDir, 'console.json'), 'utf8'), '{not json');
  const dir = mainCheckoutWithRun({ consoleJson: MERGE_JSON() });
  fs.rmSync(path.join(dir.runDir, 'decisions.md'));
  fs.mkdirSync(path.join(dir.runDir, 'decisions.md'));
  const before = fs.readFileSync(path.join(dir.runDir, 'console.json'), 'utf8');
  const b = await recheck(dir);
  assert.strictEqual(b.code, 3);
  assert.match(b.err, /recheck-merge failed \(decisions\.md unreadable: .*\) — not merging/);
  assert.strictEqual(fs.readFileSync(path.join(dir.runDir, 'console.json'), 'utf8'), before);
});

test('--recheck-merge: an absent decisions.md is empty content, not an error', async () => {
  const fx = mainCheckoutWithRun({});
  fs.rmSync(path.join(fx.runDir, 'decisions.md'));
  const r = await recheck(fx);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /recheck-merge merge — /);
});

test('--recheck-merge: a console.json recording merge, with no verdict line prints leave-open', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: MERGE_JSON() });
  const r = await recheck(fx);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /recheck-merge leave-open — #7 has no confirmed merge-check verdict/);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8')).merge.resolution, 'leave-open');
});

test('--recheck-merge: a console.json recording merge with a pass verdict logged prints merge; a stored mergeStale: null does not suppress the check', async () => {
  const pass = mainCheckoutWithRun({ consoleJson: MERGE_JSON(), decisions: `${rmLine(7)}\n` });
  assert.match((await recheck(pass)).out, /recheck-merge merge — /);
  const explicit = mainCheckoutWithRun({ consoleJson: MERGE_JSON({ mergeStale: null }) });
  assert.match((await recheck(explicit)).out, /recheck-merge leave-open — /);
});

test('--recheck-merge: an old-format console.json whose members cannot be read fails closed with members-unresolved', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: MERGE_JSON() });
  fs.rmSync(path.join(fx.runDir, 'work'), { recursive: true });
  const r = await recheck(fx);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /recheck-merge leave-open — members-unresolved/);
  assert.match(fs.readFileSync(path.join(fx.runDir, 'decisions.md'), 'utf8'), /Merge re-check: .*members-unresolved/);
});

test('parseArgs: --recheck-merge takes no other flag than --run', async () => {
  assert.strictEqual(parseArgs(['--run', 'x', '--recheck-merge']).recheckMerge, true);
  for (const extra of [['--policy', 'console-auto'], ['--dry-run'], ['--json'], ['--ceiling'], ['--full']]) {
    assert.throws(() => parseArgs(['--run', 'x', '--recheck-merge', ...extra]), /--recheck-merge takes no other flag than --run/);
  }
  const fx = mainCheckoutWithRun({});
  const { d } = baseDeps(fx, []);
  assert.strictEqual(await run(['--run', fx.runDir, '--recheck-merge', '--policy', 'console-auto'], d), 2);
});

test('--recheck-merge: a held console lock is exit 3 "lock", nothing written', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: MERGE_JSON(), decisions: `${rmLine(7, 'needs-human')}\n` });
  const lock = path.join(fx.runDir, '.console.lock');
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, '.owner'), `${process.pid}-held`);
  const before = fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8');
  const { d, out, err } = baseDeps(fx, [], { env: { CLAUDE_TWEAKS_LOCK_WAIT_MS: '50' } });
  assert.strictEqual(await run(['--run', fx.runDir, '--recheck-merge'], d), 3);
  assert.match(err(), /recheck-merge failed \(lock: .*\) — not merging/);
  assert.doesNotMatch(out(), /recheck-merge (merge|leave-open)/);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), before);
  assert.strictEqual(recheckLines(fx).length, 0);
});

test('--recheck-merge: a throwing append is exit 3 and console.json is unchanged', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: MERGE_JSON(), decisions: `${rmLine(7, 'needs-human')}\n` });
  const before = fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8');
  const { d, out, err } = baseDeps(fx, [], { appendEntry: () => { throw new Error('append boom'); } });
  assert.strictEqual(await run(['--run', fx.runDir, '--recheck-merge'], d), 3);
  assert.match(err(), /recheck-merge failed \(decisions\.md entry not written: append boom\) — not merging/);
  assert.doesNotMatch(out(), /recheck-merge (merge|leave-open)/);
  assert.strictEqual(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8'), before);
});

test('--recheck-merge: a throwing console.json rewrite is exit 3 with the Merge re-check line already landed (append precedes the write)', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: MERGE_JSON(), decisions: `${rmLine(7, 'needs-human')}\n` });
  const { d, out, err } = baseDeps(fx, [], { writeFileAtomic: () => { throw new Error('write boom'); } });
  assert.strictEqual(await run(['--run', fx.runDir, '--recheck-merge'], d), 3);
  assert.match(err(), /recheck-merge failed \(console\.json not rewritten: write boom\) — not merging/);
  assert.doesNotMatch(out(), /recheck-merge (merge|leave-open)/);
  assert.strictEqual(recheckLines(fx).length, 1);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(fx.runDir, 'console.json'), 'utf8')).merge.resolution, 'merge');
});

test('--recheck-merge: an unexpected throw inside the lock is labelled without "lock:" and exits 3', async () => {
  const fx = mainCheckoutWithRun({ consoleJson: MERGE_JSON(), decisions: `${rmLine(7, 'needs-human')}\n` });
  const { d, err } = baseDeps(fx, [], { stdout: () => { throw new Error('stdout boom'); } });
  assert.strictEqual(await run(['--run', fx.runDir, '--recheck-merge'], d), 3);
  assert.match(err(), /recheck-merge failed \(stdout boom\) — not merging/);
  assert.doesNotMatch(err(), /\(lock:/);
});

test('--recheck-merge: a console.json that cannot be read (not ENOENT) is exit 3', async () => {
  const fx = mainCheckoutWithRun({});
  fs.mkdirSync(path.join(fx.runDir, 'console.json'));
  const r = await recheck(fx);
  assert.strictEqual(r.code, 3);
  assert.match(r.err, /recheck-merge failed \(console\.json unreadable: .*\) — not merging/);
});

test('--recheck-merge: the duplicate check parses entries — a stray line merely mentioning the verdict does not suppress the log line', async () => {
  const verdict = rmLine(7, 'needs-human');
  const fx = mainCheckoutWithRun({ consoleJson: MERGE_JSON(), decisions: `${verdict}\n- AUTO 12:00:00 — Review Console: noted Merge re-check: ${verdict.replace(/^- /, '')}\n` });
  const r = await recheck(fx);
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(recheckLines(fx).filter((l) => /— Merge re-check: /.test(l)).length, 1);
});
