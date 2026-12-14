'use strict';

// #6395, #7013: the `engine-small` queue-pull pass core. Once `engine period keep` has set `engine-takes-small: on` in the
// integration branch's .claude-tweaks/policy.yml and that branch's project card says `engine: on`, the door
// (engine/door.js, the one code the engine's loop also reads) decides each in-line singleton record's lane: an engine verdict
// is left to the engine (`detail: { route }`), a waiting one waits (`detail: { waits }`), a session verdict or an
// outside one gets no entry. An item the door cannot read (the files transport, a failed GitHub read, no repository slug, a
// setup fault on main, a door that throws) waits as `unread` and neither lane takes it; after two GitHub read failures in a
// row the rest wait unread unasked. queue-pull.js wires it as a PASSES row and the retained
// fence (queue-pull-script.md) mirrors it through runFence.
// Fails open: an absent policy file is the defaults (nothing excluded, nothing printed); an unreadable policy file or card
// excludes nothing with one Warning line.
// Requiring this file loads neither node:child_process nor engine/admit.js: the policy parser, the door and its GitHub
// client load on first use. Do not require ./queue-pull at top level (it requires this module).

const { parseProjectCard, validateProjectCard } = require('../engine/shapes');
const { LABELS, normalizeLabelNames } = require('../issues/record-vocabulary');

// The same value as engine/admit.js's CARD_PATH, not imported: admit.js loads some forty modules the queue pull's fence does not need.
// tests/bin-lib/dispatch/queue-pull.test.js pins the two equal.
const CARD_PATH = '.claude-tweaks/project-card.yml';
// engine/door.js's POLICY_PATH, not imported: the door loads on first use only. queue-pull.test.js pins the two equal.
const POLICY_PATH = '.claude-tweaks/policy.yml';
const KEY = 'engine-takes-small';
const STOP_EXIT = 4;
// The door's read failures: the item waits as unread. Any other throw is a defect: the item waits too, with a Warning naming it.
// Names matched as strings: the classes live in lazily loaded modules; keep in sync with the door's error classes.
const UNREAD_ERRORS = new Set(['GithubError', 'NoCredentialError', 'DoorSetupError']);
// GitHub's own read failures: BREAKER_AFTER in a row and the pull's remaining in-line records wait unread, the door not asked.
const GITHUB_ERRORS = new Set(['GithubError', 'NoCredentialError']);
const BREAKER_AFTER = 2;
const UNREAD = Object.freeze({ waits: 'unread' });

const errText = (err) => (err && err.message) || String(err);
const cardWarning = (cause) => `Warning: engine-small project card unreadable — no engine-small exclusions this pull: ${cause}`;
const policyWarning = (cause) => `Warning: engine-small policy unreadable — no engine-small exclusions this pull: ${cause}`;

// `run(cmd, args)` returns the command's stdout or throws. -> { ok: true, text } | { ok: false, cause }.
function readCardFromGit(run, integrationBranch) {
  if (!integrationBranch) return { ok: false, cause: 'no resolvable integration branch' };
  try {
    return { ok: true, text: String(run('git', ['show', `origin/${integrationBranch}:${CARD_PATH}`])) };
  } catch {
    // A fixed cause: git's own text differs by platform, and the retained fence and the module print the same line.
    return { ok: false, cause: `git show origin/${integrationBranch}:${CARD_PATH} failed` };
  }
}

// The card text -> { ok: true, engineOn } | { ok: false, cause }. A card the engine's own validator refuses is invalid.
function cardEngineState(text) {
  try {
    const card = parseProjectCard(text);
    const verdict = validateProjectCard(card);
    if (!verdict.ok) return { ok: false, cause: `invalid project card: ${verdict.errors[0]}` };
    return { ok: true, engineOn: card.engine === 'on' };
  } catch (err) {
    return { ok: false, cause: errText(err) };
  }
}

// The pass's gate, read at origin/{branch}: the setting line, then (only with it on) the card. -> { on, warning | null }.
// No branch (null, '', or the fence's `(unknown)` for a dangling origin HEAD) is a policy that cannot be read.
// A policy file absent there is the defaults; one git cannot show (and ls-tree lists, or ls-tree fails) or whose text is
// not text (a NUL byte: parseFlatLines refuses nothing else) is unreadable.
function readGate(run, integrationBranch) {
  if (!integrationBranch || integrationBranch === '(unknown)') return { on: false, warning: policyWarning('no resolvable integration branch') };
  const ref = `origin/${integrationBranch}`;
  let text;
  try {
    text = String(run('git', ['show', `${ref}:${POLICY_PATH}`]));
  } catch {
    let listed = null;
    try { listed = String(run('git', ['ls-tree', '-z', '--name-only', '--end-of-options', ref, '--', POLICY_PATH])).split('\0').filter(Boolean).join('\0'); } catch { /* unreadable */ }
    if (listed === '') return { on: false, warning: null };
    return { on: false, warning: policyWarning(`git show ${ref}:${POLICY_PATH} failed`) };
  }
  if (text.includes('\0')) return { on: false, warning: policyWarning(`${POLICY_PATH} on ${ref} does not parse`) };
  const { parseFlatLines } = require('../policy-schema'); // loads node:child_process: on first use only
  if (parseFlatLines(text)[KEY] !== 'on') return { on: false, warning: null };
  const read = readCardFromGit(run, integrationBranch);
  const state = read.ok ? cardEngineState(read.text) : { ok: false, cause: read.cause };
  if (!state.ok) return { on: false, warning: cardWarning(state.cause) };
  return { on: state.engineOn, warning: null };
}

// The prefilter: the door is asked only about records in its line (ready and granted); the door's counted grant decides.
function inLine(record) {
  const labels = normalizeLabelNames(record && record.labels);
  return labels.includes(LABELS.READY) && labels.includes(LABELS.AUTO_BUILD);
}

// The entries the door left to the engine, counted by route. -> the line, or null when there are none.
function engineLine(entries) {
  const routes = entries.map((e) => e.detail && e.detail.route).filter(Boolean);
  if (routes.length === 0) return null;
  const count = (route) => routes.filter((r) => r === route).length;
  return `left for the engine: ${routes.length} items (${count('small')} small, ${count('medium')} medium)`;
}

const unreadLine = (n) => (n > 0 ? `Warning: the door could not read ${n} items this pull; they wait and neither lane takes them` : null);

// gate: readGate's answer; openDoor: () -> the door's reader ((number) -> verdict), or null when the door cannot be asked (no
// slug). It is called once, on the first in-line record; a throw there leaves every in-line record unread. Null on the files
// transport. Singleton groups only, as driver-lane does: a record inside a bundle or related group goes with its group.
function engineSmallExclusions({ groups, gate, transport, openDoor, stderr = process.stderr }) {
  if (gate.warning) stderr.write(`${gate.warning}\n`);
  if (!gate.on) return [];
  const entries = [];
  let unread = 0;
  let readVerdict; // undefined until the first in-line record
  let failedInRow = 0;
  for (const g of groups) {
    if (!Array.isArray(g) || g.length !== 1 || !inLine(g[0])) continue;
    const number = g[0].number;
    let v = UNREAD;
    if (transport !== 'files' && openDoor && readVerdict === undefined) {
      try { readVerdict = openDoor() || null; } catch (err) {
        readVerdict = null;
        stderr.write(`Warning: the door could not be set up: ${err && err.name}: ${errText(err)}\n`);
      }
    }
    if (transport !== 'files' && readVerdict && failedInRow < BREAKER_AFTER) {
      try { v = readVerdict(number); failedInRow = 0; } catch (err) {
        const name = err && err.name;
        failedInRow = GITHUB_ERRORS.has(name) ? failedInRow + 1 : 0;
        if (!UNREAD_ERRORS.has(name)) stderr.write(`Warning: the door failed on #${number}: ${name}: ${errText(err)}\n`);
      }
    }
    const entry = (detail) => entries.push({ reason: 'engine-small', records: [number], detail });
    if (v === UNREAD) { unread += 1; entry({ waits: 'unread' }); } else if (v.verdict === 'engine') entry({ route: v.route }); else if (v.verdict === 'waits') entry({ waits: v.reason });
  }
  for (const line of [engineLine(entries), unreadLine(unread)]) if (line !== null) stderr.write(`${line}\n`);
  return entries;
}

// The door over the session's gh: -> (number) -> verdict, or null when the repository slug cannot be resolved. One slug, one
// file cache and one permissions map serve every record of a pull. `host: null, machine: null`: no engine claim is read as the session's own (claim.js's isMine falls back to the host for a blob with no machine key, and a null host never matches).
function doorReader({ gh, proc, now, release }) {
  const { resolveRepoSlug } = require('../issues/claim-store');
  const slug = resolveRepoSlug((args) => gh(args));
  if (!slug) return null;
  const door = require('../engine/door');
  const rel = release || require('../engine/release').loadRelease({ process: proc });
  const { createDoorGithub, withFileCache } = require('./door-github');
  const github = withFileCache(createDoorGithub({ gh }));
  const permissions = new Map();
  return (number) => door.verdict(door.readDoorFacts({ github, slug, number, permissions, host: null, machine: null, now, process: proc, release: rel }), rel);
}

// The retained fence's compute half: real git, real gh; no append.
function entriesFromFiles({ groupsPath, integrationBranch, transport, stderr = process.stderr, deps = {} }) {
  const fs = require('fs');
  const { execFileSync } = require('child_process');
  const { ghOptions } = require('../repo-resolve');
  const run = deps.run || ((cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, windowsHide: true }));
  const gh = deps.gh || ((args) => execFileSync('gh', args, ghOptions(args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, windowsHide: true })));
  const gate = readGate(run, integrationBranch);
  const groups = gate.on ? JSON.parse(fs.readFileSync(groupsPath, 'utf8')) : [];
  const openDoor = gate.on && transport !== 'files'
    ? () => doorReader({ gh: (args) => String(gh(args)), proc: require('../engine/shapes').loadProcess(), now: () => new Date() })
    : null;
  return engineSmallExclusions({ groups, gate, transport, openDoor, stderr });
}

// The fence's entry, with queue-pull.js's postures: a refused append stops the pull (exit 4, after printing the stop line
// itself); any other throw is a `queue-pull: engine-small:` step error and the pull goes on (exit 0).
function runFence({ exclusionsPath, stderr = process.stderr, ...rest }) {
  const { appendExclusion } = require('./exclusions');
  let entries;
  try {
    entries = entriesFromFiles({ ...rest, stderr });
  } catch (err) {
    stderr.write(`queue-pull: engine-small: ${errText(err)}\n`);
    return 0;
  }
  try {
    for (const e of entries) appendExclusion(exclusionsPath, e);
  } catch (err) {
    stderr.write(`dispatch: queue-pull stopped -- engine-small exclusion pass hit a corrupt exclusions file: ${errText(err)}\n`);
    return STOP_EXIT;
  }
  return 0;
}

module.exports = { CARD_PATH, POLICY_PATH, readCardFromGit, cardEngineState, readGate, inLine, engineLine, unreadLine, engineSmallExclusions, doorReader, runFence };
