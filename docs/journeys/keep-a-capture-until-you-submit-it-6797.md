---
files:
  - plugin/skills/capture/SKILL.md
  - plugin/skills/capture/batch-mode.md
  - plugin/skills/capture/routing.md
  - plugin/skills/tidy/step-1-records.md
  - plugin/skills/tidy/actions-github-issues.md
  - plugin/skills/backlog/attention-mode.md
  - plugin/skills/specify/next-mode.md
  - plugin/skills/specify/shaping-mode-stamping.md
  - plugin/skills/_shared/work-record.md
---

# Keep a Capture Until You Submit It

**Persona:** The owner of a repository that runs the hands-off sweep (`/claude-tweaks:sweep`) on a schedule. They type quick ideas into `/claude-tweaks:capture` (or dump them through `/claude-tweaks:intake`) between other work, and have not yet decided which ones to pursue.
**Goal:** Keep an idea without paying for it. No agent shapes, scores, grants or nags it until they choose to pursue it.
**Entry point:** `/claude-tweaks:capture "<idea>"` with no `--source`, `--origin=` or `--defer-reason=`, in a project with `work-backend: github-issues`.
**Success state:** The record sits `parked` with no trigger: the sweep's specify drain skips it, tidy keeps it at any age, and `/claude-tweaks:backlog attention` does not list it. When the owner runs `/claude-tweaks:specify #N`, it leaves `parked` and is shaped. An agent's own capture still enters the drain as before.

## Steps

### 1. Capture an idea — the record is born `parked`
- **URL:** `/claude-tweaks:capture "let the hub show which org a launch ran under"`
- **Action:** Type the idea and choose "Keep as filed" at the routing prompt, or pass `--route=keep`.
- **Should feel:** Free. Saying "remember this" costs nothing and commits the owner to nothing.
- **Should understand:** The new issue carries `by:capture`, its Type and `parked`, and no milestone, `**Watched paths:**` line or `Trigger:` line. Under `autonomy: trusted`/`unattended` capture does not chain into `/claude-tweaks:specify --chained` for it. That chain still runs for an agent's stub that carries a producer signal.
- **Red flags:** The record lands with no stage label, or gets scored, shaped, or marked `ready` in the same turn. A batch of intake fragments lands unstaged.

### 2. The sweep runs overnight — the kept record is left alone
- **URL:** `/claude-tweaks:sweep` (a scheduled Routine firing)
- **Action:** None. The owner reads the sweep's close-out the next morning.
- **Should feel:** Quiet. Their own ideas were not touched; the agents' findings were shaped as usual.
- **Should understand:** The specify drain's `EXCLUDE` set holds `parked`, so the kept record is never claimed or shaped. tidy's Shape 2 recommends Keep for a parked record with no trigger at any age and never reaches its staleness row. Attention leaves `parked` records out of its `needs:*` rows even when the capture carries `needs:definition`.
- **Red flags:** The kept record shows up as "Re-evaluate or delete" after the staleness threshold, or in the attention list. tidy's Sync to GitHub adds a milestone or trigger to a locally-filed kept record.

### 3. Submit it — `/claude-tweaks:specify #N`
- **URL:** `/claude-tweaks:specify #N`
- **Action:** Run it on the kept record once the owner decides to pursue it.
- **Should feel:** Like an explicit "go": one command they already know.
- **Should understand:** Shaping removes `parked` and stamps `ready` with its scoring in the same write. From here the record follows the normal grant and dispatch path. Nothing else takes `parked` off a kept record. Dropping one is a person's close, proposed by a run only on evidence such as a duplicate or already-shipped work.
- **Red flags:** `parked` survives the shaping. A headless path (the drain, dispatch's build authority) promotes or builds the record before the owner runs this command.

## Origin
- Created during the build of #6797 (frame: thn-inc/dispatch "Orgs and apps on the hub" direction, Order of work step 4)
- Steps 1-3 built in this session
- Related specs: #6797
