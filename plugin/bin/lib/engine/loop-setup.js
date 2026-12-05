'use strict';
// The loop's setup waits (#6455): their scopes, their texts and the remedy `engine status` adds to each, and (#6668) the reader
// of a worker's open login wait. A leaf module, so status.js reads them without loading the loop; loop.js re-exports every name.
const checkpoint = require('./checkpoint');
const events = require('./events');
const { hhmm } = require('./files');

// The loop takes nothing in a repository where its fixed token's own login has admin rights:
// the engine's acts there could not be told from the maintainer's.
const ADMIN_SCOPE_PREFIX = 'loop-admin:';
const UNREADABLE_SCOPE_PREFIX = 'loop-unreadable:';
const UNREADABLE_WAIT_MS = 10 * 60 * 1000;
// #6457: a repository the hub has brought no token for. Its wait's text names its own remedy, so it has none here.
const CREDENTIAL_SCOPE_PREFIX = 'loop-credential:';
// #6458: a test command could read the engine's token on this machine, or that read could not be tried. One wait for the
// machine, tried once at the loop's start.
const TOKEN_READ_SCOPE_PREFIX = 'loop-token-read:';
const TOKEN_READ_SCOPE = `${TOKEN_READ_SCOPE_PREFIX}machine`;
const TOKEN_READ_WAIT_TEXT = "the loop takes nothing on this machine: a test command could read the engine's GitHub token here, or that read could not be tried";
const SETUP_REMEDIES = {
  [ADMIN_SCOPE_PREFIX]: 'Store a token of an account without admin rights, or choose the hub (engine identity hub); then start the engine again.',
  [UNREADABLE_SCOPE_PREFIX]: "Check that the keychain's token can read the repository; the loop asks again on every pass.",
  [TOKEN_READ_SCOPE_PREFIX]: 'Run the sandbox proof (docs/engine-setup.md), and keep the keychain item in the login keychain; then start the engine again.',
};

const adminWaitText = (slug) => `the loop takes nothing in ${slug}: the keychain's fixed token belongs to a login with admin rights there, so the engine's acts could not be told from the maintainer's`;
const unreadableWaitText = (slug, sinceIso) => `the loop takes nothing in ${slug}: the permission of the engine's own login there could not be read from GitHub since ${hhmm(sinceIso)}`;

// Whether the engine folder's items/ holds a readable checkpoint for the item an event names; an unreadable one is absent.
function holdsCheckpoint(dir, event) {
  try { return checkpoint.readCheckpoint(checkpoint.itemDir(dir, event.repo.split('/')[1], event.item)) !== null; } catch { return false; }
}

// The open setup wait of a worker that could not log in (#6668): the first in waiting.json whose record carries a `login` (the
// account) and whose event names a repository `may` lets the loop take, so a wait in a repository left out of this pass stops
// nothing. It is read from the file at every ask, so a wait an earlier loop process wrote, or one a turn wrote a moment ago,
// counts, and one that ended does not. A wait whose item folder is gone or holds no readable checkpoint (removed by hand,
// damaged) is an item no turn can be handed, so it would never end: it counts for nothing.
// -> { scope, repo, item, account, text } | null
function loginWaitOf(dir, may = () => true) {
  for (const [scope, rec] of Object.entries(events.readWaiting(dir))) {
    if (!rec || typeof rec.login !== 'string' || !rec.event || typeof rec.event.repo !== 'string' || !may(rec.event.repo)) continue;
    if (!holdsCheckpoint(dir, rec.event)) continue;
    return { scope, repo: rec.event.repo, item: rec.event.item, account: rec.login, text: String(rec.event.text) };
  }
  return null;
}

module.exports = { ADMIN_SCOPE_PREFIX, UNREADABLE_SCOPE_PREFIX, CREDENTIAL_SCOPE_PREFIX, TOKEN_READ_SCOPE, TOKEN_READ_WAIT_TEXT, UNREADABLE_WAIT_MS, SETUP_REMEDIES, adminWaitText, unreadableWaitText, loginWaitOf };
