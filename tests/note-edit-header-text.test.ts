import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  obsidianNoteSurface,
  publishSection,
  readSection,
} from "agent-wiki-core/notes";
import { familyTableFrom } from "../src/family-table/rules.ts";
import { planHeaderFieldWrites } from "../src/note-contract/header-write/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";

describe("S1: owner-confirmed header edits and 4B header scalars", () => {
  test("refuses lone surrogates on typed and base header fields in planHeaderFieldWrites and publishSection", async () => {
    const commandTable = familyTableFrom({
      baseTag: "wiki",
      families: [
        {
          family: "project",
          folder: "wiki/projects/",
          familyFields: [
            {
              name: "serves",
              valueType: "text",
              required: false,
              writer: "chapter apply",
            },
          ],
          headings: [{ name: "Outcome", optional: false }],
        },
      ],
    });
    expect(commandTable.ok).toBe(true);
    if (!commandTable.ok) return;
    const baseFields = {
      family: "project",
      title: "Garden Shed",
      summary: "Build a dry shed.",
      created: "2026-10-01",
      tags: ["wiki"],
      record_id: "project_garden_shed",
    };

    for (const key of ["serves", "summary"] as const) {
      const plan = planHeaderFieldWrites({
        notePath: "wiki/projects/garden-shed.md",
        baseHeaderFields: baseFields,
        writes: [{ name: key, value: "bad\uD800x" }],
        writer: { kind: "command", commandIdentity: "wiki.chapter.apply" },
        table: commandTable.table,
        archetypeTable: null,
      });
      expect(plan.ok).toBe(false);
      if (!plan.ok) {
        expect(plan.refusal.key).toBe(key);
        expect(plan.refusal.rule).toBe("valueType");
      }
    }

    const noteRelativePath = "wiki/people/ada-example.md";
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "",
        ),
      },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const beforeDisk = readFileSync(noteFullPath, "utf8");
    const access = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      noteSurface: ({ wikiRoot, families }) =>
        obsidianNoteSurface({ wikiRoot, families }),
      commandOwnedSections: ["Fixture blocks"],
    }).sectionAccessFor(wiki);
    const read = await readSection(
      access,
      "person_ada_example",
      "Fixture blocks",
    );
    expect(read.kind).toBe("read");
    if (read.kind !== "read") return;
    const baseEdit = [
      {
        kind: "put" as const,
        block: {
          key: "2027-03 March",
          plain: "### 2027-03 March\nBody.",
          appearance: { kind: "draft" as const },
        },
      },
    ];
    expect(
      publishSection(access, {
        base: read.section,
        edit: baseEdit,
        headerFields: [{ name: "summary", value: "Ada example updated." }],
        fields: { "2027-03 March": "counted=1" },
        privacy: "normal",
        commandIdentity: "fixture-wiki.fixture-block.put",
      }).kind,
    ).toBe("ready");

    const refusedPublish = publishSection(access, {
      base: read.section,
      edit: baseEdit,
      headerFields: [{ name: "summary", value: "Ada bad\uD800x" }],
      fields: { "2027-03 March": "counted=1" },
      privacy: "normal",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(refusedPublish.kind).toBe("refused");
    if (refusedPublish.kind === "refused") {
      expect(refusedPublish.fault.kind).toBe("invalid-edit");
      expect(refusedPublish.fault.repair).toContain("valueType");
    }
    expect(readFileSync(noteFullPath, "utf8")).toBe(beforeDisk);
  });
});
