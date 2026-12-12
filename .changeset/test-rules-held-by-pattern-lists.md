---
"agent-wiki-core": patch
---

The block marker formatter is no longer exported: its only outside reader was a test helper, which now spells the markers itself so a format fault fails the tests that check it. Pattern-list rules now refuse `process.exit`, `Bun.sleep`, `mock.module`, `Promise.race`, a committed `.only`, a skip without a stated reason and an unawaited `.resolves` or `.rejects` assertion, and close the spawn and oracle dodges by matching the syntax tree.
