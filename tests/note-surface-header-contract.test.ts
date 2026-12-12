import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { MemoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  baseAdaHeaderFields,
  createAdaSurface,
  personHeaderWiki,
} from "./support/header-writes.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";

function patchFamilyTable(
  wiki: string,
  patch: Readonly<Record<string, unknown>>,
): void {
  const tablePath = join(wiki, "family-table.json");
  const parsed = readObject(
    JSON.parse(readFileSync(tablePath, "utf8")),
    "family-table.json",
    (record) => record,
  );
  writeFileSync(tablePath, JSON.stringify({ ...parsed, ...patch }, null, 2));
}

async function runFixtureHeaderWrite(options: {
  readonly wiki: string;
  readonly surface: MemoryNoteSurface;
  readonly recordId?: string;
  readonly headerFields: readonly {
    readonly name: string;
    readonly value: unknown;
  }[];
  readonly privacy?: "normal" | "high" | "strictest";
}) {
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: newStateHome() },
    ingestion: true,
    noteSurface: () => options.surface,
    commandOwnedSections: ["Fixture blocks"],
  });
  return cli.inProcess([
    "fixture-block",
    "put",
    "--wiki",
    options.wiki,
    "--record",
    options.recordId ?? "person_ada_mercer",
    "--key",
    "2027-03 March",
    "--plain",
    "### 2027-03 March\nHeader write check.",
    ...(options.privacy === undefined ? [] : ["--privacy", options.privacy]),
    "--header-fields",
    JSON.stringify(options.headerFields),
  ]);
}

function familyFreeSurface(
  wiki: string,
  headerFields: Readonly<Record<string, unknown>>,
  family = "",
): MemoryNoteSurface {
  return memoryNoteSurface({
    wikiRoot: wiki,
    adapterKeys: true,
    records: [
      {
        recordId: "note_standalone",
        family,
        location: { label: "wiki/notes/standalone.md", href: null },
        title: "Standalone",
        headerFields,
        sections: { "Fixture blocks": [] },
      },
    ],
  });
}

describe("spec X check 3: header contract ownership and error handling", () => {
  test("malformed family-table.json refuses header writes as unavailable and changes nothing", async () => {
    const wiki = personHeaderWiki("header-contract-wiki-");
    writeFileSync(join(wiki, "family-table.json"), "{ malformed json");
    const initialHeaders = baseAdaHeaderFields();
    const surface = createAdaSurface(wiki, { ...initialHeaders });

    const run = await runFixtureHeaderWrite({
      wiki,
      surface,
      headerFields: [
        { name: "undeclared_bogus", value: "nope" },
        { name: "summary", value: null },
      ],
    });
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).not.toBe(0);
    expect(run.envelope.message).toContain("unavailable");
    expect(run.envelope.message).toContain("family-table.json");
    expect(run.envelope.message).toContain("Invalid JSON");

    const afterRead = await surface.read("person_ada_mercer", "Fixture blocks");
    expect(afterRead.kind).toBe("read");
    if (afterRead.kind !== "read") return;
    expect(afterRead.note.blocks).toEqual([]);
    expect(afterRead.note.context.headerFields).toEqual(initialHeaders);
    expect(Object.keys(afterRead.note.context.headerFields)).toEqual(
      Object.keys(initialHeaders),
    );
  });

  test("malformed archetypes.json refuses header writes as unavailable and changes nothing", async () => {
    const wiki = personHeaderWiki("header-contract-wiki-");
    writeFileSync(join(wiki, "archetypes.json"), "{ malformed json");
    const initialHeaders = baseAdaHeaderFields();
    const surface = createAdaSurface(wiki, { ...initialHeaders });

    const run = await runFixtureHeaderWrite({
      wiki,
      surface,
      headerFields: [{ name: "ask_about", value: ["Updated question"] }],
    });
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).not.toBe(0);
    expect(run.envelope.message).toContain("unavailable");
    expect(run.envelope.message).toContain("archetypes.json");
    expect(run.envelope.message).toContain("Invalid JSON");

    const afterRead = await surface.read("person_ada_mercer", "Fixture blocks");
    expect(afterRead.kind).toBe("read");
    if (afterRead.kind !== "read") return;
    expect(afterRead.note.blocks).toEqual([]);
    expect(afterRead.note.context.headerFields).toEqual(initialHeaders);
    expect(Object.keys(afterRead.note.context.headerFields)).toEqual(
      Object.keys(initialHeaders),
    );
  });

  test("missing archetypes.json stays no extras and allows non-extra header writes", async () => {
    const wiki = personHeaderWiki("header-contract-wiki-");
    rmSync(join(wiki, "archetypes.json"));
    const initialHeaders = baseAdaHeaderFields();
    delete initialHeaders["ask_about"];
    const surface = createAdaSurface(wiki, { ...initialHeaders });

    const run = await runFixtureHeaderWrite({
      wiki,
      surface,
      headerFields: [{ name: "updated", value: "2027-03-10" }],
    });
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const afterRead = await surface.read("person_ada_mercer", "Fixture blocks");
    expect(afterRead.kind).toBe("read");
    if (afterRead.kind !== "read") return;
    expect(afterRead.note.context.headerFields["updated"]).toBe("2027-03-10");
  });

  test("from-folder familyHeader with non-wiki record label resolves family from surface record and orders new keys by contract", async () => {
    const wiki = personHeaderWiki("header-contract-wiki-");
    patchFamilyTable(wiki, { familyHeader: "from-folder" });
    const initialHeaders = baseAdaHeaderFields();
    delete initialHeaders["family"];
    const surface = createAdaSurface(
      wiki,
      { ...initialHeaders },
      "custom/ada-mercer.md",
    );

    const run = await runFixtureHeaderWrite({
      wiki,
      surface,
      headerFields: [
        { name: "last_chapter", value: "2027-03" },
        { name: "updated", value: "2027-03-10" },
      ],
    });
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const afterRead = await surface.read("person_ada_mercer", "Fixture blocks");
    expect(afterRead.kind).toBe("read");
    if (afterRead.kind !== "read") return;
    const keys = Object.keys(afterRead.note.context.headerFields);
    expect(afterRead.note.context.headerFields["updated"]).toBe("2027-03-10");
    expect(afterRead.note.context.headerFields["last_chapter"]).toBe("2027-03");
    expect(keys.indexOf("last_chapter")).toBeGreaterThan(
      keys.indexOf("updated"),
    );
    expect(keys.indexOf("last_chapter")).toBeLessThan(
      keys.indexOf("chapter_closes"),
    );
  });

  test("strictest privacy refuses before header validation with privacy-refused", async () => {
    const wiki = personHeaderWiki("header-contract-wiki-");
    const initialHeaders = baseAdaHeaderFields();
    const surface = createAdaSurface(wiki, { ...initialHeaders });

    const run = await runFixtureHeaderWrite({
      wiki,
      surface,
      privacy: "strictest",
      headerFields: [{ name: "mood", value: "bright" }],
    });
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).not.toBe(0);
    expect(run.envelope.message).toContain("privacy-refused");
    expect(run.envelope.message).not.toContain("invalid-edit");

    const afterRead = await surface.read("person_ada_mercer", "Fixture blocks");
    expect(afterRead.kind).toBe("read");
    if (afterRead.kind !== "read") return;
    expect(afterRead.note.blocks).toEqual([]);
    expect(afterRead.note.context.headerFields).toEqual(initialHeaders);
  });

  test("publishSection passes header writes through to an uncontracted in-memory surface without refusing them itself", async () => {
    const wiki = personHeaderWiki("header-contract-wiki-");
    const initialHeaders = baseAdaHeaderFields();
    const surface = createAdaSurface(undefined, { ...initialHeaders });

    const run = await runFixtureHeaderWrite({
      wiki,
      surface,
      headerFields: [{ name: "mood", value: "bright" }],
    });
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const afterRead = await surface.read("person_ada_mercer", "Fixture blocks");
    expect(afterRead.kind).toBe("read");
    if (afterRead.kind !== "read") return;
    expect(afterRead.note.context.headerFields["mood"]).toBe("bright");
  });

  test("header writes on a family-free note succeed without requiring family", async () => {
    const wiki = personHeaderWiki("header-contract-wiki-");
    patchFamilyTable(wiki, { familyFreeFolders: ["notes"] });
    const surface = memoryNoteSurface({
      wikiRoot: wiki,
      adapterKeys: true,
      records: [
        {
          recordId: "note_standalone",
          family: "",
          location: { label: "wiki/notes/standalone.md", href: null },
          title: "Standalone",
          headerFields: {
            summary: "Original standalone note.",
            created: "2026-01-10",
            tags: ["wiki"],
          },
          sections: { "Fixture blocks": [] },
        },
      ],
    });

    const run = await runFixtureHeaderWrite({
      wiki,
      surface,
      recordId: "note_standalone",
      headerFields: [{ name: "summary", value: "Updated standalone note." }],
    });
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const afterRead = await surface.read("note_standalone", "Fixture blocks");
    expect(afterRead.kind).toBe("read");
    if (afterRead.kind !== "read") return;
    expect(afterRead.note.context.headerFields["summary"]).toBe(
      "Updated standalone note.",
    );
    expect(Object.hasOwn(afterRead.note.context.headerFields, "family")).toBe(
      false,
    );
  });

  test("writing tags on a family-free note inserts tags after created in contract order", async () => {
    const wiki = personHeaderWiki("header-contract-wiki-");
    patchFamilyTable(wiki, {
      familyFreeFolders: ["wiki/notes/"],
      baseTag: null,
      discoveryTags: null,
    });
    const surface = familyFreeSurface(wiki, {
      title: "Standalone",
      summary: "Standalone note.",
      created: "2026-01-10",
    });

    const run = await runFixtureHeaderWrite({
      wiki,
      surface,
      recordId: "note_standalone",
      headerFields: [{ name: "tags", value: ["notes"] }],
    });
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const afterRead = await surface.read("note_standalone", "Fixture blocks");
    expect(afterRead.kind).toBe("read");
    if (afterRead.kind !== "read") return;
    expect(Object.keys(afterRead.note.context.headerFields)).toEqual([
      "title",
      "summary",
      "created",
      "tags",
    ]);
    expect(afterRead.note.context.headerFields["tags"]).toEqual(["notes"]);
  });

  test("every family-free base key written alone lands at its contract place", async () => {
    const expectedContractOrder = [
      "family",
      "title",
      "summary",
      "created",
      "tags",
      "record_id",
      "aliases",
      "replaced_by",
    ] as const;
    const sampleValues: Readonly<
      Record<(typeof expectedContractOrder)[number], string | readonly string[]>
    > = {
      family: "person",
      title: "Standalone",
      summary: "Standalone note.",
      created: "2026-01-10",
      tags: ["notes"],
      record_id: "note_standalone",
      aliases: ["Standalone alias"],
      replaced_by: "wiki/notes/replacement.md",
    };

    const wiki = personHeaderWiki("header-contract-wiki-");
    patchFamilyTable(wiki, {
      familyFreeFolders: ["wiki/notes/"],
      baseTag: null,
      discoveryTags: null,
    });

    for (const targetKey of expectedContractOrder) {
      const initialHeaders: Record<string, unknown> = {};
      for (const key of expectedContractOrder) {
        if (key === targetKey || key === "family") continue;
        initialHeaders[key] = sampleValues[key];
      }
      const expectedKeys = expectedContractOrder.filter(
        (key) => key === targetKey || Object.hasOwn(initialHeaders, key),
      );
      const surface = familyFreeSurface(wiki, initialHeaders);

      const run = await runFixtureHeaderWrite({
        wiki,
        surface,
        recordId: "note_standalone",
        headerFields: [{ name: targetKey, value: sampleValues[targetKey] }],
      });
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);

      const afterRead = await surface.read("note_standalone", "Fixture blocks");
      expect(afterRead.kind).toBe("read");
      if (afterRead.kind !== "read") return;
      expect(Object.keys(afterRead.note.context.headerFields)).toEqual(
        expectedKeys,
      );
    }
  });

  test("family writes on a family-free note accept declared families, refuse undeclared ones naming declared families, and allow null removal", async () => {
    const wiki = personHeaderWiki("header-contract-wiki-");
    patchFamilyTable(wiki, {
      familyFreeFolders: ["wiki/notes/"],
      baseTag: null,
      discoveryTags: null,
    });
    const baseStandalone = {
      title: "Standalone",
      summary: "Standalone note.",
      created: "2026-01-10",
    };

    const addSurface = familyFreeSurface(wiki, baseStandalone);
    const addRun = await runFixtureHeaderWrite({
      wiki,
      surface: addSurface,
      recordId: "note_standalone",
      headerFields: [{ name: "family", value: "person" }],
    });
    expect(addRun.kind).toBe("envelope");
    if (addRun.kind !== "envelope") return;
    expect(addRun.exitCode, addRun.envelope.message).toBe(0);
    const afterAdd = await addSurface.read("note_standalone", "Fixture blocks");
    expect(afterAdd.kind).toBe("read");
    if (afterAdd.kind !== "read") return;
    expect(afterAdd.note.context.headerFields["family"]).toBe("person");
    expect(Object.keys(afterAdd.note.context.headerFields)).toEqual([
      "family",
      "title",
      "summary",
      "created",
    ]);

    const badSurface = familyFreeSurface(wiki, baseStandalone);
    const badRun = await runFixtureHeaderWrite({
      wiki,
      surface: badSurface,
      recordId: "note_standalone",
      headerFields: [{ name: "family", value: "unknown" }],
    });
    expect(badRun.kind).toBe("envelope");
    if (badRun.kind !== "envelope") return;
    expect(badRun.exitCode, badRun.envelope.message).not.toBe(0);
    expect(badRun.envelope.message).toContain("invalid-edit");
    expect(badRun.envelope.message).toContain("family");
    expect(badRun.envelope.message).toContain("person");
    expect(badRun.envelope.message).not.toContain('expected family ""');
    const afterBad = await badSurface.read("note_standalone", "Fixture blocks");
    expect(afterBad.kind).toBe("read");
    if (afterBad.kind !== "read") return;
    expect(Object.hasOwn(afterBad.note.context.headerFields, "family")).toBe(
      false,
    );

    const removeSurface = familyFreeSurface(
      wiki,
      { family: "person", ...baseStandalone },
      "person",
    );
    const removeRun = await runFixtureHeaderWrite({
      wiki,
      surface: removeSurface,
      recordId: "note_standalone",
      headerFields: [{ name: "family", value: null }],
    });
    expect(removeRun.kind).toBe("envelope");
    if (removeRun.kind !== "envelope") return;
    expect(removeRun.exitCode, removeRun.envelope.message).toBe(0);
    const afterRemove = await removeSurface.read(
      "note_standalone",
      "Fixture blocks",
    );
    expect(afterRemove.kind).toBe("read");
    if (afterRemove.kind !== "read") return;
    expect(Object.hasOwn(afterRemove.note.context.headerFields, "family")).toBe(
      false,
    );
  });
});
