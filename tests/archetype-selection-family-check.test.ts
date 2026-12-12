import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { familyTableFrom } from "../src/family-table/rules.ts";
import { checkRecords } from "../src/family/rules.ts";
import { effectiveFamilyOf } from "../src/relationship/archetypes/selection/rules.ts";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import { notePrivacyLevelForWiki } from "../src/relationship/privacy/check.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { parseNote } from "agent-wiki-core/notes";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { parseJsonRecord, readString } from "./support/json.ts";
import {
  loadArchetypeTable,
  selectedPersonArchetypes,
} from "./support/person-note.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import {
  root,
  spawnCliJson,
  spawnCoreCliJson,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const cliTimeout = testTimeoutForCommands(8);
const highPartnerTableText = JSON.stringify({
  formatVersion: 1,
  archetypes: {
    partner: {
      version: 1,
      about: "Shared home life.",
      privacyLevel: "high",
      chapterLength: "monthly",
      sections: [],
      kinds: [],
      questions: [],
    },
  },
  relationshipDefaults: {
    partner: ["partner"],
  },
});

function parsedPersonTable() {
  const outcome = familyTableFrom(relationshipPersonTable);
  if (!outcome.ok) throw new Error("Expected valid family table");
  return outcome.table;
}

function parsedHighPartnerTable() {
  const parsed = parseArchetypeTable({ rawText: highPartnerTableText });
  if (parsed.kind !== "valid") throw new Error("Expected valid table");
  return parsed.table;
}

function logRow(
  id: string,
  date: string,
  week: string,
  kind: string,
  refs: string,
): string {
  return [
    id,
    date,
    week,
    "person_ada",
    kind,
    `Entry ${id}.`,
    "-",
    "chat:msg-1",
    refs,
    "-",
    "normal",
    "-",
  ].join("\t");
}

function patchAdaNote(
  wiki: string,
  replacements: readonly (readonly [string, string])[],
): void {
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  let content = readFileSync(notePath, "utf8");
  for (const [target, replacement] of replacements) {
    content = content.replace(target, replacement);
  }
  writeFileSync(notePath, content, "utf8");
}

describe("unknown explicit family refusal", () => {
  test("effectiveFamilyOf distinguishes unknown explicit family from absent family header", () => {
    const table = parsedPersonTable();
    const declared = effectiveFamilyOf(table, {
      path: "Remote / Ada",
      headerFields: { family: "person" },
    });
    expect(declared.kind).toBe("resolved");
    if (declared.kind === "resolved") {
      expect(declared.family?.family).toBe("person");
    }

    const unknownRemote = effectiveFamilyOf(table, {
      path: "Remote / Ada",
      headerFields: { family: "unknown_fam" },
      listedFamily: "person",
    });
    expect(unknownRemote.kind).toBe("unknown-family");
    if (unknownRemote.kind === "unknown-family") {
      expect(unknownRemote.familyName).toBe("unknown_fam");
      expect(unknownRemote.detail).toContain("Repair:");
    }

    const unknownLocal = effectiveFamilyOf(table, {
      path: "wiki/people/ada-mercer.md",
      headerFields: { family: "unknown_fam" },
      listedFamily: "person",
    });
    expect(unknownLocal.kind).toBe("unknown-family");

    const absentHeader = effectiveFamilyOf(table, {
      path: "Remote / Ada",
      headerFields: {},
      listedFamily: "person",
    });
    expect(absentHeader.kind).toBe("resolved");
    if (absentHeader.kind === "resolved") {
      expect(absentHeader.family?.family).toBe("person");
    }

    const blankHeader = effectiveFamilyOf(table, {
      path: "Remote / Ada",
      headerFields: { family: "" },
      listedFamily: "person",
    });
    expect(blankHeader).toEqual({ kind: "resolved", family: null });
    expect(
      effectiveFamilyOf(null, {
        path: "Remote / Ada",
        headerFields: { family: "unknown_fam" },
      }),
    ).toEqual({ kind: "resolved", family: null });
  });

  test(
    "unknown explicit family header with relationship_types refuses notePrivacyLevelForWiki and chapter plan instead of composing normal",
    async () => {
      const wiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {},
        extraFiles: { "archetypes.json": highPartnerTableText },
      });
      const surface = memoryNoteSurface({
        wikiRoot: wiki,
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
            location: { label: "Remote / Ada Mercer", href: null },
            title: "Ada Mercer",
            headerFields: {
              family: "unknown_fam",
              relationship_types: ["partner"],
            },
            sections: { Relationship: [] },
          },
        ],
      });
      const read = await surface.read("person_ada", "Relationship");
      if (read.kind !== "read") throw new Error("Expected read");

      const privacy = notePrivacyLevelForWiki({
        wikiRoot: wiki,
        recordId: "person_ada",
        note: read.note,
        listedFamily: "person",
        relationship: defaultCombinedRelationshipSettings,
      });
      expect(privacy.ok).toBe(false);
      if (!privacy.ok) {
        expect(privacy.message).toContain("unknown_fam");
        expect(privacy.message).toContain("Repair:");
      }

      const seeded = await writeRecordedBlocks([]);
      writeFileSync(
        join(seeded.wiki, "archetypes.json"),
        highPartnerTableText,
        "utf8",
      );
      patchAdaNote(seeded.wiki, [
        ["family: person\n", "family: unknown_fam\n"],
        [
          'record_id: "person_ada"\n',
          'record_id: "person_ada"\nrelationship_types:\n  - partner\n',
        ],
      ]);
      const planRun = spawnCliJson(
        consumerCliPath,
        ["chapter", "plan", "--wiki", seeded.wiki, "--record", "person_ada"],
        {
          timeoutMilliseconds: cliTimeout,
          extraEnv: {
            XDG_STATE_HOME: seeded.stateHome,
            FIXTURE_WIKI_INGESTION: "on",
            FIXTURE_WIKI_RELATIONSHIP: "on",
            FIXTURE_WIKI_CLOCK: "2026-05-15T12:00:00Z",
            FIXTURE_WIKI_CHAPTER_LENGTH: "quarterly",
          },
        },
      );
      expect(planRun.exitCode, `${planRun.stderr}${planRun.stdout}`).toBe(3);
      const envelope = parseJsonRecord(planRun.stdout, "chapter plan envelope");
      const message = readString(envelope["message"], "envelope.message");
      expect(message).toContain("unknown_fam");
      expect(message).toContain("Repair:");
    },
    cliTimeout,
  );
});

describe("weekly-log-check chapter_length override", () => {
  test("quarterly chapter_length note override over monthly archetype uses quarterly open window in family check", async () => {
    const seedWithHeader = async (extraHeader: string) => {
      const seeded = await writeRecordedBlocks([
        {
          key: "2026-01 Q1 Jan to Mar",
          plain: approvedChapterPlainWith(
            "2026-01 Q1 Jan to Mar · Winter notes",
            "1 Jan to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
          ),
          appearance: "approved",
          fields: chapterFields({
            window: "2026-01-01 to 2026-03-31 Europe/Lisbon",
            counted: "12 texts",
            approved: "2026-04-01 by Ada",
          }),
        },
      ]);
      writeFileSync(
        join(seeded.wiki, "archetypes.json"),
        highPartnerTableText,
        "utf8",
      );
      patchAdaNote(seeded.wiki, [
        [
          'record_id: "person_ada"\n',
          `record_id: "person_ada"\n${extraHeader}`,
        ],
      ]);
      const logFolder = join(seeded.wiki, "weekly-log");
      mkdirSync(logFolder, { recursive: true });
      writeFileSync(
        join(logFolder, "2026.tsv"),
        `${[
          weeklyLogHeader,
          logRow("L1", "2026-01-10", "2026-W02", "conflict", "-"),
          logRow("L2", "2026-05-05", "2026-W19", "conflict", "-"),
          logRow("L3", "2026-05-15", "2026-W20", "pattern-confirmed", "L1, L2"),
        ].join("\n")}\n`,
        "utf8",
      );
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: seeded.stateHome },
        ingestion: true,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          chapterLength: "quarterly",
          clock: () => new Date("2026-05-15T12:00:00Z"),
        },
      });
      const outcome = await cli.inProcess([
        "family",
        "check",
        "--wiki",
        seeded.wiki,
      ]);
      expect(outcome.kind).toBe("envelope");
      if (outcome.kind !== "envelope") throw new Error("Expected envelope");
      return readFamilyCheckFindings(outcome.envelope.result.data);
    };

    const quarterlyOverride = await seedWithHeader(
      "archetypes:\n  - partner\nchapter_length: quarterly\n",
    );
    expect(quarterlyOverride).toEqual([]);

    const monthlyDefault = await seedWithHeader("archetypes:\n  - partner\n");
    expect(monthlyDefault.map((f) => f.kind)).toEqual([
      "pattern-refs-one-window",
    ]);
    expect(monthlyDefault[0]?.detail).toContain("outside any detector span");
  });
});

describe("family check selection findings retention", () => {
  test("reports archetypes on a family-free note, retains untyped relationship_types findings, and never duplicates typed person findings", () => {
    const familyFreeTable = familyTableFrom({
      ...relationshipPersonTable,
      familyFreeFolders: ["wiki/inbox/", "wiki/notes/"],
    });
    if (!familyFreeTable.ok) throw new Error("Expected valid family table");
    const archetypeTable = {
      kind: "valid" as const,
      table: parsedHighPartnerTable(),
    };

    const familyFreeNote = parseNote(
      "wiki/notes/solo.md",
      [
        "---",
        'title: "Solo note"',
        'summary: "A family-free note."',
        'created: "2026-10-01"',
        "tags: [example-wiki]",
        "archetypes:",
        "  - partner",
        "---",
        "",
        "Body text.",
        "",
      ].join("\n"),
    );
    const familyFreeFindings = checkRecords(
      [familyFreeNote],
      familyFreeTable.table,
      undefined,
      archetypeTable,
    );
    expect(familyFreeFindings.map((f) => `${f.check}:${f.kind}`)).toEqual([
      "base-fields:header-field-invalid",
    ]);
    expect(familyFreeFindings[0]?.detail).toContain('"archetypes"');
    expect(familyFreeFindings[0]?.detail).toContain("undeclared");

    const familyFreeAbsent = checkRecords(
      [familyFreeNote],
      familyFreeTable.table,
      undefined,
      { kind: "absent" },
    );
    expect(familyFreeAbsent.map((f) => `${f.check}:${f.kind}`)).toEqual([
      "base-fields:header-field-invalid",
    ]);

    const untypedTable = familyTableFrom({
      ...relationshipPersonTable,
      families: [
        {
          ...relationshipPersonTable.families[0],
          familyFields: [{ name: "relationship_types", value: "[]" }],
        },
      ],
    });
    if (!untypedTable.ok) throw new Error("Expected valid untyped table");
    const badRelNote = parseNote(
      "wiki/people/ada-mercer.md",
      [
        "---",
        "family: person",
        'title: "Ada Mercer"',
        'summary: "Ada coordinates community garden plots."',
        'created: "2026-10-01"',
        "tags: [example-wiki]",
        'record_id: "person_ada"',
        "relationship_types: partner",
        "---",
        "",
        "## Context",
        "",
        "Ada is a neighbour.",
        "",
        "## Evidence",
        "",
        "- Initial note.",
        "",
      ].join("\n"),
    );
    const untypedFindings = checkRecords(
      [badRelNote],
      untypedTable.table,
      undefined,
      archetypeTable,
    );
    expect(untypedFindings.map((f) => `${f.check}:${f.kind}`)).toEqual([
      "base-fields:header-field-invalid",
    ]);
    expect(untypedFindings[0]?.detail).toContain('"relationship_types"');

    const typedFindings = checkRecords(
      [badRelNote],
      familyFreeTable.table,
      undefined,
      archetypeTable,
    );
    expect(typedFindings.map((f) => `${f.check}:${f.kind}`)).toEqual([
      "base-fields:header-field-invalid",
    ]);
  });

  test(
    "family check CLI reports undeclared archetypes on a family-free note",
    () => {
      const wiki = familyWikiFixture({
        table: {
          ...relationshipPersonTable,
          familyFreeFolders: ["wiki/inbox/", "wiki/notes/"],
        },
        notes: {
          "wiki/notes/solo.md": [
            "---",
            'title: "Solo note"',
            'summary: "A family-free note."',
            'created: "2026-10-01"',
            "tags: [example-wiki]",
            "archetypes:",
            "  - partner",
            "---",
            "",
            "Body text.",
            "",
          ].join("\n"),
        },
        extraFiles: { "archetypes.json": highPartnerTableText },
      });
      const run = spawnCoreCliJson(["family", "check", "--wiki", wiki], {
        timeoutMilliseconds: cliTimeout,
      });
      expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(0);
      const envelope = parseJsonRecord(run.stdout, "family check envelope");
      const result = envelope["result"];
      if (typeof result !== "object" || result === null) {
        throw new Error("Expected result object");
      }
      const findings = readFamilyCheckFindings(
        Object.fromEntries(Object.entries(result))["data"],
      );
      expect(findings.map((f) => `${f.check}:${f.kind}`)).toEqual([
        "base-fields:header-field-invalid",
      ]);
      expect(findings[0]?.detail).toContain('"archetypes"');
    },
    cliTimeout,
  );
});

describe("selectedPersonArchetypes helper", () => {
  test("returns selected names, returns empty for none, and throws on malformed selection", () => {
    const table = loadArchetypeTable();
    expect(
      selectedPersonArchetypes({ archetypes: ["partner"] }, table),
    ).toEqual(["partner"]);
    expect(selectedPersonArchetypes({}, table)).toEqual([]);
    expect(() =>
      selectedPersonArchetypes({ archetypes: ["ghost-archetype"] }, table),
    ).toThrow("ghost-archetype");
    expect(() =>
      selectedPersonArchetypes({ relationship_types: "partner" }, table),
    ).toThrow("relationship_types");
  });
});
