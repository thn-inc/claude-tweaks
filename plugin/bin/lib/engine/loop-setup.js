'use strict';
// The loop's setup waits (#6455): their scopes, their texts and the remedy `engine status` adds to each. A leaf module, so
// status.js reads them without loading the loop; loop.js re-exports every name.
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

module.exports = { ADMIN_SCOPE_PREFIX, UNREADABLE_SCOPE_PREFIX, CREDENTIAL_SCOPE_PREFIX, TOKEN_READ_SCOPE, TOKEN_READ_WAIT_TEXT, UNREADABLE_WAIT_MS, SETUP_REMEDIES, adminWaitText, unreadableWaitText };
