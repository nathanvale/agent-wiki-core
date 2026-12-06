---
"agent-wiki-core": patch
---

Refuse lone UTF-16 surrogates in any string read by `familyTableFrom`, naming the field path and cause with a `Repair:` line and never echoing the offending value.
