// tests/hooks-bash-prefilter.test.js
//
// #3074: hooks.json registers ONE unconditional Bash handler per event; this
// prefilter is what keeps an uninteresting Bash call from paying the full
// handler. It must be a SUPERSET of the old per-pattern `if` predicates —
// a false "skip" silently drops enforcement, a false "run" costs one module load.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert');
const { readText } = require('./helpers/read-skill');
const {
  commandWords, shouldRunFull, earlyGate, hasFileRedirection,
} = require('../plugin/bin/lib/hooks/bash-prefilter');
const {
  WRITE_SHAPES, GUARDED_PROGRAM_WORDS, gitTargets, fileWriteTargets, mkdirTargets, powershellOpaqueCommand, processKillByName,
} = require('../plugin/bin/lib/hooks/git-command');
const { teardownTargets } = require('../plugin/bin/lib/hooks/pre-tool-use');
const { modeChangeRefusal } = require('../plugin/bin/lib/hooks/lane');
const { typedReads } = require('../plugin/bin/lib/hooks/gh-read-gate');

const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });

// #3092: the corpus is run through the REAL guard parsers, so a word dropped
// from GUARDED_PROGRAM_WORDS (or a parser keyed on a word the constant never
// learned) shows up as a targeted command the prefilter skips. Every entry
// must produce a target; see the sanity test below. The corpus and
// PARSERS_BY_EVENT are hand-kept: a parser branch keyed on a new word is caught
// only once a corpus line exercises it, so a change that adds one adds its line here.
const CWD = process.cwd();
const DIFFERENTIAL_CORPUS = [
  'cp a.txt b.txt', 'mv a.txt b.txt', 'echo x | tee out.txt', 'sed -i s/a/b/ f.txt',
  'perl -pi -e s/a/b/ f.txt', 'install -m 644 a.txt dest.txt', 'ln -s a.txt link.txt',
  'truncate -s 0 f.txt', 'dd if=/dev/zero of=f.bin count=1', 'mkdir -p newdir',
  'git commit -m x', 'git push', 'git rm f.txt', 'env git commit -m x', 'env -i git push',
  '/usr/bin/git commit -m x', 'git worktree remove ../w',
  'G=git; $G commit -m x', 'C=cp; $C a.txt b.txt', 'X=mk; ${X}dir d',
  'powershell -EncodedCommand QQBCAEMA', 'pwsh -Command "echo hi"',
  // #3080: bare redirection has no command word — hasFileRedirection, not the
  // word scan, is what reaches it; see shouldRunFull's pre-tool-use-only OR.
  'echo x > tracked.js',
  // #4015: a redirect glued to a word.
  'echo foo>tracked.js',
  // #4210: a glued redirect after a quoted span.
  'echo "hi">tracked.js',
  // #4294: a glued redirect after a $NAME word and an escaped blank.
  'echo $M\\ >tracked.js',
  // #4281: a bare redirect to a quoted native path.
  'echo x > "D:\\r\\tracked.js"',
  // #4281: a redirect on a cd line.
  '\\cd sub > tracked.js', 'cd sub > tracked.js',
  // #4281: a redirect glued to an assignment word.
  'A=x>tracked.js', '\\\nA=x>tracked.js',
  // #4281: a backslash-newline inside a program word, which bash and the parsers join.
  'g\\\nit commit -m x', 't\\\nee tracked.js', '"g\\\nit" commit -m x',
  // #4448: a write or git command behind a stripped prefix.
  'X=1 cp a.txt b.txt', 'sudo tee out.txt', 'x+=1 git commit -m x', 'sudo git commit -m x',
  'time cp a.txt b.txt', 'nohup git commit -m x', 'env -C sub cp a.txt b.txt', 'builtin cd sub; cp a.txt b.txt',
  // #4548: name-based process kills (sole-trigger witnesses for each word first), then the case,
  // pgrep-fed, filter and wrapper shapes.
  'pkill node', 'killall node', 'taskkill /F /IM node.exe', 'kill -Name node', 'stop-process -name node',
  'Stop-Process -Name node', 'TASKKILL /IM node.exe', 'kill $(pgrep node)', 'pgrep -f x | xargs kill',
  'taskkill /FI "IMAGENAME eq node.exe"', 'Get-Process node | Stop-Process', "sh -c 'pkill node'",
  'cmd /c taskkill /IM node.exe', 'pwsh -c "Stop-Process -Name node"',
  "ps aux | grep node | awk '{print $2}' | xargs kill -9", "kill -9 $(ps aux | grep '[n]ode' | awk '{print $2}')",
  // #6727: one line per typed gh read (gh-read-gate.js's TYPED_READS, plus `gh api`), then the spellings a
  // word test must still reach: a folded or quoted program, an escape, a backslash-newline, a prefix, a variable.
  'gh issue view 5', 'gh issue list', 'gh pr view 5', 'gh pr checks 5', 'gh pr diff 5', 'gh pr list', 'gh run list',
  'gh run view 1', 'gh run watch 1', 'gh repo view', 'gh label list', 'gh release view v1', 'gh release list',
  'gh api repos/o/r/pulls', "gh api graphql -f query='{ viewer { login } }'",
  // #6858: the lane's mode-change refusal, one sole-trigger witness per word of the `lane` family.
  'ct-lane mode holding', 'node /x/plugin/bin/lane.js mode off',
  'GH pr view 5', '"g"h pr view 5', 'g\\h issue list', 'gh \\\nrun list', 'env -C sub gh label list', 'G=gh; $G pr view 5',
];
const teardown = (command) => teardownTargets({ input: { tool_name: 'Bash', tool_input: { command } }, cwd: CWD });
const powershell = (command) => (powershellOpaqueCommand(command, CWD) ? [{ action: 'powershell-opaque' }] : []);
// post-tool-use.js runs only the git-family parsers (gitTargets + teardownTargets' Bash branch).
const PARSERS_BY_EVENT = {
  'pre-tool-use': [(c) => gitTargets(c, CWD), (c) => fileWriteTargets(c, CWD), (c) => mkdirTargets(c, CWD), teardown, powershell,
    (c) => processKillByName(c, CWD).map((w) => ({ action: w })),
    // #6858: the lane's mode-change refusal.
    (c) => (modeChangeRefusal(c, CWD) ? [{ action: 'lane-mode' }] : []),
    // #6727: the typed-read list; GH_REPO names the repository, so no origin is read.
    (c) => typedReads(c, { cwd: CWD, env: { GH_REPO: 'acme/widgets' } })],
  'post-tool-use': [(c) => gitTargets(c, CWD), teardown],
};
const targeted = (event, command) => PARSERS_BY_EVENT[event].some((parse) => parse(command).length > 0);

test('every differential-corpus command produces at least one guard-parser target (corpus has not rotted)', () => {
  for (const command of DIFFERENTIAL_CORPUS) {
    assert.ok(targeted('pre-tool-use', command), `no parser targets ${JSON.stringify(command)} — fix or drop the corpus entry`);
  }
});

for (const event of Object.keys(PARSERS_BY_EVENT)) {
  test(`${event}: every command a guard parser targets takes the full-handler path (#3092)`, () => {
    for (const command of DIFFERENTIAL_CORPUS) {
      if (!targeted(event, command)) continue;
      // #6858: an injected env and a cwd in no checkout, so the #6630 test-route gate cannot make the line full
      // (no env: every call is may-start): the line takes the full path only through its own word.
      assert.strictEqual(shouldRunFull(event, { ...bash(command), cwd: CORPUS_CWD }, { env: CACHE_ENV }), true,
        `${event} prefilter skips ${JSON.stringify(command)} although a guard parser targets it`);
    }
  });
}

test('every guarded program word except env is the sole trigger of some targeted corpus command', () => {
  // Removing such a word from GUARDED_PROGRAM_WORDS makes its witness skip, so
  // the differential tests above fail. `env` is superset hygiene: every env-wrapped
  // command findGitLead resolves also carries `git`, so no witness can exist.
  const all = Object.values(GUARDED_PROGRAM_WORDS).flat();
  assert.ok(all.includes('env'), 'env must stay in the git family (findGitLead walks past it)');
  for (const word of all.filter((w) => w !== 'env')) {
    const witness = DIFFERENTIAL_CORPUS.find((command) => {
      if (!targeted('pre-tool-use', command) || /=/.test(command.split(/\s/)[0])) return false;
      const covered = [...commandWords(command)].filter((w) => all.includes(w));
      return covered.length === 1 && covered[0] === word;
    });
    assert.ok(witness, `no corpus command is triggered by '${word}' alone — add one so dropping it fails`);
  }
});

test('commandWords splits on whitespace and shell operators, strips quotes, takes basenames', () => {
  const w = commandWords('cd x && FOO=1 /usr/bin/git commit -m "y" | tee "out.txt"; echo $(git rev-parse HEAD)');
  for (const expected of ['cd', 'git', 'commit', 'tee', 'echo', 'rev-parse']) assert.ok(w.has(expected), expected);
  assert.ok(commandWords('"C:\\Program Files\\Git\\bin\\git.exe" status').has('git'));
});

for (const command of [
  'git commit -m x', 'cd x && git commit -m y', 'FOO=1 git push', 'timeout 5 git push',
  'env git commit -m x', 'env -i git commit -m x', 'env -C /x git commit -m y', 'env -u FOO git push',
  'git -c user.name=x commit -m y', 'git --exec-path=/x commit -m y', 'git --namespace=n push',
  'git -C . status', 'git worktree add ../w', 'git worktree remove ../w', '/usr/bin/git commit -m x',
  'for f in a b; do sed -i s/x/y/ "$f"; done', 'P=/tmp; cp a "$P/b"', 'mkdir -p "$TEMP/d"',
  'echo "$(git rev-parse HEAD)"', 'xargs git add < files.txt', 'git stash', 'git stash pop',
  // $VAR program indirection (substituteVars) and adjacent-span quoting reach a covered word.
  'G=git; $G commit -m x', 'C=cp; $C a b', 'M=mkdir; $M -p d', '"g"it commit -m x',
  // A program name CONCATENATED from an assignment and literal text: substituteVars
  // rewrites prefix + value + suffix, so the handler resolves these too.
  'G=gi; ${G}t commit -m x', 'X=it; g$X commit', 'X=c; ${X}p a.txt b.txt', 'X=mk; ${X}dir d',
  'X=t; gi$X push', 'A=tr; ${A}uncate -s 0 f', 'G=gi\n${G}t push',
  ...WRITE_SHAPES.map((s) => `${s} a b`),
  // #4548: process-kill leads match case-insensitively, and a wrapped kill carries its word to the prefilter.
  'pkill node', 'killall node', 'taskkill /F /IM node.exe', 'TASKKILL /IM node.exe', 'Stop-process -Name node',
  'KILLALL node', "sh -c 'pkill node'", 'bash -c "killall node"', 'cmd /c taskkill /IM node.exe',
  'powershell -c "Stop-Process -Name node"', 'pwsh -Command "Get-Process node | Stop-Process"',
  // #6143: gh pr ready|merge reach the handler through a pre-tool-use-only rule, not GUARDED_PROGRAM_WORDS.
  'gh pr merge 123 --squash', 'gh pr ready 7', 'cd x && gh pr merge 5', '/usr/local/bin/gh.exe pr merge 5',
  'GH pr merge 5', 'GH.EXE pr ready 5', 'cd $X && gh pr merge 5', 'gh pr merge -sb x 5', 'gh pr merge -R=o/r 5', 'env -C $X gh pr merge 5',
  // #6143 review: a GH_REPO/GH_HOST assignment prefix and --disable-auto still reach the handler.
  'GH_REPO=o/r gh pr merge 5', 'GH_HOST=ghe.example.com GH_REPO=o/r gh pr ready 5', 'export GH_REPO=o/r; gh pr merge 5', 'gh pr merge --disable-auto 5',
  // #6727: a gh word with any GH_READ_GROUPS group runs the full handler, where typedReads decides; a
  // group with no verb (`gh issue`) still runs, since the prefilter is a superset and the gate the authority.
  'gh issue view 3074', 'gh pr view 5', 'gh pr list --state open', 'gh issue', 'gh run', 'gh api', 'gh repo', 'gh label', 'gh release',
  'GH.exe api repos/o/r', 'cd x && gh run view 1',
]) {
  test(`pre-tool-use runs the full handler for: ${command}`, () => {
    assert.strictEqual(shouldRunFull('pre-tool-use', { ...bash(command), cwd: CORPUS_CWD }, { env: CACHE_ENV }), true);
  });
}

for (const command of [
  'git commit -m x', 'cd x && git commit -m y', 'FOO=1 git push', 'env -C /x git commit -m y',
  'git -c user.name=x commit -m y', 'git worktree remove ../w', 'for n in 1 2; do git push; done',
  'G=git; $G push', 'G=gi; ${G}t push',
]) {
  test(`post-tool-use runs the full handler for: ${command}`, () => {
    assert.strictEqual(shouldRunFull('post-tool-use', bash(command)), true);
  });
}

for (const command of ['echo hi', 'ls -la', 'for i in 1; do echo probe-loop-$i; done',
  'echo digit gitk sedate envoy', 'gh --version', 'gh config list', 'gh auth status', 'issue view 5', 'pr list --state open', '']) {
  test(`pre-tool-use skips: ${JSON.stringify(command)}`, () => {
    assert.strictEqual(gate(command), false);
  });
}

// #6630: `node` is a test-route trigger word, so a script run is no longer a skip.
test('pre-tool-use runs the full handler for: node script.js', () => {
  assert.strictEqual(gate('node script.js'), true);
});

test('post-tool-use skips write shapes it never handled (cp/mkdir/sed)', () => {
  for (const command of ['cp a b', 'mkdir -p d', 'sed -i s/a/b/ f']) {
    assert.strictEqual(shouldRunFull('post-tool-use', bash(command)), false, command);
  }
});

// #4548 (AC9.2): taskkill and PowerShell cmdlets are case-insensitive on Windows, so only the
// process-kill family matches case-insensitively; the other families keep their exact spelling.
test('#4548: the processKill family is all lowercase, and only it matches case-insensitively', () => {
  for (const word of GUARDED_PROGRAM_WORDS.processKill) assert.strictEqual(word, word.toLowerCase(), word);
  assert.strictEqual(gate('GIT commit -m x'), false);
  assert.strictEqual(gate('MKDIR d'), false);
});

test('#4548: post-tool-use stays git-scoped for kill words', () => {
  assert.strictEqual(shouldRunFull('post-tool-use', bash('pkill node')), false);
  assert.strictEqual(shouldRunFull('post-tool-use', bash('TASKKILL /IM node.exe')), false);
});

test('#4548: earlyGate hands a bare pkill node to the full pre-tool-use handler', () => {
  assert.strictEqual(earlyGate('pre-tool-use', () => JSON.stringify(bash('pkill node'))).skip, false);
});

// #3080: hasFileRedirection unit cases — run/skip, standalone/glued, and the
// fd-dup/DEVNULL_LIKE exclusions the common `2>&1`/`> /dev/null` shapes need
// to stay cheap.
for (const command of [
  'echo x > tracked.js', 'printf y >> tracked.js', 'echo x >out.js', 'cmd &> f', 'cmd &>> f',
  'cmd >| f', 'cmd 2>> err.log', 'echo foo>out.js', 'cat a.txt>b.txt',
  'echo "hi">out.js', '(ls)>out.js',
]) {
  test(`hasFileRedirection detects: ${command}`, () => {
    assert.strictEqual(hasFileRedirection(command), true, command);
  });
}
for (const command of ['echo hi', 'cmd 2>&1', 'cmd >&2', 'echo x > /dev/null', 'cmd > /dev/stdout', 'echo "a > b"',
  'echo "foo>x"', "echo 'foo>x'", '[[ a>b ]]', 'echo foo">"x', '((i>0))']) {
  test(`hasFileRedirection does not trigger on: ${JSON.stringify(command)}`, () => {
    assert.strictEqual(hasFileRedirection(command), false, command);
  });
}

test('AC3.1 #4015: the differential corpus lists the glued shape, and it takes the full-handler path', () => {
  assert.ok(DIFFERENTIAL_CORPUS.includes('echo foo>tracked.js'));
  assert.strictEqual(shouldRunFull('pre-tool-use', { ...bash('echo foo>tracked.js'), cwd: CORPUS_CWD }, { env: CACHE_ENV }), true);
});

// #4210 F1/F3: the prefilter shares redirectWriteTargets, so a `>` in a nested
// "$( … )" context or a quoted leading `>` stays on the skip path, while a closed
// substitution or an escaped prefix character still reaches the full handler.
test('#4210 F1 F3: hasFileRedirection skips a nested or quoted leading `>`, and sees a redirect after a closed "$( … )"', () => {
  for (const command of [
    'echo "$(jq -r ".a>1" f.json)"', 'echo "$(echo "a>b")"', 'echo "$(cmd "x y>z")"', 'echo "${x:-"a>b"}"',
    'echo ">x"', 'gh issue comment 1 --body "> quoted reply"', 'V=">x"; echo $V',
    "git commit -m \"$(cat <<'EOF'\nfix: treat \"a | b>c\" as literal\nEOF\n)\"", 'msg="$(git log -1 --format="%s | %an>")"',
  ]) {
    assert.strictEqual(hasFileRedirection(command), false, command);
  }
  for (const command of [
    '"$(date)">out.js', 'echo "$(date)" foo>out.js', 'echo foo\\ bar>out.js',
    "git commit -m \"$(cat <<'EOF'\nDon't merge yet\nEOF\n)\" && echo x > out.js", 'echo "${x:-(}" > out.js',
  ]) {
    assert.strictEqual(hasFileRedirection(command), true, command);
  }
});

test('AC3.1 #4210: the differential corpus lists the quoted-word shape, and it takes the full-handler path', () => {
  assert.ok(DIFFERENTIAL_CORPUS.includes('echo "hi">tracked.js'));
  assert.strictEqual(shouldRunFull('pre-tool-use', { ...bash('echo "hi">tracked.js'), cwd: CORPUS_CWD }, { env: CACHE_ENV }), true);
});

test('AC1.1 #4294: the differential corpus lists the escaped-blank shape, and it takes the full-handler path', () => {
  assert.ok(DIFFERENTIAL_CORPUS.includes('echo $M\\ >tracked.js'));
  assert.strictEqual(shouldRunFull('pre-tool-use', { ...bash('echo $M\\ >tracked.js'), cwd: CORPUS_CWD }, { env: CACHE_ENV }), true);
  assert.strictEqual(hasFileRedirection('echo $M\\ >tracked.js'), true);
  assert.strictEqual(hasFileRedirection('echo $M>tracked.js'), false);
});

test('shouldRunFull ORs hasFileRedirection into pre-tool-use only, never post-tool-use', () => {
  assert.strictEqual(shouldRunFull('pre-tool-use', { ...bash('echo x > f.js'), cwd: CORPUS_CWD }, { env: CACHE_ENV }), true);
  assert.strictEqual(shouldRunFull('post-tool-use', bash('echo x > f.js')), false,
    'post-tool-use never consumes fileWriteTargets, so widening it here would cost every redirecting post-tool-use call for nothing');
});

// #3989: the prefilter applies the parser's heredoc-body stripping, so a `>`
// inside a body never sends a call down the full path, while a redirect after
// the closing delimiter, or one inside a shell-fed body, still does.
test('#3989: hasFileRedirection ignores a heredoc body but sees a redirect after the delimiter or inside a shell-fed body', () => {
  assert.strictEqual(hasFileRedirection('node x.js <<EOF\nif (a > 0) b();\nEOF'), false);
  assert.strictEqual(hasFileRedirection('bash <<EOF\necho x > f.js\nEOF'), true);
  assert.strictEqual(hasFileRedirection('node x.js <<EOF\na\nEOF\necho x > f.js'), true);
  // Fix round 1 (#3989): an unterminated body keeps the text from its opener on.
  assert.strictEqual(hasFileRedirection('node x.js <<EOF\nbody\necho x > f.js'), true);
  // #4149: a non-shell executor reads its body too, so the body stays visible.
  assert.strictEqual(hasFileRedirection('make -f - <<EOF\nall:\n\techo x > f.js\nEOF'), true);
});

// #4149: the prefilter reads the outer text and every kept body chunk, so an odd
// quote in a kept body cannot hide a later redirect, and a body kept for a structure opened on an
// earlier line still sends the call down the full path.
test('#4149: hasFileRedirection reads the outer text and every kept body chunk', () => {
  assert.strictEqual(hasFileRedirection("grep -c x <<'EOF'\ndon't\nEOF\necho x > f.js"), true);
  assert.strictEqual(hasFileRedirection("{\ncat <<'EOF'\necho x > f.js\nEOF\n} | bash"), true);
  assert.strictEqual(hasFileRedirection("git commit -F - <<'EOF'\na > /main/x\nEOF"), false);
});

// #4149: a lone `&` ends the inert neighbour's command, so the backgrounded shell's
// body is kept and its redirect sends the call down the full path; a body kept for a non-shell
// consumer is also read whole, so an inner recipe heredoc cannot hide a redirect.
test('#4149: hasFileRedirection sees a body behind a lone & and inside a make recipe heredoc', () => {
  assert.strictEqual(hasFileRedirection("echo hi & bash <<'EOF'\necho x > f.js\nEOF\nwait"), true);
  assert.strictEqual(hasFileRedirection("make -s -f - <<'EOF'\nall:\n\tcat <<-X\n\techo x > f.js\n\tX\nEOF"), true);
  assert.strictEqual(hasFileRedirection("git add -A && git commit -F - <<'EOF'\na > /main/x\nEOF"), false);
});

test('fails open to "run" on anything it cannot read', () => {
  for (const event of ['pre-tool-use', 'post-tool-use']) {
    assert.strictEqual(shouldRunFull(event, null), true);
    assert.strictEqual(shouldRunFull(event, []), true);
    assert.strictEqual(shouldRunFull(event, { tool_name: 'Bash' }), true);
    assert.strictEqual(shouldRunFull(event, { tool_name: 'Bash', tool_input: { command: 42 } }), true);
  }
});

test('an event name that is an Object.prototype key is not a governed event', () => {
  let reads = 0;
  assert.strictEqual(earlyGate('toString', () => { reads += 1; return '{}'; }), null);
  assert.strictEqual(reads, 0);
  assert.strictEqual(shouldRunFull('constructor', bash('echo hi')), true);
});

test('never skips a non-Bash tool', () => {
  for (const tool of ['Edit', 'Write', 'NotebookEdit', 'ExitWorktree', 'EnterWorktree', 'Skill', 'AskUserQuestion']) {
    for (const event of ['pre-tool-use', 'post-tool-use']) {
      assert.strictEqual(shouldRunFull(event, { tool_name: tool, tool_input: {} }), true, `${event} ${tool}`);
    }
  }
});

test('earlyGate reads stdin only for the governed tool-use events', () => {
  let reads = 0;
  const reader = (raw) => () => { reads += 1; return raw; };
  assert.strictEqual(earlyGate('session-start', reader('{}')), null);
  assert.strictEqual(earlyGate('record-worktree', reader('{}')), null);
  assert.strictEqual(reads, 0);
  const raw = JSON.stringify(cached('echo hi'));
  assert.deepStrictEqual(earlyGate('pre-tool-use', reader(raw), { env: CACHE_ENV }), { raw, skip: true });
  assert.deepStrictEqual(earlyGate('pre-tool-use', reader('not json')), { raw: 'not json', skip: false });
  assert.deepStrictEqual(earlyGate('post-tool-use', () => { throw new Error('EAGAIN'); }), { raw: '', skip: false });
});

// UserPromptSubmit fires on EVERY human prompt and Claude Code waits for it, so
// the gate is one raw substring test — JSON never escapes `/` or `:`, which makes
// `claude-tweaks:` a superset of every line the handler could record. Garbage and
// unreadable stdin skip because the handler would do nothing with them either.
test('earlyGate governs user-prompt-submit by a raw substring test', () => {
  let reads = 0;
  const reader = (raw) => () => { reads += 1; return raw; };
  const plain = '{"prompt":"hello there"}';
  assert.deepStrictEqual(earlyGate('user-prompt-submit', reader(plain)), { raw: plain, skip: true });
  assert.strictEqual(reads, 1);
  const typed = '{"prompt":"/claude-tweaks:help"}';
  assert.deepStrictEqual(earlyGate('user-prompt-submit', reader(typed)), { raw: typed, skip: false });
  // Superset: a mid-prompt mention runs the handler, which makes the real decision.
  const mention = '{"prompt":"see /claude-tweaks:build"}';
  assert.deepStrictEqual(earlyGate('user-prompt-submit', reader(mention)), { raw: mention, skip: false });
  assert.deepStrictEqual(earlyGate('user-prompt-submit', reader('not json')), { raw: 'not json', skip: true });
  assert.deepStrictEqual(earlyGate('user-prompt-submit', () => { throw new Error('EAGAIN'); }), { raw: '', skip: true });
  assert.strictEqual(reads, 4, 'one read per call, never a second');
  // A large prompt with no marker still takes the cheap path, read exactly once.
  reads = 0;
  const big = '{"prompt":"' + 'x'.repeat(1024 * 1024) + '"}';
  const gated = earlyGate('user-prompt-submit', reader(big));
  assert.strictEqual(gated.skip, true);
  assert.strictEqual(gated.raw, big);
  assert.strictEqual(reads, 1);
});

// #2783 M3: every failing Bash call fires PostToolUseFailure, but the handler
// only ever acts on the harness worktree-isolation refusal text.
const REFUSAL = 'This session is isolated in the worktree /w, but this command cannot be shown not to be git. Refusing to run it — a worktree-isolated session\'s git operations must target its own worktree.';
test('#2783/#4523: earlyGate skips a post-tool-use-failure payload unless its parsed error begins with a noun and carries the harness refusal signature', () => {
  const failed = JSON.stringify({ ...bash('git status'), error: 'Command failed with exit code 1' });
  assert.deepStrictEqual(earlyGate('post-tool-use-failure', () => failed), { raw: failed, skip: true });
  const refused = JSON.stringify({ ...bash('echo hi'), error: REFUSAL });
  assert.deepStrictEqual(earlyGate('post-tool-use-failure', () => refused), { raw: refused, skip: false });
  const escaped = refused.replace('Refusing', '\\u0052efusing');
  assert.strictEqual(earlyGate('post-tool-use-failure', () => escaped).skip, false, 'a JSON-escaped spelling still reaches the handler');
  assert.deepStrictEqual(earlyGate('post-tool-use-failure', () => 'not json'), { raw: 'not json', skip: true });
  // The raw-payload branch is gone (#4523): unparseable input skips even when it carries a full refusal.
  assert.strictEqual(earlyGate('post-tool-use-failure', () => 'not json ' + REFUSAL).skip, true, 'unparseable input never reaches the handler');
});

test('#6630: earlyGate lets a ct-test-run not-found failure through, and an ordinary failure still skips', () => {
  for (const error of ['Exit code 127\nbash: ct-test-run: command not found', 'zsh: command not found: ct-test-run', 'sh: 1: ct-test-run: not found']) {
    const raw = JSON.stringify({ tool_name: 'Bash', error });
    assert.deepStrictEqual(earlyGate('post-tool-use-failure', () => raw), { raw, skip: false }, error);
  }
  for (const error of ['Exit code 1\nnpm ERR! test failed', 'Exit code 127\nbash: ct-test-runner: command not found', 'ct-test-run: exited 1']) {
    const raw = JSON.stringify({ tool_name: 'Bash', error });
    assert.strictEqual(earlyGate('post-tool-use-failure', () => raw).skip, true, error);
  }
});

// ── e2e: bin/hooks.js's early exit (#3074) ───────────────────────────────────
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gitRepo, linkedWorktreeOf } = require('./helpers/git-fixtures');

const HOOKS = path.join(__dirname, '..', 'plugin', 'bin', 'hooks.js');
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-prefilter-'));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });
// A --require'd probe that records which modules this process loaded, so the
// test can prove the skip path never loaded the heavy ones.
const PROBE = path.join(SANDBOX, 'probe.js');
fs.writeFileSync(PROBE, "process.on('exit', () => { require('fs').writeFileSync(process.env.CT_PROBE_OUT, JSON.stringify(Object.keys(require.cache))); });\n");

// #6630: a call that starts no test skips only on a declared-words cache hit, so the skip-path cases run
// under a session whose cache holds the checkout they run in (SANDBOX, or a fixture primed below).
const CACHE_TMP = path.join(SANDBOX, 'tmp');
fs.mkdirSync(path.join(SANDBOX, '.git'), { recursive: true });
fs.mkdirSync(CACHE_TMP, { recursive: true });
const CACHE_ENV = { TMPDIR: CACHE_TMP, TEMP: CACHE_TMP };
const CACHE_SID = 'prefilter-cache';
// The differential corpus's cwd (used by its tests above): a folder in no git checkout, so under CACHE_ENV a call there
// skips unless a covered word (or another prefilter rule) sends it to the full handler.
const CORPUS_CWD = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-prefilter-corpus-')));
after(() => fs.rmSync(CORPUS_CWD, { recursive: true, force: true }));

// Writes (or extends) the session file with a cache entry for `dir`'s checkout: its declaration's own
// mtime and size, and `words` as the declared first words. `declare` writes a declaration first.
function primeCache(dir, { words = [], declare = null, sid = CACHE_SID, env = CACHE_ENV } = {}) {
  const { sessionFilePath, readSession, checkoutRoot } = require('../plugin/bin/lib/hooks/test-route');
  const root = checkoutRoot(dir);
  const decl = path.join(root, '.claude-tweaks', 'verify-scope.json');
  if (declare !== null) {
    fs.mkdirSync(path.dirname(decl), { recursive: true });
    fs.writeFileSync(decl, JSON.stringify(declare));
  }
  let mtimeMs = null;
  let size = null;
  try {
    const st = fs.lstatSync(decl);
    mtimeMs = st.mtimeMs;
    size = st.size;
  } catch { /* an absent declaration is cached as no file */ }
  const session = readSession(sid, env) || { v: 1, routing: 'on', declaredWords: {} };
  session.declaredWords = { ...session.declaredWords, [root]: { root, decl, mtimeMs, size, words } };
  fs.writeFileSync(sessionFilePath(sid, env), JSON.stringify(session));
  return root;
}
primeCache(SANDBOX);

// The pre-tool-use payload of a call run in `cwd` under the cache session.
const cached = (command, cwd = SANDBOX) => ({ ...bash(command), cwd, session_id: CACHE_SID });
const gate = (command, cwd, env = CACHE_ENV) => shouldRunFull('pre-tool-use', cached(command, cwd), { env });

function spawnHook(event, payload, { cwd = SANDBOX } = {}) {
  const out = path.join(SANDBOX, `loaded-${process.hrtime.bigint()}.json`);
  const stdout = execFileSync('node', ['--require', PROBE, HOOKS, event], {
    input: typeof payload === 'string' ? payload : JSON.stringify(payload && typeof payload === 'object' ? { session_id: CACHE_SID, ...payload } : payload),
    cwd, encoding: 'utf8',
    env: { ...process.env, ...CACHE_ENV, PIPELINE_RUN_DIR: '', CT_HOOKS_TEST_MODE: '1', CT_PROBE_OUT: out },
  });
  return { stdout, loaded: JSON.parse(fs.readFileSync(out, 'utf8')) };
}
const loadedModule = (loaded, rel) => loaded.some((p) => p.replace(/\\/g, '/').endsWith(rel));

test('e2e: an uninteresting Bash call exits 0 with no output and never loads the heavy modules', () => {
  for (const event of ['pre-tool-use', 'post-tool-use']) {
    const { stdout, loaded } = spawnHook(event, { ...bash('echo hi'), cwd: SANDBOX });
    assert.strictEqual(stdout, '', event);
    assert.ok(!loadedModule(loaded, 'lib/hooks/context.js'), `${event} loaded context.js on the skip path`);
    assert.ok(!loadedModule(loaded, `lib/hooks/${event}.js`), `${event} loaded its event module on the skip path`);
  }
});

test('e2e (probe discriminates): a covered Bash call DOES load the event module', () => {
  const { loaded } = spawnHook('pre-tool-use', { ...bash('git status'), cwd: SANDBOX });
  assert.ok(loadedModule(loaded, 'lib/hooks/pre-tool-use.js'));
  assert.ok(loadedModule(loaded, 'lib/hooks/context.js'));
});

// #3080 AC: `cmd 2>&1` / `cmd > /dev/null` with no other covered word must take
// the skip path — same require.cache probe as the plain-skip test above,
// proving the added hasFileRedirection scan doesn't itself pull in the heavy
// modules for the shapes it's designed to keep cheap.
test('e2e #3080: `2>&1` / `> /dev/null` with no other covered word never load the heavy modules', () => {
  for (const command of ['cmd 2>&1', 'cmd > /dev/null']) {
    const { stdout, loaded } = spawnHook('pre-tool-use', { ...bash(command), cwd: SANDBOX });
    assert.strictEqual(stdout, '', command);
    assert.ok(!loadedModule(loaded, 'lib/hooks/context.js'), `${command} loaded context.js on the skip path`);
    assert.ok(!loadedModule(loaded, 'lib/hooks/pre-tool-use.js'), `${command} loaded pre-tool-use.js on the skip path`);
  }
});

// #3080: the inverse discrimination — a real redirection write DOES reach the
// full handler, so the probe above is proving something, not a tautology.
test('e2e #3080 (probe discriminates): a bare redirection write DOES load the event module', () => {
  const { loaded } = spawnHook('pre-tool-use', { ...bash('echo x > f.js'), cwd: SANDBOX });
  assert.ok(loadedModule(loaded, 'lib/hooks/pre-tool-use.js'));
  assert.ok(loadedModule(loaded, 'lib/hooks/context.js'));
});

test('e2e #2783: an ordinary failed Bash call never loads post-tool-use-failure.js; a harness refusal does', () => {
  const plain = spawnHook('post-tool-use-failure', { ...bash('git status'), error: 'Command failed with exit code 1', cwd: SANDBOX });
  assert.strictEqual(plain.stdout, '');
  assert.ok(!loadedModule(plain.loaded, 'lib/hooks/context.js'), 'context.js loaded on the skip path');
  assert.ok(!loadedModule(plain.loaded, 'lib/hooks/post-tool-use-failure.js'), 'event module loaded on the skip path');
  const refused = spawnHook('post-tool-use-failure', { ...bash('echo hi'), error: REFUSAL, cwd: SANDBOX });
  assert.strictEqual(refused.stdout, '');
  assert.ok(loadedModule(refused.loaded, 'lib/hooks/post-tool-use-failure.js'), 'a refusal must reach the full handler');
});

test('e2e: malformed stdin still reaches the full handler and exits 0', () => {
  const { loaded } = spawnHook('pre-tool-use', 'not json');
  assert.ok(loadedModule(loaded, 'lib/hooks/pre-tool-use.js'));
});

test('e2e: a non-Bash tool is never skipped', () => {
  const { loaded } = spawnHook('post-tool-use', { tool_name: 'Skill', tool_input: { skill: 'x' }, cwd: SANDBOX });
  assert.ok(loadedModule(loaded, 'lib/hooks/post-tool-use.js'));
});

// The handler substitutes same-command literal assignments into the program word
// (git-command.js substituteVars), so `G=git; $G commit` resolves to a commit
// target. The prefilter must see the assigned value, or the deny is dropped.
test('e2e: $VAR program indirection reaches the worktree-always deny, same as the literal spelling', () => {
  const project = gitRepo();
  fs.mkdirSync(path.join(project, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude-tweaks', 'policy.yml'), 'worktree-always: true\n');
  for (const command of ['git commit -m x', 'G=git; $G commit -m x']) {
    const { stdout } = spawnHook('pre-tool-use', { ...bash(command), cwd: project }, { cwd: project });
    assert.match(stdout, /"permissionDecision":"deny"/, command);
  }
});

// substituteVars also rewrites a token that merely CONTAINS a reference
// (prefix + value + suffix), so `${G}t` is the program `git` to the handler even
// though no single word of the command spells it.
test('e2e: a CONCATENATED program name reaches the worktree-always deny too', () => {
  const project = gitRepo();
  fs.mkdirSync(path.join(project, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude-tweaks', 'policy.yml'), 'worktree-always: true\n');
  const command = 'G=gi; ${G}t commit -m x';
  const { stdout } = spawnHook('pre-tool-use', { ...bash(command), cwd: project }, { cwd: project });
  assert.match(stdout, /"permissionDecision":"deny"/, command);
});

// checkGitStashWarn (#1967) had no `Bash(git stash *)` predicate, so a plain
// `git stash` never spawned the hook and the warning was unreachable for its
// most common spelling (the #70 matcher/parser asymmetry). The prefilter's
// `git` word makes it reachable.
test('e2e: a plain `git stash` from a linked worktree now reaches checkGitStashWarn', () => {
  const main = gitRepo();
  const wt = linkedWorktreeOf(main);
  const { stdout } = spawnHook('pre-tool-use', { ...bash('git stash'), cwd: wt }, { cwd: wt });
  assert.match(stdout, /git stash is repository-wide/);
});

// ── #4028: the guard normalizer on the skip path ─────────────────────────────
// A skip-path Bash call whose shape the harness worktree guard over-refuses gets
// a semantics-preserving rewrite as `updatedInput`, and never a
// permissionDecision, since the guard must re-check the rewritten command.
test('earlyGate returns json with updatedInput for a rewritable skip-path Bash call and no json otherwise', () => {
  const wt = linkedWorktreeOf(gitRepo());
  primeCache(wt);
  const gated = (text) => earlyGate('pre-tool-use', () => text, { env: CACHE_ENV });
  const tool_input = { command: 'ls /a/Code\\ Workspaces/b', description: 'probe' };
  const raw = JSON.stringify({ tool_name: 'Bash', tool_input, cwd: wt, session_id: CACHE_SID });
  assert.deepStrictEqual(gated(raw), {
    raw, skip: true,
    json: { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command: 'ls "/a/Code Workspaces/b"', description: 'probe' } } },
  });
  const plain = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'echo hi' }, cwd: wt, session_id: CACHE_SID });
  assert.deepStrictEqual(gated(plain), { raw: plain, skip: true }, 'nothing to rewrite');
  const outside = JSON.stringify({ tool_name: 'Bash', tool_input, cwd: SANDBOX, session_id: CACHE_SID });
  assert.deepStrictEqual(gated(outside), { raw: outside, skip: true }, 'not a linked worktree');
  const noCwd = JSON.stringify({ tool_name: 'Bash', tool_input, session_id: CACHE_SID });
  assert.deepStrictEqual(gated(noCwd), { raw: noCwd, skip: false }, 'no cwd in the payload is a cache miss');
  assert.deepStrictEqual(earlyGate('post-tool-use', () => raw), { raw, skip: true }, 'post-tool-use never rewrites');
  const full = JSON.stringify({ tool_name: 'Bash', tool_input: { command: `git status; node -e '1' "$HOME"` }, cwd: wt, session_id: CACHE_SID });
  assert.deepStrictEqual(gated(full), { raw: full, skip: false }, 'the full handler owns a non-skip call');
});

test('earlyGate keeps skip true and returns no json when rewriteForGuard throws', () => {
  const raw = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls /a/Code\\ Workspaces/b' }, cwd: SANDBOX, session_id: CACHE_SID });
  const boom = () => { throw new Error('boom'); };
  assert.deepStrictEqual(earlyGate('pre-tool-use', () => raw, { env: CACHE_ENV, rewriteForGuard: boom }), { raw, skip: true });
  // The seam is the one earlyGate really calls.
  const stub = earlyGate('pre-tool-use', () => raw, { env: CACHE_ENV, rewriteForGuard: () => ({ command: 'X', applied: ['t'] }) });
  assert.strictEqual(stub.json.hookSpecificOutput.updatedInput.command, 'X');
});

test('e2e #4028: a rewritable skip-path call prints updatedInput and still never loads the heavy modules', () => {
  const wt = linkedWorktreeOf(gitRepo());
  primeCache(wt);
  const { stdout, loaded } = spawnHook('pre-tool-use', { ...bash('ls /a/Code\\ Workspaces/b'), cwd: wt }, { cwd: wt });
  assert.deepStrictEqual(JSON.parse(stdout), { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command: 'ls "/a/Code Workspaces/b"' } } });
  assert.ok(!loadedModule(loaded, 'lib/hooks/context.js'), 'context.js loaded on the skip path');
  assert.ok(!loadedModule(loaded, 'lib/hooks/pre-tool-use.js'), 'pre-tool-use.js loaded on the skip path');
});

// Review Focus 5: a throw inside the normalizer, in the real process, on both the
// fast path and the full handler, still exits 0 with no stdout.
test('e2e #4028: a throwing normalizer exits 0 with no stdout on the skip path and the full path', () => {
  const thrower = path.join(SANDBOX, 'throw-rewrite.js');
  const target = path.join(__dirname, '..', 'plugin', 'bin', 'lib', 'hooks', 'guard-rewrite.js');
  fs.writeFileSync(thrower, `require(${JSON.stringify(target)}).rewriteForGuard = () => { throw new Error('boom'); };\n`);
  const wt = linkedWorktreeOf(gitRepo());
  for (const command of [`node -e '1' "$HOME"`, 'P=/x/y; node $P/z.js']) {
    const stdout = execFileSync('node', ['--require', thrower, HOOKS, 'pre-tool-use'], {
      input: JSON.stringify({ ...bash(command), cwd: wt }), cwd: wt, encoding: 'utf8',
      env: { ...process.env, PIPELINE_RUN_DIR: '', CT_HOOKS_TEST_MODE: '1' },
    });
    assert.strictEqual(stdout, '', command);
  }
});

test('#4281: a drive-relative redirect is a hit whatever the placeholder cwd, so the prefilter stays a superset under path.win32', () => {
  // bash 3.2 and 5: `echo x > D:x; echo y >> d:notes.md` write the files D:x and d:notes.md. Under path.win32,
  // fileWriteTargets resolves each against a cwd on that drive (D:\repo\x, d:\repo\notes.md) and
  // against no other, so the prefilter's '.' placeholder must not hide them. A quoted absolute
  // native path (the spec's central shape: bash writes D:\main\a.js) is a hit too.
  const win = { pathImpl: path.win32 };
  for (const command of ['echo x > D:x', 'echo x >> d:notes.md', 'echo x > D:\\repo\\x', "echo x > 'D:\\main\\a.js'", 'echo x > "D:\\main\\a.js"']) {
    assert.strictEqual(hasFileRedirection(command, win), true, command);
  }
  assert.strictEqual(hasFileRedirection('echo x > /dev/null', win), false);
  // bash 3.2 writes a, bash 5 writes a\: one Windows file, so the walk's own pathImpl settles the
  // stray backslash and it counts; under POSIX the two files differ and it is unprovable.
  assert.strictEqual(hasFileRedirection('echo x > a\\', win), true);
  assert.strictEqual(hasFileRedirection('echo x > a\\', { pathImpl: path.posix }), false);
});

test('#4281: a NUL in the command is dropped, so a parser target behind one takes the full-handler path', () => {
  // bash 3.2 and 5, fed through stdin: `echo x > b<NUL>junk` writes bjunk, and `gi<NUL>t commit -m x` runs git commit.
  for (const command of ['echo x > /main/b\0junk', 'gi\0t commit -m x']) {
    assert.ok(targeted('pre-tool-use', command), JSON.stringify(command));
    assert.strictEqual(shouldRunFull('pre-tool-use', { ...bash(command), cwd: CORPUS_CWD }, { env: CACHE_ENV }), true, JSON.stringify(command));
  }
  assert.strictEqual(shouldRunFull('post-tool-use', bash('gi\0t commit -m x')), true);
});

test('#4281: a backslash-newline inside a program word is joined, so the word reaches the full handler', () => {
  // bash 3.2 and 5 join a backslash-newline: `t\`+newline+`ee f1` and `"t\`+newline+`ee" f1` write f1, and
  // `g\`+newline+`it --version` runs git. After an escaped backslash the newline separates:
  // `echo a\\`+newline+`tee f1` writes f1 too, and `x\\`+newline+`G=gi; ${G}t --version` runs git, an
  // assignment only the unjoined reading sees. bash 3.2 and 5 also run `git push` for
  // `echo a\\`+newline+`G=gi; $\`+newline+`{G}t push`, `echo a\\`+newline+`X=it; g$\`+newline+`X push` and
  // `echo a\\`+newline+`G\`+newline+`=gi; ${G}t push`: only a backslash-newline after an even run of
  // backslashes is joined.
  for (const command of ['g\\\nit commit -m x', 't\\\nee f1', '"g\\\nit" commit -m x', 'echo a\\\\\ntee f1', 'x\\\\\nG=gi; ${G}t push',
    'echo a\\\\\nG=gi; $\\\n{G}t push', 'echo a\\\\\nX=it; g$\\\nX push', 'echo a\\\\\nG\\\n=gi; ${G}t push']) {
    assert.ok(targeted('pre-tool-use', command), JSON.stringify(command));
    assert.strictEqual(shouldRunFull('pre-tool-use', { ...bash(command), cwd: CORPUS_CWD }, { env: CACHE_ENV }), true, JSON.stringify(command));
  }
  assert.strictEqual(shouldRunFull('post-tool-use', bash('g\\\nit commit -m x')), true);
});

test('#4281: a redirect on a cd line takes the full-handler path', () => {
  // bash 3.2 and 5: `\cd sub > f1` and `cd sub > f1` write f1 in the starting cwd.
  for (const command of ['\\cd sub > f1', 'cd sub > f1']) {
    assert.strictEqual(shouldRunFull('pre-tool-use', { ...bash(command), cwd: CORPUS_CWD }, { env: CACHE_ENV }), true, command);
  }
});

// ── #6630: the prefilter's test-call reading ─────────────────────────────────
// Every command the decide tests (tests/bin-lib/hooks/test-route*.test.js) run that holds no fixture path,
// captured from those suites; `decide` is run over each below, and every one it acts on or logs must
// take the full path.
const TEST_ROUTE_CORPUS = [
  'npm test tests/a.test.js',
  'cd sub && npm test x; echo done',
  'for f in a b; do npm test $f; done',
  '(npm test a)',
  'CI=1 npm test -- a',
  'if npm test; then echo ok; fi',
  'git commit -qm "a b" <<EOF\nnpm test\nEOF\nnpm test b',
  'npm test $(ls tests); echo $(npm --version)',
  'X=npm; $X test',
  '"npm" test',
  'bash <<EOF\nnpm test\nEOF',
  'echo `date`; npm test',
  'X=npm; $X test a; (( 1 | npm ))',
  'CT_TEST_RUN_DIRECT=1 npm test',
  'cd sub && CT_TEST_RUN_DIRECT=1 npm test a',
  'npm test a; CT_TEST_RUN_DIRECT=1 npm test b',
  'npm test',
  'npx vitest run',
  'vitest run a.test.js',
  'jest',
  'pytest -q',
  'node --test a.test.js',
  'cargo test',
  'go test ./...',
  'npm exec vitest',
  'npm run test:unit',
  'pnpm --filter web exec vitest run',
  'pnpm test',
  'yarn test:e2e',
  'bunx jest --watch',
  'npm run build',
  'node a.js',
  'go build',
  'yarn install',
  'npm install vitest',
  'npx vitest --version',
  'npm test "unterminated',
  'npm test \\',
  'cat <<EOF\nnpm test',
  'git commit -m "unterminated',
  'ls -la',
  'cd "$D" && npm test',
  'cd $(pwd) && npm test',
  'cd - && npm test',
  'cd && npm test',
  'cd ~/x && npm test',
  'cd su* && npm test',
  'pushd sub && npm test',
  'cd nope && npm test',
  'cd [w] && npm test',
  'cd sub && npm test',
  'cd .. && npm test',
  'cd "[w]" && npm test',
  'cd ../repo[x]/sub && npm test',
  'cd w/f; npm test',
  '{ cd a1; }; { cd a2; }; { cd a3; }; { cd a4; }; { cd a5; }; npm test',
  'time npm test',
  'env CI=1 npm test',
  'nice npm test',
  '! npm test',
  '/usr/bin/env npm test',
  'timeout 60 npm test',
  'bash -c "npm test"',
  'xargs npm test',
  'sh -c "npm test"',
  'nice -n 5 npm test',
  'env FOO=1 npm test',
  "timeout -k 5 600 npm test 'tests/a b.test.js' x",
  'timeout 600 env FOO=1 nice npm test',
  'timeout 600 bash -c "npm test"',
  "ls | xargs -n1 sh -c 'npm test'",
  'bash -o pipefail -c "cd sub && npm test x"',
  'env FOO=1 timeout 60 npm test',
  "bash -c 'npm test'",
  "bash -c 'bash -c '\\''npm test'\\'''",
  "bash -c 'bash -c '\\''bash -c '\\''\\'\\'''\\''npm test'\\''\\'\\'''\\'''\\'''",
  "bash -c 'bash -c '\\''bash -c '\\''\\'\\'''\\''bash -c '\\''\\'\\'''\\''\\'\\''\\'\\'''\\'''\\''\\'\\'''\\''npm test'\\''\\'\\'''\\''\\'\\''\\'\\'''\\'''\\''\\'\\'''\\'''\\''\\'\\'''\\'''\\'''",
  'sudo npm test',
  'nohup npm test',
  'exec npm test',
  'command npm test',
  'sudo timeout 60 npm test',
  'ls | parallel npm test',
  'find . -exec npm test {} \\;',
  'eval "npm test"',
  'timeout --bogus 60 npm test',
  'bash script.sh -c "npm test"',
  'cd "$D" && timeout 60 npm test',
  'pushd sub && bash -c "npm test"',
  `bash -c 'cd "$D" && npm test'`,
  "timeout 60 sh -c 'pushd x; npm test'",
  "bash -c 'cd [s]ub && npm test'",
  "bash -c 'cd sub && npm test'",
  'bash scripts/s.sh',
  './scripts/s.sh',
  'cd scripts && bash s.sh',
  'bash out.sh',
  'git commit -m "fix npm test"',
  'grep -rn "npm test" docs/',
  'echo npm test',
  'ct-test-run -- npm test tests/a.test.js',
  'cd sub && ct-test-run -- npm test x; echo done',
  'for f in a b; do ct-test-run -- npm test $f; done',
  '(ct-test-run -- npm test a)',
  'CI=1 ct-test-run -- npm test -- a',
  'if ct-test-run -- npm test; then echo ok; fi',
  'git commit -qm "a b" <<EOF\nnpm test\nEOF\nct-test-run -- npm test b',
  'ct-test-run -- npm test $(ls tests); echo $(npm --version)',
  'ct-whole-suite -- npm test',
  'ls',
  'node --test "$TEST_FILE"',
  'for i in 1 2 3; do node --test tests/a.test.js; done',
  'for i in 1 2 3; do sh -c "node --test tests/a.test.js"; done',
  "seq 3 | xargs -n1 sh -c 'node --test tests/a.test.js'",
  'node --test tests/a.test.js tests/b.test.js',
  'node --test --test-reporter=tap tests/bin-lib/verify/*.test.js',
  'node --test',
  'node --test tests/',
  'node --test tests',
  'node --test $(git diff --name-only main)',
  'FOO=1 /opt/homebrew/bin/node --test tests/a.test.js tests/b.test.js | tail -5',
  'npx -y node@20 --test tests/a.test.js tests/b.test.js',
  'for f in tests/a.test.js tests/b.test.js; do node --test "$f"; done',
  'for f in tests/*.test.js; do node "$f"; done',
  'while read f; do node --test "$f"; done < list.txt',
  'ls tests/*.test.js | xargs -n1 node --test',
  'find tests -name "*.test.js" -exec node --test {} \\;',
  'sh -c "node --test tests/a.test.js tests/b.test.js"',
  'timeout 600 node --test tests/a.test.js tests/b.test.js',
  'time node --test tests/a.test.js tests/b.test.js',
  'env FOO=1 node --test tests/a.test.js tests/b.test.js',
  'nice -n 10 node --test tests/a.test.js tests/b.test.js',
  'command node --test tests/a.test.js tests/b.test.js',
  'exec node --test tests/a.test.js tests/b.test.js',
  '! node --test tests/a.test.js tests/b.test.js',
  'while node --test tests/a.test.js; do sleep 1; done',
  'until node --test tests/a.test.js; do sleep 1; done',
  'if node --test tests/a.test.js tests/b.test.js; then echo ok; fi',
  'if false; then :; elif node --test tests/a.test.js tests/b.test.js; then :; fi',
  'bash -o pipefail -c "node --test tests/a.test.js tests/b.test.js"',
  '(node --test tests/a.test.js tests/b.test.js)',
  '{ node --test tests/a.test.js tests/b.test.js; }',
  'bash -euo pipefail -c "node --test tests/a.test.js tests/b.test.js"',
  'for f in tests/a.test.js tests/b.test.js; do sh -c "node --test $f"; done',
  'for f in $(ls tests); do sh -c "node --test $f"; done',
  'while read f; do sh -c "node --test $f"; done < list.txt',
  'for f in a b; do node --test tests/a.test.js --test-name-pattern "$f"; done',
  'while read f; do node --test tests/a.test.js --test-name-pattern "$f"; done < list.txt',
  'node --env-file .env --test tests/a.test.js tests/b.test.js',
  'node --test --trace-warnings tests/a.test.js tests/b.test.js',
  'for i in 1 2; do node --test -e "x" tests/a.test.js; done',
  'node --test -- tests/a.test.js tests/b.test.js',
  'npx -p node@20 node --test tests/a.test.js tests/b.test.js',
  'npx --package node@20 node --test tests/a.test.js tests/b.test.js',
  'sudo node --test tests/a.test.js tests/b.test.js',
  'eval "node --test tests/a.test.js tests/b.test.js"',
  'eval node --test tests/a.test.js tests/b.test.js',
  'F="tests/a.test.js tests/b.test.js"; node --test $F',
  'ls tests | xargs -n 1 node --test',
  'ls tests | parallel -j 2 node --test {}',
  'cd scripts && node --test',
  'bash -lc "node --test tests/a.test.js tests/b.test.js"',
  'node --test tests/a.test.js > out.txt 2>&1',
  'node --test tests/a.test.js >out.txt',
  'node --test tests/a.test.js',
  'node tests/a.test.js',
  'node --test --test-name-pattern foo tests/a.test.js',
  'node --test --test-reporter tap tests/a.test.js',
  'F=tests/a.test.js; node --test "$F"',
  'node tools/run-tests.js tests/a.test.js tests/b.test.js',
  'node scripts/x.js --test',
  'cd evals && node --test tests/',
  'node --test evals/tests/a.test.js evals/tests/b.test.js',
  'git commit -m "run node --test a.test.js b.test.js"',
  'echo "node --test a.test.js b.test.js"',
  'git grep -n "node --test" -- docs',
  'for f in a b; do :; done && node --test tests/a.test.js',
  'for f in scripts/a.js scripts/b.js; do node "$f"; done',
  'while read f; do node "$f"; done < list.txt',
  'timeout 600 node --test tests/a.test.js',
  'time node tools/run-tests.js tests/a.test.js tests/b.test.js',
  'env NODE_OPTIONS=--trace-warnings node scripts/x.js --test',
  'if node --test tests/a.test.js; then echo ok; fi',
  'timeout 600 git log --grep "node --test a b"',
  'git ls-files tests | xargs grep -n node tests/a.test.js',
  'find tests -exec grep -n node tests/a.test.js tests/b.test.js \\;',
  'node --test --env-file .env tests/a.test.js',
  'node --test --conditions dev tests/a.test.js',
  'for i in 1 2; do node -e "x" tests/a.test.js; done',
  'for i in 1 2; do node -p "x" tests/a.test.js; done',
  'F="tests/a.test.js tests/b.test.js"; node --test "$F"',
  'pushd evals && node --test tests/',
  'pushd tests && node --test a.test.js b.test.js',
  'popd; node --test tests/a.test.js tests/b.test.js',
  'env -i -u HOME --unset=PATH FOO=1 -- node --test tests/a.test.js tests/b.test.js',
  '/usr/bin/env node --test tests/a.test.js tests/b.test.js',
  'time -p node --test tests/a.test.js tests/b.test.js',
  'nice -5 node --test tests/a.test.js tests/b.test.js',
  'nice --adjustment=3 node --test tests/a.test.js tests/b.test.js',
  'nohup node --test tests/a.test.js tests/b.test.js',
  'command -p node --test tests/a.test.js tests/b.test.js',
  'exec -a name -c -l node --test tests/a.test.js tests/b.test.js',
  'timeout -k 5 -s KILL --preserve-status 600 node --test tests/a.test.js tests/b.test.js',
  'gtimeout --signal=TERM 10m node --test tests/a.test.js tests/b.test.js',
  'timeout 600 env FOO=1 nice node --test tests/a.test.js tests/b.test.js',
  'sudo -u root -E -n -H node --test tests/a.test.js tests/b.test.js',
  'sudo -- node --test tests/a.test.js tests/b.test.js',
  'timeout 600 bash -c "node --test tests/a.test.js tests/b.test.js"',
  'bash +o posix -e -c "node --test tests/a.test.js tests/b.test.js"',
  'cd evals && node --test',
  'node --test evals/x.test.js tests/a.test.js tests/b.test.js',
  'node --test evals/x.test.js evals/y.test.js',
  '"C:/nodejs/node.exe" --test tests/a.test.js',
  'cd tests && node --test a.test.js b.test.js',
  'cd C:/repo/tests && node --test a.test.js b.test.js',
  'node --test D:/other/tests/a.test.js D:/other/tests/b.test.js',
  'cd D:/other/tests && cd .. && node --test tests/a.test.js tests/b.test.js',
  'node --test evals/a.test.js evals/b.test.js',
];

// Commands the decide tests run against fixture paths, in their path-free spelling, plus the declared
// `make test` front and the script shapes.
const TEST_ROUTE_EXTRA = [
  'make test', 'make test -j4', 'timeout 60 make test', 'env FOO=1 make test', 'nice make test', 'time make test', 'xargs make test',
  "bash -c 'make test'", 'sh -c "cd sub && make test"', './scratch.sh', '/tmp/x.sh', 'source /tmp/x.sh', '. /tmp/x.sh', 'bash /tmp/x.sh',
  'node /tmp/x.js', 'python3 /tmp/x.py', 'cd sub && bash ../x.sh', 'FOO=1 ./scratch.sh', 'ls | /tmp/x.sh', '! /tmp/x.sh', 'time /tmp/x.sh',
  'timeout 5 npm test', 'env CI=1 npm test', 'nice npm test', 'xargs npm test', "sh -c 'npm test'", 'bash -c "npm test"',
  'X=$(make test)', 'echo `make test`', 'echo "$(make test)"',
  // #6630 review: shapes decide logs unrouted (prefixed, glued-redirect, path-qualified), and heredoc bodies it
  // no longer refuses.
  'sudo make test', 'nohup make test', 'eval "make test"', 'coproc make test', 'timeout 60 sudo make test', 'make test>/dev/null',
  'make test>out.log 2>&1', '/usr/bin/make test', 'psql <<EOF\ntimeout 60 make test\nEOF', "ssh host bash <<'EOF'\ntimeout 60 make test\nEOF",
  // One command per trigger word that no other line above has as its only trigger word (the sole-trigger
  // test below asserts every trigger word has such a line).
  'mocha tests/a.test.js', 'CT_TEST_RUN_DIRECT=1 make test', 'zsh -c "make test"', "dash -c 'make test'",
  'python /tmp/x.py', 'ct-test-run -- make test', 'bunx run test',
];

// A checkout declaring `npm test` and `make test`, and its cache entry as routeBash would store it.
function corpusFixture() {
  const root = fs.mkdtempSync(path.join(SANDBOX, 'corpus-'));
  fs.mkdirSync(path.join(root, '.git'));
  const declare = {
    checks: { tests: { unit: 'npm test' } },
    rules: [{ match: '**', suites: ['unit'], static: true }],
    testRuns: { commands: [{ run: 'npm test' }, { run: 'make test' }], files: ['tests/**/*.test.js'], ignore: [] },
  };
  const sid = `corpus-${path.basename(root)}`;
  primeCache(root, { words: ['npm', 'make'], declare, sid });
  return { root: fs.realpathSync.native(root), sid };
}

test('AC11.1: every command decide acts on or logs takes the full path', () => {
  const { decide } = require('../plugin/bin/lib/hooks/test-route');
  const fx = corpusFixture();
  let acted = 0;
  for (const command of [...TEST_ROUTE_CORPUS, ...TEST_ROUTE_EXTRA]) {
    const payload = { ...bash(command), cwd: fx.root, session_id: fx.sid, permission_mode: 'default' };
    const out = decide(payload, { env: CACHE_ENV, homeDir: () => SANDBOX, session: null });
    if (out.action === 'leave' && !out.reason) continue;
    acted += 1;
    assert.strictEqual(shouldRunFull('pre-tool-use', payload, { env: CACHE_ENV }), true, `${command} (${out.action} ${out.reason || ''})`);
  }
  assert.ok(acted > 40, `the corpus exercised ${acted} acted-on commands`);
});

test('AC11.1: a call that starts no test takes the skip path', () => {
  const fx = corpusFixture();
  for (const command of ['ls -la', 'echo hi', 'cat README.md | head -3', 'grep -rn foo src']) {
    assert.strictEqual(shouldRunFull('pre-tool-use', { ...bash(command), cwd: fx.root, session_id: fx.sid }, { env: CACHE_ENV }), false, command);
  }
});

test('the cache is read and each miss sends the call full', () => {
  const { sessionFilePath } = require('../plugin/bin/lib/hooks/test-route');
  const run = (command, fx, extra = {}) => shouldRunFull('pre-tool-use', { ...bash(command), cwd: fx.root, session_id: fx.sid, ...extra }, { env: CACHE_ENV });
  const fx = corpusFixture();
  // A hit: the declared word sends the call full, another word does not.
  assert.strictEqual(run('make test', fx), true);
  assert.strictEqual(run('make build', corpusFixtureWithWords([])), false);
  // A miss on each reading: no session id, no file, bad JSON, no declaredWords, a cwd outside every key.
  assert.strictEqual(shouldRunFull('pre-tool-use', { ...bash('make build'), cwd: fx.root }, { env: CACHE_ENV }), true, 'no session_id');
  assert.strictEqual(run('make build', { root: fx.root, sid: 'no-such-session' }), true, 'no file');
  const noWords = corpusFixtureWithWords([]);
  assert.strictEqual(run('make build', noWords), false, 'control: a hit with no declared words skips');
  const file = sessionFilePath(noWords.sid, CACHE_ENV);
  fs.writeFileSync(file, 'not json');
  assert.strictEqual(run('make build', noWords), true, 'bad JSON');
  fs.writeFileSync(file, JSON.stringify({ routing: 'on' }));
  assert.strictEqual(run('make build', noWords), true, 'no declaredWords');
  const elsewhere = fs.mkdtempSync(path.join(SANDBOX, 'elsewhere-'));
  fs.mkdirSync(path.join(elsewhere, '.git'));
  const hit = corpusFixtureWithWords([]);
  assert.strictEqual(run('make build', { root: elsewhere, sid: hit.sid }), true, 'cwd outside every key');
  // A linked worktree nested under a cached main checkout: only the main root is a key, so it misses.
  const nested = path.join(hit.root, '.claude', 'worktrees', 'w');
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(path.join(nested, '.git'), 'gitdir: /nowhere\n');
  assert.strictEqual(run('make build', { root: nested, sid: hit.sid }), true, 'nested linked worktree');
  assert.strictEqual(run('make build', hit), false, 'control: the main checkout itself hits');
  // The declaration changed or appeared after the entry was written.
  const changed = corpusFixtureWithWords([]);
  const decl = path.join(changed.root, '.claude-tweaks', 'verify-scope.json');
  fs.writeFileSync(decl, `${JSON.stringify({ changed: true })}\n`);
  fs.utimesSync(decl, new Date(1e12), new Date(1e12));
  assert.strictEqual(run('make build', changed), true, 'declaration mtime or size changed');
  const absent = corpusFixtureWithWords([], { declare: false });
  assert.strictEqual(run('make build', absent), false, 'control: an absent declaration cached as absent hits');
  fs.mkdirSync(path.join(absent.root, '.claude-tweaks'), { recursive: true });
  fs.writeFileSync(path.join(absent.root, '.claude-tweaks', 'verify-scope.json'), '{}');
  assert.strictEqual(run('make build', absent), true, 'declaration created after an absent entry');
  // An entry for the cwd's checkout whose shape is wrong is a miss: not a plain object, or a decl that is no string.
  const { checkoutRoot } = require('../plugin/bin/lib/hooks/test-route');
  for (const [label, bad] of [['entry not a plain object', 'x'], ['entry an array', []], ['decl not a string', { decl: 5, mtimeMs: null, size: null, words: [] }]]) {
    const odd = corpusFixtureWithWords([]);
    assert.strictEqual(run('ls -la', odd), false, `control: the well-formed entry hits (${label})`);
    const key = checkoutRoot(odd.root);
    fs.writeFileSync(sessionFilePath(odd.sid, CACHE_ENV), JSON.stringify({ declaredWords: { [key]: bad } }));
    assert.strictEqual(run('ls -la', odd), true, label);
  }
  // A cd may reach an uncached checkout.
  assert.strictEqual(run('cd sub && make build', hit), true, 'cd');
  assert.strictEqual(run('pushd sub', hit), true, 'pushd');
});

test('#6630: a cwd outside any git checkout is a cache hit with no declared words, and decide agrees', () => {
  const { decide, checkoutRoot } = require('../plugin/bin/lib/hooks/test-route');
  const nogit = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-prefilter-nogit-')));
  after(() => fs.rmSync(nogit, { recursive: true, force: true }));
  assert.strictEqual(checkoutRoot(nogit), null, 'precondition: the folder sits in no git checkout');
  // No session id and no session file: the hit needs neither.
  const run = (command) => shouldRunFull('pre-tool-use', { ...bash(command), cwd: nogit }, { env: CACHE_ENV });
  for (const command of ['ls -la', 'make build', 'make test', 'echo hi | head -1']) assert.strictEqual(run(command), false, command);
  for (const command of ['npm test', 'cd /tmp && make test', 'pushd /tmp', './x.sh', 'bash -c "make test"']) assert.strictEqual(run(command), true, command);
  // Every corpus command decide acts on or logs at that cwd still takes the full path.
  for (const command of [...TEST_ROUTE_CORPUS, ...TEST_ROUTE_EXTRA]) {
    const payload = { ...bash(command), cwd: nogit, permission_mode: 'default' };
    const out = decide(payload, { env: CACHE_ENV, homeDir: () => SANDBOX, session: null });
    if (out.action === 'leave' && !out.reason) continue;
    assert.strictEqual(shouldRunFull('pre-tool-use', payload, { env: CACHE_ENV }), true, `${command} (${out.action} ${out.reason || ''})`);
  }
});

// A fresh checkout whose cache entry holds `words`; `declare: false` leaves it with no declaration file.
function corpusFixtureWithWords(words, { declare = true } = {}) {
  const root = fs.mkdtempSync(path.join(SANDBOX, 'words-'));
  fs.mkdirSync(path.join(root, '.git'));
  const sid = `words-${path.basename(root)}`;
  primeCache(root, { words, declare: declare ? { checks: {}, rules: [] } : null, sid });
  return { root: fs.realpathSync.native(root), sid };
}

test('a program word holding a slash, and the wrapper programs, reach the handler on a hit', () => {
  const fx = corpusFixtureWithWords([]);
  const run = (command) => shouldRunFull('pre-tool-use', { ...bash(command), cwd: fx.root, session_id: fx.sid }, { env: CACHE_ENV });
  for (const command of ['./scratch.sh', '/tmp/x.sh', 'FOO=1 ./x', 'a | ./x', 'if true; then ./x; fi', '! ./x', 'time ./x', '{ ./x; }', 'a; ./x', 'a\n./x', 'a `./x`']) {
    assert.strictEqual(run(command), true, command);
  }
  // A path as an argument is no program word.
  for (const command of ['ls /tmp', 'cat ./x', 'echo a/b']) assert.strictEqual(run(command), false, command);
});
test('every trigger word is the sole trigger of some corpus command', () => {
  const { TRIGGER_WORDS } = require('../plugin/bin/lib/hooks/test-route');
  const corpus = [...TEST_ROUTE_CORPUS, ...TEST_ROUTE_EXTRA];
  const sole = new Set();
  for (const command of corpus) {
    const present = commandWords(command);
    const triggers = TRIGGER_WORDS.filter((w) => present.has(w));
    if (triggers.length === 1) sole.add(triggers[0]);
  }
  assert.deepStrictEqual(TRIGGER_WORDS.filter((w) => !sole.has(w)), [], 'trigger words no corpus command has as its only trigger');
  assert.strictEqual(gate('echo hi'), false);
});


// #6630 review: the prefilter requires test-route-gate.js, never the decision module, so a call that starts
// no test loads neither test-route.js nor pre-tool-use.js; the gate gets its words from the prefilter and
// never requires it back; a failure whose error names ct-test-run without the not-found text loads no handler.
test('#6630: a pre-tool-use call that starts no test loads the gate, never test-route.js', () => {
  const { stdout, loaded } = spawnHook('pre-tool-use', { ...bash('echo hi'), cwd: SANDBOX });
  assert.strictEqual(stdout, '');
  assert.ok(loadedModule(loaded, 'lib/hooks/test-route-gate.js'), 'control: the call reached the gate');
  assert.ok(!loadedModule(loaded, 'lib/hooks/test-route.js'), 'the skip path loaded the decision module');
  assert.ok(!loadedModule(loaded, 'lib/hooks/pre-tool-use.js'));
});

test('#6630: a failure naming ct-test-run without the not-found text skips without loading post-tool-use-failure.js', () => {
  const payload = { tool_name: 'Bash', tool_input: { command: 'x' }, error: 'Exit code 1\nct-test-run: 3 tests failed', cwd: SANDBOX };
  const { stdout, loaded } = spawnHook('post-tool-use-failure', payload);
  assert.strictEqual(stdout, '');
  assert.ok(!loadedModule(loaded, 'lib/hooks/post-tool-use-failure.js'), 'the matcher pulled in the handler module');
  assert.ok(loadedModule(loaded, 'lib/hooks/test-route-session.js'), 'control: the matcher was consulted');
});

test('#6630: the gate never requires bash-prefilter.js; a call without the prefilter\'s words or word reader reads as may-start', () => {
  const gatePath = path.join(__dirname, '..', 'plugin', 'bin', 'lib', 'hooks', 'test-route-gate.js');
  assert.doesNotMatch(readText(gatePath), /require\(\s*['"]\.\/bash-prefilter/);
  const { mayStartTest } = require('../plugin/bin/lib/hooks/test-route-gate');
  const input = cached('ls -la');
  const words = [commandWords('ls -la')];
  assert.strictEqual(mayStartTest(input, { env: CACHE_ENV, words, commandWords }), false, 'control: a cache hit with no declared word');
  assert.strictEqual(mayStartTest(input, { env: CACHE_ENV, commandWords }), true, 'no words');
  assert.strictEqual(mayStartTest(input, { env: CACHE_ENV, words }), true, 'no commandWords');
});

test('#6630: shouldRunFull has no process.env fallback: a call with no env goes full where an injected env skips', () => {
  const nogit = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-prefilter-noenv-')));
  after(() => fs.rmSync(nogit, { recursive: true, force: true }));
  const payload = { ...bash('ls -la'), cwd: nogit };
  assert.strictEqual(shouldRunFull('pre-tool-use', payload, { env: CACHE_ENV }), false, 'control: a cwd in no checkout is a hit with no declared words');
  assert.strictEqual(shouldRunFull('pre-tool-use', payload), true);
  assert.strictEqual(shouldRunFull('pre-tool-use', payload, {}), true);
});

// #6858: the differential corpus above calls shouldRunFull with no env, so mayStartTest makes every line full and
// cannot see a missing word. With an injected env and a cwd in no checkout, `ct-lane mode holding` goes full only
// through the `lane` family of GUARDED_PROGRAM_WORDS.
test('#6858: with an injected env, ct-lane mode holding takes the full-handler path through the lane family alone', () => {
  const nogit = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ct-prefilter-lane-')));
  after(() => fs.rmSync(nogit, { recursive: true, force: true }));
  const run = (command) => shouldRunFull('pre-tool-use', { ...bash(command), cwd: nogit }, { env: CACHE_ENV });
  assert.strictEqual(run('ls -la'), false, 'control: a cwd in no checkout skips an unrelated command');
  assert.strictEqual(run('ct-lane mode holding'), true);
});
