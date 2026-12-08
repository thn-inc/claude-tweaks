'use strict';
// The six merge facts (#6386, Task 6): pure functions over what the facts step read.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const facts = require('../../../plugin/bin/lib/engine/facts');

const user = (login) => ({ login, type: 'User' });
const ev = (event, at, actor = user('boss'), label = 'auto:merge') => ({ id: 1, event, label, actor, createdAt: at });
const labeled = (at, actor) => ev('labeled', at, actor);
const unlabeled = (at, actor) => ev('unlabeled', at, actor);
const perms = (map) => (login) => (login in map ? map[login] : null);
const G = (over = {}) => ({
  events: [labeled('2026-12-15T09:00:00Z')], labels: ['auto:merge'], mergeGrantsFrom: '2026-12-15', permissionOf: perms({ boss: 'admin' }), ...over,
});

const made = [];
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
function itemDir(findings) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'facts-'));
  made.push(dir);
  const readings = { instruction: { yes: false, why: 'none' }, sensitive: { yes: false, why: 'none' }, asked: 'nothing else' };
  fs.writeFileSync(path.join(dir, 'findings.json'), JSON.stringify({ v: 1, readings, findings }));
  return dir;
}
const finding = (id, state) => ({ id, inside: true, ship: true, where: 'a.js:1', text: 'a thing', state });

const job = (name, conclusion) => ({ id: 1, name, status: 'completed', conclusion });
const RUN = { id: 99, event: 'pull_request', status: 'completed', conclusion: 'success', headSha: 'abc', createdAt: '2026-12-15T09:00:00Z' };
const C = (over = {}) => ({ run: RUN, jobs: [job('test', 'success'), job('lint', 'success')], job: 'test', headSha: 'abc', ...over });
const F = (p, patch = '@@ a') => ({ path: p, patch });

test('AC1.1: granted to merge passes for an admin who put auto:merge on, on or after merge-grants-from', () => {
  const r = facts.grant(G());
  assert.deepEqual(r, { ok: true, detail: "auto:merge on the issue, put on by an account with admin rights on 2026-12-15, on or after the card's merge-grants-from" });
});

test('AC1.1: granted to merge fails with no label change at all', () => {
  assert.deepEqual(facts.grant(G({ events: [] })), { ok: false, detail: 'no auto:merge on the issue' });
});

test('AC7.1: a grant to merge put on before merge-grants-from, or by an account without admin rights, fails the grant fact', () => {
  const r = facts.grant(G({ events: [labeled('2026-12-14T23:59:59Z')] }));
  assert.deepEqual(r, { ok: false, detail: "auto:merge was put on 2026-12-14, before the card's merge-grants-from 2026-12-15" });
  assert.equal(facts.grant(G({ events: [labeled('2026-12-15T00:00:00Z')] })).ok, true);
  // the date is the UTC date
  assert.equal(facts.grant(G({ events: [labeled('2026-12-15T01:00:00+05:00')] })).ok, false);
  assert.equal(facts.grant(G({ permissionOf: perms({ boss: 'write' }) })).detail, 'auto:merge was put on by an account without admin rights');
  assert.equal(facts.grant(G({ events: [labeled('2026-12-15T09:00:00Z', { login: 'bot[bot]', type: 'Bot' })] })).detail, 'auto:merge was put on by a bot or a deleted account');
  assert.equal(facts.grant(G({ events: [labeled('2026-12-15T09:00:00Z', null)] })).detail, 'auto:merge was put on by a bot or a deleted account');
  assert.equal(facts.grant(G({ permissionOf: perms({}) })).detail, "the labeler's permission could not be read");
  assert.equal(facts.grant(G({ events: [labeled('not a time')] })).ok, false);
  // removed after it was put on
  assert.equal(facts.grant(G({ events: [labeled('2026-12-15T09:00:00Z'), unlabeled('2026-12-16T09:00:00Z')] })).ok, false);
  // removed and put on again by an admin
  assert.equal(facts.grant(G({ events: [labeled('2026-12-14T09:00:00Z'), unlabeled('2026-12-15T09:00:00Z'), labeled('2026-12-16T09:00:00Z')] })).ok, true);
  // the later grant is the deciding one, and its actor is the one asked
  const asked = [];
  const r2 = facts.grant(G({ events: [labeled('2026-12-14T09:00:00Z', user('old')), labeled('2026-12-16T09:00:00Z')], permissionOf: (l) => { asked.push(l); return 'admin'; } }));
  assert.equal(r2.ok, true);
  assert.deepEqual(asked, ['boss']);
  // another label's events do not count, a bot or deleted actor is never looked up
  assert.equal(facts.grant(G({ events: [labeled('2026-12-15T09:00:00Z'), ev('unlabeled', '2026-12-16T09:00:00Z', user('boss'), 'other')] })).ok, true);
  const none = [];
  facts.grant(G({ events: [labeled('2026-12-15T09:00:00Z', null)], permissionOf: (l) => { none.push(l); return 'admin'; } }));
  assert.deepEqual(none, []);
});

test('AC7.1: a card without a readable merge-grants-from fails the grant fact', () => {
  for (const bad of [undefined, null, '', '2026-12', '15-12-2026', 20261215]) {
    assert.deepEqual(facts.grant(G({ mergeGrantsFrom: bad })), { ok: false, detail: "the card's merge-grants-from could not be read" }, String(bad));
  }
});

test('AC7.1: an auto:merge labeled event whose time does not parse fails the grant fact', () => {
  for (const at of ['not a time', '', null, undefined]) {
    assert.deepEqual(facts.grant(G({ events: [labeled(at)] })), { ok: false, detail: 'the time auto:merge was put on could not be read' }, String(at));
  }
});

test('AC7.1: a well-formed but impossible merge-grants-from date fails the grant fact', () => {
  for (const bad of ['2026-02-30', '2026-13-01', '2026-04-31']) {
    assert.deepEqual(facts.grant(G({ events: [labeled('2026-05-15T09:00:00Z')], mergeGrantsFrom: bad })), { ok: false, detail: "the card's merge-grants-from could not be read" }, bad);
  }
});

test('the deciding grant is the latest by time, whatever order the events come in', () => {
  const old = { ...labeled('2026-12-14T09:00:00Z', user('old')), id: 1 };
  const removed = { ...unlabeled('2026-12-15T09:00:00Z'), id: 2 };
  const again = { ...labeled('2026-12-16T09:00:00Z'), id: 3 };
  assert.equal(facts.grant(G({ events: [again, removed, old] })).ok, true);
  assert.equal(facts.grant(G({ events: [removed, old] })).ok, false);
  assert.equal(facts.grant(G({ events: [removed, again, old] })).detail.includes('2026-12-16'), true);
  // the same time: the id breaks the tie
  const t = '2026-12-16T09:00:00Z';
  assert.equal(facts.grant(G({ events: [{ ...unlabeled(t), id: 9 }, { ...labeled(t), id: 8 }] })).ok, false);
  assert.equal(facts.grant(G({ events: [{ ...labeled(t), id: 8 }, { ...unlabeled(t), id: 9 }] })).ok, false);
  assert.equal(facts.grant(G({ events: [{ ...unlabeled(t), id: 8 }, { ...labeled(t), id: 9 }] })).ok, true);
});

test('AC8.1: an admin put auto:merge on and a non-admin took it off: it passes, and says the take-out was not counted', () => {
  // the issue no longer carries the label once it was taken off, so no label list is passed
  const r = facts.grant(G({ labels: [], events: [labeled('2026-12-15T09:00:00Z'), unlabeled('2026-12-16T09:00:00Z', user('dev'))], permissionOf: perms({ boss: 'admin', dev: 'write' }) }));
  assert.deepEqual(r, { ok: true, detail: "auto:merge on the issue, put on by an account with admin rights on 2026-12-15, on or after the card's merge-grants-from; taken off since by an account without admin rights, not counted" });
});

test('AC8.2: an admin took auto:merge off last: it fails', () => {
  const events = [labeled('2026-12-15T09:00:00Z'), unlabeled('2026-12-16T09:00:00Z', user('boss2'))];
  assert.deepEqual(facts.grant(G({ events, permissionOf: perms({ boss: 'admin', boss2: 'admin' }) })), { ok: false, detail: 'auto:merge was taken off by an account with admin rights' });
});

test('AC8.3: a non-admin put auto:merge on with no admin change: it fails with the account text', () => {
  assert.deepEqual(facts.grant(G({ events: [labeled('2026-12-15T09:00:00Z', user('dev'))], permissionOf: perms({ dev: 'write' }) })), { ok: false, detail: 'auto:merge was put on by an account without admin rights' });
});

test('AC8.4 AC8.5: no change fails with the label text, an unreadable permission with its own', () => {
  assert.deepEqual(facts.grant(G({ events: [] })), { ok: false, detail: 'no auto:merge on the issue' });
  assert.deepEqual(facts.grant(G({ events: [unlabeled('2026-12-15T09:00:00Z', user('dev'))], permissionOf: perms({ dev: 'write' }) })), { ok: false, detail: 'no auto:merge on the issue' });
  assert.deepEqual(facts.grant(G({ permissionOf: perms({}) })), { ok: false, detail: "the labeler's permission could not be read" });
});

test('an admin put auto:merge on and a login whose permission reads null took it off: it fails, the permission could not be read', () => {
  const events = [labeled('2026-12-15T09:00:00Z'), unlabeled('2026-12-16T09:00:00Z', user('ghost'))];
  assert.deepEqual(facts.grant(G({ labels: [], events, permissionOf: perms({ boss: 'admin' }) })), { ok: false, detail: "the labeler's permission could not be read" });
});

test('a permissionOf that throws a defect is not read as an unreadable permission', () => {
  assert.throws(() => facts.grant(G({ permissionOf: () => { throw new TypeError('defect'); } })), TypeError);
});

test('AC8.2: an admin take-out whose time is unreadable still counts as the last change', () => {
  assert.deepEqual(facts.grant(G({ events: [unlabeled(null)] })), { ok: false, detail: 'auto:merge was taken off by an account with admin rights' });
});

test('AC8.6: the merge-grants-from date reads the counted put-on, not a later change that was not counted', () => {
  const events = [labeled('2026-12-14T09:00:00Z'), labeled('2026-12-16T09:00:00Z', user('dev'))];
  const r = facts.grant(G({ events, permissionOf: perms({ boss: 'admin', dev: 'write' }) }));
  assert.deepEqual(r, { ok: false, detail: "auto:merge was put on 2026-12-14, before the card's merge-grants-from 2026-12-15" });
});

test('AC1.1: CI green passes for a completed run of this commit with the named job green', () => {
  assert.deepEqual(facts.ciGreen(C()), { ok: true, detail: 'run 99, job test, on this commit' });
});

test('AC1.1: CI green fails for a failed job, a missing job and an unfinished run', () => {
  assert.deepEqual(facts.ciGreen(C({ jobs: [job('test', 'success'), job('lint', 'failure')] })), { ok: false, detail: 'job lint failure' });
  assert.deepEqual(facts.ciGreen(C({ jobs: [job('lint', 'success')] })), { ok: false, detail: 'job test did not succeed' });
  assert.deepEqual(facts.ciGreen(C({ run: { ...RUN, status: 'in_progress' } })), { ok: false, detail: 'the run has not completed' });
});

test('CI green fails for a run of another commit', () => {
  assert.deepEqual(facts.ciGreen(C({ headSha: 'def' })), { ok: false, detail: 'the run is for another commit' });
});

test('a skipped named job is not green; another skipped job does not count against the run', () => {
  assert.equal(facts.ciGreen(C({ jobs: [job('test', 'skipped')] })).ok, false);
  assert.equal(facts.ciGreen(C({ jobs: [job('test', 'success'), job('deploy', 'skipped')] })).ok, true);
  assert.deepEqual(facts.ciVerdict(C({ jobs: [job('test', 'success'), job('deploy', 'skipped')] })), { state: 'green', failing: null });
});

test('ciVerdict: cancelled and timed_out are red', () => {
  for (const c of ['cancelled', 'timed_out', 'failure']) {
    const bad = job('lint', c);
    assert.deepEqual(facts.ciVerdict(C({ jobs: [job('test', 'success'), bad] })), { state: 'red', failing: bad }, c);
  }
  const skipped = job('test', 'skipped');
  assert.deepEqual(facts.ciVerdict(C({ jobs: [skipped] })), { state: 'red', failing: skipped });
  assert.deepEqual(facts.ciVerdict(C({ jobs: [] })), { state: 'red', failing: null });
  assert.deepEqual(facts.ciVerdict(C({ run: { ...RUN, status: 'queued' } })), { state: 'pending', failing: null });
});

test('AC1.1: no conflict passes when GitHub says mergeable', () => {
  assert.deepEqual(facts.noConflict({ mergeable: true, mergeableState: 'clean' }), { ok: true, detail: 'no conflict' });
});

test('AC1.1: no conflict fails for a conflict, and says unknown when GitHub has not decided', () => {
  assert.deepEqual(facts.noConflict({ mergeable: false, mergeableState: 'dirty' }), { ok: false, detail: 'GitHub reports a conflict with the default branch' });
  assert.equal(facts.noConflict({ mergeable: true, mergeableState: 'dirty' }).ok, false);
  assert.deepEqual(facts.noConflict({ mergeable: null, mergeableState: 'unknown' }), { ok: false, unknown: true, detail: 'GitHub has not worked out whether it conflicts' });
});

test('AC1.1: no guarded file passes when nothing matches the card', () => {
  const r = facts.noGuarded({ files: [F('src/a.js'), F('src/b.js')], guarded: ['.github/**'], allowed: null });
  assert.deepEqual(r, { ok: true, detail: '2 files, none match the project card on the default branch, or the engine\'s own guarded files' });
});

test('AC5.1: the pass detail names the card sha and the engine\'s own guarded files', () => {
  assert.equal(facts.noGuarded({ files: [F('src/a.js')], guarded: [], sha7: 'abc1234' }).detail, '1 file, none match the project card on the default branch, abc1234, or the engine\'s own guarded files');
});

test('AC1.1: ENGINE_GUARDED is the engine\'s four globs, and guardedGlobs adds them to an empty card list', () => {
  const four = ['.claude-tweaks/project-card.yml', 'plugin/bin/engine.js', 'plugin/bin/lib/engine/**', 'plugin/engine/**'];
  assert.deepEqual(facts.ENGINE_GUARDED, four);
  assert.ok(Object.isFrozen(facts.ENGINE_GUARDED));
  assert.deepEqual(facts.guardedGlobs({ guarded: [] }), four);
  assert.deepEqual(facts.guardedGlobs({}), four);
  assert.deepEqual(facts.guardedGlobs({ guarded: 'docs/**' }), four);
});

test('AC1.2: guardedGlobs lists the card\'s globs first and each glob once', () => {
  assert.deepEqual(facts.guardedGlobs({ guarded: ['docs/**', 'plugin/engine/**'] }), ['docs/**', 'plugin/engine/**', '.claude-tweaks/project-card.yml', 'plugin/bin/engine.js', 'plugin/bin/lib/engine/**']);
});

test('check: the guarded fact reads the engine\'s own list under a card that guards nothing', () => {
  const rows = facts.check(inputs({ card: { guarded: [], screens: [] }, files: [F('plugin/bin/lib/engine/facts.js')] }));
  assert.deepEqual(rows[3], { name: 'no guarded file', ok: false, detail: '1 guarded file: `plugin/bin/lib/engine/facts.js`' });
});

test('AC1.1: no guarded file fails naming the guarded paths', () => {
  const r = facts.noGuarded({ files: [F('src/a.js'), F('.github/w.yml'), F(`.github/${'x'.repeat(150)}`)], guarded: ['.github/**'], allowed: null });
  assert.equal(r.ok, false);
  assert.match(r.detail, /^2 guarded files: `\.github\/w\.yml`, `\.github\/x+\.\.\.`$/);
  assert.equal(facts.noGuarded({ files: [F('.github/w.yml')], guarded: ['.github/**'] }).detail, '1 guarded file: `.github/w.yml`');
});

test('a guarded file answered with merge is not asked again unless the guarded part of the diff changed', () => {
  const guarded = ['.github/**'];
  const before = [F('.github/w.yml', 'one'), F('src/a.js', 'x')];
  const allowed = { reasons: ['guarded-file'], hashes: { 'guarded-file': facts.partHash(before, guarded) } };
  assert.deepEqual(facts.noGuarded({ files: before, guarded, allowed }), { ok: true, detail: 'allowed by your answer' });
  // the unguarded part moving does not ask again
  assert.equal(facts.noGuarded({ files: [F('.github/w.yml', 'one'), F('src/a.js', 'y')], guarded, allowed }).ok, true);
  // the guarded patch changing does
  assert.equal(facts.noGuarded({ files: [F('.github/w.yml', 'two'), F('src/a.js', 'x')], guarded, allowed }).ok, false);
  // an answer for another reason, or without a hash, does not allow it
  assert.equal(facts.noGuarded({ files: before, guarded, allowed: { reasons: ['screen-path'], hashes: allowed.hashes } }).ok, false);
  assert.equal(facts.noGuarded({ files: before, guarded, allowed: { reasons: ['guarded-file'], hashes: {} } }).ok, false);
});

test('AC3.2: an answer covers the engine\'s own list, and a later change to the same file is asked again', () => {
  const guarded = facts.guardedGlobs({ guarded: [] });
  const before = [F('plugin/engine/process.json', 'one')];
  const allowed = { reasons: ['guarded-file'], hashes: { 'guarded-file': facts.partHash(before, guarded) } };
  assert.deepEqual(facts.noGuarded({ files: before, guarded, allowed }), { ok: true, detail: 'allowed by your answer' });
  assert.equal(facts.noGuarded({ files: [F('plugin/engine/process.json', 'two')], guarded, allowed }).ok, false);
});

test('AC1.1: no screen path passes when nothing matches the card', () => {
  assert.deepEqual(facts.noScreen({ files: [F('src/a.js')], screens: ['ui/**'], allowed: null }), { ok: true, detail: '1 file, none match the project card on the default branch' });
});

test('AC1.1: no screen path fails naming the screen paths', () => {
  const r = facts.noScreen({ files: [F('ui/a.tsx'), F('src/a.js')], screens: ['ui/**'], allowed: null });
  assert.deepEqual(r, { ok: false, detail: '1 screen path: `ui/a.tsx`' });
});

test('a file name in a fact\'s detail is a code span, so GitHub links no reference in it; a name with backticks gets a longer fence', () => {
  const r = facts.noScreen({ files: [F('notes/#12.md'), F('acme/widgets#4.md'), F('a`b`c.md'), F('`x.md')], screens: ['**'], allowed: null });
  assert.equal(r.detail, '4 screen paths: `notes/#12.md`, `acme/widgets#4.md`, ``a`b`c.md``, `` `x.md ``');
});

test('a screen path answered with merge is not asked again unless the screen part of the diff changed', () => {
  const screens = ['ui/**'];
  const before = [F('ui/a.tsx', 'one'), F('src/a.js', 'x')];
  const allowed = { reasons: ['screen-path'], hashes: { 'screen-path': facts.partHash(before, screens) } };
  assert.equal(facts.noScreen({ files: before, screens, allowed }).detail, 'allowed by your answer');
  assert.equal(facts.noScreen({ files: [F('ui/a.tsx', 'one'), F('src/a.js', 'z')], screens, allowed }).ok, true);
  assert.equal(facts.noScreen({ files: [F('ui/a.tsx', 'two')], screens, allowed }).ok, false);
  // a guarded-file answer does not allow a screen path
  assert.equal(facts.noScreen({ files: before, screens, allowed: { reasons: ['guarded-file'], hashes: allowed.hashes } }).ok, false);
});

test('partHash depends only on the files matching the globs', () => {
  const globs = ['ui/**'];
  const a = facts.partHash([F('ui/a', 'p'), F('x', '1')], globs);
  assert.equal(a, facts.partHash([F('x', '2'), F('y', '3'), F('ui/a', 'p')], globs));
  assert.notEqual(a, facts.partHash([F('ui/a', 'q')], globs));
  assert.notEqual(a, facts.partHash([F('ui/b', 'p')], globs));
  assert.match(a, /^[0-9a-f]{64}$/);
  // a binary or oversized file has no patch: its blob sha stands for the content
  const bin = (sha) => [{ path: 'ui/logo.png', patch: '', sha }];
  assert.notEqual(facts.partHash(bin('s1'), globs), facts.partHash(bin('s2'), globs));
  assert.equal(facts.partHash(bin('s1'), globs), facts.partHash(bin('s1'), globs));
  assert.notEqual(facts.partHash(bin('s1'), globs), facts.partHash(bin(null), globs));
  const allowed = { reasons: ['screen-path'], hashes: { 'screen-path': facts.partHash(bin('s1'), globs) } };
  assert.equal(facts.noScreen({ files: bin('s1'), screens: globs, allowed }).ok, true);
  assert.equal(facts.noScreen({ files: bin('s2'), screens: globs, allowed }).ok, false);
  // a path and a patch cannot trade characters
  assert.notEqual(facts.partHash([F('ui/a', 'b\nui/c')], globs), facts.partHash([F('ui/a', 'b'), F('ui/c', '')], globs));
});

test('AC1.1: no serious finding open passes and fails from the findings file', () => {
  assert.deepEqual(facts.noOpenFindingFact({ itemDir: itemDir([finding('f1', 'fixed')]) }), { ok: true, detail: 'findings file: none open' });
  assert.deepEqual(facts.noOpenFindingFact({ itemDir: itemDir([finding('f1', 'open')]) }), { ok: false, detail: 'finding f1 is open' });
});

function inputs(over = {}) {
  return {
    grant: G(), ci: C(), conflict: { mergeable: true, mergeableState: 'clean' }, files: [F('src/a.js')],
    card: { guarded: ['.github/**'], screens: ['ui/**'] }, itemDir: itemDir([]), allowed: null, ...over,
  };
}

test('the guarded and screen pass texts carry the card sha when check is given one', () => {
  const rows = facts.check(inputs({ card: { guarded: ['.github/**'], screens: ['ui/**'], sha7: 'abc1234' } }));
  assert.equal(rows[3].detail, '1 file, none match the project card on the default branch, abc1234, or the engine\'s own guarded files');
  assert.equal(rows[4].detail, '1 file, none match the project card on the default branch, abc1234');
  const none = facts.check(inputs({ card: { guarded: [], screens: [], sha7: null } }));
  assert.equal(none[3].detail, '1 file, none match the project card on the default branch, or the engine\'s own guarded files');
});

test('check lists the six facts in order', () => {
  const rows = facts.check(inputs());
  assert.deepEqual(rows.map((r) => r.name), ['granted to merge', 'CI green', 'no conflict with main', 'no guarded file', 'no screen path', 'no serious finding open']);
  assert.ok(rows.every((r) => r.ok === true && typeof r.detail === 'string'), JSON.stringify(rows));
  const bad = facts.check(inputs({ files: [F('.github/w.yml'), F('ui/a')], conflict: { mergeable: null } }));
  assert.deepEqual(bad.map((r) => r.ok), [true, true, false, false, false, true]);
  assert.equal(bad[2].unknown, true);
});

test('check: a grant fact answered with no-merge-grant passes, and only that fact', () => {
  const none = inputs({ grant: G({ events: [] }), allowed: { reasons: ['no-merge-grant'], hashes: {} } });
  const rows = facts.check(none);
  assert.deepEqual(rows[0], { name: 'granted to merge', ok: true, detail: 'allowed by your answer' });
  assert.equal(facts.check(inputs({ grant: G({ events: [] }) }))[0].ok, false);
  assert.equal(facts.check({ ...none, ci: C({ headSha: 'zzz' }) })[1].ok, false);
});
