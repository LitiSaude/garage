# pr-review (Amp plugin)

For people who work on `los.web`, `pygeia` and `ehr.api` from Amp. It has three parts:

- **The `pr-review` skill** runs the repository's checks, reviews the diff with a fresh subagent, fixes what it finds, opens the pull request and follows CI until it is green.
- **A button**, "Review and open PR", above the composer in the Amp web app when a thread has changes that were not reviewed. Writing "run the pr-review" does the same.
- **A gate** that blocks `gh pr create` until the current commit has passed the review, and blocks migrations and tunnels to deployed databases. Other repositories are not affected.

The gate prevents accidents. It does not stop someone determined to go around it, so branch protection and human approval still apply.

## Install

Copy this directory, named `pr-review`, into the personal plugins repository (`amp clone user-plugins`), or ask Amp in a thread to do it, then reload the configuration. To turn it on for everyone, a workspace admin does the same with `amp clone workspace-plugins`. Copy it again after a change here: Amp does not follow this repository.

To let the agent read why a CircleCI job failed, give the Amp project the CircleCI CLI and a token. Without them it can only reproduce the failure locally.

## Test

```bash
node --test amp/pr-review/gate.test.ts   # Node 24
```
