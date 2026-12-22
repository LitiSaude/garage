# pygeia

## Checks

Follow the repository's `pygeia-before-push` skill in full. It owns the order: base branch, migration chain and test dump, tests, evidence of custom reads, gates, push. In short:

```bash
make check                               # every deterministic gate; it judges commits, so commit first
poetry run pytest <test files, by name>  # the ones your change touches or reaches, never the whole suite
make check.agentic                       # the agentic judge
```

- **Check this first.** The agentic judge needs a Claude Code login and the Langfuse keys (`bash private/scripts/cicd/check_langfuse_env.sh`). When the git hooks are installed (`pre-push` exists in `git rev-parse --git-path hooks`), a missing one blocks the commit or the push: tell the person before you start the review. When they are not installed, run `make check` yourself, push, and read the `Agentic Standards Enforcement` jobs in CI.
- With hooks, `git push` runs the same gates and can take minutes: allow ten. Never use `--no-verify` or `SKIP`.
- CI runs only the tests CircleCI maps to the change. A test that compares the exact set of a router's routes is not mapped, so when you add or remove a route, run the tests of every router that includes it.
- After the push, check that `git rev-parse --abbrev-ref HEAD` is still the branch and `git sparse-checkout list` is empty.

CodeRabbit reviews here. Answer each of its threads inside the thread, starting with `@coderabbitai`: fix what is right, explain what is not. Let it resolve its own threads.

## Look for

- A repository read without `partner_scope`.
- A new or renamed interactor whose verb is not in `docs/definitions/interactors.md`.
- A new field or parameter in `lib/` without a default.
- A migration written by hand, a second head, or a test dump older than the chain.
- A consumer, routine or workflow that swallows a failure.

## Migrations

`*/private/db_migrations/versions/**`.

## Merge

Someone from the engineers team.

## Deploy

Each unit deploys on its own, and the change reaches the units whose folder it touches. When it touches `lib/`, `pyproject.toml`, `poetry.lock` or `iac/`, stop and ask which units to deploy.

- Service in bilu: the folder name with hyphens, such as `continuous-care`. Paths: `<folder>/ lib/ pyproject.toml poetry.lock`.
- Tests: `<Unit> - Test`, `<Unit> - Standards Enforcement`, `<Unit> - Full Test Coverage Validation`.
- Approvals: `<Unit> - Staging - Deploy approval`, `<Unit> - Production - Deploy approval`. Jobs: `<Unit> - Staging - Deploy`, `<Unit> - Production - Deploy`.
- `<Unit>` is the folder name in title case, such as `Continuous Care`, except `BFF`.
