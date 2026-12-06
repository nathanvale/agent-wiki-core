---
"agent-wiki-core": minor
---

Add the `note file` changing command (`note file --wiki <root> --record <unfiled note> --family <name> [--variant <name>]`), which fills the required header fields on an unfiled note (deriving `record_id` by the core rule when missing), writes the filed note to `expectedNotePath` through the rooted write helpers, removes the unfiled copy, and refuses notes outside the unfiled folder, existing targets with different bytes (while letting a repeat finish when the source remains and a distinct target already holds the exact planned bytes), held record IDs, malformed headers, shared note names, remote surfaces, and path-safety violations with repairs. Mount `note file` beside `note create` and document `note file` in the wiki skill.
