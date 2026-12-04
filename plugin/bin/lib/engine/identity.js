'use strict';
// The engine's reading of the hub credential (#6457): which identity the engine uses (the keychain, or the hub's token
// files), the token file of one repository, cc-router's agent's report, and the words of every case where there is no
// token. It names no keychain item and starts no child: claim.js requires it, never the other way round, and the keychain
// lines are claim.js's.
//  - read(dir): github-identity.json. No file is the keychain; a file that cannot be read, parsed or validated is the hub
//    with `invalid`, never the keychain: a damaged choice must not fall back to the credential it replaced.
//  - tokenFor: the closed rule, in order, first that applies wins. A refusal is { none: { reason, text, row, agent } }, never
//    a thrown fs error: a link, a directory or an unreadable file is the `general` line.
//  - The report is cc-router's agent's; one that does not parse or validate reads as no report.
const fs = require('node:fs');
const files = require('./files');
const paths = require('./paths');
const shapes = require('./shapes');
const path = require('node:path');
const checkpoint = require('./checkpoint');
const liveness = require('./liveness');

// The spec's 2 minutes: a token with less left is not used, so no call starts on a token about to run out. The agent
// renews a token with under 30 minutes left, so a running agent never lets one get this low.
const TOKEN_MIN_MS = 2 * 60 * 1000;
// The spec's 3 minutes: the agent reports once a minute, so a report this old means it missed its passes (a silent agent).
const REPORT_FRESH_MS = 3 * 60 * 1000;
// The spec's 90 seconds: the agent looks once a minute, so this covers one whole pass after a repository joins the list or
// a machine wakes from sleep (storyboard section 5).
const TOKEN_WAIT_MS = 90 * 1000;
const POLL_MS = 1000;
const USAGE_IDENTITY = 'usage: engine identity hub|keychain';

const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function parseFile(file, validate) {
  let text;
  try { text = files.readText(file); } catch (err) { return { error: `cannot be read: ${files.collapse(err.message, 120)}` }; }
  if (text === null) return { absent: true };
  let value;
  try { value = JSON.parse(text); } catch (err) { return { error: `does not parse: ${files.collapse(err.message, 120)}` }; }
  const v = validate(value);
  if (!v.ok) return { error: files.collapse(v.errors.join('; '), 200) };
  return { value };
}

function read(dir) {
  const r = parseFile(paths.identityFile(dir), shapes.validateGithubIdentity);
  if (r.absent) return { source: 'keychain' };
  if (r.error) return { source: 'hub', invalid: r.error };
  return { source: 'hub', chosenAt: r.value.chosenAt };
}

function report(dir, { now } = {}) {
  const r = parseFile(paths.reportFile(dir), shapes.validateGithubTokenReport);
  if (r.absent || r.error) return { missing: true };
  const { writtenAt, machine, list, repos } = r.value;
  return { fresh: files.msOf(now) - Date.parse(writtenAt) < REPORT_FRESH_MS, writtenAt, machine, list, repos };
}

// The agent's word on one repository, with the report entry it came from (for the words that quote it).
function agentState(dir, slug, now) {
  const rep = report(dir, { now });
  if (rep.missing || !rep.fresh) return { word: 'silent', rep };
  const entry = own(rep.repos, slug) ? rep.repos[slug] : null;
  if (entry === null) return { word: rep.machine === 'no-hub-token' ? 'no-hub-token' : 'no-entry', rep, entry };
  return { word: entry.state, rep, entry };
}

const agentWord = (dir, slug, { now } = {}) => agentState(dir, slug, now).word;

const owner = (slug) => slug.split('/')[0];
const AGENT_REPLACES = " cc-router's agent replaces it on its next pass.";
const RENEWAL = ' The agent then replaces the file at its next renewal, within 30 minutes; removing the file by hand brings a new one within a minute.';

function refusedEnding(entry, slug) {
  const asked = ` (the agent asked at ${files.hhmm(entry.since)})`;
  switch (entry.error) {
    case 'unauthorized':
    case 'machine_credential_required':
      return `the hub does not accept this machine's hub token: enrol the machine again (cc hub enrol).${asked}`;
    case 'repo_not_enrolled':
      return `the repository is not enrolled on the hub: enrol it there (docs/engine-setup.md, "Enrolling a repository on the hub"), or remove its line from repositories.json.${asked}`;
    case 'no_installation':
      return `the Dispatch app is not installed for ${owner(slug)}: install it on that organisation (docs/engine-setup.md, "The Dispatch app").${asked}`;
    case 'mint_failed':
      return `GitHub refused the hub's request for a token${typeof entry.githubStatus === 'number' ? ` (${entry.githubStatus})` : ''}: look at the app's installation and its permissions.${asked}`;
    default:
      return `the hub answered ${entry.status} ${files.collapse(entry.error, 80)} to the token call: the hub may be older than the agent.${asked}`;
  }
}

// `lead` + the agent's words: what the engine tells the person when the agent has brought no token.
function withAgentTail(lead, st, slug, { onList }) {
  if (!onList) return `${lead}: it is not on the engine's list. Typing engine check in its checkout puts it back.`;
  switch (st.word) {
    case 'silent':
      return st.rep.missing
        ? `${lead}, and cc-router's agent has never reported on this machine: it is not installed, or it is older than the release that brings engine tokens.`
        : `${lead}, and cc-router's agent has not reported since ${files.hhmm(st.rep.writtenAt)}: cc agent ensure starts it.`;
    case 'ok':
    case 'no-entry':
      return `${lead}: cc-router's agent has not brought one yet; it looks once a minute.`;
    case 'hub-unreachable':
      return `${lead}: the hub could not be reached since ${files.hhmm(st.entry && st.entry.since)}. Nothing to do while the hub restarts; otherwise look at the hub.`;
    case 'no-hub-token':
      return `${lead}: this machine is not enrolled with the hub: run cc hub enrol.`;
    default:
      return `${lead}: ${refusedEnding(st.entry, slug)}`;
  }
}

// The list is repositories.json; one that cannot be read counts as naming the repository, so this reader adds no line of
// its own about it: `engine check` and `engine status` report a damaged list, and a missing token is said as it would be.
function onListOf(dir, slug) {
  try { return paths.readRepositories(dir).includes(slug); } catch { return true; }
}

function tokenFor(dir, { host, slug, now, platform = process.platform } = {}) {
  const at = files.msOf(now);
  const id = read(dir);
  const none = (reason, text, st, extra = {}) => {
    const lead = `no GitHub token for ${slug}: `;
    return { none: { reason, text, row: text.startsWith(lead) ? text.slice(lead.length) : text, agent: st ? st.word : undefined, ...extra } };
  };
  if (id.invalid) {
    return none('identity-invalid', `github-identity.json in the engine's folder does not validate (${id.invalid}), so the engine uses no GitHub token: type engine identity hub or engine identity keychain to choose again.`);
  }
  const st = agentState(dir, slug, at);
  const cannot = (why) => `the GitHub token file for ${slug} cannot be used${why}`;
  const file = paths.tokenFile(dir, host, slug);
  let stat;
  try { stat = fs.lstatSync(file); } catch (err) {
    if (err.code === 'ENOENT') return none('missing', withAgentTail(`no GitHub token for ${slug}`, st, slug, { onList: onListOf(dir, slug) }), st);
    return none('general', cannot(`.${AGENT_REPLACES}`), st);
  }
  if (!stat.isFile()) return none('general', cannot(`.${AGENT_REPLACES}`), st);
  // On win32 Node synthesizes mode bits from the read-only attribute, so they say nothing about other users.
  if (platform !== 'win32' && stat.mode & 0o077) return none('mode', cannot(`: other users can read it.${AGENT_REPLACES}`), st);
  let text;
  try { text = files.readText(file); } catch { return none('general', cannot(`.${AGENT_REPLACES}`), st); }
  if (text === null) return none('missing', withAgentTail(`no GitHub token for ${slug}`, st, slug, { onList: onListOf(dir, slug) }), st);
  let value;
  try { value = JSON.parse(text); } catch { value = undefined; }
  if (isObject(value) && (!own(value, 'login') || value.login === '')) {
    return none('no-login', cannot(`: it names no login. Update the engine, or the hub.${RENEWAL}`), st);
  }
  if (!isObject(value) || !shapes.validateGithubToken(value).ok) {
    return none('unparseable', cannot(`: it does not parse.${AGENT_REPLACES}`), st);
  }
  if (String(value.host).toLowerCase() !== String(host).toLowerCase()) return none('other-host', cannot(`: it names another host.${AGENT_REPLACES}`), st);
  if (String(value.repo).toLowerCase() !== String(slug).toLowerCase()) return none('other-repository', cannot(`: it names another repository.${AGENT_REPLACES}`), st);
  const beyond = shapes.permissionsBeyond(value.permissions);
  if (beyond.length) {
    const which = beyond.length === 1 ? `${beyond[0]}, which is not one of the six` : `${beyond.join(', ')}, which are not among the six`;
    return none('beyond', cannot(`: it carries ${which} this engine accepts. The hub asks for more than the engine accepts: update the engine, or the hub.${RENEWAL}`), st);
  }
  if (Date.parse(value.expiresAt) - at < TOKEN_MIN_MS) {
    const lead = `the GitHub token for ${slug} ran out at ${files.hhmm(value.expiresAt)} and no new one has come`;
    return none('expiring', withAgentTail(lead, st, slug, { onList: true }), st, { expiresAt: value.expiresAt });
  }
  return { token: value.token, login: value.login, expiresAt: value.expiresAt, permissions: value.permissions, missing: shapes.permissionsMissing(value.permissions) };
}

// A token or a wait is for the states in which the agent will come: it is running and has no word against the repository, or
// it is not reporting. An invalid identity never waits: the engine uses no token until the person chooses again.
const waitsForToken = (none) => none.reason !== 'identity-invalid' && ['ok', 'no-entry', 'silent'].includes(none.agent);

async function awaitToken({ dir, host, slug, now, sleep, out } = {}) {
  if (read(dir).source !== 'hub') return null;
  const start = files.msOf(now);
  let printed = false;
  for (;;) {
    const r = tokenFor(dir, { host, slug, now: files.msOf(now) });
    if (r.token !== undefined || !waitsForToken(r.none)) return r;
    if (files.msOf(now) - start >= TOKEN_WAIT_MS) return r;
    if (!printed) {
      printed = true;
      if (typeof out === 'function') out(`engine: waiting for a GitHub token for ${slug} (cc-router's agent looks once a minute) …`);
    }
    await sleep(POLL_MS);
  }
}

// Removes the token file only while it holds `token`; false when it is gone or holds another (or does not parse). Any other
// failure (an unlink refused, a file that cannot be read) is thrown: it is not "did not hold the token". The read, compare
// and unlink are not one step: the agent may replace the file in between and the engine then removes a newer file. Nothing
// wrong is used: the next call finds no file and waits for the agent's next pass.
function removeIfHolds(dir, { host, slug, token } = {}) {
  const file = paths.tokenFile(dir, host, slug);
  const text = files.readText(file); // null when gone; a link, a non-file or an unreadable file throws
  if (text === null) return false;
  let held;
  try { held = JSON.parse(text).token; } catch { return false; }
  if (held !== token) return false;
  try { fs.unlinkSync(file); } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
  return true;
}

const listDir = (d) => { try { return fs.readdirSync(d); } catch { return []; } };

// Token files the engine has not run out of, under github-tokens/<host>/<owner>/ (report.json sits a level above).
function unusedTokens(dir, { now } = {}) {
  const at = files.msOf(now);
  let n = 0;
  const root = paths.tokensDir(dir);
  for (const host of listDir(root)) {
    for (const ownerName of listDir(path.join(root, host))) {
      for (const name of listDir(path.join(root, host, ownerName))) {
        if (!name.endsWith('.json')) continue;
        const r = parseFile(path.join(root, host, ownerName, name), shapes.validateGithubToken);
        if (r.value && Date.parse(r.value.expiresAt) > at) n += 1;
      }
    }
  }
  return n;
}

const missingText = (slug, missing) => `the token for ${slug} lacks ${missing.join(', ')}, which this engine uses: the hub asks for less than the engine needs. Update the hub.`;

// The items the engine holds on this machine: every non-dot folder under items/, named by its checkpoint's item, or by its
// folder name when the checkpoint cannot be read. No items/ folder holds nothing; one that cannot be read is null: whether
// an item is held is not known.
function heldItems(dir) {
  let names;
  try { names = fs.readdirSync(path.join(dir, 'items'), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort(); } catch (err) {
    return err && err.code === 'ENOENT' ? [] : null;
  }
  return names.map((name) => {
    try {
      const cp = checkpoint.readCheckpoint(path.join(dir, 'items', name));
      const m = cp ? checkpoint.itemOf(cp.item) : null;
      return m ? { repo: m.repo, label: `#${m.number}` } : { repo: null, label: name };
    } catch { return { repo: null, label: name }; }
  });
}

function heldLine(held) {
  const groups = [];
  for (const h of held) {
    const key = h.repo === null ? h.label : h.repo;
    let g = groups.find((x) => x.key === key);
    if (!g) { g = { key, repo: h.repo, labels: [] }; groups.push(g); }
    if (h.repo !== null) g.labels.push(h.label);
  }
  const named = groups.map((g) => (g.repo === null ? g.key : `${g.repo} ${g.labels.join(', ')}`)).join('; ');
  const n = held.length;
  return `engine: ${n} item${n === 1 ? '' : 's'} ${n === 1 ? 'is' : 'are'} held on this machine (${named}). Finish or stop them first, under the identity they were started with. If that cannot be done, docs/engine-setup.md says how to let an item go by hand ("Items that cannot be finished"). The identity was not changed.`;
}

// `engine identity hub|keychain`: the maintainer's one choice of identity. Every refusal prints its line, returns 1 and leaves
// the engine's folder untouched; the checks run in the order the storyboard gives.
async function identityCommand(args, { dir, out, now, sleep, alive, bootId, keychainHolds, text } = {}) {
  if (!(args.length === 1 && (args[0] === 'hub' || args[0] === 'keychain'))) { out(USAGE_IDENTITY); return 2; }
  const which = args[0];
  const run = liveness.engineRunning({ dir, bootId, alive, now });
  if (run.running) { out(`engine: an engine is running on this machine (since ${files.hhmm(run.owner.since)}). Stop it first; the identity was not changed.`); return 1; }
  const held = heldItems(dir);
  if (held === null) { out("engine: the items folder in the engine's folder cannot be read, so it is not known whether an item is held. The identity was not changed."); return 1; }
  if (held.length) { out(heldLine(held)); return 1; }
  const file = paths.identityFile(dir);
  if (which === 'keychain') {
    fs.rmSync(file, { force: true });
    const holds = keychainHolds();
    out(holds === true ? text.chosenHeld : holds === null ? text.chosenUnknown : text.chosenEmpty);
    return 0;
  }
  const holds = keychainHolds();
  if (holds === true) { out(text.holdsRefusal); return 1; }
  if (holds === null) { out('engine: the keychain could not be asked whether it holds a fixed token. The identity was not changed.'); return 1; }
  let rep = report(dir, { now });
  if (rep.missing || !rep.fresh) {
    out("engine: waiting for cc-router's agent to report (it looks once a minute) …");
    const start = files.msOf(now);
    while (files.msOf(now) - start < TOKEN_WAIT_MS) {
      await sleep(POLL_MS);
      rep = report(dir, { now });
      if (!rep.missing && rep.fresh) break;
    }
    if (rep.missing) { out("engine: cc-router's agent has never reported on this machine: it is not installed, or it is older than the release that brings engine tokens. Update cc-router, then cc agent install. The identity was not changed."); return 1; }
    if (!rep.fresh) { out(`engine: cc-router's agent stopped reporting at ${files.hhmm(rep.writtenAt)}: cc agent ensure starts it. The identity was not changed.`); return 1; }
  }
  if (rep.machine === 'no-hub-token') { out('engine: this machine is not enrolled with the hub: run cc hub enrol. The identity was not changed.'); return 1; }
  const chosen = read(dir);
  if (chosen.source !== 'hub' || chosen.invalid) files.writeJsonAtomic(file, { v: 1, source: 'hub', chosenAt: files.isoOf(now) });
  out(`github identity: the hub. cc-router's agent (reported ${files.hhmm(rep.writtenAt)}) now asks the hub for a token for each repository on the engine's list:`);
  let list;
  try { list = paths.readRepositories(dir); } catch {
    out("The engine's list of repositories cannot be read: fix or remove repositories.json in the engine's folder, then type engine check in a checkout.");
    return 0;
  }
  if (list.length === 0) { out("No repository is on the engine's list yet: type engine check in a checkout."); return 0; }
  for (const repo of list) out(`  ${repo}`);
  out('Type engine status in a minute to see what came.');
  return 0;
}

module.exports = {
  TOKEN_MIN_MS, REPORT_FRESH_MS, TOKEN_WAIT_MS, POLL_MS, USAGE_IDENTITY,
  read, report, agentWord, tokenFor, waitsForToken, awaitToken, removeIfHolds, unusedTokens, missingText, identityCommand,
};
