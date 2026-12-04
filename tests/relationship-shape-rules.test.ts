import { describe, expect, test } from "bun:test";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
  runInProcessFamilyCheck,
} from "./support/relationship.ts";

const markedApprovedChapter = [
  "<!-- BEGIN:agent-wiki-core-block 2026-07 Q3 Jul to Sep -->",
  "> [!approved]- 2026-07 Q3 Jul to Sep · A summer of small repairs",
  ">",
  "> 1 Jul to 30 Sep 2026 · approved by Ada",
  ">",
  "> - Observed: We met twice for coffee after the August mix-up.",
  "<!-- END:agent-wiki-core-block 2026-07 Q3 Jul to Sep -->",
].join("\n");

const handKeptBrief = [
  "### The story so far",
  "",
  "- **Next:** Walk at the park on Saturday morning.",
].join("\n");

describe("spec C check 2: relationship block order across marked and hand-kept blocks", () => {
  test("preserves source order when a hand-kept brief sits above or below a marked chapter", async () => {
    const validWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: [handKeptBrief, "", markedApprovedChapter].join("\n"),
        }),
      },
    });
    const validFindings = (
      await runInProcessFamilyCheck(validWiki, defaultRelationshipSettings)
    ).filter((finding) => finding.check === "relationship");
    expect(validFindings.map((finding) => finding.kind)).toEqual([]);

    const outOfOrderWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: [markedApprovedChapter, "", handKeptBrief].join("\n"),
        }),
      },
    });
    const outOfOrderFindings = (
      await runInProcessFamilyCheck(outOfOrderWiki, defaultRelationshipSettings)
    ).filter((finding) => finding.check === "relationship");
    expect(outOfOrderFindings.map((finding) => finding.kind)).toEqual([
      "shape-block-order",
    ]);
  });
});
