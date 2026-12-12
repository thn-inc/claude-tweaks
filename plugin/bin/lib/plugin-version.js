// bin/lib/plugin-version.js
// Pure(ish) — one filesystem read per call, no network. Two readers and one check:
// - resolvePluginVersion reads CLAUDE_PLUGIN_ROOT/.claude-plugin/plugin.json,
//   parses it, extracts the version and fails toward undefined.
// - pluginRelease reads the plugin.json beside this code and returns its
//   version, or null when unreadable or not a bare X.Y.Z.
// - isReleaseVersion is the one X.Y.Z form check (claims.js uses it too).
// resolvePluginVersion is shared by bin/lib/hooks/session-start.js's
// resolveBuildLine, bin/harness-health.js and bin/materialize.js (#1837), so no
// bin/*.js reimplements the read. Every caller wants the bare version string; a
// caller wanting a formatted line (like session-start.js's own "claude-tweaks
// v{version} @ {root}" diagnostic) composes it from this function's return value
// rather than this module owning any particular presentation.
'use strict';

const fs = require('fs');
const path = require('path');

// env is injectable for tests; production omits it (defaults to
// process.env, the same convention every caller this replaces already
// used).
function resolvePluginVersion(env = process.env) {
  const pluginRoot = env.CLAUDE_PLUGIN_ROOT;
  if (!pluginRoot) return undefined;
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(pluginRoot, '.claude-plugin', 'plugin.json'), 'utf8'));
  } catch {
    return undefined;
  }
  return pkg && typeof pkg.version === 'string' && pkg.version ? pkg.version : undefined;
}

// The release of the code running here, read from the plugin.json beside it
// (not CLAUDE_PLUGIN_ROOT, which a caller outside a plugin session lacks).
const PLUGIN_JSON = path.join(__dirname, '..', '..', '.claude-plugin', 'plugin.json');

// null unless the file parses and its version is a bare X.Y.Z; never throws.
function pluginRelease(file = PLUGIN_JSON) {
  try {
    const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
    return pkg && isReleaseVersion(pkg.version) ? pkg.version : null;
  } catch {
    return null;
  }
}

// The one form check for a plugin release: bare X.Y.Z (no prefix, no prerelease, no padding).
function isReleaseVersion(v) {
  return typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v);
}

module.exports = { resolvePluginVersion, isReleaseVersion, pluginRelease };
