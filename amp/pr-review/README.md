# pr-review (Amp plugin)

For people who work on `los.web`, `pygeia` and `ehr.api` from Amp. It has three parts:

- **The `pr-review` skill** runs the repository's checks, reviews the diff with a fresh subagent, fixes what it finds, opens the pull request and follows CI until it is green.
- **A button** above the composer in the Amp web app when the branch has changes. It reads "Review and open PR" until the pull request exists, and "Review" while it is open: that one also handles review comments and red checks, and pushes to the same pull request. Writing "run the pr-review" does the same.
- **A gate** that blocks `gh pr create` until the current commit has passed the review, and blocks migrations and tunnels to deployed databases. Other repositories are not affected.

The gate prevents accidents. It does not stop someone determined to go around it, so branch protection and human approval still apply.

## Install

Copy this directory, named `pr-review`, into the personal plugins repository (`amp clone user-plugins`), or ask Amp in a thread to do it, then reload the configuration. To turn it on for everyone, a workspace admin does the same with `amp clone workspace-plugins`. Copy it again after a change here: Amp does not follow this repository.

The Amp project also needs, per repository:

- **All:** the CircleCI CLI and a token, to read why a job failed. Without them the agent can only reproduce the failure locally.
- **pygeia, when its git hooks are installed:** a Claude Code login and the Langfuse keys, or the hooks block the commit and the push.

## Test

```bash
node --test amp/pr-review/gate.test.ts   # Node 24
```
