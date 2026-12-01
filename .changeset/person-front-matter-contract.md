---
"agent-wiki-core": minor
---

Add typed family field descriptors (`valueType`, `required`, `values`, `pattern`, `maxLength`, `leadingDate`, `writer`) and family flags (`recordIdRequired`, `contactBase`) to the family table reader, report `header-field-invalid` in `family check`, emit only required keys with no `title` or H1 in `family render` for `person`, and count titleless notes as not applicable in `note-name`.
