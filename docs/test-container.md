# Test container

## Task 0 results

Date: 2026-12-05. Four live environment checks for #6645. Probe workflow `probe-6645.yml` ran on `ubuntu-24.04-arm` from the scratch branch `probe/6645-arm-runner` (deleted afterwards; branch lookup returns 404). The first run (https://github.com/thn-inc/claude-tweaks/actions/runs/47562203059) failed at the worktree step: `git worktree add .claude/worktrees/probe` could not create branch `probe` because `probe/6645-arm-runner` exists (a ref-name clash). The probe was changed to `git worktree add --detach`, and the second run (https://github.com/thn-inc/claude-tweaks/actions/runs/47562388473) passed; its output is below. The `a` and `d` values were identical in both runs.

### (a) Runner architecture and tool versions

Commands (run on the runner): `uname -m`, `docker version --format '{{.Server.Arch}}'`, `node --version`, `git --version`, `gh --version`.

```
+ uname -m
aarch64
+ docker version --format '{{.Server.Arch}}'
arm64
+ node --version
v22.23.5
+ git --version
git version 2.56.1
+ gh --version
gh version 2.106.0 (2026-11-25)
https://github.com/cli/cli/releases/tag/v2.106.0
```

### (d) Checksums

gh: `curl -fsSL -o /tmp/gh_checksums.txt https://github.com/cli/cli/releases/download/v2.106.0/gh_2.106.0_checksums.txt`, then `grep -E 'gh_2.106.0_linux_(arm64|amd64)\.tar\.gz$'`:

```
a476449fa9625413c54a3734eded62e9e480e49f421ff08e7f3b3879c059a033  gh_2.106.0_linux_amd64.tar.gz
5e8a0c51e1a8345f36bd0b8bb88604b6a5388df16f3ab3e3b9b6d794fa223a67  gh_2.106.0_linux_arm64.tar.gz
```

git: `curl -fsSL -o /tmp/git.tar.xz https://mirrors.edge.kernel.org/pub/software/scm/git/git-2.56.1.tar.xz`, then `sha256sum /tmp/git.tar.xz`:

```
f0b0bf89264b9bd2e1c640363e7529643989da76281600473c50745cd34a607f  /tmp/git.tar.xz
```

### (b) git through a read-only mount, as a uid other than the owner, from a linked worktree

Runner: the checkout (owner `runner`, uid 1001) holds a linked worktree at `.claude/worktrees/probe` (`git worktree add --detach`). Command shape, for each of `status`, `log -1`, `rev-parse --show-toplevel`:

`docker run --rm --user 12345:12345 --entrypoint git --mount type=bind,src=$PWD,dst=$PWD,readonly -w $PWD/.claude/worktrees/probe alpine/git <git args>` (image digest `sha256:27279f417b0d0f6267fe22468fb12ecc2dd84783e6b44a6642d1c31f61e174b7`)

Plain, all three commands, exit 128:

```
fatal: detected dubious ownership in repository at '/home/runner/work/claude-tweaks/claude-tweaks/.claude/worktrees/probe'
To add an exception for this directory, call:

	git config --global --add safe.directory /home/runner/work/claude-tweaks/claude-tweaks/.claude/worktrees/probe
```

With `-c safe.directory='*'` before the git subcommand:

```
Not currently on any branch.
nothing to commit, working tree clean
commit ad1161c7b134b5613ce5c2e9c44b13b78fd1d022
Author: Thomas Holk Nielsen <thomas.holk.nielsen@gmail.com>
Date:   Sat Dec 5 20:55:42 2026 +0100

    Probe: detach the worktree
/home/runner/work/claude-tweaks/claude-tweaks/.claude/worktrees/probe
```

Mac (Docker Desktop, arm64): the main checkout `/Users/thomasholknielsen/Code Workspaces/claude-tweaks` mounted read-only at its own path, working directory this linked worktree `.claude/worktrees/flow-record-6645`, same image and `--user 12345:12345`. The plain run answered for all three commands (exit 0), with no ownership refusal:

```
=== git status
On branch worktree-flow-record-6645
nothing to commit, working tree clean
=== git log -1
commit 3f73de942f530e2a7b4599f7ee988cc881302099
Author: Thomas Holk Nielsen <thomas.holk.nielsen@outlook.com>
Date:   Sat Dec 5 20:49:06 2026 +0100

    Amend #6645's plan and spec after the plan review — five findings, refs #6645
=== git rev-parse --show-toplevel
/Users/thomasholknielsen/Code Workspaces/claude-tweaks/.claude/worktrees/flow-record-6645
```

The same three with `-c safe.directory='*'` gave identical output. Docker Desktop maps ownership to the container's user, so the Mac does not refuse and the Linux runner does: the image's system config needs `safe.directory '*'` (the checkout path differs per machine, so a fixed path cannot be named).

### (c) stdin EOF after SIGKILL

Script: `docker run --rm -i --init --name ct-probe-6645-N node:20-bookworm-slim node -e "process.stdin.on('end',()=>{require('fs').writeFileSync('/tmp/eof','1');process.exit(0)});process.stdin.resume()"` spawned with `stdio: ['pipe', 'inherit', 'inherit']` (a pipe the parent holds open and never writes to). For `docker exec -i`, a `sleep 60` container was started first and the exec'd node process was checked instead of the container. Variants: SIGKILL the docker client; SIGKILL the script holding the pipe (the client left alive). Checked within 10 seconds.

```
run  client-kill   gone<=10s: true
run  parent-kill   : {"gone":true,"clientAliveAfterHolderKill":false}
exec client-kill   gone<=10s: true
exec parent-kill   : {"gone":true,"clientAliveAfterHolderKill":false}
left over: ""
```

In the parent-kill variants the client was already gone when checked 500 ms after the holder died (the pipe's EOF reached it and the container, and it exited), so the case where the client outlives the holder was not observed separately; in every variant the container (or exec'd process) was gone.

### Fixed-format results

runner-arch: aarch64 / arm64
runner-node: 22.23.5
git-version: 2.56.1
git-sha256: f0b0bf89264b9bd2e1c640363e7529643989da76281600473c50745cd34a607f
gh-version: 2.106.0
gh-sha256-arm64: 5e8a0c51e1a8345f36bd0b8bb88604b6a5388df16f3ab3e3b9b6d794fa223a67
gh-sha256-amd64: a476449fa9625413c54a3734eded62e9e480e49f421ff08e7f3b3879c059a033
ownership-mac: ok
ownership-runner: dubious
stdin-eof: client-kill ok, parent-kill ok

## Live checks

Date: 2026-12-05, Docker Desktop on the arm64 Mac. Pins looked up live: base index digest from `docker buildx imagetools inspect node:20-bookworm-slim` (top-level `Digest:` `sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0`); snapshot timestamp `20261201T000000Z`, checked with `curl -sIL https://snapshot.debian.org/archive/debian/20261201T000000Z/dists/bookworm/Release` (302, then 200).

Build: `docker build -t ct-tests-probe tools/test-container`. Attempt 1 failed in the git build: git 2.56 compiles Rust by default (`cargo: not found`), so the build passes `NO_RUST=1` (also `NO_TCLTK=1 NO_EXPAT=1`). Attempt 2 passed; attempt 3 added `make strip` before `install` (the git layer fell from 150MB to 38MB) and passed, the git layer taking 106 s. Image size 555MB (`docker image ls ct-tests-probe`).

AC9.1, `docker run --rm ct-tests-probe sh -c 'ps >/dev/null && git --version && gh --version && locale -a | grep -i en_US.utf8 && id -u && command -v jq gawk zsh'` (the container shell's `command -v` answers only for its first name, so jq, gawk, zsh and ps were checked one at a time as well):

```
git version 2.56.1
gh version 2.106.0 (2026-11-25)
https://github.com/cli/cli/releases/tag/v2.106.0
en_US.utf8
1001
/usr/bin/jq
/usr/bin/gawk
/usr/bin/zsh
/usr/bin/ps
```

`LANG=en_US.UTF-8`, `git config --system --get-all safe.directory` printed `*`, and node is `v20.20.2`.

Linked worktree as uid 12345, main checkout `{main}` mounted read-only at its own path, working directory `{worktree}`: `docker run --rm --user 12345:12345 --mount type=bind,src={main},dst={main},readonly -w {worktree} ct-tests-probe git <args>`. All three exit 0:

```
git status      -> On branch worktree-flow-record-6645 ... (working tree listing, no ownership refusal)
git log -1      -> 92047ec5a1 Stream docker build output and hash symlinks and the executable bit — review fixes, refs #6645
git rev-parse --show-toplevel -> {worktree}
```

The runner's case (dubious ownership with `safe.directory '*'` set) is proved by this pull request's own CI run. Cleanup: `docker rmi ct-tests-probe` (untagged and deleted).
