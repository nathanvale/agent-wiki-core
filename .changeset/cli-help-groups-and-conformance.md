---
"agent-wiki-core": minor
---

Add closed `WikiHelpGroup` help groups across all 25 `wikiCoreFor` commands, export `wikiHelpFor` and `WikiHelpOptions` on `agent-wiki-core/commands`, wire `help.agentStart` in `src/cli.ts` and the consumer fixture CLI, and add CI conformance suites for CLI help (`tests/cli-help-conformance.test.ts`) and executable docs, route coverage, file-option schemas, and Markdown worked examples (`tests/cli-docs-conformance.test.ts`) (#468, #470).
