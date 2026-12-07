---
"agent-wiki-core": minor
---

Extend the draft audit for the new chapter: add the optional `healthWords` relationship setting and `examples/relationship/health-words.json` with the `inferred-health` finding on `Inferred:` claims; share one header reader between `chapter plan --draft` and `chapter apply` so both report `header-field-invalid` at draft line 1; add the `through-line-missing`, `through-line-too-long`, and `through-line-name` findings; and close the `draft-audit` finding kinds into one literal union. Behaviour change: `chapter apply` now refuses a chapter-adding draft without a valid `summary` header field.
