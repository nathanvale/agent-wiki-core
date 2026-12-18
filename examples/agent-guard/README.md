# Agent guard examples

Copy these files into a consumer wiki and own your copies. Both hooks run with `bun --no-env-file run` so a repository-root `.env` file cannot set `WIKI_COMMAND_WRITE` or alter the hook environment. The `--no-env-file` option requires Bun `1.3.3+` in the consumer wiki's Bun installation (`agent-wiki-core` pins Bun `1.4.5` in `package.json`).

## Claude Code PreToolUse hook

1. Copy `claude-pre-tool-use.ts` into `.claude/hooks/agent-guard.ts` in your wiki root.
2. Merge `claude-settings.json` into `.claude/settings.json`. It enables the hook for `Write` and `Edit` only; reading a note is never guarded. The command passes `$CLAUDE_PROJECT_DIR` as the wiki root and ends in `|| exit 2`, so a missing script, a missing `agent-wiki-core` package or any other failure blocks the write.

The hook refuses every write when it is given no wiki root. It expands a leading `~/` to the home folder and refuses any other path that starts with `~`. It reads at most 64 KiB from standard input, calls `editDecision` from `agent-wiki-core/agent-guard`, exits `0` silently for allowed paths, exits `2` with the fixed refusal message on standard error for refused paths, and exits `2` with the unreadable-request message on standard error for unparsable, oversized, or target-less requests.

## Git pre-commit hook

1. Copy `pre-commit` and `pre-commit.ts` into `.git/hooks/` and mark `pre-commit` executable (`chmod +x .git/hooks/pre-commit`).
2. The hook runs `editDecision` on every staged path when any known agent-harness environment marker is set. It checks each staged path against the wiki root and a temporary synthetic `wiki/` layout, and refuses the commit when either refuses it. The markers:
   - `CLAUDECODE`
   - `CLAUDE_CODE_ENTRYPOINT`
   - `ANTIGRAVITY_AGENT`
   - `CODEX_SANDBOX`
   - `CODEX_THREAD_ID`
3. A commit with no harness marker (the wiki owner in Obsidian or a terminal) passes.
4. A commit made by a wiki command passes when `WIKI_COMMAND_WRITE` is set to a non-empty value in the environment.
5. Staged non-note changes always pass.
