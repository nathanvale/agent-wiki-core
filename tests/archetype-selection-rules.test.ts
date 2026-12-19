import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { checkRecords } from "../src/family/rules.ts";
import { familyTableFrom } from "../src/family-table/rules.ts";
import { planHeaderFieldWrites } from "../src/note-contract/header-write/rules.ts";
import type { NoteRead, SectionRead } from "../src/note-surface/rules.ts";
import { composedArchetypeFor } from "../src/relationship/archetypes/composed/rules.ts";
import {
  type ArchetypeSelection,
  selectRecordArchetypes,
  selectRecordChapterLength,
} from "../src/relationship/archetypes/selection/rules.ts";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import {
  archetypeFieldMapOf,
  sectionHeaderContractFindings,
} from "../src/relationship/chapter-apply/read-back.ts";
import { notePrivacyLevelForWiki } from "../src/relationship/privacy/check.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonTable,
} from "./support/relationship.ts";

const selectionTableText = JSON.stringify({
  formatVersion: 1,
  archetypes: {
    neighbour: {
      version: 1,
      about: "A neighbour on the street.",
      privacyLevel: "normal",
      chapterLength: "quarterly",
      sections: [],
      kinds: [],
      questions: [],
    },
    friend: {
      version: 1,
      about: "A friend with shared stories.",
      privacyLevel: "normal",
      chapterLength: "quarterly",
      sections: [],
      kinds: [],
      questions: [],
      fields: [
        {
          name: "ask_about",
          means: "Open topics to raise next time.",
          valueType: "list",
          required: false,
          writer: "owner",
        },
      ],
    },
    partner: {
      version: 1,
      about: "Shared home life.",
      privacyLevel: "high",
      chapterLength: "monthly",
      sections: [],
      kinds: [],
      questions: [],
    },
    "old-role": {
      version: 1,
      about: "Retired archetype kept for log history.",
      privacyLevel: "normal",
      sections: [],
      kinds: [],
      questions: [],
      retired: true,
      fields: [
        {
          name: "legacy_note",
          means: "Retired archetype field.",
          valueType: "text",
          required: false,
          writer: "owner",
        },
      ],
    },
  },
  relationshipDefaults: {
    friend: ["neighbour"],
    "close-friend": ["neighbour"],
    partner: ["partner"],
  },
});

function parsedPersonTable() {
  const outcome = familyTableFrom(relationshipPersonTable);
  if (!outcome.ok) throw new Error(outcome.detail);
  return outcome.table;
}

function parsedPersonFamily() {
  const family = parsedPersonTable().families[0];
  if (family === undefined) throw new Error("Expected person family");
  return family;
}

function selectionArchetypeTable() {
  const parsed = parseArchetypeTable({ rawText: selectionTableText });
  if (parsed.kind !== "valid") {
    throw new Error("Expected valid archetype table");
  }
  return parsed.table;
}

async function remotePersonNoteRead(
  wikiRoot: string,
  headerFields: Readonly<Record<string, unknown>>,
  label = "Remote / Ada Mercer",
): Promise<NoteRead> {
  const surface = memoryNoteSurface({
    wikiRoot,
    adapterKeys: true,
    profile: {
      surface: "remote-memory",
      notes: "remote",
      publication: "recoverable-steps",
      folding: "available",
      history: "store-only",
    },
    records: [
      {
        recordId: "person_ada",
        family: "person",
        location: { label, href: null },
        title: "Ada Mercer",
        headerFields,
        sections: { Relationship: [] },
      },
    ],
  });
  const read = await surface.read("person_ada", "Relationship");
  if (read.kind !== "read") throw new Error("Expected memory surface read");
  return read.note;
}

describe("P1-1, P1-2, P2-1, and P2-4 regressions", () => {
  test("P1-1: header write refuses when note names a retired or unknown archetype instead of writing its fields", () => {
    const familyTable = parsedPersonTable();
    const archetypeTable = selectionArchetypeTable();
    const baseFields = {
      family: "person",
      title: "Ada Mercer",
      summary: "Ada coordinates the tool shed.",
      created: "2026-10-01",
      tags: ["example-wiki"],
      record_id: "person_ada",
    };

    const retiredWrite = planHeaderFieldWrites({
      notePath: "wiki/people/ada-mercer.md",
      baseHeaderFields: { ...baseFields, archetypes: ["old-role"] },
      writes: [{ name: "legacy_note", value: "Still written" }],
      writer: { kind: "owner-confirmed" },
      table: familyTable,
      archetypeTable,
    });
    expect(retiredWrite.ok).toBe(false);
    if (retiredWrite.ok) throw new Error("Expected retired refusal");
    expect(retiredWrite.refusal.rule).toBe("archetype-retired");
    expect(retiredWrite.refusal.repair).toContain("old-role");
    expect(retiredWrite.refusal.repair).toContain("Repair:");

    const unknownWrite = planHeaderFieldWrites({
      notePath: "wiki/people/ada-mercer.md",
      baseHeaderFields: { ...baseFields, archetypes: ["ghost-role"] },
      writes: [{ name: "summary", value: "Ada still coordinates the shed." }],
      writer: { kind: "command", commandIdentity: "wiki.chapter.apply" },
      table: familyTable,
      archetypeTable,
    });
    expect(unknownWrite.ok).toBe(false);
    if (unknownWrite.ok) throw new Error("Expected unknown refusal");
    expect(unknownWrite.refusal.rule).toBe("archetype-unknown");
    expect(unknownWrite.refusal.repair).toContain("ghost-role");
    expect(unknownWrite.refusal.repair).toContain("Repair:");
  });

  test("P1-2a: invalid family-table.json refuses in notePrivacyLevelForWiki instead of dropping to normal", async () => {
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {},
      extraFiles: { "archetypes.json": selectionTableText },
    });
    writeFileSync(join(wiki, "family-table.json"), "{ invalid json", "utf8");

    const outcome = notePrivacyLevelForWiki({
      wikiRoot: wiki,
      recordId: "person_ada",
      note: await remotePersonNoteRead(wiki, {
        family: "person",
        relationship_types: ["partner"],
      }),
      relationship: defaultCombinedRelationshipSettings,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error("Expected invalid family-table refusal");
    expect(outcome.message).toContain("family-table.json");
    expect(outcome.message).toContain("Repair:");
  });

  test("P1-2b: high privacy from relationship_types plus listedFamily stays high in notePrivacyLevelForWiki", async () => {
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {},
      extraFiles: { "archetypes.json": selectionTableText },
    });

    const outcome = notePrivacyLevelForWiki({
      wikiRoot: wiki,
      recordId: "person_ada",
      note: await remotePersonNoteRead(wiki, {
        relationship_types: ["partner"],
      }),
      relationship: defaultCombinedRelationshipSettings,
      listedFamily: "person",
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error(outcome.message);
    expect(outcome.noteLevel).toBe("high");
  });

  test("P2-1: malformed selection with named archetype plus its field omits misleading orphan finding", () => {
    const findings = checkRecords(
      [
        {
          path: "wiki/people/ada-mercer.md",
          family: "person",
          title: "Ada Mercer",
          summary: "Ada coordinates the tool shed.",
          created: "2026-10-01",
          tags: ["example-wiki"],
          variant: null,
          replacedBy: null,
          aliases: [],
          recordId: "person_ada",
          recordIdReading: { kind: "id", recordId: "person_ada" },
          headerFields: {
            family: "person",
            title: "Ada Mercer",
            summary: "Ada coordinates the tool shed.",
            created: "2026-10-01",
            tags: ["example-wiki"],
            record_id: "person_ada",
            archetypes: ["friend", "ghost-role"],
            ask_about: ["Check the garden shed lock"],
            mystery_field: "still undeclared",
          },
          text: "---\nfamily: person\n---\n\n## Context\n\nNeighbour.\n\n## Evidence\n\n- Note.\n",
        },
      ],
      parsedPersonTable(),
      undefined,
      { kind: "valid", table: selectionArchetypeTable() },
    );

    expect(
      findings.map((finding) => `${finding.check}:${finding.kind}`),
    ).toEqual([
      "base-fields:header-field-invalid",
      "archetype:archetype-unknown",
    ]);
    expect(findings[0]?.detail).toContain("mystery_field");
    expect(findings[0]?.detail).not.toContain("ask_about");
    expect(findings[1]?.detail).toContain("ghost-role");
  });

  test("P2-4: read-back header validation accepts composed archetype fields from context", async () => {
    const personFamily = parsedPersonFamily();
    const headerFields: Record<string, unknown> = {
      family: "person",
      title: "Ada Mercer",
      summary: "Ada coordinates the tool shed.",
      created: "2026-10-01",
      tags: ["example-wiki"],
      record_id: "person_ada",
      archetypes: ["friend"],
      ask_about: ["Check the garden shed lock"],
    };
    const composed = composedArchetypeFor({
      headerFields,
      family: personFamily,
      table: selectionArchetypeTable(),
    });
    expect(composed.kind).toBe("composed");
    if (composed.kind !== "composed") throw new Error("Expected composed");

    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {},
    });
    const section: SectionRead = {
      note: await remotePersonNoteRead(
        wiki,
        headerFields,
        "wiki/people/ada-mercer.md",
      ),
      entries: new Map(),
      leftNote: [],
      pending: null,
    };
    const findings = sectionHeaderContractFindings(
      { surface: { profile: { notes: "files" } } },
      section,
      {
        family: personFamily,
        archetypeFields: archetypeFieldMapOf(composed.composed),
      },
    );
    expect(findings).toEqual([]);
  });
});

describe("P2-5: direct in-process unit tests for selectRecordArchetypes and selectRecordChapterLength", () => {
  test("selectRecordArchetypes covers selected (note and relationship_types) and none branches", () => {
    const personFamily = parsedPersonFamily();
    const untypedFamily = { ...personFamily, familyFields: [] };
    const table = selectionArchetypeTable();

    const fromNote: ArchetypeSelection = selectRecordArchetypes({
      headerFields: {
        archetypes: ["partner", "friend"],
        relationship_types: ["friend"],
      },
      family: personFamily,
      table,
    });
    expect(fromNote.kind).toBe("selected");
    if (fromNote.kind === "selected") {
      expect(fromNote.names.map(String)).toEqual(["partner", "friend"]);
      expect(fromNote.from).toBe("note");
    }

    const fromDefaults: ArchetypeSelection = selectRecordArchetypes({
      headerFields: {
        relationship_types: ["friend", "partner", "close-friend"],
      },
      family: personFamily,
      table,
    });
    expect(fromDefaults.kind).toBe("selected");
    if (fromDefaults.kind === "selected") {
      expect(fromDefaults.names.map(String)).toEqual(["neighbour", "partner"]);
      expect(fromDefaults.from).toBe("relationship_types");
    }

    expect(
      selectRecordArchetypes({ headerFields: {}, family: personFamily, table }),
    ).toEqual({ kind: "none", names: [], from: "none" });
    expect(
      selectRecordArchetypes({
        headerFields: { relationship_types: ["acquaintance"] },
        family: personFamily,
        table,
      }),
    ).toEqual({ kind: "none", names: [], from: "none" });
    expect(
      selectRecordArchetypes({
        headerFields: { relationship_types: ["friend"] },
        family: personFamily,
        table: null,
      }),
    ).toEqual({ kind: "none", names: [], from: "none" });
    expect(
      selectRecordArchetypes({
        headerFields: { relationship_types: ["friend"] },
        family: untypedFamily,
        table,
      }),
    ).toEqual({ kind: "none", names: [], from: "none" });
  });

  test("selectRecordArchetypes covers every malformed branch", () => {
    const personFamily = parsedPersonFamily();
    const untypedFamily = { ...personFamily, familyFields: [] };
    const table = selectionArchetypeTable();

    expect(
      selectRecordArchetypes({
        headerFields: { archetypes: "friend" },
        family: personFamily,
        table,
      }).kind,
    ).toBe("malformed");
    expect(
      selectRecordArchetypes({
        headerFields: { archetypes: [] },
        family: personFamily,
        table,
      }).kind,
    ).toBe("malformed");

    const duplicate = selectRecordArchetypes({
      headerFields: { archetypes: ["friend", "friend"] },
      family: personFamily,
      table,
    });
    expect(duplicate.kind).toBe("malformed");
    if (duplicate.kind === "malformed") {
      expect(duplicate.findings[0].detail).toContain("duplicate member");
    }

    const nonString = selectRecordArchetypes({
      headerFields: { archetypes: [42, "friend", "line1\nline2"] },
      family: personFamily,
      table,
    });
    expect(nonString.kind).toBe("malformed");
    if (nonString.kind === "malformed") {
      expect(nonString.findings.length).toBe(2);
      expect(nonString.findings[0].detail).toContain("42");
    }

    const unknown = selectRecordArchetypes({
      headerFields: { archetypes: ["ghost-role"] },
      family: personFamily,
      table,
    });
    expect(unknown.kind).toBe("malformed");
    if (unknown.kind === "malformed") {
      expect(unknown.findings[0].kind).toBe("archetype-unknown");
    }

    const retired = selectRecordArchetypes({
      headerFields: { archetypes: ["old-role"] },
      family: personFamily,
      table,
    });
    expect(retired.kind).toBe("malformed");
    if (retired.kind === "malformed") {
      expect(retired.findings[0].kind).toBe("archetype-retired");
    }

    const undeclared = selectRecordArchetypes({
      headerFields: { archetypes: ["friend"] },
      family: untypedFamily,
      table,
    });
    expect(undeclared.kind).toBe("malformed");
    if (undeclared.kind === "malformed") {
      expect(undeclared.findings[0].detail).toContain("undeclared");
    }
  });

  test("selectRecordChapterLength covers selected, none, and malformed branches", () => {
    const personFamily = parsedPersonFamily();
    const untypedFamily = { ...personFamily, familyFields: [] };

    expect(
      selectRecordChapterLength({
        headerFields: { chapter_length: "monthly" },
        family: personFamily,
      }),
    ).toEqual({ kind: "selected", value: "monthly" });
    expect(
      selectRecordChapterLength({
        headerFields: { chapter_length: "quarterly" },
        family: personFamily,
      }),
    ).toEqual({ kind: "selected", value: "quarterly" });
    expect(
      selectRecordChapterLength({ headerFields: {}, family: personFamily }),
    ).toEqual({ kind: "none" });
    expect(
      selectRecordChapterLength({
        headerFields: { chapter_length: "monthly" },
        family: untypedFamily,
      }).kind,
    ).toBe("malformed");
    expect(
      selectRecordChapterLength({
        headerFields: { chapter_length: 12 },
        family: personFamily,
      }).kind,
    ).toBe("malformed");

    const invalidEnum = selectRecordChapterLength({
      headerFields: { chapter_length: "weekly" },
      family: personFamily,
    });
    expect(invalidEnum.kind).toBe("malformed");
    if (invalidEnum.kind === "malformed") {
      expect(invalidEnum.detail).toContain("values");
      expect(invalidEnum.detail).toContain("Repair:");
    }
  });
});
