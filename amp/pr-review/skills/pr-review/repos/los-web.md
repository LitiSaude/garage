# los.web

## Checks

From `v1/`, on Node 24. The scripts compare with the local `main`, so it must equal `origin/main`: run `git fetch origin main:main`. If git refuses because `main` is checked out in another worktree, do not touch that one. Run ESLint, Prettier and Stylelint directly on the files of `git diff --name-only --relative origin/main...HEAD`, and `pnpm vitest run --dom <changed test files>` in place of `test:pr`. Run `git add -N` on new files, or they are skipped.

```bash
pnpm install --frozen-lockfile
pnpm run ci:prepare
pnpm run ci:typecheck
pnpm run ci:lint:style
pnpm run ci:lint:js --fix
pnpm run ci:lint:prettier --write
pnpm test:pr                                                 # only when a test file changed; otherwise it runs the whole suite
pnpm vitest related --run --dom <changed source files>       # the tests your change reaches
for s in ../private/scripts/cicd/code_review_*.sh; do bash "$s" || echo "FAILED $s"; done
```

When the change touches what the app runs, also:

1. Follow the `verify` skill: `pnpm verify:smoke`, then exercise the change itself.
2. Open the changed screen at **1366, 1280, 1093, 1024 and 768px**. At each width, read from the page that no text is cut or hidden, nothing overlaps and nothing overflows, except where the design truncates or scrolls on purpose. Do it in every state the change affects: normal, empty, loading, failed save, long content.
3. Collect the evidence with the `evidence` skill. Publish it once the pull request exists, because it needs the number. If publishing fails, say so in the pull request.

## Look for

- A fixed-width column in a flex row that squeezes the text beside it to nothing on a narrow window.
- A patient or record id from the route that does not reach every request and cache key.
- A failed save the user does not see.
- What a removed feature flag or component leaves behind: locale keys, tests, comments, props nobody passes.
- An error state or a "not saved" message that overlaps a badge or a button.

## Migrations

`**/migrations/**`, `**/*.sql` and `**/schema.prisma`. The repository has none today.

## Merge

The person who asked, once CI is green and every review thread is resolved: no approval is needed. A pull request with a migration needs an approval from the engineers team first.

## Deploy

- Service in bilu: `los`. Paths: the whole repository.
- Tests: `Lint V1`, `Test V1`, `Code Review`.
- Approvals: `Deploy approval - staging`, `Deploy approval - production`. Jobs: `Deploy - staging`, `Deploy - production`.
