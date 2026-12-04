'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LIB = path.join(__dirname, '..', '..', '..', 'plugin', 'bin', 'lib');
const al = require(path.join(LIB, 'engine', 'allowance'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const NOW = new Date('2026-12-01T10:00:00.000Z');
const minutesBefore = (m) => new Date(NOW.getTime() - m * 60000).toISOString();
const good = (extra = {}) => ({ v: 1, account: 'primary', weeklyLeft: 50, fiveHourLeft: 40, reserve: { weekly: 10, fiveHour: 10 }, readAt: minutesBefore(1), ...extra });
const ACCOUNT = { name: 'primary', source: 'default' };

function setup(obj, raw) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-allowance-'));
  dirs.push(dir);
  if (obj !== undefined || raw !== undefined) fs.writeFileSync(path.join(dir, 'allowance.json'), raw !== undefined ? raw : JSON.stringify(obj));
  return dir;
}
const read = (dir, extra = {}) => al.readAllowance({ dir, now: () => NOW, account: ACCOUNT, ...extra });

test('a fresh valid file for this account is ok', () => {
  const r = read(setup(good()));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.file.account, 'primary');
});

test('missing: no file', () => { assert.strictEqual(read(setup()).reason, 'missing'); });

test('unreadable: not JSON, invalid shape, or a readAt that is not a date', () => {
  assert.strictEqual(read(setup(undefined, '{ no')).reason, 'unreadable');
  assert.strictEqual(read(setup(good({ weeklyLeft: 'lots' }))).reason, 'unreadable');
  assert.strictEqual(read(setup(good({ readAt: 'yesterday-ish' }))).reason, 'unreadable');
});

test('unreadable: a readAt more than a minute ahead; a minute ahead exactly is accepted', () => {
  assert.strictEqual(read(setup(good({ readAt: new Date(NOW.getTime() + 61000).toISOString() }))).reason, 'unreadable');
  assert.strictEqual(read(setup(good({ readAt: new Date(NOW.getTime() + 60000).toISOString() }))).ok, true);
});

test('no-reserve: a file without reserve', () => {
  const f = good();
  delete f.reserve;
  assert.strictEqual(read(setup(f)).reason, 'no-reserve');
});

test('stale: older than ten minutes by readAt; exactly ten minutes is not older', () => {
  const r = read(setup(good({ readAt: minutesBefore(14) })));
  assert.deepStrictEqual({ ok: r.ok, reason: r.reason, minutes: r.ageMinutes }, { ok: false, reason: 'stale', minutes: 14 });
  assert.strictEqual(read(setup(good({ readAt: minutesBefore(10) }))).ok, true);
  assert.strictEqual(read(setup(good({ readAt: new Date(NOW.getTime() - 600001).toISOString() }))).reason, 'stale');
});

test('other-account: the detail is one printable line even when the file names an account with control bytes', () => {
  const r = read(setup(good({ account: `a1\n\x1b[31mred\r\n${'x'.repeat(200)}` })));
  assert.strictEqual(r.reason, 'other-account');
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(r.detail), JSON.stringify(r.detail));
  assert.ok(r.detail.length < 140, r.detail.length);
});

test('other-account: a file for a different account', () => {
  const r = read(setup(good({ account: 'a1' })));
  assert.deepStrictEqual({ reason: r.reason, file: r.fileAccount }, { reason: 'other-account', file: 'a1' });
  assert.strictEqual(read(setup(good({ account: 'a1' })), { account: 'a1' }).ok, true); // a bare name works too
});

test('readAt, not mtime, decides age', () => {
  const old = setup(good({ readAt: minutesBefore(15) }));
  fs.utimesSync(path.join(old, 'allowance.json'), NOW, NOW); // a fresh mtime
  assert.strictEqual(read(old).reason, 'stale');
  const fresh = setup(good());
  const longAgo = new Date(NOW.getTime() - 3600000);
  fs.utimesSync(path.join(fresh, 'allowance.json'), longAgo, longAgo); // an old mtime
  assert.strictEqual(read(fresh).ok, true);
});

test('room is false when weeklyLeft equals the reserve; strictly above is room', () => {
  assert.deepStrictEqual(al.roomFor(good({ weeklyLeft: 10 })), { ok: false, short: 'weekly' });
  assert.deepStrictEqual(al.roomFor(good({ weeklyLeft: 10.5 })), { ok: true, short: null });
  assert.deepStrictEqual(al.roomFor(good({ fiveHourLeft: 10 })), { ok: false, short: 'fiveHour' });
  assert.deepStrictEqual(al.roomFor(good({ weeklyLeft: 1, fiveHourLeft: 1 })), { ok: false, short: 'weekly' });
});

// ---- a hand run with no usable allowance file waits like the loop does (#6392) ----

const engine = require(path.join(LIB, '..', 'engine.js'));
const { world, cliDeps, cardText, SLUG } = require('./engine-world');
const edit = () => ({ act: ({ workDir }) => fs.appendFileSync(path.join(workDir, 'src', 'a.js'), '// x\n'), card: cardText('done') });
const waits = (w) => w.events().filter((e) => e.kind === 'waiting');
// The product caps what it prints: the path at 200 characters (files.collapse), the printed line at 300 (item-state.js's
// waitFor and s.say, which carry the 300 as literals; for these two sites neither is exported). A real engine folder is longer than a short temp
// path, so the expected text is built with the same caps: a short path is checked in full, a long one at the cap. The 200 cut is
// a literal here, not the product's collapse, so a change to collapse's default cap shows as a failure.
const { collapse } = require(path.join(LIB, 'engine', 'files'));
const { pathScrubber } = require(path.join(LIB, 'engine', 'item-state'));
const { cut } = require('./cut-text');
const cut200 = (p) => cut(p, 200);
const NO_FILE_LEAD = 'starting no worker: there is no allowance file at ';
const NO_FILE_TAIL = '; the engine cannot see how much room account primary has';
// The path as the waiting text shows it, with `root` named `name`: cut first (collapse), then the scrubber names the root; a root
// cut by the "..." is dropped whole, so only the "..." is left.
function shownPath(file, root, name) {
  const cut = cut200(file);
  if (!root) return cut;
  if (cut.startsWith(root)) return name + cut.slice(root.length);
  return cut === file ? cut : '...';
}
// The line the terminal gets for a waiting text: `waiting (reason): text`, each cut at 300, behind the item number.
// The text first goes through the product's line scrubber (the home shortens to ~; a piece of the home that the 200 cut left
// is dropped), as item-state.js's waitFor does before its cut.
const printedLine = (item, reason, text, scrub = (t) => t) => collapse(`#${item}  waiting (${reason}): ${collapse(scrub(text), 300)}`, 300);
const NO_FILE_SHAPES = {
  missing: () => {},
  unreadable: (w) => fs.writeFileSync(path.join(w.dir, 'allowance.json'), '{ no'),
  'no-reserve': (w) => fs.writeFileSync(path.join(w.dir, 'allowance.json'), JSON.stringify({ v: 1, account: 'primary', weeklyLeft: 50, fiveHourLeft: 40, readAt: new Date(w.now - 60000).toISOString() })),
  stale: (w) => w.allowance({ readAt: new Date(w.now - 30 * 60000).toISOString() }),
  'other-account': (w) => w.allowance({ account: 'someone-else' }),
};

test('AC2.1: with no allowance file a hand run waits and prints why once, however many minutes it waits', async (t) => {
  const w = world(t, { allowance: false });
  let minutes = 0;
  const c = cliDeps(w, { sleep: async (ms) => { c.state.slept.push(ms); if (++minutes === 5) c.state.handler('SIGINT'); } });
  assert.strictEqual(await engine.run(['once', '#7'], c.deps), 130, c.out.join(''));
  const lines = c.out.filter((l) => l.includes('waiting (no-allowance)'));
  assert.strictEqual(lines.length, 1, c.out.join(''));
  // the terminal line names the real path to act on; the event leaves the machine, so its text is fully scrubbed
  const file = path.join(w.dir, 'allowance.json');
  assert.strictEqual(lines[0], `${printedLine(7, 'no-allowance', `${NO_FILE_LEAD}${shownPath(file)}${NO_FILE_TAIL}`, pathScrubber(w.dir, { engineFolder: false }))}\n`);
  assert.strictEqual(minutes, 5);
  const [e, ...rest] = waits(w);
  assert.deepStrictEqual([rest.length, e.reason, e.repo, e.item], [0, 'no-allowance', null, null]);
  // path.join, not a literal '/': the scrubber swaps only the folder root, so win32 keeps its own separator
  assert.strictEqual(e.text, collapse(`${NO_FILE_LEAD}${shownPath(file, w.dir, '<engine folder>')}${NO_FILE_TAIL}`, 300));
  if (file.length <= 200) assert.ok(e.text.includes(path.join('<engine folder>', 'allowance.json')), e.text);
  assert.ok(!e.text.includes(w.dir), e.text);
});

test('AC2.1: a path under the home directory still prints as ~ on the waiting line', { skip: process.platform === 'win32' }, async (t) => {
  const w = world(t, { allowance: false });
  const saved = process.env.HOME;
  // the nearest folder above the world that is short enough to survive the 200-character cut of the path (the home is
  // named on the cut text, so a home cut by the "..." is not named)
  let home = path.dirname(w.dir);
  while (home.length >= 190 && path.dirname(home) !== home) home = path.dirname(home);
  process.env.HOME = home;
  t.after(() => { process.env.HOME = saved; });
  const c = cliDeps(w, { sleep: async () => { c.state.handler('SIGINT'); } });
  assert.strictEqual(await engine.run(['once', '#7'], c.deps), 130, c.out.join(''));
  const line = c.out.find((l) => l.includes('waiting (no-allowance)'));
  const file = path.join(w.dir, 'allowance.json');
  assert.strictEqual(line, `${printedLine(7, 'no-allowance', `${NO_FILE_LEAD}${shownPath(file, home, '~')}${NO_FILE_TAIL}`)}\n`);
  assert.ok(line.includes(`${NO_FILE_LEAD}~/`) && !line.includes(w.dir), line);
});

test('AC2.2: waiting on the allowance file starts no worker, claims nothing and stays up until stopped', async (t) => {
  for (const [name, shape] of Object.entries(NO_FILE_SHAPES)) {
    const w = world(t, { allowance: false });
    shape(w);
    let minutes = 0;
    const c = cliDeps(w, { sleep: async (ms) => { c.state.slept.push(ms); if (++minutes === 3) c.state.handler('SIGINT'); } });
    assert.strictEqual(await engine.run(['once', '#7'], c.deps), 130, `${name}: ${c.out.join('')}`);
    assert.strictEqual(w.launches.length, 0, name);
    assert.strictEqual(w.blobs.size, 0, `${name}: nothing claimed`);
    assert.ok(!fs.existsSync(path.join(w.dir, 'items')), `${name}: no checkpoint`);
    assert.deepStrictEqual(c.state.slept, [60000, 60000, 60000], `${name}: the loop's minute only`);
    assert.ok(!fs.existsSync(path.join(w.dir, 'lock')), `${name}: the lock is released`);
  }
});

test('AC3.1: a fresh file with room above the reserve appearing during the wait starts the item by itself', async (t) => {
  const w = world(t, { allowance: false });
  w.queue.push(edit());
  const c = cliDeps(w, { sleep: async () => { w.allowance(); } });
  assert.strictEqual(await engine.run(['once', '#7'], c.deps), 0, c.out.join(''));
  assert.strictEqual(w.launches.length, 1);
  assert.strictEqual(w.cp().reviewed, true);
  // endWait settles the machine's wait and writes no event of its own: the one waiting event is followed by the run's own
  const kinds = w.events().map((e) => e.kind);
  assert.strictEqual(kinds.filter((k) => k === 'waiting').length, 1);
  assert.strictEqual(kinds[0], 'waiting');
  assert.strictEqual(w.events()[0].reason, 'no-allowance');
  assert.deepStrictEqual(kinds.slice(0, 2), ['waiting', 'planned'], kinds.join(','));
});

test('AC4.1: a long wait never pauses the engine and counts no fault', async (t) => {
  for (const [label, setup, reason] of [['no file', () => {}, 'no-allowance'], ['no room', (w) => w.allowance({ weeklyLeft: 1 }), 'tokens']]) {
    const w = world(t, { allowance: false });
    setup(w);
    let minutes = 0;
    const c = cliDeps(w, { sleep: async () => { if (++minutes === 200) c.state.handler('SIGINT'); } });
    assert.strictEqual(await engine.run(['once', '#7'], c.deps), 130, label);
    const kinds = w.events().map((e) => e.kind);
    assert.ok(!kinds.includes('paused') && !kinds.includes('faulted'), `${label}: ${kinds.join(',')}`);
    assert.strictEqual(waits(w).length, 1, label);
    assert.strictEqual(waits(w)[0].reason, reason, label);
    assert.strictEqual(minutes, 200);
    // a wait at admit writes no checkpoint, so nothing can count a restart or a silence
    assert.ok(!fs.existsSync(path.join(w.dir, 'items')), `${label}: no checkpoint`);
  }
});

test('a named-items.json entry with unchecked from an older engine waits for the file like any other', async (t) => {
  const w = world(t, { allowance: false });
  fs.writeFileSync(path.join(w.dir, 'named-items.json'), JSON.stringify([{ repo: SLUG, number: 7, unchecked: true, taken: false }]));
  const c = cliDeps(w, { sleep: async () => { c.state.handler('SIGINT'); } });
  assert.strictEqual(await engine.run(['once'], c.deps), 130, c.out.join(''));
  assert.strictEqual(w.launches.length, 0);
});

test('waitingText: one line per reason, naming where the engine account came from', () => {
  const stale = read(setup(good({ readAt: minutesBefore(14) })));
  assert.strictEqual(al.waitingText(stale, ACCOUNT), 'starting no worker: the allowance file is 14 minutes old');
  const other = read(setup(good({ account: 'a1' })), { account: { name: 'primary', source: 'config-dir' } });
  assert.strictEqual(al.waitingText(other, { name: 'primary', source: 'config-dir' }),
    'starting no worker: the allowance file names account a1, this engine runs as primary (the name came from CLAUDE_CONFIG_DIR and can differ from the launcher\'s form)');
  assert.match(al.waitingText(read(setup()), ACCOUNT), /no allowance file/);
  assert.match(al.waitingText(read(setup(undefined, '{')), ACCOUNT), /cannot be read/);
  const f = good();
  delete f.reserve;
  assert.match(al.waitingText(read(setup(f)), ACCOUNT), /no reserve/);
  assert.strictEqual(al.waitingText({ ok: true, file: good() }, ACCOUNT), '');
});

test('waitingText is one line of printable text whatever the file holds', () => {
  const ctl = /[\x00-\x1f\x7f-\x9f]/;
  const cases = [
    setup(undefined, '{\n"a":\n[1,,\n'),
    setup(undefined, '\u001b[2J not json'),
    setup(good({ weeklyLeft: 'a\nb', fiveHourLeft: '\u001b[2J', reserve: 'x' })),
    setup(good({ account: 'a\nb\u001b[2J' })),
  ];
  for (const dir of cases) {
    const r = read(dir);
    const text = al.waitingText(r, { name: 'pri\nmary', source: 'variable' });
    assert.ok(!ctl.test(text), JSON.stringify(text));
    assert.ok(text.length < 400);
  }
  assert.ok(!/not json/.test(al.waitingText(read(cases[1]), ACCOUNT)), 'the file bytes are not echoed');
});

test('readAt must be an ISO date-time with Z or an offset', () => {
  for (const bad of ['yesterday-ish 1', '12/1/2026 11:00', '2026-12-01T09:59:00', '2026-12-01', '2026-12-01 09:59:00Z']) {
    assert.strictEqual(read(setup(good({ readAt: bad }))).reason, 'unreadable', bad);
  }
  const impossible = read(setup(good({ readAt: '2026-02-30T00:00:00Z' })));
  assert.strictEqual(impossible.reason, 'unreadable');
  assert.match(impossible.message || JSON.stringify(impossible), /readAt is not an ISO date-time with a zone/);
  assert.strictEqual(read(setup(good({ readAt: '2026-12-01T10:59:00+01:00' }))).ok, true);
  assert.strictEqual(read(setup(good({ readAt: '2026-12-01T09:59:30.250Z' }))).ok, true);
});

test('a now that is not a time throws instead of passing the freshness gate', () => {
  const dir = setup(good());
  assert.throws(() => al.readAllowance({ dir, now: () => 'soon', account: ACCOUNT }), /now/);
  assert.throws(() => al.readAllowance({ dir, now: NaN, account: ACCOUNT }), /now/);
});

test('waitingText for a valid file with no room names which allowance is short', () => {
  const w = read(setup(good({ weeklyLeft: 12, reserve: { weekly: 15, fiveHour: 10 } })));
  assert.strictEqual(al.waitingText(w, ACCOUNT), 'starting no worker: 12 weekly points are left and the reserve is 15');
  const f = read(setup(good({ fiveHourLeft: 20, reserve: { weekly: 10, fiveHour: 20 } })));
  assert.strictEqual(al.waitingText(f, ACCOUNT), 'starting no worker: 20 five-hour points are left and the reserve is 20');
  const both = read(setup(good({ weeklyLeft: 1, fiveHourLeft: 1 })));
  assert.match(al.waitingText(both, ACCOUNT), /weekly/);
  assert.strictEqual(al.waitingText(read(setup(good())), ACCOUNT), '');
});

test('waitingText for no file names the allowance file and the account', () => {
  const dir = setup();
  const file = path.join(dir, 'allowance.json');
  assert.strictEqual(read(dir).path, file);
  assert.strictEqual(al.waitingText(read(dir), ACCOUNT), `starting no worker: there is no allowance file at ${cut200(file)}; the engine cannot see how much room account primary has`);
  const f = good(); delete f.reserve;
  const nr = setup(f);
  assert.strictEqual(al.waitingText(read(nr), ACCOUNT), `starting no worker: the allowance file at ${cut200(path.join(nr, 'allowance.json'))} has no reserve; the engine cannot see how much room account primary has`);
  const bad = setup(undefined, '{ no');
  assert.strictEqual(al.waitingText(read(bad), ACCOUNT), `starting no worker: the allowance file at ${cut200(path.join(bad, 'allowance.json'))} cannot be read (allowance.json does not parse); the engine cannot see how much room account primary has`);
  // storyboard 2's stale line is unchanged
  assert.strictEqual(al.waitingText(read(setup(good({ readAt: minutesBefore(14) }))), ACCOUNT), 'starting no worker: the allowance file is 14 minutes old');
});

test('allowanceWait: null with room, tokens without room above the reserve, no-allowance for any not-ok read', () => {
  const wait = (dir) => al.allowanceWait({ dir, now: () => NOW, account: ACCOUNT });
  assert.strictEqual(wait(setup(good())), null);
  const short = setup(good({ fiveHourLeft: 10 }));
  assert.deepStrictEqual(wait(short), { reason: 'tokens', text: al.waitingText(read(short), ACCOUNT) });
  for (const dir of [setup(), setup(undefined, '{ no'), setup(good({ readAt: minutesBefore(30) })), setup(good({ account: 'someone-else' }))]) {
    assert.deepStrictEqual(wait(dir), { reason: 'no-allowance', text: al.waitingText(read(dir), ACCOUNT) }, dir);
  }
});
