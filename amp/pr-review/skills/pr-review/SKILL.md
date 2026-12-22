---
name: pr-review
description: Review the changes in los.web, pygeia or ehr.api, fix what is wrong, open the pull request and follow CI until it is green. Use whenever the user asks for a review, says "pr-review" or "@review", asks to open or ship a pull request, or when `gh pr create` was blocked, and before any push to a pull request that is already open.
---

# Review, fix, open the PR

The person who asked should receive a pull request that is ready to approve. You find the problems **and fix them**. A list of findings is not the result.

Work on every repository this thread changed, one at a time. Before you start, read the file for each one, next to this one:

| Repository | File |
|---|---|
| `los.web` | `repos/los-web.md` |
| `pygeia` | `repos/pygeia.md` |
| `ehr.api` | `repos/ehr-api.md` |

## 1. Prepare

1. Never work on `main`. Commit the work on its branch.
2. `git fetch origin main && git merge origin/main`. Never rebase or force-push a pushed branch. If a conflict needs a product decision, stop and ask.

## 2. Run the checks

Run every check in the repository's file. They are what CI runs, plus what CI does not catch. Fix each failure at its cause and run the check again. Never skip a test, loosen an assertion, lower a threshold or bypass a hook to get a pass.

A check that cannot run here (no Docker, no credentials) is reported as not run, with the reason. It is never reported as passed.

## 3. Review with fresh eyes

Start a subagent that did not write the code. Give it only the task: the issue, the repository path, and this request:

> Read-only review of `git diff origin/main...HEAD`. Do not edit files. Read `REVIEW.md`, `CLAUDE.md` and the "Look for" list of the repository file. For each problem give the file, the line, the input or state that triggers it, what goes wrong, and a suggested fix. Read the surrounding code before you claim anything. Mark each one Important or Nit. If you find nothing, say so.

When the thread changed more than one repository, ask it to also compare the contract between them: paths, field names, required fields, enum values, error statuses, and which one must be deployed first.

## 4. Fix and repeat

1. Check each finding against the code. Fix the ones that are real, with a test for each behavior you change. Fix a Nit only when it is cheap and safe. For a finding you reject, keep the reason.
2. Commit, then run steps 2 and 3 again on the new commit.
3. Stop when the checks pass and no Important finding is left. After three rounds with something still open, stop and tell the person what is left and what you tried. Do not open the pull request.

Stop and ask at once, instead of fixing, when the fix changes scope, product behavior or a public contract, or needs a migration that was not planned. Never run a migration: show its SQL in the pull request.

When the round is clean and the tree is committed, record it. This is the only place that writes the marker, and a new commit needs a new review:

```bash
git rev-parse HEAD > "$(git rev-parse --absolute-git-dir)/pr-review-passed"
```

## 5. Open the pull request

- Push the branch, then `gh pr create --base main`, ready for review, not as a draft. If the pull request exists, push to it and never turn it back into a draft.
- Title: `<emoji> #<issue> <description>`, with an emoji from "Type of change" in `.github/PULL_REQUEST_TEMPLATE.md`. Everything on GitHub is in English.
- Fill in the template. Keep only ticked checklist items, because CI fails on an unticked one. Remove a line that is not true and say in prose what is missing. Never tick something that was not done.
- Link the issue. When the feature spans repositories, link the other pull requests and give the deploy order.

## 6. Follow CI until it is green

```bash
gh pr checks <number>
```

Read it about once a minute. A deploy approval job stays pending by design: never approve it and do not wait for it.

For a red check:

1. Find the reason. The check's description has the CircleCI command that prints the failure report. Without CircleCI access, run the same job's command locally.
2. Fix it, commit, repeat steps 2 to 4 for what changed, and push. Put one round of fixes in one push.
3. If you can neither read the log nor reproduce the failure, say so and name the job. Never guess a fix.
4. After three rounds on the same check, stop and report.

Never merge. The merge belongs to a person.

## 7. Report

Reply in the language of the person. For each repository: the pull request link, what the review found and what you fixed, the state of each check, and what was not verified. Say it is ready only when every check that does not wait for a person is green.
