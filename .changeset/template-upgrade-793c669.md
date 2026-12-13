---
"agent-wiki-core": patch
---

Upgraded template 515efc7 to 793c669

Tests removed: tests/test-timeout.test.ts 14: the per-test timeout moved from the withTestTimeout wrapper into package.json testRun.testTimeoutMilliseconds, which the template's Test run passes to bun test; the wrapper and its tests are gone, and one test now reads the setting.
Tests removed: tests/fixture-process.test.ts 8: the barrier and capped-capture readers they tested are gone, since tests/support/fixture-process.ts now runs its children on the Process runner, which owns the output limit and the stderr watcher; the behaviour they guarded is pinned through the fixture instead: tests/fixture-process-endings.test.ts holds the barrier capture-limit refusal, a character split across two writes before the barrier, a barrier ending at exactly the 1,000,000th byte and a generated-endings test through every fixture form, and tests/fixture-process-group.test.ts holds the 1,000,000-byte boundary on each stream and the whole ended-before-barrier message.
