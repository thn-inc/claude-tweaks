'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('../../helpers/read-skill');
const { chmodDenialSkip } = require('../../helpers/root');

const ROOT = path.join(__dirname, '..', '..', '..');
const LIB = path.join(ROOT, 'plugin', 'bin', 'lib', 'engine');
const EXAMPLES = path.join(ROOT, 'plugin', 'engine', 'examples');
const identity = require(path.join(LIB, 'identity'));
const paths = require(path.join(LIB, 'paths'));
const claim = require(path.join(LIB, 'claim'));

const WIN = process.platform === 'win32';
const NOW = Date.parse('2026-12-09T12:00:00Z');
const REPO = 'acme/widgets';
const HOST = 'github.com';
const TOKEN = 'example-hub-token-not-real-0001';
const example = (name) => JSON.parse(readText(path.join(EXAMPLES, name)));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-identity-')); dirs.push(d); return d; };

// A token file that is usable; `change` edits the parsed object first.
const tokenObject = (change = (o) => o) => change({
  ...example('github-token.json'), host: HOST, repo: REPO, login: 'example-app[bot]', token: TOKEN, expiresAt: '2026-12-09T13:00:00Z',
});
function writeToken(dir, change, { slug = REPO, mode = 0o600, text } = {}) {
  const file = paths.tokenFile(dir, HOST, slug);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text !== undefined ? text : JSON.stringify(tokenObject(change)), { mode });
  fs.chmodSync(file, mode);
  return file;
}
const writeIdentity = (dir, obj = example('github-identity.json')) => fs.writeFileSync(paths.identityFile(dir), JSON.stringify(obj), { mode: 0o600 });
function writeReport(dir, { writtenAt = '2026-12-09T11:59:00Z', repos, machine = 'enrolled' } = {}) {
  const r = { ...example('github-token-report.json'), writtenAt, machine, repos: repos || {} };
  fs.mkdirSync(paths.tokensDir(dir), { recursive: true });
  fs.writeFileSync(paths.reportFile(dir), JSON.stringify(r), { mode: 0o600 });
}
const hubDir = () => {
  const d = tmp();
  writeIdentity(d);
  fs.writeFileSync(path.join(d, 'repositories.json'), JSON.stringify([REPO, 'acme/gadgets', 'acme/old', 'acme/broken']));
  return d;
};
const ask = (dir, extra = {}) => identity.tokenFor(dir, { host: HOST, slug: REPO, now: NOW, ...extra });

test('read: no file is the keychain; a valid file is the hub with chosenAt; a file that does not validate is the hub, invalid, never the keychain', () => {
  const dir = tmp();
  assert.deepStrictEqual(identity.read(dir), { source: 'keychain' });
  writeIdentity(dir);
  assert.deepStrictEqual(identity.read(dir), { source: 'hub', chosenAt: '2026-12-09T11:39:05Z' });
  for (const text of ['{', '{"v":1,"source":"keychain","chosenAt":"2026-12-09T11:39:05Z"}', '[]']) {
    fs.writeFileSync(paths.identityFile(dir), text);
    const r = identity.read(dir);
    assert.strictEqual(r.source, 'hub');
    assert.strictEqual(typeof r.invalid, 'string');
    assert.ok(r.invalid.length > 0);
  }
  fs.rmSync(paths.identityFile(dir));
  fs.mkdirSync(paths.identityFile(dir));
  assert.strictEqual(identity.read(dir).source, 'hub');
  assert.ok(identity.read(dir).invalid);
});

const LEAD = `no GitHub token for ${REPO}`;
const TAIL_NEVER = ", and cc-router's agent has never reported on this machine: it is not installed, or it is older than the release that brings engine tokens.";
const CLOSED = [
  ['AC3.1', 'missing', () => {}, `${LEAD}${TAIL_NEVER}`],
  ['AC3.2', 'unparseable', (d) => writeToken(d, null, { text: '{' }), `the GitHub token file for ${REPO} cannot be used: it does not parse. cc-router's agent replaces it on its next pass.`],
  ['AC3.3', 'other-repository', (d) => writeToken(d, (o) => ({ ...o, repo: 'acme/gadgets' })), `the GitHub token file for ${REPO} cannot be used: it names another repository. cc-router's agent replaces it on its next pass.`],
  ['AC3.4', 'no-login', (d) => writeToken(d, (o) => { delete o.login; return o; }), `the GitHub token file for ${REPO} cannot be used: it names no login. Update the engine, or the hub. The agent then replaces the file at its next renewal, within 30 minutes; removing the file by hand brings a new one within a minute.`],
  ['AC3.5', 'mode', (d) => writeToken(d, undefined, { mode: 0o644 }), `the GitHub token file for ${REPO} cannot be used: other users can read it. cc-router's agent replaces it on its next pass.`, WIN],
  ['AC3.6', 'expiring', (d) => writeToken(d, (o) => ({ ...o, expiresAt: '2026-12-09T12:01:30Z' })), `the GitHub token for ${REPO} ran out at 12:01 and no new one has come${TAIL_NEVER}`],
  ['AC3.7', 'beyond', (d) => writeToken(d, (o) => ({ ...o, permissions: { ...o.permissions, administration: 'write' } })), `the GitHub token file for ${REPO} cannot be used: it carries administration, which is not one of the six this engine accepts. The hub asks for more than the engine accepts: update the engine, or the hub. The agent then replaces the file at its next renewal, within 30 minutes; removing the file by hand brings a new one within a minute.`],
  ['AC3.8', 'other-host', (d) => writeToken(d, (o) => ({ ...o, host: 'acme.ghe.com' })), `the GitHub token file for ${REPO} cannot be used: it names another host. cc-router's agent replaces it on its next pass.`],
];
test('AC3.1, AC3.2, AC3.3, AC3.4, AC3.5, AC3.6, AC3.7, AC3.8: each refusal of the closed rule has its own words', async (t) => {
  for (const [ac, reason, arrange, text, skip] of CLOSED) {
    await t.test(`${ac} ${reason}`, { skip: skip && 'file modes are POSIX' }, () => {
      const dir = hubDir();
      arrange(dir);
      const r = ask(dir);
      assert.strictEqual(r.none.reason, reason);
      assert.strictEqual(r.none.text, text);
      assert.strictEqual(r.token, undefined);
    });
  }
});

test('AC2.1, AC2.2: on win32 a 0o644 token file is used, its mode bits say nothing; off win32 the same file is refused for its mode; on win32 a malformed one is still refused as unparseable', () => {
  const dir = hubDir();
  writeToken(dir, undefined, { mode: 0o644 });
  const win = ask(dir, { platform: 'win32' });
  assert.strictEqual(win.none, undefined, win.none && win.none.text);
  assert.strictEqual(win.token, TOKEN);
  assert.strictEqual(win.login, 'example-app[bot]');
  for (const platform of ['darwin', 'linux']) {
    const r = ask(dir, { platform });
    assert.strictEqual(r.none.reason, 'mode', platform);
    assert.strictEqual(r.none.text, `the GitHub token file for ${REPO} cannot be used: other users can read it. cc-router's agent replaces it on its next pass.`);
  }
  // the skip falls through to the other checks: a world-readable file that does not parse is still refused on win32
  writeToken(dir, null, { mode: 0o644, text: '{' });
  assert.strictEqual(ask(dir, { platform: 'win32' }).none.reason, 'unparseable');
});

test('beyond names several permissions with "are not among the six"', () => {
  const dir = hubDir();
  writeToken(dir, (o) => ({ ...o, permissions: { ...o.permissions, administration: 'write', members: 'read' } }));
  const r = ask(dir);
  assert.strictEqual(r.none.reason, 'beyond');
  assert.ok(r.none.text.includes('it carries administration, members, which are not among the six this engine accepts.'), r.none.text);
});

test('an identity file that does not validate refuses every call with its own words', () => {
  const dir = tmp();
  fs.writeFileSync(paths.identityFile(dir), '{');
  writeToken(dir);
  const r = ask(dir);
  assert.strictEqual(r.none.reason, 'identity-invalid');
  assert.ok(r.none.text.startsWith("github-identity.json in the engine's folder does not validate ("), r.none.text);
  assert.ok(r.none.text.endsWith('so the engine uses no GitHub token: type engine identity hub or engine identity keychain to choose again.'), r.none.text);
  assert.strictEqual(identity.waitsForToken(r.none), false);
});

test('a token with exactly 2 minutes left is used; one with 119 seconds left is expiring', () => {
  const dir = hubDir();
  writeToken(dir, (o) => ({ ...o, expiresAt: '2026-12-09T12:02:00Z' }));
  const ok = ask(dir);
  assert.strictEqual(ok.token, TOKEN);
  assert.strictEqual(ok.login, 'example-app[bot]');
  assert.strictEqual(ok.expiresAt, '2026-12-09T12:02:00Z');
  assert.deepStrictEqual(ok.missing, []);
  writeToken(dir, (o) => ({ ...o, expiresAt: '2026-12-09T12:01:59Z' }));
  const r = ask(dir);
  assert.strictEqual(r.none.reason, 'expiring');
  assert.strictEqual(r.none.expiresAt, '2026-12-09T12:01:59Z');
});

test('a token file lacking checks is a token, with missing [\'checks\']', () => {
  const dir = hubDir();
  writeToken(dir, (o) => { delete o.permissions.checks; return o; });
  const r = ask(dir);
  assert.strictEqual(r.token, TOKEN);
  assert.deepStrictEqual(r.missing, ['checks']);
  assert.strictEqual(identity.missingText(REPO, r.missing), `the token for ${REPO} lacks checks, which this engine uses: the hub asks for less than the engine needs. Update the hub.`);
  assert.strictEqual(identity.missingText(REPO, ['checks', 'actions']), `the token for ${REPO} lacks checks, actions, which this engine uses: the hub asks for less than the engine needs. Update the hub.`);
});

test('the agent tail: never reported, stopped reporting at, not on the list, fresh ok, and every section-4 state each print their words', () => {
  const entry = (state, extra = {}) => ({ [REPO]: { state, since: '2026-12-09T11:30:00Z', at: '2026-12-09T11:59:00Z', ...extra } });
  const refused = (error, status = 401, extra = {}) => entry('refused', { error, status, ...extra });
  const rows = [
    ['never', (d) => { writeReport(d, { repos: {} }); fs.rmSync(paths.reportFile(d)); }, `${LEAD}${TAIL_NEVER}`, 'silent'],
    ['stale', (d) => writeReport(d, { writtenAt: '2026-12-09T11:50:00Z' }), `${LEAD}, and cc-router's agent has not reported since 11:50: cc agent ensure starts it.`, 'silent'],
    ['invalid report', (d) => { writeReport(d); fs.writeFileSync(paths.reportFile(d), '{"v":1}'); }, `${LEAD}${TAIL_NEVER}`, 'silent'],
    ['ok', (d) => writeReport(d, { repos: entry('ok') }), `${LEAD}: cc-router's agent has not brought one yet; it looks once a minute.`, 'ok'],
    ['no entry', (d) => writeReport(d, { repos: {} }), `${LEAD}: cc-router's agent has not brought one yet; it looks once a minute.`, 'no-entry'],
    ['hub-unreachable', (d) => writeReport(d, { repos: entry('hub-unreachable') }), `${LEAD}: the hub could not be reached since 11:30. Nothing to do while the hub restarts; otherwise look at the hub.`, 'hub-unreachable'],
    ['no-hub-token', (d) => writeReport(d, { repos: entry('no-hub-token') }), `${LEAD}: this machine is not enrolled with the hub: run cc hub enrol.`, 'no-hub-token'],
    ['unauthorized', (d) => writeReport(d, { repos: refused('unauthorized') }), `${LEAD}: the hub does not accept this machine's hub token: enrol the machine again (cc hub enrol). (the agent asked at 11:30)`, 'refused'],
    ['machine_credential_required', (d) => writeReport(d, { repos: refused('machine_credential_required') }), `${LEAD}: the hub does not accept this machine's hub token: enrol the machine again (cc hub enrol). (the agent asked at 11:30)`, 'refused'],
    ['repo_not_enrolled', (d) => writeReport(d, { repos: refused('repo_not_enrolled', 404) }), `${LEAD}: the repository is not enrolled on the hub: enrol it there (docs/engine-setup.md, "Enrolling a repository on the hub"), or remove its line from repositories.json. (the agent asked at 11:30)`, 'refused'],
    ['no_installation', (d) => writeReport(d, { repos: refused('no_installation', 404) }), `${LEAD}: the Dispatch app is not installed for acme: install it on that organisation (docs/engine-setup.md, "The Dispatch app"). (the agent asked at 11:30)`, 'refused'],
    ['mint_failed', (d) => writeReport(d, { repos: refused('mint_failed', 502, { githubStatus: 403 }) }), `${LEAD}: GitHub refused the hub's request for a token (403): look at the app's installation and its permissions. (the agent asked at 11:30)`, 'refused'],
    ['not_found', (d) => writeReport(d, { repos: refused('not_found', 404) }), `${LEAD}: the hub answered 404 not_found to the token call: the hub may be older than the agent. (the agent asked at 11:30)`, 'refused'],
  ];
  for (const [name, arrange, text, agent] of rows) {
    const dir = hubDir();
    arrange(dir);
    const r = ask(dir);
    assert.strictEqual(r.none.reason, 'missing', name);
    assert.strictEqual(r.none.text, text, name);
    assert.strictEqual(r.none.agent, agent, name);
    const row = text.startsWith(`${LEAD}: `) ? text.slice(`${LEAD}: `.length) : text;
    assert.strictEqual(r.none.row, row, name);
  }
  // not on the list: only for a missing file
  const off = hubDir();
  fs.writeFileSync(path.join(off, 'repositories.json'), JSON.stringify(['acme/gadgets']));
  assert.strictEqual(ask(off).none.text, `${LEAD}: it is not on the engine's list. Typing engine check in its checkout puts it back.`);
  // an expiring file takes the same tail, lead changed
  const ex = hubDir();
  writeReport(ex, { repos: entry('ok') });
  writeToken(ex, (o) => ({ ...o, expiresAt: '2026-12-09T11:59:00Z' }));
  assert.strictEqual(ask(ex).none.text, `the GitHub token for ${REPO} ran out at 11:59 and no new one has come: cc-router's agent has not brought one yet; it looks once a minute.`);
});

test('R28: an unreadable repositories.json reads as on the list', () => {
  const dir = hubDir();
  fs.writeFileSync(path.join(dir, 'repositories.json'), '{');
  assert.strictEqual(ask(dir).none.text, `${LEAD}${TAIL_NEVER}`);
});

test('agentWord: ok, refused, no-entry for a fresh report without the repo, silent for a stale or missing or invalid report', () => {
  const dir = hubDir();
  const at = (extra) => identity.agentWord(dir, REPO, { now: NOW, ...extra });
  assert.strictEqual(at(), 'silent');
  writeReport(dir, { repos: { [REPO]: { state: 'ok', since: '2026-12-09T11:30:00Z', at: '2026-12-09T11:59:00Z' } } });
  assert.strictEqual(at(), 'ok');
  writeReport(dir, { repos: { [REPO]: { state: 'refused', since: '2026-12-09T11:30:00Z', at: '2026-12-09T11:59:00Z', status: 404, error: 'x' } } });
  assert.strictEqual(at(), 'refused');
  writeReport(dir, { repos: {} });
  assert.strictEqual(at(), 'no-entry');
  writeReport(dir, { writtenAt: '2026-12-09T11:57:00Z' });
  assert.strictEqual(at(), 'silent', 'exactly 3 minutes old is stale');
  assert.strictEqual(identity.report(dir, { now: NOW }).fresh, false);
  writeReport(dir, { writtenAt: '2026-12-09T11:57:01Z' });
  assert.strictEqual(identity.report(dir, { now: NOW }).fresh, true);
  fs.writeFileSync(paths.reportFile(dir), '{"v":1}');
  assert.deepStrictEqual(identity.report(dir, { now: NOW }), { missing: true });
  assert.strictEqual(at(), 'silent');
  fs.writeFileSync(paths.reportFile(dir), 'nope');
  assert.deepStrictEqual(identity.report(dir, { now: NOW }), { missing: true });
});

test('a token file that is a link or a directory is the general line, never a thrown fs error', (t) => {
  const general = `the GitHub token file for ${REPO} cannot be used. cc-router's agent replaces it on its next pass.`;
  const dir = hubDir();
  const file = paths.tokenFile(dir, HOST, REPO);
  fs.mkdirSync(file, { recursive: true });
  assert.strictEqual(ask(dir).none.text, general);
  assert.strictEqual(ask(dir).none.reason, 'general');
  fs.rmSync(file, { recursive: true });
  const real = path.join(dir, 'real.json');
  fs.writeFileSync(real, JSON.stringify(tokenObject()), { mode: 0o600 });
  try { fs.symlinkSync(real, file); } catch (err) { t.skip(`no link rights on this platform (${err.code})`); return; }
  assert.strictEqual(ask(dir).none.reason, 'general');
});

test('an unreadable token file is the general line, never a thrown fs error', chmodDenialSkip('root reads any file'), () => {
  const dir = hubDir();
  const file = writeToken(dir, undefined, { mode: 0o000 });
  try {
    const r = ask(dir);
    assert.strictEqual(r.none.reason, 'general');
    assert.strictEqual(r.none.text, `the GitHub token file for ${REPO} cannot be used. cc-router's agent replaces it on its next pass.`);
  } finally {
    fs.chmodSync(file, 0o600);
  }
});

test('a token file naming its host in another case is the same host', () => {
  const dir = hubDir();
  writeToken(dir, (o) => ({ ...o, host: 'GitHub.com' }));
  assert.strictEqual(ask(dir).token, TOKEN);
});

test('a token file naming its repository in another case is the same repository', () => {
  const dir = hubDir();
  writeToken(dir, (o) => ({ ...o, repo: 'Acme/Widgets' }));
  assert.strictEqual(ask(dir).token, TOKEN);
  writeToken(dir, (o) => ({ ...o, repo: 'acme/gadgets' })); // the control: another name is another repository
  assert.strictEqual(ask(dir).none.reason, 'other-repository');
});

test('a mint_failed entry without githubStatus prints no status', () => {
  const dir = hubDir();
  writeReport(dir, { repos: { [REPO]: { state: 'refused', since: '2026-12-09T11:30:00Z', at: '2026-12-09T11:59:00Z', status: 502, error: 'mint_failed' } } });
  const text = ask(dir).none.text;
  assert.ok(text.includes("GitHub refused the hub's request for a token: look at the app's installation"), text);
  assert.ok(!text.includes('undefined'), text);
});

test('two swapped token files each name another repository', () => {
  const dir = hubDir();
  writeToken(dir, (o) => ({ ...o, repo: 'acme/gadgets' }), { slug: 'acme/widgets' });
  writeToken(dir, (o) => ({ ...o, repo: 'acme/widgets' }), { slug: 'acme/gadgets' });
  for (const slug of ['acme/widgets', 'acme/gadgets']) {
    const r = identity.tokenFor(dir, { host: HOST, slug, now: NOW });
    assert.strictEqual(r.none.reason, 'other-repository', slug);
    assert.strictEqual(r.token, undefined);
  }
});

test('removeIfHolds removes the file only while it holds the given token', () => {
  const dir = hubDir();
  const file = writeToken(dir);
  assert.strictEqual(identity.removeIfHolds(dir, { host: HOST, slug: REPO, token: 'example-hub-token-not-real-0002' }), false);
  assert.ok(fs.existsSync(file));
  assert.strictEqual(identity.removeIfHolds(dir, { host: HOST, slug: REPO, token: TOKEN }), true);
  assert.ok(!fs.existsSync(file));
  assert.strictEqual(identity.removeIfHolds(dir, { host: HOST, slug: REPO, token: TOKEN }), false);
});

test('removeIfHolds: a gone file is false; an unlink that fails for another reason is thrown', chmodDenialSkip('root unlinks anywhere'), () => {
  const dir = hubDir();
  assert.strictEqual(identity.removeIfHolds(dir, { host: HOST, slug: REPO, token: TOKEN }), false);
  const file = writeToken(dir);
  const parent = path.dirname(file);
  fs.chmodSync(parent, 0o500);
  try {
    assert.throws(() => identity.removeIfHolds(dir, { host: HOST, slug: REPO, token: TOKEN }), (e) => e.code === 'EACCES');
  } finally { fs.chmodSync(parent, 0o700); }
  assert.ok(fs.existsSync(file));
});

test('unusedTokens counts files not run out and skips report.json and run-out ones', () => {
  const dir = hubDir();
  assert.strictEqual(identity.unusedTokens(dir, { now: NOW }), 0);
  writeReport(dir);
  writeToken(dir);
  writeToken(dir, (o) => ({ ...o, repo: 'acme/gadgets' }), { slug: 'acme/gadgets' });
  writeToken(dir, (o) => ({ ...o, repo: 'acme/old', expiresAt: '2026-12-09T11:00:00Z' }), { slug: 'acme/old' });
  writeToken(dir, null, { slug: 'acme/broken', text: '{' });
  assert.strictEqual(identity.unusedTokens(dir, { now: NOW }), 2);
});

test('awaitToken: returns at once when the hub is not chosen or the report gives a reason; otherwise prints the waiting line once and returns the token that appears at the third poll; with none after 90 s of the clock returns none', async () => {
  const lines = [];
  const out = (l) => lines.push(l);
  let clock = NOW;
  const now = () => clock;
  const noSleep = async () => { throw new Error('must not sleep'); };

  const keychain = tmp();
  assert.strictEqual(await identity.awaitToken({ dir: keychain, host: HOST, slug: REPO, now, sleep: noSleep, out }), null);

  const reason = hubDir();
  writeReport(reason, { repos: { [REPO]: { state: 'no-hub-token', since: '2026-12-09T11:30:00Z', at: '2026-12-09T11:59:00Z' } } });
  const r0 = await identity.awaitToken({ dir: reason, host: HOST, slug: REPO, now, sleep: noSleep, out });
  assert.strictEqual(r0.none.agent, 'no-hub-token');
  assert.deepStrictEqual(lines, []);

  const dir = hubDir();
  writeReport(dir, { repos: { [REPO]: { state: 'ok', since: '2026-12-09T11:30:00Z', at: '2026-12-09T11:59:00Z' } } });
  let sleeps = 0;
  const sleep = async (ms) => {
    sleeps += 1;
    assert.strictEqual(ms, 1000);
    clock += ms;
    if (sleeps === 3) writeToken(dir);
  };
  const got = await identity.awaitToken({ dir, host: HOST, slug: REPO, now, sleep, out });
  assert.strictEqual(got.token, TOKEN);
  assert.strictEqual(sleeps, 3);
  assert.deepStrictEqual(lines, [`engine: waiting for a GitHub token for ${REPO} (cc-router's agent looks once a minute) …`]);

  const none = hubDir();
  writeReport(none, { repos: {} });
  clock = NOW;
  sleeps = 0;
  const sleepNone = async (ms) => { sleeps += 1; clock += ms; };
  lines.length = 0;
  const r = await identity.awaitToken({ dir: none, host: HOST, slug: REPO, now, sleep: sleepNone, out });
  assert.strictEqual(r.none.reason, 'missing');
  assert.strictEqual(sleeps, 90);
  assert.strictEqual(lines.length, 1);
});

test('waitsForToken: only ok, no-entry and silent wait, and never for an invalid identity', () => {
  for (const agent of ['ok', 'no-entry', 'silent']) assert.strictEqual(identity.waitsForToken({ reason: 'missing', agent }), true, agent);
  for (const agent of ['refused', 'hub-unreachable', 'no-hub-token']) assert.strictEqual(identity.waitsForToken({ reason: 'missing', agent }), false, agent);
  assert.strictEqual(identity.waitsForToken({ reason: 'identity-invalid', agent: 'silent' }), false);
});

test('the constants', () => {
  assert.strictEqual(identity.TOKEN_MIN_MS, 120000);
  assert.strictEqual(identity.REPORT_FRESH_MS, 180000);
  assert.strictEqual(identity.TOKEN_WAIT_MS, 90000);
  assert.strictEqual(identity.POLL_MS, 1000);
  assert.strictEqual(identity.USAGE_IDENTITY, 'usage: engine identity hub|keychain');
});

test('NoCredentialError keeps today\'s message without text, and carries text, cause, agent and failedExpiresAt when given', () => {
  const plain = new claim.NoCredentialError('the keychain has no item');
  assert.strictEqual(plain.message, 'no GitHub credential: the keychain has no item; keychain service claude-tweaks-engine-github');
  assert.strictEqual(plain.cause, 'credential');
  assert.strictEqual(plain.noItem, false);
  assert.strictEqual(plain.refused, false);
  assert.ok(!('agent' in plain));
  assert.ok(!('failedExpiresAt' in plain));
  const rich = new claim.NoCredentialError('d', { text: 'my words', cause: 'hub', agent: 'silent', failedExpiresAt: '2026-12-09T12:00:00Z', noItem: true });
  assert.strictEqual(rich.message, 'my words');
  assert.strictEqual(rich.cause, 'hub');
  assert.strictEqual(rich.agent, 'silent');
  assert.strictEqual(rich.failedExpiresAt, '2026-12-09T12:00:00Z');
  assert.strictEqual(rich.noItem, true);
  assert.strictEqual(rich.name, 'NoCredentialError');
});

test('paths: tokenFile refuses a slug or host with ..', () => {
  const dir = tmp();
  assert.strictEqual(paths.tokenFile(dir, 'github.com', 'acme/widgets'), path.join(dir, 'github-tokens', 'github.com', 'acme', 'widgets.json'));
  assert.strictEqual(paths.identityFile(dir), path.join(dir, 'github-identity.json'));
  assert.strictEqual(paths.tokensDir(dir), path.join(dir, 'github-tokens'));
  assert.strictEqual(paths.reportFile(dir), path.join(dir, 'github-tokens', 'report.json'));
  const bads = [['github.com', '../widgets'], ['github.com', 'acme/..'], ['..', 'acme/widgets'], ['a/b', 'acme/widgets'], ['github.com', 'acme'], ['github.com', 'a/b/c'], ['github.com', '/widgets'], ['', 'acme/widgets'], ['github.com', 'acme/']];
  for (const [host, slug] of bads) {
    assert.throws(() => paths.tokenFile(dir, host, slug), (e) => e.code === 'ENGINE_REPOSITORIES_INVALID', `${host} ${slug}`);
  }
});
