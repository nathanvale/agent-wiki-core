# Privacy and repair

This reference covers note seals, weekly-log row seals, exact finding repairs, privacy levels, locked storage, commit checks, and installing the agent guard.

## Seals and exact repairs

Always run the repair the finding names. As an agent, never edit a note or weekly log directly to clear a seal finding.

### Note seals

A **Sealed block** is a command-written block whose **Seal** (SHA-256 of its text as the note surface holds it) is stored in its **Block entry** inside the item store. When `family check` reports `seal-broken` or `seal-missing` on a note:

- **Edited approved chapter (`seal-broken`)**: run `chapter reopen --record <ID> --reference <yyyy-mm> --from-edit` to preserve the hand edit as a proposed reopen and restore the approved chapter from its **Block entry**.
- **Missing approved chapter (`seal-missing`)**: run `chapter apply --repair` to restore the approved chapter from its **Block entry**. `chapter apply --repair` takes no `--draft` file.
- **Never-approved chapter**: run `chapter apply --draft <path>` with a draft file holding the intended text.
- **Other command-written block**: follow the finding's named repair. The wiki owner may restore what the command wrote, or remove the block and its markers by hand before re-running the route; an agent stops and hands off to the owner rather than editing the note directly.

### Weekly-log row seals

Each weekly-log row carries a **Row seal** chained across the **Seal chain**. When `family check` reports `seal-broken` or `seal-malformed` on a weekly log file:

- Inspect changes from the wiki root with `git diff -- <path>` and restore the file with `git restore -- <path>` (or restore the changed row from the wiki's version history). Warning: `git restore` drops rows appended since the last commit.
- To fix a wrong row, never edit the file in place; append a `correction` row through `weekly-log apply`.

## Privacy levels and locked storage

A consumer wiki sets its **Wiki highest level** in `relationship.highestLevel` to `normal`, `high`, or `strictest` (defaulting to `high`, and never exceeding the active note surface's surface profile ceiling).

- **`level-above-wiki`**: reported by `family check` when a note or weekly-log row carries a privacy level above the wiki highest level.
- **Withheld row** (`row-withheld`): a weekly-log row whose privacy level exceeds the active reading or drafting level is omitted from plan output without revealing its text; draft audit reports `row-withheld` when a chapter claim cites a withheld row, and `fact-privacy-exceeds-note` when a fact table cites one.
- **Strictest note** and **Locked storage**: a strictest note sits only in **Locked storage** outside every everyday wiki (for example, a separate encrypted repository opened only on purpose). No shipped note surface writes a strictest note.
- **Cross-note link** and **Link guard**: an everyday wiki reaches a strictest note only via an owner-approved **Cross-note link** checked through the **Link guard**, which answers with the approved **Released form** or the single fixed **Unavailable placeholder** (`(unavailable)`).

## What blocks a commit

Keep the two commit layers distinct:

- **Shipped by `agent-wiki-core`**: the **Agent guard** git pre-commit check (`examples/agent-guard/pre-commit` and `examples/agent-guard/pre-commit.ts`) refuses staged note or weekly-log edits whenever any agent harness marker (`CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, `ANTIGRAVITY_AGENT`, `CODEX_SANDBOX`, `CODEX_THREAD_ID`) is set without `WIKI_COMMAND_WRITE`.
- **Consumer check gate**: `agent-wiki-core` ships `note check` and `family check` (checking the note contract, note seals, weekly-log row seals, and `level-above-wiki`). Each consumer wiki connects those checks into its own commit check or Hosted check.

## Agent guard setup and limits

The **Agent guard** blocks direct agent writes and commits to notes (including the unfiled folder), the weekly log, symbolic links inside guarded folders, and symbolic links or hard links outside guarded folders that reach a guarded file. Reading a note and writing drafts or non-note files stay allowed.

### Copy-and-own install

Both example scripts run with `bun --no-env-file run`, which requires Bun `1.3.3+` in the consumer wiki's Bun installation (`agent-wiki-core` sets the Bun version range in `package.json` and pins the exact Bun version in `mise.toml`). See `examples/agent-guard/README.md` for full details.

1. **Claude Code PreToolUse**: copy `examples/agent-guard/claude-pre-tool-use.ts` to `.claude/hooks/agent-guard.ts` in the wiki root and merge `examples/agent-guard/claude-settings.json` into `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit",
        "hooks": [
          {
            "type": "command",
            "command": "bun --no-env-file run \"$CLAUDE_PROJECT_DIR/.claude/hooks/agent-guard.ts\" \"$CLAUDE_PROJECT_DIR\" || exit 2"
          }
        ]
      }
    ]
  }
}
```

2. **Git pre-commit**: copy `examples/agent-guard/pre-commit` and `examples/agent-guard/pre-commit.ts` into `.git/hooks/` and make `.git/hooks/pre-commit` executable (`chmod +x .git/hooks/pre-commit`). The script runs:

```sh
exec bun --no-env-file run "$(dirname "$0")/pre-commit.ts" "$@"
```

### What the agent guard does not see

Treat the agent guard as defense in depth, not a sandbox. It does not block:

- shell redirects and in-place shell edits (such as `cat >`, `sed -i`, or scripts writing files directly)
- unhooked harnesses that do not run the pre-write check or set a harness marker
- `git commit --no-verify`
- a working-directory `bunfig.toml` `preload` script
- edits to `.git/hooks/pre-commit` or `.claude/settings.json`
- `WIKI_COMMAND_WRITE` set in an agent's shell environment (bypasses the git pre-commit check only; the Claude Code file-tool check still calls `editDecision` and refuses note writes)

Once the **Agent guard** is bypassed (for example via a shell write or `git commit --no-verify`), seal checks only catch edits to sealed blocks and sealed weekly-log rows; direct changes to hand-kept text, new notes, or My notes carry no seal.

## Checking unfinished writes with state report

Run `state report` (taking no options other than global `--json`) to inspect the tool's state folder for unfinished changes, pending erasures, and store conditions after an interrupted or unconfirmed command.

Follow the matching recovery step reported by `state report`, then run `state report` again to confirm the state folder is clear:

- **Unfinished `ingestion-batch push`**: push the same batch again. An identical re-send is safe and settles the unfinished push.
- **Pending or unconfirmed erasure**: run `ingestion-batch push --resume-erase <requestId>` with the reported request ID.
- **Unfinished `note edit apply`**: rerun `note edit apply` with the same `--edit-file`, `--base-fingerprint`, and `--after-fingerprint`. If you restore the note from git first, rerun `note edit apply` with the same options afterward so the unfinished entry clears, then run `state report`.
- **Unfinished `note create` or `note file`**: inspect the reported note path on disk by hand before retrying.
- **Unfinished `chapter apply`**: rerun the same `chapter apply` command with the same `--draft` file, or rerun `chapter apply --repair`.
- **Unfinished `chapter reopen` or `brief refresh`**: rerun the same command with the same options.
- **Unfinished `weekly-log apply`**: rerun the same `weekly-log apply` command with the same `--draft` file.
- **Unfinished `reflection add`**: rerun the same capture today, or on a later day check the week's check-in and capture again only if the words are absent.
