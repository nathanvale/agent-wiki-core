import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  obsidianNoteSurface,
  parseNoteEditChanges,
  parseNoteFingerprint,
  planNoteEdit,
  publishSection,
  readSection,
} from "agent-wiki-core/notes";
import { familyTableFrom } from "../src/family-table/rules.ts";
import { isHoldableHeaderValue } from "../src/note-contract/header-values/rules.ts";
import { planHeaderFieldWrites } from "../src/note-contract/header-write/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import {
  defaultNoteEditDay,
  noteEditSha256Hex as sha256Hex,
  noteEditUtf8 as utf8,
  parseValidNoteEditChanges as mustParseChanges,
} from "./support/note-edit-fixtures.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";

const paraFamilyTableText = JSON.stringify({
  baseTag: "wiki",
  tagLimit: 4,
  families: [
    {
      family: "project",
      folder: "wiki/projects/",
      familyFields: [
        { name: "serves", valueType: "text", required: false, writer: "owner" },
        {
          name: "updated",
          valueType: "date",
          required: false,
          writer: "owner",
        },
        { name: "area", required: false, writer: "owner" },
        { name: "active_project_limit", required: false, writer: "owner" },
        { name: "note_flag_text", required: false },
        { name: "note_limit_text", required: false },
        {
          name: "status",
          valueType: "enum",
          values: ["seed", "active", "archived"],
          required: false,
        },
        {
          name: "nightly_sync",
          valueType: "text",
          required: false,
          writer: "nightly",
        },
        {
          name: "chapter_stamp",
          valueType: "text",
          required: false,
          writer: "chapter apply",
        },
      ],
      headings: [
        { name: "Outcome", optional: false },
        { name: "Notes", optional: true },
      ],
    },
  ],
});

const baseProjectNote = [
  "---",
  "family: project",
  'title: "Garden Shed"',
  'summary: "Build a dry shed."',
  'created: "2026-10-01"',
  "tags: [wiki]",
  "record_id: project_garden_shed",
  "# owner comment kept verbatim",
  "serves: Home",
  "area: false",
  "active_project_limit: 3",
  "---",
  "",
  "## Outcome",
  "",
  "Tools stay dry.",
  "",
].join("\n");

describe("S1: owner-confirmed header edits and 4B header scalars", () => {
  test("updates owner-written and scalar fields preserving comments and exact SHA-256 fingerprints", () => {
    const baseBytes = utf8(baseProjectNote);
    const outcome = planNoteEdit({
      notePath: "wiki/projects/garden-shed.md",
      noteBytes: baseBytes,
      familyTableText: paraFamilyTableText,
      commandOwnedSections: ["Relationship"],
      changes: mustParseChanges({
        headerWrites: [
          { name: "serves", value: "Property" },
          { name: "updated", value: "2026-12-14" },
          { name: "area", value: true },
          { name: "active_project_limit", value: 5 },
          { name: "note_flag_text", value: "true" },
          { name: "note_limit_text", value: "5" },
        ],
      }),
      day: defaultNoteEditDay,
    });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    const expectedText = [
      "---",
      "family: project",
      'title: "Garden Shed"',
      'summary: "Build a dry shed."',
      'created: "2026-10-01"',
      "tags: [wiki]",
      "record_id: project_garden_shed",
      "# owner comment kept verbatim",
      "serves: Property",
      "updated: 2026-12-14",
      "area: true",
      "active_project_limit: 5",
      'note_flag_text: "true"',
      'note_limit_text: "5"',
      "---",
      "",
      "## Outcome",
      "",
      "Tools stay dry.",
      "",
    ].join("\n");
    expect(outcome.afterText).toBe(expectedText);
    expect<string>(outcome.baseFingerprint).toBe(sha256Hex(baseBytes));
    expect<string>(outcome.afterFingerprint).toBe(
      sha256Hex(utf8(expectedText)),
    );
    expect(outcome.afterBytes).toEqual(utf8(expectedText));
    expect<readonly unknown[]>(outcome.headerChanges).toEqual([
      { name: "serves", kind: "update", before: "Home", after: "Property" },
      { name: "updated", kind: "add", after: "2026-12-14" },
      { name: "area", kind: "update", before: false, after: true },
      { name: "active_project_limit", kind: "update", before: 3, after: 5 },
      { name: "note_flag_text", kind: "add", after: "true" },
      { name: "note_limit_text", kind: "add", after: "5" },
    ]);
  });

  test("removes optional field with null and returns unchanged when writes are no-ops", () => {
    const removed = planNoteEdit({
      notePath: "wiki/projects/garden-shed.md",
      noteBytes: utf8(baseProjectNote),
      familyTableText: paraFamilyTableText,
      commandOwnedSections: [],
      changes: mustParseChanges({
        headerWrites: [{ name: "serves", value: null }],
      }),
      day: defaultNoteEditDay,
    });
    expect(removed.kind).toBe("ready");
    if (removed.kind !== "ready") return;
    expect(removed.afterText).not.toContain("serves:");
    expect<readonly unknown[]>(removed.headerChanges).toEqual([
      { name: "serves", kind: "remove", before: "Home" },
      { name: "updated", kind: "add", after: "2026-12-14" },
    ]);

    const noop = planNoteEdit({
      notePath: "wiki/projects/garden-shed.md",
      noteBytes: utf8(baseProjectNote),
      familyTableText: paraFamilyTableText,
      commandOwnedSections: [],
      changes: mustParseChanges({
        headerWrites: [
          { name: "area", value: false },
          { name: "active_project_limit", value: 3 },
        ],
      }),
      day: defaultNoteEditDay,
    });
    expect(noop.kind).toBe("unchanged");
    if (noop.kind !== "unchanged") return;
    expect<string>(noop.baseFingerprint).toBe(sha256Hex(utf8(baseProjectNote)));
    expect(noop.afterFingerprint).toBe(noop.baseFingerprint);
  });

  test("refuses command-owned writers (nightly and chapter apply) under owner-confirmed", () => {
    for (const field of ["nightly_sync", "chapter_stamp"]) {
      const outcome = planNoteEdit({
        notePath: "wiki/projects/garden-shed.md",
        noteBytes: utf8(baseProjectNote),
        familyTableText: paraFamilyTableText,
        commandOwnedSections: [],
        changes: mustParseChanges({
          headerWrites: [{ name: field, value: "owner-attempt" }],
        }),
        day: defaultNoteEditDay,
      });
      expect(outcome.kind).toBe("refused");
      if (outcome.kind !== "refused") continue;
      expect(outcome.reason).toBe("header-contract-refused");
      expect(outcome.message).toContain("writer");
      expect(outcome.message).toContain("Repair:");
      expect(outcome.message).not.toContain(
        "adjust the header field value to match family-table.json",
      );
      expect(outcome.message).toContain("headerWrites");
    }
  });

  test("refuses all five immutable identity fields and explains that no route changes a note title yet", () => {
    const identityWrites = [
      { name: "title", value: "Renamed Shed" },
      { name: "record_id", value: "project_other" },
      { name: "family", value: "project" },
      { name: "variant", value: "other" },
      { name: "replaced_by", value: "project_new" },
    ] as const;

    for (const write of identityWrites) {
      const outcome = planNoteEdit({
        notePath: "wiki/projects/garden-shed.md",
        noteBytes: utf8(baseProjectNote),
        familyTableText: paraFamilyTableText,
        commandOwnedSections: [],
        changes: mustParseChanges({ headerWrites: [write] }),
        day: defaultNoteEditDay,
      });
      expect(outcome.kind).toBe("refused");
      if (outcome.kind !== "refused") continue;
      expect(outcome.reason).toBe("header-identity-immutable");
      expect(outcome.message).toContain("Repair:");
      if (write.name === "title") {
        expect(outcome.message).toContain("no route changes a note title yet");
      }
    }
  });

  test("refuses non-canonical YAML boolean and number forms in existing headers", () => {
    const nonCanonicalCases: readonly {
      readonly field: "area" | "active_project_limit";
      readonly raw: string;
      readonly next: boolean | number;
    }[] = [
      { field: "area", raw: "True", next: false },
      { field: "area", raw: "yes", next: true },
      { field: "active_project_limit", raw: "05", next: 6 },
      { field: "active_project_limit", raw: "0x10", next: 6 },
      { field: "active_project_limit", raw: "1e5", next: 6 },
      { field: "active_project_limit", raw: "+5", next: 6 },
      { field: "active_project_limit", raw: "5.0", next: 6 },
      { field: "active_project_limit", raw: "-0", next: 6 },
      { field: "active_project_limit", raw: ".inf", next: 6 },
      { field: "active_project_limit", raw: ".nan", next: 6 },
    ];

    const unexpected: string[] = [];
    for (const item of nonCanonicalCases) {
      const note = baseProjectNote.replace(
        item.field === "area" ? "area: false" : "active_project_limit: 3",
        `${item.field}: ${item.raw}`,
      );
      const outcome = planNoteEdit({
        notePath: "wiki/projects/garden-shed.md",
        noteBytes: utf8(note),
        familyTableText: paraFamilyTableText,
        commandOwnedSections: [],
        changes: mustParseChanges({
          headerWrites: [{ name: item.field, value: item.next }],
        }),
        day: defaultNoteEditDay,
      });
      if (
        outcome.kind !== "refused" ||
        outcome.reason !== "header-format-refused" ||
        !outcome.message.includes("Repair:")
      ) {
        unexpected.push(`${item.field}=${item.raw}: ${outcome.kind}`);
      }
    }
    expect(unexpected).toEqual([]);
  });

  test("typed valueType fields still reject boolean and number values", () => {
    const typedRefusals = [
      { name: "serves", value: true },
      { name: "updated", value: 20261214 },
      { name: "status", value: 1 },
    ] as const;

    for (const write of typedRefusals) {
      const outcome = planNoteEdit({
        notePath: "wiki/projects/garden-shed.md",
        noteBytes: utf8(baseProjectNote),
        familyTableText: paraFamilyTableText,
        commandOwnedSections: [],
        changes: mustParseChanges({ headerWrites: [write] }),
        day: defaultNoteEditDay,
      });
      expect(outcome.kind).toBe("refused");
      if (outcome.kind !== "refused") continue;
      expect(outcome.reason).toBe("header-contract-refused");
      expect(outcome.message).toContain("Repair:");
    }
  });

  test("rejects NaN, Infinity, -0, lone surrogates, and invalid inputs in parsers and holdable guard", () => {
    expect(isHoldableHeaderValue(true)).toBe(true);
    expect(isHoldableHeaderValue(0)).toBe(true);
    expect(isHoldableHeaderValue(5)).toBe(true);
    expect(isHoldableHeaderValue(-3.5)).toBe(true);
    expect(isHoldableHeaderValue(Number.NaN)).toBe(false);
    expect(isHoldableHeaderValue(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isHoldableHeaderValue(-0)).toBe(false);
    expect(isHoldableHeaderValue("bad\uD800text")).toBe(false);
    expect(isHoldableHeaderValue(["ok", "bad\uDFFFitem"])).toBe(false);

    const invalidInputs: readonly unknown[] = [
      {},
      { headerWrites: [] },
      { headerWrites: [{ name: "area", value: -0 }] },
      { headerWrites: [{ name: "area", value: Number.NaN }] },
      { headerWrites: [{ name: "serves", value: "bad\uD800text" }] },
      { headerWrites: [{ name: "serves", value: "ok", extra: 1 }] },
      { headerWrites: [{ name: "serves", value: "ok" }], unknownTop: true },
    ];
    for (const raw of invalidInputs) {
      const parsed = parseNoteEditChanges(raw);
      expect(parsed.ok).toBe(false);
    }

    const goodHex = "a".repeat(64);
    expect<string | null>(parseNoteFingerprint(goodHex)).toBe(goodHex);
    expect(parseNoteFingerprint("A".repeat(64))).toBeNull();
    expect(parseNoteFingerprint("abc")).toBeNull();
  });

  test("refuses invalid UTF-8, invalid family table, empty or invalid archetype table, and malformed header", () => {
    const validChanges = mustParseChanges({
      headerWrites: [{ name: "serves", value: "Property" }],
    });

    const badUtf8 = planNoteEdit({
      notePath: "wiki/projects/garden-shed.md",
      noteBytes: new Uint8Array([0xff, 0xfe]),
      familyTableText: paraFamilyTableText,
      commandOwnedSections: [],
      changes: validChanges,
      day: defaultNoteEditDay,
    });
    expect(badUtf8.kind).toBe("refused");
    if (badUtf8.kind === "refused") {
      expect(badUtf8.reason).toBe("note-utf8-invalid");
      expect(badUtf8.message).toContain("Repair:");
    }

    const badFamily = planNoteEdit({
      notePath: "wiki/projects/garden-shed.md",
      noteBytes: utf8(baseProjectNote),
      familyTableText: "{not json",
      commandOwnedSections: [],
      changes: validChanges,
      day: defaultNoteEditDay,
    });
    expect(badFamily.kind).toBe("refused");
    if (badFamily.kind === "refused") {
      expect(badFamily.reason).toBe("family-table-invalid");
      expect(badFamily.message).toContain("Repair:");
    }

    const emptyArchetype = planNoteEdit({
      notePath: "wiki/projects/garden-shed.md",
      noteBytes: utf8(baseProjectNote),
      familyTableText: paraFamilyTableText,
      archetypeTableText: "",
      commandOwnedSections: [],
      changes: validChanges,
      day: defaultNoteEditDay,
    });
    expect(emptyArchetype.kind).toBe("refused");
    if (emptyArchetype.kind === "refused") {
      expect(emptyArchetype.reason).toBe("archetype-table-invalid");
      expect(emptyArchetype.message).toContain("Repair:");
    }

    const noHeader = planNoteEdit({
      notePath: "wiki/projects/garden-shed.md",
      noteBytes: utf8("# Just a heading\n"),
      familyTableText: paraFamilyTableText,
      commandOwnedSections: [],
      changes: validChanges,
      day: defaultNoteEditDay,
    });
    expect(noHeader.kind).toBe("refused");
    if (noHeader.kind === "refused") {
      expect(noHeader.reason).toBe("header-parse-invalid");
      expect(noHeader.message).toContain("Repair:");
    }
  });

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
