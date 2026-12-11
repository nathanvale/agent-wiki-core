# Issue tracker: GitHub

Specs, tickets and Wayfinder maps for this repository are GitHub issues on `nathanvale/agent-wiki-core`; Linear syncs them in. Keep them out of the repository's files. Use `gh` for every operation.

## Shape

- **Spec**: one issue drafted with `to-spec`, titled `Spec <letter>: <outcome>`.
- **Ticket**: one vertical slice, titled `Spec <letter>, ticket <n>: <slice>`, a sub-issue of its spec, with blocked-by edges to the tickets it waits on.
- **Words**: titles and bodies use glossary words ([domain.md](domain.md)). An issue is the GitHub item; a **Finding** is what a check reports.
- **Labels**: one triage label from [triage-labels.md](triage-labels.md) on every ticket; a `wayfinder:` label on every map and map ticket.
- **Filing**: the repository owner asks for specs, tickets and maps. A problem you find yourself follows [Found a problem](#found-a-problem-file-it).

## Commands

- **Create**: `gh issue create --title "..." --body-file <file> [--label <l>] [--parent <n>] [--blocked-by <n>,<n>]`.
- **Read**: `gh issue view <n> --json number,title,body,labels,comments`.
- **List**: `gh issue list --state open --label <l> --json number,title,labels`.
- **Sub-issue**: `gh issue edit <parent> --add-sub-issue <child>`.
- **Blocked by**: `gh issue edit <child> --add-blocked-by <n-or-url>`. A blocker in another repository takes its issue URL. A ticket is startable when every blocker is closed.
- **Open blockers**: `gh api repos/nathanvale/agent-wiki-core/issues/<n> --jq .issue_dependencies_summary.blocked_by` (0 means startable).
- **Label**: `gh issue edit <n> --add-label <l>` or `--remove-label <l>`.
- **Close**: `gh issue comment <n> --body-file <file>`, then `gh issue close <n>`. On a closed issue, `gh issue close --comment` drops the comment and still exits 0.

A skill that says "publish to the issue tracker" means **Create**; "fetch the relevant ticket" means **Read**.

## Found a problem? File it

A defect, weak test, stale doc or missing gate you meet outside your task becomes an issue, so it survives your session. Your task stays on its own scope.

1. **Owner.** File where the fault lives. This repository's code, tests and docs file here. Kernel faults file **upstream** in `nathanvale/agent-cli-kernel`, and faults in a template-owned path (`public-surface.json`, `templatePaths`) or in the template's tools file **upstream** in `nathanvale/agent-repo-template`, so every repository gets the fix by upgrade or Pin move. A consumer wiki's fault files in that wiki.
2. **Support prompt.** When a kernel or template command's output asks for a support issue, file it to the repository and label that output names.
3. **Search.** `gh issue list --repo <owner> --state open --search "<words>"`. A match gets your new evidence as a comment.
4. **Body.** What you saw; the command or `file:line` that shows it; traced or guess; the smallest fix; the gate that would hold it. Keep it to repository facts: no secret, token, personal path or personal data.
5. **Label `needs-triage`.** The repository owner or a coordinator promotes it to `ready-for-agent`.
6. **Link.** Name the issue in your report; add it as a sub-issue of an open map or spec it belongs to.

## Pull requests

**PRs as a request surface: no.** `/triage` reads this flag; pull requests here carry changes, not requests.

## Wayfinding operations

Used by `/wayfinder`. A **map** is one issue; its **tickets** are sub-issues.

- **Map**: labelled `wayfinder:map`; its body holds Notes, Decisions so far and Fog.
- **Ticket**: a sub-issue of the map, labelled `wayfinder:<type>` (`task`, `research`, `prototype` or `grilling`) plus a triage label.
- **Frontier**: the map's open sub-issues with zero open blockers and no assignee; the first in map order wins.
- **Claim**: `gh issue edit <n> --add-assignee @me`, the session's first write.
- **Resolve**: comment the answer, close the ticket, then add a one-line gist and link to the map's Decisions so far.
