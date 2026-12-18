# Triage labels

Maps and map tickets carry a `wayfinder:` label ([issue-tracker.md](issue-tracker.md#wayfinding-operations)).

<!-- BEGIN:agent-repo-template-triage-labels -->

Bootstrap wrote this block, and the Template upgrade rewrites it; a check refuses a hand edit inside it. Write this repository's own lines above or below it. List any label of this repository's own outside it.

The engineering skills name five triage roles. Each role's label is the role's own name. A spec ticket or support issue also carries one category: `bug` or `enhancement`. A Wayfinder map and its tickets carry only their `wayfinder:` label.

| Label             | Meaning                                          |
| ----------------- | ------------------------------------------------ |
| `needs-triage`    | The repository owner evaluates it next           |
| `needs-info`      | Waiting on the reporter for more information     |
| `ready-for-agent` | Fully specified; an agent can build it unwatched |
| `ready-for-human` | A person builds or decides it                    |
| `wontfix`         | Closed without action                            |

<!-- END:agent-repo-template-triage-labels -->
