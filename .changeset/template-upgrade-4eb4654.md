---
"agent-wiki-core": patch
---

Upgraded template 5176ea7 to 4eb4654, and moved the kernel Pin from b63c101 to 0707cec (agent-cli-kernel #283 through #302). Plain help now groups commands under "Family:" and "Note:" headings, drops the command identity suffixes, and aligns and wraps the columns; an empty plain invocation now prints help and exits 0 instead of refusing with exit 2. JSON output does not change, and the command contract stays 3.0.0.
