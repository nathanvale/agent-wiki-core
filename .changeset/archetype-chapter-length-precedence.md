---
"agent-wiki-core": minor
---

Add a shared three-tier chapter length resolver (`effectiveChapterLengthFor`) in `src/relationship/archetypes/selection/rules.ts` (note `chapter_length`, then shortest composed archetype chapter length, then `relationship.chapterLength` defaulting to `"quarterly"`), route both chapter planning and `family check` weekly-log detector spans through it, and cover chapter window movement and invalid `chapter_length` refusals across in-process and real CLI runs.
