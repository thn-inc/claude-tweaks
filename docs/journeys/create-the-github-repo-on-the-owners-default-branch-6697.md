---
files:
  - plugin/skills/init/bootstrap/step-09-establish-github-remote.md
  - plugin/skills/init/SKILL.md
---

# Create the GitHub Repo on the Owner's Default Branch

**Persona:** Developer who ran `git init` on a fresh machine with no `init.defaultBranch` set, so the first branch is `master`. They are now running `/claude-tweaks:init` to put the project on GitHub under their company's org, whose default branch is `main`.
**Goal:** The repo Step 9 creates starts on the branch name the owner expects. Later pipelines then never build `master` into workflows and docs that should say `main`.
**Entry point:** `/claude-tweaks:init` on a git repo with no remote. Step 9 ("Establish GitHub Remote") offers to create one.
**Success state:** `github.com/{owner}/{name}` exists and its default branch is `main`. The local branch is `main` too, tracking `origin/main`. The user answered one question about the branch name, and nothing changed until they confirmed the create.

## Steps

### 1. Owner and visibility chosen — sub-steps 3-5
- **URL:** `/claude-tweaks:init`, Step 9
- **Action:** The developer picks the org as the owner, keeps the suggested repo name and picks Private.
- **Should feel:** Familiar. It is the same owner, name and visibility sequence as before the change.
- **Should understand:** Nothing has been created yet. Every answer so far is held for the final confirmation.
- **Red flags:** The branch question appears before an owner is chosen. Without an owner there is no default to compare against.

### 2. The branch-name offer — sub-step 5a
- **URL:** `gh api orgs/{owner} --jq '.default_repository_branch // empty'` and `git symbolic-ref --short HEAD` (run by the step)
- **Action:** Step 9 reads the org's default (`main`) and the current branch (`master`). They differ and no local `main` exists, so it asks one question, "This branch is 'master', but {owner}'s default branch is 'main'. Rename it before creating the repo?" The developer takes `Rename to 'main' (Recommended)`.
- **Should feel:** Like a catch made on their behalf. The question names both branches and where the default came from, and it asks once.
- **Should understand:** Choosing Rename runs nothing yet. The rename runs just before the repo is created. For a personal account the comparison is against `main`, and the question says "GitHub's default branch".
- **Red flags:**
  - Asking when the names already match.
  - Asking on a detached HEAD.
  - Asking when a local `main` already exists. That case should print `A local branch 'main' already exists, so 'master' stays the branch to push.` instead.
  - An org that hides the field produces the string `null` as the default.
  - A branch name with characters other than letters, digits, `.`, `_`, `/` and `-`, or with a leading `-`, gets the question or reaches a `git` command. An org default set to shell syntax must skip the sub-step with no question.

### 3. Final confirmation names the branch — sub-step 6
- **URL:** the `Confirm` question
- **Action:** The question reads "Create github.com/{owner}/{name} (private) and set it as origin, pushing branch 'main'?" The developer confirms. Had they picked Cancel, `master` would still be `master`.
- **Should feel:** Honest. The confirmation shows the branch that will actually be pushed.
- **Should understand:** On the first pass, Cancel undoes every choice, including the rename. After a failed create the rename has already run, so a Cancel then leaves the branch renamed. A detached HEAD reads "pushing the current commit", because there is no branch name to show.
- **Red flags:**
  - The question still says `master` after Rename was chosen.
  - A literal `{branch}` placeholder.
  - The branch is already renamed when the user cancels on the first pass.

### 4. Rename, then create — sub-step 7
- **URL:** `git branch -m master main`, then `gh repo create "{owner}/{name}" --private --source=. --remote=origin --push`
- **Action:** The rename runs first, then the create call pushes `main`. On a repo with no commits yet, the step points `HEAD` at `refs/heads/main` with `git symbolic-ref`, because `git branch -m` is unreliable on an unborn branch.
- **Should feel:** Ordered. The rename runs only right before a create, so a repo never starts on `master` after Rename was chosen.
- **Should understand:**
  - A failed rename reports git's error and ends Step 9 with no repo created.
  - If the org rejects the create (a permission error), Step 9 goes back to choosing an owner, or to choosing a name on a name collision. The rename is kept: the branch is already `main` on the second pass, and branch alignment re-runs for a new owner against that current name.
- **Red flags:**
  - The repo is created and the rename fails afterwards, leaving the remote's default on `master`.
  - After a return to owner choice, the branch question is skipped for a new owner whose default differs.

## Origin
- Created during the build of #6697 (init Step 9 offers to align the local branch with the owner's default)
- Steps 1-4 built in this session
- Related specs: #5662
