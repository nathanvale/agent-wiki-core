# Support tracker

A defect, weak test, stale doc or missing gate you meet outside your task becomes an issue, so it survives your session. Your task stays on its own scope.

1. **Owner.** File where the fault lives. This repository's code, tests and docs file here. Kernel faults file **upstream** in `nathanvale/agent-cli-kernel`, and faults in a template-owned path (`public-surface.json`, `templatePaths`) or in the template's tools file **upstream** in `nathanvale/agent-repo-template`, so every repository gets the fix by upgrade or Pin move. A consumer wiki's fault files in that wiki.
2. **Support prompt.** When a kernel or template command's output asks for a support issue, file it to the repository and label that output names.
3. **Search.** `gh issue list --repo <owner> --state open --search "<words>"`. A match gets your new evidence as a comment.
4. **Body.** What you saw; the command or `file:line` that shows it; traced or guess; the smallest fix; the gate that would hold it. Keep it to repository facts: no secret, token, personal path or personal data.
5. **Label `needs-triage`.** The repository owner or a coordinator promotes it to `ready-for-agent`. Where the target repository has no `needs-triage` label, file it unlabelled and say so in the body.
6. **Link.** Name the issue in your report; add it as a sub-issue of an open map or spec it belongs to.

Commands for creating, labelling and linking issues are in [issue-tracker.md](issue-tracker.md#commands).
