# Exec-form command hooks: premise probes

Local paths are replaced with placeholders; nothing else in the quoted output is edited.

Record #6700 moves the per-tool-call hook registrations in `plugin/hooks/hooks.json` from shell form (`sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" <event>`) to exec form (`"command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/bin/hooks.js", "<event>"]`). This file holds the measured premises that change rests on: (a) `${CLAUDE_PLUGIN_ROOT}` is expanded inside `args`, (b) the first Claude Code version that honours `args` and what an older one does with it, (c) the Windows evidence, (d) whether a SessionStart hook can see the Claude Code version, so `session-start` can warn on a client older than 2.1.139.

- **Date measured:** 2026-12-06
- **Host:** macOS (Darwin 27.2.0), `node` v26.13.1 from `~/.nvm/versions/node/v26.13.1/bin/node`
- **Surface:** headless `claude -p` with a scratch plugin loaded via `--plugin-dir`. The probes were spawned from inside a Claude Code session and ran as fresh top-level sessions. The user-level plugins installed on the machine loaded as usual, so the stream carries their hooks too; the scratch plugin's hook is identified below by its outcome and by the files it writes.

## Setup

The scratch plugin lives under the session scratchpad at a path containing a space, `<scratchpad>/scratch plugin`. Below, `<scratch plugin>` stands for that absolute path, space included. `<scratchpad>` stands for the session scratchpad, `<projects dir>` for the Claude Code account's project directory where transcripts live, `~` for the home directory, and `<session>` for a session id.

`.claude-plugin/plugin.json`:

```json
{"name":"exec-probe","version":"0.0.1"}
```

`hooks/hooks.json`:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          { "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/argv.js", "exec-form"] }
        ]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          { "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/argv.js", "exec-form"] }
        ]
      }
    ]
  }
}
```

`argv.js` appends its argv to `argv.log` beside itself, drains stdin, then appends the stdin payload's `hook_event_name` plus the same argv to `events.log` so each `argv.log` line can be tied to its event:

```js
const fs = require('fs');
const path = require('path');
fs.appendFileSync(path.join(__dirname, 'argv.log'), JSON.stringify(process.argv.slice(1)) + '\n');
let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  let evt = '?';
  try { evt = JSON.parse(input).hook_event_name; } catch (e) { evt = 'unparseable'; }
  fs.appendFileSync(path.join(__dirname, 'events.log'), evt + ' ' + JSON.stringify(process.argv.slice(1)) + '\n');
  process.exit(0);
});
```

`argv.log` and `events.log` were deleted before every run.

## (a) CLAUDE_PLUGIN_ROOT in args

**Result: expanded.** On the installed Claude Code (2.1.325), `${CLAUDE_PLUGIN_ROOT}` in an `args` element arrives as the absolute plugin path, with the space intact, as one argv element, for both `SessionStart` and `PreToolUse`.

```
$ claude --version
2.1.325 (Claude Code)
```

Command:

```
claude -p "run the shell command: echo hi" --plugin-dir "<scratch plugin>" --output-format stream-json --verbose --include-hook-events --allowedTools Bash
```

Exit code `0`. The stream's `init` line reported `"claude_code_version":"2.1.325"`.

`argv.log`, verbatim:

```
["<scratch plugin>/argv.js","exec-form"]
["<scratch plugin>/argv.js","exec-form"]
```

`events.log`, verbatim:

```
SessionStart ["<scratch plugin>/argv.js","exec-form"]
PreToolUse ["<scratch plugin>/argv.js","exec-form"]
```

Every `hook_response` in the stream (event name, exit code, outcome), printed by a scratch script reading the stream-json file:

```
SessionStart:startup exit_code=0 outcome=success
SessionStart:startup exit_code=0 outcome=success
SessionStart:startup exit_code=0 outcome=success
SessionStart:startup exit_code=0 outcome=success
SessionStart:startup exit_code=0 outcome=success
UserPromptSubmit exit_code=0 outcome=success
PreToolUse:Bash exit_code=0 outcome=success
PreToolUse:Bash exit_code=0 outcome=success
PreToolUse:Bash exit_code=0 outcome=success
PostToolUse:Bash exit_code=0 outcome=success
Stop exit_code=0 outcome=success
```

## (b) Minimum Claude Code version

**Result: 2.1.139 introduced `args` (source: the Claude Code changelog, confirmed by probe). On 2.1.138 the `args` field is ignored: the hook runs bare `node`, which reads the hook's stdin JSON as a script, fails with `SyntaxError`, and exits 1 — a non-blocking hook error on both `SessionStart` and `PreToolUse`; the session and the tool call proceed.**

### Changelog

Source: `https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md`, fetched 2026-12-06 with `curl -sL … -o CHANGELOG.md` (12945 lines). Search:

```
$ grep -n -i 'exec form\|exec-form\|`args`\|args array\|shell form\|"args"' CHANGELOG.md
954:- [VSCode] Fixed key bindings for Accept and Reject Proposed Changes doing nothing when they have an empty `args` field
8093:- Plugin hooks/monitors/MCP headersHelper: `${user_config.*}` in shell-form commands is now rejected (shell-injection fix). Hooks: use exec form (`args` array) or `$CLAUDE_PLUGIN_OPTION_<KEY>`; monitors and headersHelper: read the value inside the script (config file or the server's `env` block).
9145:- `/doctor` now shows an exec-form example when a command hook is missing the `command` field
9301:- Added hook `args: string[]` field (exec form) that spawns the command directly without a shell, so path placeholders never need quoting
```

Line 9301 is the earliest (the file is newest-first). Its version heading:

```
$ awk 'NR>=9100 && NR<=9310 && /^## /{print NR": "$0}' CHANGELOG.md
9151: ## 2.1.143
9187: ## 2.1.142
9214: ## 2.1.141
9278: ## 2.1.140
9294: ## 2.1.139
```

The introducing entry, verbatim, under `## 2.1.139`:

```
- Added hook `args: string[]` field (exec form) that spawns the command directly without a shell, so path placeholders never need quoting
```

The changelog does not say what an older version does with an `args` entry, so that was probed.

### Probe runner

Each version probe ran through a scratch script, `probe-version.js <version> [model]`, which deletes `argv.log`/`events.log`, prints `--version`, runs the Step (a) probe under `npx -y @anthropic-ai/claude-code@<version>`, saves the stream-json, and prints both logs. `--model sonnet` was added because the first 2.1.138 attempt (no `--model`) ended before any tool call with:

```
"result":"There's an issue with the selected model (fable). It may not exist or you may not have access to it. Run --model to pick a different model."
```

### 2.1.139 (introducing version) — probe

Command, the wrapper:

```
$ node probe-version.js 2.1.139 sonnet
```

What the wrapper runs:

```
npx -y @anthropic-ai/claude-code@2.1.139 --version
npx -y @anthropic-ai/claude-code@2.1.139 -p "run the shell command: echo hi" --plugin-dir "<scratch plugin>" --output-format stream-json --verbose --include-hook-events --allowedTools Bash --model sonnet
```

The wrapper's stdout, verbatim. The wrapper itself prints the `$ npx …` lines to echo each command before it runs it. `exit=…`, `stream=…` and the `--- … ---` blocks are also the wrapper's lines, not Claude Code's:

```
$ npx -y @anthropic-ai/claude-code@2.1.139 --version
2.1.139 (Claude Code)

$ npx -y @anthropic-ai/claude-code@2.1.139 -p "run the shell command: echo hi" --plugin-dir "<scratch plugin>" --output-format stream-json --verbose --include-hook-events --allowedTools Bash --model sonnet
exit=0 signal=null stream=<scratchpad>/probe-2.1.139-stream.jsonl
--- argv.log ---
["<scratch plugin>/argv.js","exec-form"]
["<scratch plugin>/argv.js","exec-form"]

--- events.log ---
SessionStart ["<scratch plugin>/argv.js","exec-form"]
PreToolUse ["<scratch plugin>/argv.js","exec-form"]
```

The stream's `init` line reported `"claude_code_version":"2.1.139"`. Hook responses:

```
SessionStart:startup exit_code=0 outcome=success
SessionStart:startup exit_code=0 outcome=success
SessionStart:startup exit_code=0 outcome=success
SessionStart:startup exit_code=0 outcome=success
SessionStart:startup exit_code=0 outcome=success
UserPromptSubmit exit_code=0 outcome=success
PreToolUse:Bash exit_code=0 outcome=success
PreToolUse:Bash exit_code=0 outcome=success
PreToolUse:Bash exit_code=0 outcome=success
PostToolUse:Bash exit_code=0 outcome=success
Stop exit_code=0 outcome=success
```

### 2.1.138 (last version before `args`) — probe

Command, the wrapper:

```
$ node probe-version.js 2.1.138 sonnet
```

What the wrapper runs:

```
npx -y @anthropic-ai/claude-code@2.1.138 --version
npx -y @anthropic-ai/claude-code@2.1.138 -p "run the shell command: echo hi" --plugin-dir "<scratch plugin>" --output-format stream-json --verbose --include-hook-events --allowedTools Bash --model sonnet
```

The wrapper's stdout, verbatim. As above, the `$ npx …`, `exit=…`, `stream=…` and `--- … ---` lines are the wrapper's own:

```
$ npx -y @anthropic-ai/claude-code@2.1.138 --version
2.1.138 (Claude Code)

$ npx -y @anthropic-ai/claude-code@2.1.138 -p "run the shell command: echo hi" --plugin-dir "<scratch plugin>" --output-format stream-json --verbose --include-hook-events --allowedTools Bash --model sonnet
exit=0 signal=null stream=<scratchpad>/probe-2.1.138-stream.jsonl
--- argv.log ---
(file absent)
--- events.log ---
(file absent)
```

The stream's `init` line reported `"claude_code_version":"2.1.138"`. `argv.js` never ran. Hook responses, with every non-zero one printed as its raw stream-json line:

```
SessionStart:startup exit_code=0 outcome=success
SessionStart:startup exit_code=0 outcome=success
SessionStart:startup exit_code=0 outcome=success
SessionStart:startup exit_code=1 outcome=error
{"type":"system","subtype":"hook_response","hook_id":"f2d8139d-2de4-424d-b839-cad20b1940d7","hook_name":"SessionStart:startup","hook_event":"SessionStart","output":"[stdin]:1\n{\"session_id\":\"<session>\",\"transcript_path\":\"<projects dir>/<session>.jsonl\",\"cwd\":\"~/Code Workspaces/claude-tweaks/.claude/worktrees/flow-record-6700\",\"hook_event_name\":\"SessionStart\",\"source\":\"startup\"}\n             ^\nExpected ';', '}' or <eof>\n\nSyntaxError: Unexpected token ':'\n    at makeContextifyScript (node:internal/vm:194:14)\n    at compileScript (node:internal/process/execution:422:10)\n    at evalTypeScript (node:internal/process/execution:294:22)\n    at node:internal/main/eval_stdin:51:5\n    at Socket.<anonymous> (node:internal/process/execution:239:5)\n    at Socket.emit (node:events:526:24)\n    at endReadableNT (node:internal/streams/readable:2147:12)\n    at process.processTicksAndRejections (node:internal/process/task_queues:90:21)\n\nNode.js v26.13.1\n","stdout":"","stderr":"[stdin]:1\n{\"session_id\":\"<session>\",\"transcript_path\":\"<projects dir>/<session>.jsonl\",\"cwd\":\"~/Code Workspaces/claude-tweaks/.claude/worktrees/flow-record-6700\",\"hook_event_name\":\"SessionStart\",\"source\":\"startup\"}\n             ^\nExpected ';', '}' or <eof>\n\nSyntaxError: Unexpected token ':'\n    at makeContextifyScript (node:internal/vm:194:14)\n    at compileScript (node:internal/process/execution:422:10)\n    at evalTypeScript (node:internal/process/execution:294:22)\n    at node:internal/main/eval_stdin:51:5\n    at Socket.<anonymous> (node:internal/process/execution:239:5)\n    at Socket.emit (node:events:526:24)\n    at endReadableNT (node:internal/streams/readable:2147:12)\n    at process.processTicksAndRejections (node:internal/process/task_queues:90:21)\n\nNode.js v26.13.1\n","exit_code":1,"outcome":"error","uuid":"219d66f8-2c19-4bed-b687-6d5436f46488","session_id":"<session>"}
SessionStart:startup exit_code=0 outcome=success
UserPromptSubmit exit_code=0 outcome=success
PreToolUse:Bash exit_code=0 outcome=success
PreToolUse:Bash exit_code=0 outcome=success
PreToolUse:Bash exit_code=1 outcome=error
{"type":"system","subtype":"hook_response","hook_id":"6c19a36b-bc1e-4c24-890d-9a100960ca34","hook_name":"PreToolUse:Bash","hook_event":"PreToolUse","output":"[stdin]:1\n{\"session_id\":\"<session>\",\"transcript_path\":\"<projects dir>/<session>.jsonl\",\"cwd\":\"~/Code Workspaces/claude-tweaks/.claude/worktrees/flow-record-6700\",\"permission_mode\":\"dontAsk\",\"effort\":{\"level\":\"high\"},\"hook_event_name\":\"PreToolUse\",\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"echo hi\",\"description\":\"Echo hi\"},\"tool_use_id\":\"toolu_013CBZAjCqg46gG6GWAsoma5\"}\n             ^\nExpected ';', '}' or <eof>\n\nSyntaxError: Unexpected token ':'\n    at makeContextifyScript (node:internal/vm:194:14)\n    at compileScript (node:internal/process/execution:422:10)\n    at evalTypeScript (node:internal/process/execution:294:22)\n    at node:internal/main/eval_stdin:51:5\n    at Socket.<anonymous> (node:internal/process/execution:239:5)\n    at Socket.emit (node:events:526:24)\n    at endReadableNT (node:internal/streams/readable:2147:12)\n    at process.processTicksAndRejections (node:internal/process/task_queues:90:21)\n\nNode.js v26.13.1\n","stdout":"","stderr":"[stdin]:1\n{\"session_id\":\"<session>\",\"transcript_path\":\"<projects dir>/<session>.jsonl\",\"cwd\":\"~/Code Workspaces/claude-tweaks/.claude/worktrees/flow-record-6700\",\"permission_mode\":\"dontAsk\",\"effort\":{\"level\":\"high\"},\"hook_event_name\":\"PreToolUse\",\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"echo hi\",\"description\":\"Echo hi\"},\"tool_use_id\":\"toolu_013CBZAjCqg46gG6GWAsoma5\"}\n             ^\nExpected ';', '}' or <eof>\n\nSyntaxError: Unexpected token ':'\n    at makeContextifyScript (node:internal/vm:194:14)\n    at compileScript (node:internal/process/execution:422:10)\n    at evalTypeScript (node:internal/process/execution:294:22)\n    at node:internal/main/eval_stdin:51:5\n    at Socket.<anonymous> (node:internal/process/execution:239:5)\n    at Socket.emit (node:events:526:24)\n    at endReadableNT (node:internal/streams/readable:2147:12)\n    at process.processTicksAndRejections (node:internal/process/task_queues:90:21)\n\nNode.js v26.13.1\n","exit_code":1,"outcome":"error","uuid":"52392a6a-5354-4de1-8177-6f11644fe6b7","session_id":"<session>"}
PostToolUse:Bash exit_code=0 outcome=success
Stop exit_code=0 outcome=success
```

The `PreToolUse:Bash` error did not block the call: `PostToolUse:Bash` fired after it, and the run's `result` line was `"subtype":"success","is_error":false` with the result text beginning `` `hi` ``.

What this means for a registration in exec form on a pre-2.1.139 client: the hook does nothing and surfaces a non-blocking error on every firing, and any gate it implements is silently absent. The command it runs is bare `node` reading the payload on stdin, so the outcome depends on `command` alone; a `command` other than `node` would behave differently.

## (c) Windows

No Windows host or Windows CI hook firing was available for this probe. The Windows evidence is the reporter's, cited as such.

Record #6700's `## Original request`, verbatim (the reporter's verification on Claude Code 2.1.337 on Windows with Git for Windows installed):

> Verified on 2.1.337: exec form resolves a bare `node` via PATH (the Volta shim works), args arrive intact (including ones with spaces), and no bash appears in the ancestry. On macOS and Linux it also saves the `sh -c` hop.

`https://code.claude.com/docs/en/hooks.md`, section "Exec form and shell form", fetched 2026-12-06, verbatim:

> On Windows, exec form requires `command` to resolve to a real executable such as a `.exe`. The `.cmd` and `.bat` shims that npm, npx, eslint, and other tools install in `node_modules/.bin` are not executables and can't be spawned without a shell. To run them in exec form, invoke the underlying script with `node` directly, for example `"command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/node_modules/eslint/bin/eslint.js"]`. The `node` plus script-path pattern works on every platform because `node.exe` is a real binary. To run a `.cmd` or `.bat` shim by name, use shell form.

The same section on substitution, verbatim:

> **Exec form** runs when `args` is present. Claude Code resolves `command` as an executable on `PATH` and spawns it directly with `args` as the argument vector. There is no shell, so each `args` element is one argument exactly as written, and path placeholders like `${CLAUDE_PLUGIN_ROOT}` are substituted into `command` and into each `args` element as plain strings. Special characters such as apostrophes, `$`, and backticks pass through verbatim because there is no shell to interpret them. No shell tokenization happens on any platform.

## (d) Claude Code version visible to a SessionStart hook

**Result: visible and parseable.** On 2.1.138 a SessionStart hook process gets `AI_AGENT=claude-code_2-1-138_harness`; on 2.1.325 it gets `AI_AGENT=claude-code_2-1-325_harness`. 2.1.138 overwrites an `AI_AGENT` inherited from its parent. No other env var and no stdin payload field carries the version. `session-start` reads `AI_AGENT` and warns below 2.1.139 (`docs/hooks.md`, "Claude Code older than 2.1.139").

- **Date measured:** 2026-12-07, same host and surface as above.
- **Placeholders,** in addition to those in Setup: `<version probe plugin>` is the probe plugin below, `<config dir>` the Claude Code config directory (`CLAUDE_CONFIG_DIR`), and `<projects dir>` its project directory for the scratchpad cwd.

### Setup

The probe plugin is `<scratchpad>/version probe plugin`. Its `SessionStart` hook is shell form, since 2.1.138 ignores `args`; claude-tweaks' own `session-start` also runs in shell form, through `hooks.sh`.

`.claude-plugin/plugin.json`:

```json
{"name":"version-probe","version":"0.0.1"}
```

`hooks/hooks.json`:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          { "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/dump.js\" shell-form" }
        ]
      }
    ]
  }
}
```

`dump.js` writes its env, its stdin payload and its argv beside itself:

```js
const fs = require('fs');
const path = require('path');
let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  fs.writeFileSync(path.join(__dirname, 'env.json'), JSON.stringify(process.env, null, 2) + '\n');
  fs.writeFileSync(path.join(__dirname, 'stdin.txt'), input);
  fs.writeFileSync(path.join(__dirname, 'argv.json'), JSON.stringify(process.argv.slice(1)) + '\n');
  process.exit(0);
});
```

A scratch runner, `probe-version-env.js <version> sonnet [inherit]`, deletes the three dump files, removes from the spawn env every variable the probing session (itself a Claude Code 2.1.325 session) exports, so the child cannot inherit them, then runs `--version` and the probe under `npx -y @anthropic-ai/claude-code@<version>` from `<scratchpad>`. It prints the hook env keys naming claude, anthropic, agent, version or entrypoint, every hook env value containing the version in dotted, dashed or underscored form, and the stdin payload. With `inherit` it sets `AI_AGENT=claude-code_2-1-325_agent` in the spawn env first.

### 2.1.138 — probe

```
$ node probe-version-env.js 2.1.138 sonnet
```

The runner's stdout, verbatim:

```
stripped from the spawn env: AI_AGENT CC_PARENT CC_POSTURE CLAUDECODE CLAUDE_AUTOCOMPACT_PCT_OVERRIDE CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR CLAUDE_CODE_BRIDGE_SESSION_ID CLAUDE_CODE_CHILD_SESSION CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_EXECPATH CLAUDE_CODE_EXPERIMENTAL_CODE_MODE CLAUDE_CODE_MESSAGING_SOCKET CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_SESSION_ATTENDED CLAUDE_CODE_SESSION_ID CLAUDE_EFFORT CLAUDE_PID
$ npx -y @anthropic-ai/claude-code@2.1.138 --version
2.1.138 (Claude Code)
$ npx -y @anthropic-ai/claude-code@2.1.138 -p "reply with the word ok" --plugin-dir "<version probe plugin>" --output-format stream-json --verbose --include-hook-events --model sonnet
exit=0 signal=null
init claude_code_version=2.1.138
--- hook env: keys naming claude/anthropic/agent/version/entrypoint ---
AI_AGENT=claude-code_2-1-138_harness
CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=60
CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1
CLAUDE_CODE_ENTRYPOINT=sdk-cli
CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1
CLAUDE_CONFIG_DIR=<config dir>
CLAUDE_ENV_FILE=<config dir>/session-env/<session>/sessionstart-hook-1.sh
CLAUDE_PLUGIN_DATA=<config dir>/plugins/data/version-probe-inline
CLAUDE_PLUGIN_ROOT=<version probe plugin>
CLAUDE_PROJECT_DIR=<scratchpad>
TERM_PROGRAM_VERSION=1.4.1-main+69023b816
npm_config_npm_version=11.20.0
npm_config_user_agent=npm/11.20.0 node/v26.13.1 darwin arm64 workspaces/false
--- hook env: any value containing 2.1.138 / 2-1-138 / 2_1_138 ---
AI_AGENT=claude-code_2-1-138_harness
--- hook stdin payload ---
{"session_id":"<session>","transcript_path":"<projects dir>/<session>.jsonl","cwd":"<scratchpad>","hook_event_name":"SessionStart","source":"startup"}

payload keys: session_id transcript_path cwd hook_event_name source
payload contains 2.1.138: false
```

The `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`, `CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR` and `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE` lines reappear after being stripped because the config directory's settings set them.

### 2.1.138 with an inherited `AI_AGENT`, and 2.1.325

The version lines of the two other runs, printed with `grep -n "AI_AGENT\|(Claude Code)\|init claude\|exit="` over each runner output (the stripped-variables line, also matched, is identical to the one above and left out).

`node probe-version-env.js 2.1.138 sonnet inherit`:

```
2:spawn env AI_AGENT=claude-code_2-1-325_agent
4:2.1.138 (Claude Code)
6:exit=0 signal=null
7:init claude_code_version=2.1.138
9:AI_AGENT=claude-code_2-1-138_harness
23:AI_AGENT=claude-code_2-1-138_harness
```

`node probe-version-env.js 2.1.325 sonnet`:

```
3:2.1.325 (Claude Code)
5:exit=0 signal=null
6:init claude_code_version=2.1.325
8:AI_AGENT=claude-code_2-1-325_harness
29:AI_AGENT=claude-code_2-1-325_harness
```

The suffix differs by process: a Bash tool call in a 2.1.325 session sees `claude-code_2-1-325_agent`, a hook sees `_harness`. The parse in `session-start.js` reads only the `claude-code_<major>-<minor>-<patch>` prefix. Not measured: the versions before 2.1.138 that would also need the warning, and whether every one of them sets `AI_AGENT`. A client that does not set it gets no warning, the same as before this probe.
