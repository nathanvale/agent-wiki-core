---
"agent-wiki-core": minor
---

Add the `note record-id plan` and `note record-id apply` routes to give a family-folder note its derived `record_id` once, while keeping `note edit` refusing every `record_id` write. Also refuse any `note edit` whose `headerWrites` names the same header field more than once (`header-write-repeated`) for every `note edit` caller.
