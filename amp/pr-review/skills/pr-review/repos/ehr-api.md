# ehr.api

## Checks

On the Node version in `package.json`:

```bash
npm ci
npm run generate
npm run typecheck
npm run compile
! grep -rnE --include='*.js' --exclude-dir=generated '(require|import)\("@(modules|config|infrastructure|test)/|(require|import)\("@prisma/(medical-appointments|attachments|backoffice)"' dist
npx oxlint <changed files>            # CI does not run lint, so this is the only check
npx prettier --check <changed files>
npm run test:ci
```

- The `grep` finds path aliases the build could not resolve. They fail only when the service starts, and CI rejects them.
- CI runs only the specs listed in `test/unit-tests.ts`. Add every new spec there.
- Run one spec with `npm test -- <path>`. A bare `npx jest` runs stale output.

## Look for

- A route that reaches a patient's data without the guard its neighbours use.
- A Prisma migration that ships with other code, drops or rewrites data, has no short `lock_timeout`, or edits one already on `main` (`.claude/rules/prisma.md`).
- An attachment delete that removes the database row before the S3 object.
- An upstream error (HubSpot, Vindi, Omie) that is swallowed or returned to the client as it came.

## Migrations

`prisma/*/migrations/**`.

## Merge

Someone from the engineers team.

## Deploy

- **Ask first:** a deploy takes the API down for about two minutes. Say so and get the person's ok before the production approval.
- Service in bilu: `ehr`. Paths: the whole repository.
- Tests: `Unit tests`.
- Approvals: `Staging - Deploy approval`, `Production - Deploy approval`. Jobs: `Staging - Deploy`, `Production - Deploy`.
