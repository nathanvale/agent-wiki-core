# Issue tracker: GitHub

Specs, tickets and Wayfinder maps for this repository live as GitHub issues on `nathanvale/agent-wiki-core`, never as files in it; Linear syncs them in. Use the `gh` CLI for every operation.

## This repository's shape

- **Spec**: one issue, drafted with `to-spec`, titled `Spec <letter>: <outcome>`.
- **Ticket**: one issue per vertical slice, titled `Spec <letter>, ticket <n>: <slice>`, a sub-issue of its spec, with blocked-by edges between tickets.
- **Words**: titles and bodies use glossary words ([domain.md](domain.md)). A GitHub issue is not a **Finding**.
- **Filing**: file a spec, ticket or map only when the repository owner asks. File a problem you find on your own as below.
- **Labels**: one triage label from [triage-labels.md](triage-labels.md) on every ticket, and a `wayfinder:` label on every map and map ticket.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --json number,title,body,labels,comments`.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Make an issue a sub-issue of a parent**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` afterwards (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (database id, as in **Blocking** below). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `gh issue create --blocked-by <n>,<n> ...` or `gh issue edit <child> --add-blocked-by <blocker>` (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric **database id** (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, _not_ the `#number` or `node_id`). Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Count open blockers**: `gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by` (open blockers only; 0 means startable). `gh issue view <n> --json blockedBy` also lists closed blockers, so filter it: `--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: post the explanation with `gh issue comment <number> --body "..."`, then `gh issue close <number>`. On an already-closed issue, `gh issue close --comment` drops the comment and still exits 0.

`gh` infers the repository from `git remote -v` when run inside a clone.

File issues only into `nathanvale/agent-wiki-core`. Before the first `gh issue create` of a session, check the target with `gh repo view --json nameWithOwner`. Work a consumer wiki, the kernel or the template owns goes to that repository's own tracker.

## Found a problem? File it

When you meet a defect, a weak test, a stale doc or a missing gate outside your current task, file it instead of only mentioning it. Do not fix it inside your task.

1. **Pick the owner.** This repository's code, tests and docs go here. A problem in a template-owned path (listed in `public-surface.json` `templatePaths`) goes to `nathanvale/agent-repo-template`; a kernel problem goes to `nathanvale/agent-cli-kernel`; a consumer wiki's problem goes to that wiki.
2. **Follow a support prompt first.** When a kernel or template command's own output asks for a support issue, file it to the repository and label that output names.
3. **Search before filing.** `gh issue list --state open --search "<words>"`. When an open issue matches, comment on it with your new evidence instead of filing a duplicate.
4. **Write it.** Title in glossary words. Body: what you saw, the exact command or `file:line` that shows it, traced or guess, the smallest fix, and the gate that would hold it. No secret, token, personal path or personal data.
5. **Label it `needs-triage`.** Never `ready-for-agent`: the repository owner or a coordinator decides when it is built.
6. **Link it.** Name the issue in your report. When it belongs under an open map or spec, add it as a sub-issue there.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

When set to `yes`, PRs run through the same labels and states as issues, using the `gh pr` equivalents:

- **Read a PR**: `gh pr view <number>`, then `gh pr view <number> --comments` (off a TTY, `--comments` prints only the comments, not the body), and `gh pr diff <number>` for the diff.
- **List external PRs for triage**: `gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`.
- **Comment / label / close**: `gh pr comment`, `gh pr edit --add-label`/`--remove-label`, `gh pr close`.

GitHub shares one number space across issues and PRs, so a bare `#42` may be either: resolve with `gh pr view 42` and fall back to `gh issue view 42`.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue with **child** issues as tickets.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. `gh issue create --label wayfinder:map`.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue (see **Make an issue a sub-issue of a parent**). Where sub-issues aren't enabled, add the child to a task list in the map body and put `Part of #<map>` at the top of the child body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: see **Blocking** under Conventions.
- **Frontier query**: list the map's open children (`gh issue list --state open`, scoped to the map's sub-issues / task list), drop any with an open blocker (see **Count open blockers**, or an open issue in the `Blocked by` line) or an assignee; first in map order wins.
- **Claim**: `gh issue edit <n> --add-assignee @me`, the session's first write.
- **Resolve**: `gh issue comment <n> --body "<answer>"`, then `gh issue close <n>`, then append a context pointer (gist + link) to the map's Decisions-so-far.
