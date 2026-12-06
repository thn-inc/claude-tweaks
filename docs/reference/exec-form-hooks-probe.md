# Exec-form command hooks: premise probes

Record #6700 moves the per-tool-call hook registrations in `plugin/hooks/hooks.json` from shell form (`sh "${CLAUDE_PLUGIN_ROOT}/bin/hooks.sh" <event>`) to exec form (`"command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/bin/hooks.js", "<event>"]`). This file holds the measured premises that change rests on: (a) `${CLAUDE_PLUGIN_ROOT}` is expanded inside `args`, (b) the first Claude Code version that honours `args` and what an older one does with it, (c) the Windows evidence.

- **Date measured:** 2026-12-06
- **Host:** macOS (Darwin 27.2.0), `node` v26.13.1 from `/Users/thomasholknielsen/.nvm/versions/node/v26.13.1/bin/node`
- **Surface:** headless `claude -p` with a scratch plugin loaded via `--plugin-dir`. The probes were spawned from inside a Claude Code session and ran as fresh top-level sessions. The user-level plugins installed on the machine loaded as usual, so the stream carries their hooks too; the scratch plugin's hook is identified below by its outcome and by the files it writes.

## Setup

The scratch plugin lives at a path containing a space:

```
/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/scratch plugin
```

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
claude -p "run the shell command: echo hi" --plugin-dir "/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/scratch plugin" --output-format stream-json --verbose --include-hook-events --allowedTools Bash
```

Exit code `0`. The stream's `init` line reported `"claude_code_version":"2.1.325"`.

`argv.log`, verbatim:

```
["/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/scratch plugin/argv.js","exec-form"]
["/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/scratch plugin/argv.js","exec-form"]
```

`events.log`, verbatim:

```
SessionStart ["/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/scratch plugin/argv.js","exec-form"]
PreToolUse ["/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/scratch plugin/argv.js","exec-form"]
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

```
$ npx -y @anthropic-ai/claude-code@2.1.139 --version
2.1.139 (Claude Code)

$ npx -y @anthropic-ai/claude-code@2.1.139 -p "run the shell command: echo hi" --plugin-dir "/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/scratch plugin" --output-format stream-json --verbose --include-hook-events --allowedTools Bash --model sonnet
exit=0 signal=null stream=/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/probe-2.1.139-stream.jsonl
--- argv.log ---
["/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/scratch plugin/argv.js","exec-form"]
["/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/scratch plugin/argv.js","exec-form"]

--- events.log ---
SessionStart ["/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/scratch plugin/argv.js","exec-form"]
PreToolUse ["/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/scratch plugin/argv.js","exec-form"]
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

```
$ npx -y @anthropic-ai/claude-code@2.1.138 --version
2.1.138 (Claude Code)

$ npx -y @anthropic-ai/claude-code@2.1.138 -p "run the shell command: echo hi" --plugin-dir "/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/scratch plugin" --output-format stream-json --verbose --include-hook-events --allowedTools Bash --model sonnet
exit=0 signal=null stream=/private/tmp/claude-501/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks/4658f2d5-06af-4c19-9d18-a734f1c9830d/scratchpad/probe-2.1.138-stream.jsonl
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
{"type":"system","subtype":"hook_response","hook_id":"f2d8139d-2de4-424d-b839-cad20b1940d7","hook_name":"SessionStart:startup","hook_event":"SessionStart","output":"[stdin]:1\n{\"session_id\":\"3798c1fc-667a-4282-b904-4d91948d5d96\",\"transcript_path\":\"/Users/thomasholknielsen/.claude-accounts/lipht-thn/projects/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks--claude-worktrees-flow-record-6700/3798c1fc-667a-4282-b904-4d91948d5d96.jsonl\",\"cwd\":\"/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude/worktrees/flow-record-6700\",\"hook_event_name\":\"SessionStart\",\"source\":\"startup\"}\n             ^\nExpected ';', '}' or <eof>\n\nSyntaxError: Unexpected token ':'\n    at makeContextifyScript (node:internal/vm:194:14)\n    at compileScript (node:internal/process/execution:422:10)\n    at evalTypeScript (node:internal/process/execution:294:22)\n    at node:internal/main/eval_stdin:51:5\n    at Socket.<anonymous> (node:internal/process/execution:239:5)\n    at Socket.emit (node:events:526:24)\n    at endReadableNT (node:internal/streams/readable:2147:12)\n    at process.processTicksAndRejections (node:internal/process/task_queues:90:21)\n\nNode.js v26.13.1\n","stdout":"","stderr":"[stdin]:1\n{\"session_id\":\"3798c1fc-667a-4282-b904-4d91948d5d96\",\"transcript_path\":\"/Users/thomasholknielsen/.claude-accounts/lipht-thn/projects/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks--claude-worktrees-flow-record-6700/3798c1fc-667a-4282-b904-4d91948d5d96.jsonl\",\"cwd\":\"/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude/worktrees/flow-record-6700\",\"hook_event_name\":\"SessionStart\",\"source\":\"startup\"}\n             ^\nExpected ';', '}' or <eof>\n\nSyntaxError: Unexpected token ':'\n    at makeContextifyScript (node:internal/vm:194:14)\n    at compileScript (node:internal/process/execution:422:10)\n    at evalTypeScript (node:internal/process/execution:294:22)\n    at node:internal/main/eval_stdin:51:5\n    at Socket.<anonymous> (node:internal/process/execution:239:5)\n    at Socket.emit (node:events:526:24)\n    at endReadableNT (node:internal/streams/readable:2147:12)\n    at process.processTicksAndRejections (node:internal/process/task_queues:90:21)\n\nNode.js v26.13.1\n","exit_code":1,"outcome":"error","uuid":"219d66f8-2c19-4bed-b687-6d5436f46488","session_id":"3798c1fc-667a-4282-b904-4d91948d5d96"}
SessionStart:startup exit_code=0 outcome=success
UserPromptSubmit exit_code=0 outcome=success
PreToolUse:Bash exit_code=0 outcome=success
PreToolUse:Bash exit_code=0 outcome=success
PreToolUse:Bash exit_code=1 outcome=error
{"type":"system","subtype":"hook_response","hook_id":"6c19a36b-bc1e-4c24-890d-9a100960ca34","hook_name":"PreToolUse:Bash","hook_event":"PreToolUse","output":"[stdin]:1\n{\"session_id\":\"3798c1fc-667a-4282-b904-4d91948d5d96\",\"transcript_path\":\"/Users/thomasholknielsen/.claude-accounts/lipht-thn/projects/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks--claude-worktrees-flow-record-6700/3798c1fc-667a-4282-b904-4d91948d5d96.jsonl\",\"cwd\":\"/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude/worktrees/flow-record-6700\",\"permission_mode\":\"dontAsk\",\"effort\":{\"level\":\"high\"},\"hook_event_name\":\"PreToolUse\",\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"echo hi\",\"description\":\"Echo hi\"},\"tool_use_id\":\"toolu_013CBZAjCqg46gG6GWAsoma5\"}\n             ^\nExpected ';', '}' or <eof>\n\nSyntaxError: Unexpected token ':'\n    at makeContextifyScript (node:internal/vm:194:14)\n    at compileScript (node:internal/process/execution:422:10)\n    at evalTypeScript (node:internal/process/execution:294:22)\n    at node:internal/main/eval_stdin:51:5\n    at Socket.<anonymous> (node:internal/process/execution:239:5)\n    at Socket.emit (node:events:526:24)\n    at endReadableNT (node:internal/streams/readable:2147:12)\n    at process.processTicksAndRejections (node:internal/process/task_queues:90:21)\n\nNode.js v26.13.1\n","stdout":"","stderr":"[stdin]:1\n{\"session_id\":\"3798c1fc-667a-4282-b904-4d91948d5d96\",\"transcript_path\":\"/Users/thomasholknielsen/.claude-accounts/lipht-thn/projects/-Users-thomasholknielsen-Code-Workspaces-claude-tweaks--claude-worktrees-flow-record-6700/3798c1fc-667a-4282-b904-4d91948d5d96.jsonl\",\"cwd\":\"/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude/worktrees/flow-record-6700\",\"permission_mode\":\"dontAsk\",\"effort\":{\"level\":\"high\"},\"hook_event_name\":\"PreToolUse\",\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"echo hi\",\"description\":\"Echo hi\"},\"tool_use_id\":\"toolu_013CBZAjCqg46gG6GWAsoma5\"}\n             ^\nExpected ';', '}' or <eof>\n\nSyntaxError: Unexpected token ':'\n    at makeContextifyScript (node:internal/vm:194:14)\n    at compileScript (node:internal/process/execution:422:10)\n    at evalTypeScript (node:internal/process/execution:294:22)\n    at node:internal/main/eval_stdin:51:5\n    at Socket.<anonymous> (node:internal/process/execution:239:5)\n    at Socket.emit (node:events:526:24)\n    at endReadableNT (node:internal/streams/readable:2147:12)\n    at process.processTicksAndRejections (node:internal/process/task_queues:90:21)\n\nNode.js v26.13.1\n","exit_code":1,"outcome":"error","uuid":"52392a6a-5354-4de1-8177-6f11644fe6b7","session_id":"3798c1fc-667a-4282-b904-4d91948d5d96"}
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
