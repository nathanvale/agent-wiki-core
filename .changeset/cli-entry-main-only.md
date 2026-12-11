---
"agent-wiki-core": patch
---

`src/cli.ts` and the agent guard example hooks (`examples/agent-guard/pre-commit.ts` and `examples/agent-guard/claude-pre-tool-use.ts`) now run only when started as the main module. Before, importing one of them ran the command inside the importing process, and an exit there ended that process (#424).
