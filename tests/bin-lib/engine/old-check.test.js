'use strict';
// The one-time old merge check (#6395): one worker over the period's merged diffs, its verdicts appended once.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..', '..');
const LIB = path.join(ROOT, 'plugin', 'bin', 'lib');
const oldCheck = require(path.join(LIB, 'engine', 'old-check'));
const period = require(path.join(LIB, 'engine', 'period'));
const report = require(path.join(LIB, 'engine', 'report'));
const { loadProcess } = require(path.join(LIB, 'engine', 'shapes'));
const { readStep } = require(path.join(LIB, 'engine', 'review'));
const { chmodDenialSkip } = require('../../helpers/root');

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-old-check-')); dirs.push(d); return d; };
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const MIN = 60000;
const DAY = report.DAY_MS;
const iso = (ms) => new Date(ms).toISOString();
const SLUG = 'o/r';
const OTHER = 'x/y';

let k = 0;
const ev = (kind, fields) => ({ v: 2, key: `k${++k}`, repo: SLUG, order: null, account: 'a1', kind, ...fields });
const planned = (repo, item, ms) => ev('planned', {
  repo, item, at: iso(T0 + ms), process: 'build-an-item@1', route: 'small', stations: ['schedule', 'build'], card: 'c1', models: {}, mode: 'loop',
});
const land = (repo, item, ms) => ev('finished', { repo, item, at: iso(T0 + ms), station: 'merge', step: 'land', try: 1, outcome: 'passed' });

// An engine folder whose events.jsonl holds `items` loop items: each planned at its index and landed at `landAt(i)`
// (null: not landed, so in flight), in the repository `repoOf(i)`; and the item number `numberOf(i)`.
function engineDir(items, landAt = (i) => i * MIN + 30000, { repoOf = () => SLUG, numberOf = (i) => i } = {}) {
  const dir = tmp();
  const list = [];
  for (let i = 1; i <= items; i++) {
    list.push(planned(repoOf(i), numberOf(i), i * MIN));
    const at = landAt(i);
    if (at !== null) list.push(land(repoOf(i), numberOf(i), at));
  }
  fs.writeFileSync(path.join(dir, 'events.jsonl'), list.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return dir;
}

const PR = (item) => 1000 + item;
const SHA = (item) => `${String(item).padStart(4, '0')}${'a'.repeat(36)}`;

// GitHub as the check reads it, in any repository: issue N closed by commit SHA(closer[N] || N), which PR(that) merged as;
// its diff and files. `noPull`: items whose close names no commit. `diffs`: Map<item, text>. Every call is recorded; any
// other call fails loudly.
function fakeGithub({ noPull = [], diffs = new Map(), closer = {} } = {}) {
  const calls = [];
  const ok = (stdout) => ({ stdout, status: null, failure: null, error: null });
  return {
    calls,
    issue(slug, n) { calls.push(`issue ${slug}#${n}`); return { number: n, title: `Item ${n} title` }; },
    api(args, call) {
      calls.push(args.join(' '));
      const p = args[0];
      let m = /^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/events$/.exec(p);
      if (m) {
        const n = Number(m[1]);
        return ok(noPull.includes(n) ? '' : `${JSON.stringify({ id: 1, event: 'closed', commit_id: SHA(closer[n] || n), created_at: iso(T0) })}\n`);
      }
      m = /^repos\/[^/]+\/[^/]+\/commits\/([0-9a]+)\/pulls$/.exec(p);
      if (m) {
        const n = Number(m[1].slice(0, 4));
        return ok(JSON.stringify([{ number: PR(n), merge_commit_sha: SHA(n) }]));
      }
      m = /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)\/files$/.exec(p);
      if (m) return ok(`${JSON.stringify({ filename: `src/f${m[1]}.js`, patch: '+x', sha: 'b1' })}\n`);
      m = /^repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/.exec(p);
      if (m && args.includes('Accept: application/vnd.github.diff')) {
        const n = Number(m[1]) - 1000;
        const full = diffs.has(n) ? diffs.get(n) : `diff --git a/src/f${m[1]}.js b/src/f${m[1]}.js\n+line of ${n}\n`;
        return ok(full);
      }
      throw new Error(`unexpected ${args.join(' ')}`);
    },
  };
}

// A launch that records its options and writes `reply` (a function of the input) as the worker's result line.
function fakeLaunch({ reply = (input) => verdictLines(input), outcome = 'ended' } = {}) {
  const launches = [];
  const launch = async (opts) => {
    launches.push(opts);
    const outputFile = path.join(opts.outDir, `${opts.name}.out.jsonl`);
    fs.mkdirSync(opts.outDir, { recursive: true });
    fs.writeFileSync(outputFile, `${JSON.stringify({ type: 'result', subtype: 'success', result: reply(opts.input) })}\n`);
    return { outcome, reason: outcome === 'ended' ? null : 'exit', detail: null, outputFile };
  };
  return { launch, launches };
}

const inputBlocks = (input) => [...input.matchAll(/^### PR (\S+)#(\d+)/gm)].map((m) => ({ repo: m[1], pr: Number(m[2]) }));
const inputPrs = (input) => inputBlocks(input).map((b) => b.pr);

// One verdict line per pull request the input names: even numbers to a human.
function verdictLines(input) {
  return inputBlocks(input).map(({ repo, pr }) => `PR ${repo}#${pr}: ${pr % 2 === 0 ? 'needs-human' : 'auto-merge'} — reason for ${pr}`).join('\n');
}

// A fresh allowance file with room, for the account the runs use.
function allow(dir, nowMs) {
  const file = { v: 1, account: 'a1', weeklyLeft: 50, fiveHourLeft: 40, reserve: { weekly: 10, fiveHour: 10 }, readAt: iso(nowMs - MIN) };
  fs.writeFileSync(path.join(dir, 'allowance.json'), JSON.stringify(file));
}

function run(dir, extra = {}) {
  const out = [];
  const github = extra.github || fakeGithub();
  const fl = extra.fl || fakeLaunch();
  const now = (extra.args && extra.args.now) || (() => new Date(T0 + DAY));
  if (!extra.noAllowance) allow(dir, now().getTime());
  const done = oldCheck.runIfDue({ dir, github, now, launch: fl.launch, out: (l) => out.push(l), account: 'a1', ...extra.args });
  return done.then((r) => ({ r, out, github, fl }));
}

const blockOf = (input, i) => {
  const starts = [...input.matchAll(/^### PR /gm)].map((m) => m.index);
  return input.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : input.indexOf('## Your answer'));
};

test('mergeCheckRules: reads Step 2 of the shipped merge-check.md', () => {
  const rules = oldCheck.mergeCheckRules(path.join(ROOT, 'plugin'));
  assert.match(rules, /^## Step 2/);
  assert.ok(rules.includes('needs-human'));
  assert.ok(!rules.includes('## Step 3'), 'stops before the next heading');
  assert.ok(!rules.includes('VERDICT: auto-merge | needs-human'), "the next heading's text is not in it");
  assert.ok(!rules.includes('## Step 1'));
});

test('mergeCheckRules: a file with no Step 2 throws', () => {
  const root = tmp();
  fs.mkdirSync(path.dirname(path.join(root, oldCheck.RULES_PATH)), { recursive: true });
  fs.writeFileSync(path.join(root, oldCheck.RULES_PATH), '## Step 1: Gather\nx\n## Step 3: Render\ny\n');
  assert.throws(() => oldCheck.mergeCheckRules(root), /merge-check\.md has no Step 2/);
});

const PRS = [
  { pr: 11, repo: SLUG, item: 1 }, { pr: 12, repo: SLUG, item: 2 }, { pr: 13, repo: SLUG, item: 3 },
];

test('parseVerdicts: needs-human -> true, auto-merge -> false, missing -> null with no verdict line', () => {
  const text = `Here is my reading.\nPR o/r#11: needs-human — it changes a cap\nPR #12: auto-merge — ${'y'.repeat(400)}\n`;
  const v = oldCheck.parseVerdicts(text, PRS);
  assert.deepStrictEqual(v.map((e) => [e.repo, e.item, e.pr, e.wouldSendToHuman]), [[SLUG, 1, 11, true], [SLUG, 2, 12, false], [SLUG, 3, 13, null]]);
  assert.strictEqual(v[0].reason, 'it changes a cap');
  assert.strictEqual(v[1].reason.length, 300, 'cut to 300 characters');
  assert.strictEqual(v[2].reason, 'no verdict line');
  for (const e of v) assert.ok(!Number.isNaN(Date.parse(e.at)), 'each entry carries a time');
});

test('parseVerdicts: a repeated PR line — the first wins; junk lines ignored', () => {
  const text = [
    'PR o/r#11 needs-human no colon', 'PR o/r#99: needs-human — not one of ours', 'PR x/y#11: needs-human — another repository',
    'PR o/r#11: maybe — not a verdict', 'PR o/r#11: auto-merge — first', 'PR #11: needs-human — second', 'PR o/r#13: needs-human — only',
  ].join('\n');
  const v = oldCheck.parseVerdicts(text, PRS);
  assert.deepStrictEqual(v.map((e) => [e.pr, e.wouldSendToHuman, e.reason]), [[11, false, 'first'], [12, null, 'no verdict line'], [13, true, 'only']]);
});

test('parseVerdicts: two repositories sharing a number — each by its own line; a bare line is not taken', () => {
  const prs = [{ pr: 1001, repo: SLUG, item: 1 }, { pr: 1001, repo: OTHER, item: 1 }, { pr: 1002, repo: OTHER, item: 2 }];
  const text = ['PR #1001: needs-human — ambiguous', `PR ${OTHER}#1001: needs-human — other`, `PR ${SLUG}#1001: auto-merge — mine`, 'PR #1002: needs-human — unique'].join('\n');
  const v = oldCheck.parseVerdicts(text, prs);
  assert.deepStrictEqual(v.map((e) => [e.repo, e.pr, e.wouldSendToHuman, e.reason]), [
    [SLUG, 1001, false, 'mine'], [OTHER, 1001, true, 'other'], [OTHER, 1002, true, 'unique'],
  ]);
});

test('runIfDue: not ended -> not-ended, no launch, no file', async () => {
  const dir = engineDir(5);
  const { r, fl, github } = await run(dir);
  assert.deepStrictEqual(r, { ran: false, reason: 'not-ended' });
  assert.strictEqual(fl.launches.length, 0);
  assert.strictEqual(github.calls.length, 0);
  assert.strictEqual(period.readVerdicts(dir), null);
});

test('runIfDue: not ended, nothing changed -> the events are not read again until the period end time', chmodDenialSkip('an unreadable events file is the proof that no read happened'), async () => {
  const dir = engineDir(5);
  const seen = {};
  assert.strictEqual((await run(dir, { args: { seen } })).r.reason, 'not-ended');
  const file = path.join(dir, 'events.jsonl');
  fs.chmodSync(file, 0o000); // a read now throws; the size and modification time stay
  try {
    assert.strictEqual((await run(dir, { args: { seen } })).r.reason, 'not-ended', 'answered from the cache');
    await assert.rejects(run(dir, { args: {} }), /EACCES|permission/i, 'with no cache it reads the file');
    await assert.rejects(run(dir, { args: { seen, now: () => new Date(T0 + 29 * DAY) } }), /EACCES|permission/i, 'past the end time it reads again');
  } finally { fs.chmodSync(file, 0o644); }
  fs.appendFileSync(file, `${JSON.stringify(land(SLUG, 1, 2 * MIN))}\n`);
  assert.notStrictEqual(seen.state, undefined);
  const r = await run(dir, { args: { seen } });
  assert.strictEqual(r.r.reason, 'not-ended');
});

test('runIfDue: ended with an item in flight -> in-flight, no launch', async () => {
  const dir = engineDir(20, (i) => (i === 7 ? null : i * MIN + 30000));
  const { r, fl, github } = await run(dir);
  assert.deepStrictEqual(r, { ran: false, reason: 'in-flight' });
  assert.strictEqual(fl.launches.length, 0);
  assert.strictEqual(github.calls.length, 0);
  assert.strictEqual(period.readVerdicts(dir), null);
});

test('runIfDue: ended, none merged -> none-merged, no launch', async () => {
  const dir = engineDir(1, () => null);
  fs.appendFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify(ev('stopped', { item: 1, at: iso(T0 + 2 * MIN) }))}\n`);
  const { r, fl } = await run(dir, { args: { now: () => new Date(T0 + 29 * DAY) } });
  assert.deepStrictEqual(r, { ran: false, reason: 'none-merged' });
  assert.strictEqual(fl.launches.length, 0);
});

test('runIfDue: no allowance -> allowance, no GitHub read, no launch, no file', async () => {
  const dir = engineDir(20);
  const { r, fl, github } = await run(dir, { noAllowance: true });
  assert.deepStrictEqual(r, { ran: false, reason: 'allowance' });
  assert.strictEqual(fl.launches.length, 0);
  assert.strictEqual(github.calls.length, 0);
  assert.strictEqual(period.readVerdicts(dir), null);
  // a file with no room above the reserve waits too
  allow(dir, T0 + DAY);
  const file = JSON.parse(fs.readFileSync(path.join(dir, 'allowance.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'allowance.json'), JSON.stringify({ ...file, fiveHourLeft: 5 }));
  const again = await run(dir, { noAllowance: true });
  assert.deepStrictEqual(again.r, { ran: false, reason: 'allowance' });
  assert.strictEqual(again.fl.launches.length, 0);
});

test('runIfDue: ended, all merged -> one launch over at most 20 diffs, verdicts appended, one line printed', async () => {
  // landed in the reverse of their taken order: the merge order is 20, 19, …, 1 (items 21 and 22 are past the period)
  const dir = engineDir(22, (i) => DAY - i * MIN);
  const { r, out, fl } = await run(dir);
  assert.deepStrictEqual(r, { ran: true, reason: 'ran' });
  assert.strictEqual(fl.launches.length, 1);
  const order = Array.from({ length: 20 }, (_, i) => PR(20 - i));
  const opts = fl.launches[0];
  assert.deepStrictEqual(inputPrs(opts.input), order, 'the first 20 by merge order');
  assert.ok(opts.input.includes(`### PR ${SLUG}#${PR(20)} (record #20)`));
  assert.ok(opts.input.includes(oldCheck.mergeCheckRules(path.join(ROOT, 'plugin'))), 'the rules are in the input');
  assert.ok(opts.input.includes('exactly `PR {owner/name}#{n}: auto-merge — {reason}` or `PR {owner/name}#{n}: needs-human — {reason}`'));
  assert.ok(opts.input.includes('judged by the rules above as v6\'s merge check judges a pull request before its merge.'));
  assert.ok(opts.input.includes("neither merge-check Step 1's blast-radius data nor any review's findings"));
  assert.ok(opts.input.includes('Item 20 title'));
  assert.ok(!opts.input.includes(dir), 'no local path');
  assert.ok(!opts.input.includes(os.homedir()), 'no home path');
  // the Review read worker's step, an empty working copy under the period folder
  assert.deepStrictEqual(opts.step.tools, ['Read', 'Grep', 'Glob']);
  assert.strictEqual(opts.testCommand, null);
  assert.strictEqual(opts.workingCopy, path.join(dir, 'period', 'work'));
  assert.strictEqual(opts.outDir, path.join(dir, 'period'));
  assert.deepStrictEqual(fs.readdirSync(opts.workingCopy), []);
  assert.strictEqual(opts.account, 'a1');
  assert.ok(typeof opts.model === 'string' && opts.model !== '');
  const doc = period.readVerdicts(dir);
  assert.strictEqual(doc.entries.length, 20);
  assert.deepStrictEqual(doc.entries.map((e) => e.pr), order);
  assert.deepStrictEqual(doc.entries.map((e) => e.wouldSendToHuman), order.map((n) => n % 2 === 0));
  assert.deepStrictEqual(out, ['the period has ended: the old merge check read 20 merged pull requests · see engine report']);
});

test('runIfDue: a verdict file with entries -> done, no launch', async () => {
  const dir = engineDir(20);
  const first = await run(dir);
  assert.strictEqual(first.r.reason, 'ran');
  const before = JSON.parse(fs.readFileSync(path.join(dir, period.VERDICTS_FILE), 'utf8'));
  const { r, fl, github, out } = await run(dir);
  assert.deepStrictEqual(r, { ran: false, reason: 'done' });
  assert.strictEqual(fl.launches.length, 0);
  assert.strictEqual(github.calls.length, 0);
  assert.deepStrictEqual(out, []);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, period.VERDICTS_FILE), 'utf8')), before, 'the file is as it was');
});

test('runIfDue: launch outcome died -> launch, nothing written', async () => {
  const dir = engineDir(20);
  const { r, fl, out } = await run(dir, { fl: fakeLaunch({ outcome: 'died' }) });
  assert.deepStrictEqual(r, { ran: false, reason: 'launch' });
  assert.strictEqual(fl.launches.length, 1);
  assert.strictEqual(period.readVerdicts(dir), null);
  assert.strictEqual(out.length, 1);
  assert.match(out[0], /died/);
});

test('runIfDue: a reply with no verdict line -> launch (a failed attempt), nothing written, asked again next time', async () => {
  const dir = engineDir(20);
  const { r, out } = await run(dir, { fl: fakeLaunch({ reply: () => 'I could not tell.' }) });
  assert.deepStrictEqual(r, { ran: false, reason: 'launch' });
  assert.strictEqual(period.readVerdicts(dir), null);
  assert.match(out[0], /no verdict line/);
  const again = await run(dir);
  assert.strictEqual(again.r.reason, 'ran', 'the next call launches again, not done');
});

test('runIfDue: an item with no closing pull request -> pr null entry, still one launch for the rest', async () => {
  const dir = engineDir(20);
  const { r, fl } = await run(dir, { github: fakeGithub({ noPull: [4] }) });
  assert.strictEqual(r.reason, 'ran');
  assert.strictEqual(fl.launches.length, 1);
  assert.ok(!inputPrs(fl.launches[0].input).includes(PR(4)));
  assert.strictEqual(inputPrs(fl.launches[0].input).length, 19);
  const entries = period.readVerdicts(dir).entries;
  assert.strictEqual(entries.length, 20);
  const four = entries.find((e) => e.item === 4);
  assert.deepStrictEqual([four.pr, four.wouldSendToHuman, four.reason], [null, null, 'no merged pull request found']);
  assert.deepStrictEqual(entries.map((e) => e.item), Array.from({ length: 20 }, (_, i) => i + 1), 'merge order kept');
});

test('runIfDue: two repositories sharing PR #1001 — one block each, each verdict to its own repository', async () => {
  // item 1 of o/r and item 1 of x/y both merged as PR 1001 of their repository; the rest in o/r
  const dir = engineDir(20, undefined, { repoOf: (i) => (i === 2 ? OTHER : SLUG), numberOf: (i) => (i === 2 ? 1 : i) });
  const reply = () => [`PR ${OTHER}#1001: needs-human — theirs`, `PR ${SLUG}#1001: auto-merge — ours`, 'PR #1003: needs-human — bare and unique'].join('\n');
  const { fl } = await run(dir, { fl: fakeLaunch({ reply }) });
  const blocks = inputBlocks(fl.launches[0].input);
  assert.deepStrictEqual(blocks.slice(0, 2), [{ repo: SLUG, pr: 1001 }, { repo: OTHER, pr: 1001 }]);
  const entries = period.readVerdicts(dir).entries;
  const of = (repo, item) => entries.find((e) => e.repo === repo && e.item === item);
  assert.deepStrictEqual([of(SLUG, 1).pr, of(SLUG, 1).wouldSendToHuman, of(SLUG, 1).reason], [1001, false, 'ours']);
  assert.deepStrictEqual([of(OTHER, 1).pr, of(OTHER, 1).wouldSendToHuman, of(OTHER, 1).reason], [1001, true, 'theirs']);
  assert.deepStrictEqual([of(SLUG, 3).wouldSendToHuman, of(SLUG, 3).reason], [true, 'bare and unique']);
});

test('runIfDue: one pull request that closed two records -> one block, an entry for each record', async () => {
  const dir = engineDir(20);
  const { fl } = await run(dir, { github: fakeGithub({ closer: { 3: 2 } }) });
  const input = fl.launches[0].input;
  assert.strictEqual(inputPrs(input).filter((n) => n === PR(2)).length, 1);
  assert.ok(input.includes(`### PR ${SLUG}#${PR(2)} (records #2, #3)`));
  const entries = period.readVerdicts(dir).entries;
  assert.strictEqual(entries.length, 20);
  assert.deepStrictEqual(entries.filter((e) => e.pr === PR(2)).map((e) => [e.item, e.wouldSendToHuman]), [[2, true], [3, true]]);
});

test('runIfDue: a diff over DIFF_MAX is cut and the input says so', async () => {
  // one merged item: its share of the budget is above DIFF_MAX, so DIFF_MAX is the cut
  const dir = engineDir(1);
  const big = `diff --git a/x b/x\n${'+'.repeat(oldCheck.DIFF_MAX + 500)}\n`;
  const { fl } = await run(dir, { github: fakeGithub({ diffs: new Map([[1, big]]) }), args: { now: () => new Date(T0 + 29 * DAY) } });
  const block = blockOf(fl.launches[0].input, 0);
  assert.match(block, /cut at 60000 bytes/);
  assert.ok(!block.includes('+'.repeat(oldCheck.DIFF_MAX)), 'the rest is not there');
  assert.ok(block.includes('+'.repeat(oldCheck.DIFF_MAX - 100)));
});

test('runIfDue: twenty diffs under DIFF_MAX but over the read step\'s budget -> each cut to an equal share, the input under the fit', async () => {
  const dir = engineDir(20);
  const diffs = new Map(Array.from({ length: 20 }, (_, i) => [i + 1, `diff --git a/x b/x\n${'+'.repeat(20000)}\n`]));
  const { fl } = await run(dir, { github: fakeGithub({ diffs }) });
  const input = fl.launches[0].input;
  const shares = [...input.matchAll(/cut at (\d+) bytes/g)].map((m) => Number(m[1]));
  assert.strictEqual(shares.length, 20, 'every diff says it was cut');
  assert.strictEqual(new Set(shares).size, 1, 'one equal share');
  const share = shares[0];
  assert.ok(share < 20000 && share > 0, String(share));
  for (let i = 0; i < 20; i++) {
    const run20 = /\+{2,}/.exec(blockOf(input, i));
    assert.ok(run20 && run20[0].length <= share, `block ${i}: ${run20 && run20[0].length} > ${share}`);
  }
  const proc = loadProcess();
  const step = readStep(proc);
  assert.ok(proc.fit.fixedLoad + Math.ceil(input.length / proc.fit.charsPerToken) < step.context / 2, `${input.length} characters is over the fit`);
});

test('runIfDue: a reason is path-scrubbed, redacted and cut before it is written; a fence holds each diff and title', async () => {
  const dir = engineDir(20);
  const secret = `ghp_${'A1b2C3d4E5'.repeat(4)}`;
  const reply = (input) => verdictLines(input).replace('reason for 1001', `see ${path.join(dir, 'items', 'x')} and ${secret} ${'z'.repeat(400)}`);
  const diffs = new Map([[2, 'diff --git a/y b/y\n+```js\n+code\n+```\n']]);
  const { fl } = await run(dir, { fl: fakeLaunch({ reply }), github: fakeGithub({ diffs }) });
  const one = period.readVerdicts(dir).entries.find((e) => e.pr === PR(1));
  assert.ok(!one.reason.includes(dir), one.reason);
  assert.ok(one.reason.includes('<engine folder>'), one.reason);
  assert.ok(!one.reason.includes(secret), one.reason);
  assert.ok(one.reason.length <= 300);
  assert.ok(fl.launches[0].input.includes('````\ndiff --git a/y b/y\n+```js'), 'a fence longer than the backtick run inside');
});
