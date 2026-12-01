import { describe, expect, test } from "bun:test";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  firstStoreId,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { personNoteFiles, personNoteWikiRoot } from "./support/person-note.ts";
import { testFolder } from "./support/test-folder.ts";

const fixtureCommandIdentity = "fixture-wiki.fixture-block.put";

function personHeaderWiki(): string {
  const folder = testFolder("header-write-wiki-");
  cpSync(personNoteWikiRoot, folder, { recursive: true });
  writeFileSync(
    join(folder, "item-store-id.json"),
    JSON.stringify({ version: 1, storeId: firstStoreId }),
  );
  const tablePath = join(folder, "family-table.json");
  const rawTable = readFileSync(tablePath, "utf8");
  const updatedTable = rawTable
    .replaceAll(
      '"writer": "chapter apply"',
      `"writer": "${fixtureCommandIdentity}"`,
    )
    .replaceAll('"writer": "nightly"', `"writer": "${fixtureCommandIdentity}"`);
  writeFileSync(tablePath, updatedTable);
  const archetypesPath = join(folder, "archetypes.json");
  const rawArchetypes = readFileSync(archetypesPath, "utf8");
  writeFileSync(
    archetypesPath,
    rawArchetypes.replaceAll(
      '"writer": "nightly"',
      `"writer": "${fixtureCommandIdentity}"`,
    ),
  );
  return folder;
}

function baseAdaHeaderFields(): Record<string, unknown> {
  return {
    family: "person",
    summary: "Ada is a friend from the climbing gym.",
    created: "2026-01-10",
    tags: ["wiki", "people"],
    record_id: "person_ada_mercer",
    contact_sources: ["apple:ada-mercer"],
    updated: "2027-02-01",
    status: "active",
    relationship_types: ["friend"],
    next_time: "2027-03-05 · Coffee",
    chapter_closes: "2027-04-01",
    ask_about: ["New route"],
  };
}

function createAdaSurface(
  wikiRoot: string,
  headerFields: Record<string, unknown> = baseAdaHeaderFields(),
) {
  return memoryNoteSurface({
    wikiRoot,
    adapterKeys: true,
    records: [
      {
        recordId: "person_ada_mercer",
        family: "person",
        location: { label: personNoteFiles.ada, href: null },
        title: "Ada Mercer",
        headerFields,
        sections: { "Fixture blocks": [] },
      },
    ],
  });
}

describe("spec X check 3: header field writes through the surface", () => {
  test("fixture-block put updates a field in place, removes an optional field with null, inserts a first last_chapter after updated's place, writes no entry for header fields, and leaves hand edits free of family check findings", async () => {
    const stateHome = newStateHome();
    const wiki = personHeaderWiki();
    const surface = createAdaSurface(wiki);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const headerWrites = [
      { name: "last_chapter", value: "2027-03" },
      { name: "updated", value: "2027-03-10" },
      { name: "next_time", value: null },
    ];
    const run = await cli.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_mercer",
      "--key",
      "2027-03 March",
      "--plain",
      "### 2027-03 March\nMet for coffee after climbing.",
      "--appearance",
      "command",
      "--written-on",
      "2027-03-10",
      "--fields",
      "counted=1",
      "--header-fields",
      JSON.stringify(headerWrites),
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(0);
    const data = readObject(
      run.envelope.result.data,
      "fixture-block put header write data",
      (record) => record,
    );
    expect(data["outcome"]).toBe("written");

    const afterRead = await surface.read("person_ada_mercer", "Fixture blocks");
    expect(afterRead.kind).toBe("read");
    if (afterRead.kind !== "read") return;
    const keys = Object.keys(afterRead.note.context.headerFields);
    expect(keys).toEqual([
      "family",
      "summary",
      "created",
      "tags",
      "record_id",
      "contact_sources",
      "updated",
      "status",
      "relationship_types",
      "last_chapter",
      "chapter_closes",
      "ask_about",
    ]);
    expect(keys.indexOf("last_chapter")).toBeGreaterThan(
      keys.indexOf("updated"),
    );
    expect(afterRead.note.context.headerFields).toEqual({
      family: "person",
      summary: "Ada is a friend from the climbing gym.",
      created: "2026-01-10",
      tags: ["wiki", "people"],
      record_id: "person_ada_mercer",
      contact_sources: ["apple:ada-mercer"],
      updated: "2027-03-10",
      status: "active",
      relationship_types: ["friend"],
      last_chapter: "2027-03",
      chapter_closes: "2027-04-01",
      ask_about: ["New route"],
    });
    expect(
      Object.hasOwn(afterRead.note.context.headerFields, "next_time"),
    ).toBe(false);

    const store = readItemStore(storeSelectionIn(stateHome));
    expect(store.kind).toBe("ok");
    if (store.kind !== "ok") return;
    expect(store.value.blockEntries).toHaveLength(1);
    expect(store.value.blockEntries[0]?.blockKey).toBe("2027-03 March");

    surface.editHeaderField(
      "person_ada_mercer",
      "summary",
      "Ada is a climbing partner edited by hand.",
    );
    const adaPath = join(wiki, personNoteFiles.ada);
    const adaText = readFileSync(adaPath, "utf8");
    const editedAda = adaText.replace(
      /^summary: .+$/m,
      'summary: "Ada is a climbing partner edited by hand."',
    );
    expect(editedAda).not.toBe(adaText);
    writeFileSync(adaPath, editedAda);

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") return;
    expect(checkRun.exitCode).toBe(0);
    const checkData = readObject(
      checkRun.envelope.result.data,
      "family check data",
      (record) => record,
    );
    expect(checkData["findings"]).toEqual([]);
  });

  test("each of spec X's six named bad header writes is refused as invalid-edit with a repair naming the key and rule and changes nothing", async () => {
    const cases: readonly {
      readonly label: string;
      readonly write: { readonly name: string; readonly value: unknown };
      readonly expectedKey: string;
      readonly expectedRule: string;
    }[] = [
      {
        label: "undeclared key",
        write: { name: "mood", value: "bright" },
        expectedKey: "mood",
        expectedRule: "undeclared",
      },
      {
        label: "open_loops as a number",
        write: { name: "open_loops", value: 3 },
        expectedKey: "open_loops",
        expectedRule: "valueType",
      },
      {
        label: "day-first next_time",
        write: { name: "next_time", value: "15-03-2027 · Coffee" },
        expectedKey: "next_time",
        expectedRule: "pattern",
      },
      {
        label: "null summary",
        write: { name: "summary", value: null },
        expectedKey: "summary",
        expectedRule: "required",
      },
      {
        label: "summary not starting with the first name",
        write: { name: "summary", value: "Jordan is a friend from work." },
        expectedKey: "summary",
        expectedRule: "summary-first-word",
      },
      {
        label: "key from the wrong writer",
        write: { name: "status", value: "archived" },
        expectedKey: "status",
        expectedRule: "writer",
      },
    ];

    for (const testCase of cases) {
      const stateHome = newStateHome();
      const wiki = personHeaderWiki();
      const initialHeaders = baseAdaHeaderFields();
      const surface = createAdaSurface(wiki, { ...initialHeaders });
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        noteSurface: () => surface,
        commandOwnedSections: ["Fixture blocks"],
      });

      const run = await cli.inProcess([
        "fixture-block",
        "put",
        "--wiki",
        wiki,
        "--record",
        "person_ada_mercer",
        "--key",
        "2027-03 March",
        "--plain",
        "### 2027-03 March\nShould not land.",
        "--header-fields",
        JSON.stringify([testCase.write]),
      ]);
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode).not.toBe(0);
      expect(run.envelope.message).toContain("invalid-edit");
      expect(run.envelope.message).toContain(testCase.expectedKey);
      expect(run.envelope.message).toContain(testCase.expectedRule);

      const afterRead = await surface.read(
        "person_ada_mercer",
        "Fixture blocks",
      );
      expect(afterRead.kind).toBe("read");
      if (afterRead.kind !== "read") return;
      expect(afterRead.note.blocks).toEqual([]);
      expect(afterRead.note.context.headerFields).toEqual(initialHeaders);
      expect(Object.keys(afterRead.note.context.headerFields)).toEqual(
        Object.keys(initialHeaders),
      );
    }
  });

  test("prepare refuses impossible calendar date in next_time, missing required key in result, and surface-unsupported field; preflight detects external header edits", async () => {
    const wiki = personHeaderWiki();
    const surface = memoryNoteSurface({
      wikiRoot: wiki,
      unsupportedHeaderFields: ["quiet_on_record"],
      records: [
        {
          recordId: "person_ada_mercer",
          family: "person",
          location: { label: personNoteFiles.ada, href: null },
          headerFields: baseAdaHeaderFields(),
          sections: { "Fixture blocks": [] },
        },
        {
          recordId: "person_incomplete",
          family: "person",
          location: { label: "wiki/people/ada-incomplete.md", href: null },
          headerFields: {
            family: "person",
            summary: "Ada is missing status.",
            created: "2026-01-10",
            tags: ["wiki", "people"],
            record_id: "person_incomplete",
          },
          sections: { "Fixture blocks": [] },
        },
      ],
    });

    const baseRead = await surface.read("person_ada_mercer", "Fixture blocks");
    expect(baseRead.kind).toBe("read");
    if (baseRead.kind !== "read") return;

    const badDay = surface.prepare({
      base: baseRead.note,
      edit: [],
      headerFields: [{ name: "next_time", value: "2027-02-30 · Coffee" }],
      privacy: "normal",
      intentKey: "bad-day",
      commandIdentity: fixtureCommandIdentity,
    });
    expect(badDay.kind).toBe("refused");
    if (badDay.kind === "refused") {
      expect(badDay.fault.kind).toBe("invalid-edit");
      expect(badDay.fault.repair).toContain("next_time");
      expect(badDay.fault.repair).toContain("leadingDate");
    }

    const unsupported = surface.prepare({
      base: baseRead.note,
      edit: [],
      headerFields: [
        {
          name: "quiet_on_record",
          value: "nothing recorded for 10 days, usually 5",
        },
      ],
      privacy: "normal",
      intentKey: "unsupported-field",
      commandIdentity: fixtureCommandIdentity,
    });
    expect(unsupported.kind).toBe("refused");
    if (unsupported.kind === "refused") {
      expect(unsupported.fault.kind).toBe("invalid-edit");
      expect(unsupported.fault.repair).toContain("quiet_on_record");
    }

    const incompleteRead = await surface.read(
      "person_incomplete",
      "Fixture blocks",
    );
    expect(incompleteRead.kind).toBe("read");
    if (incompleteRead.kind !== "read") return;
    const missingRequired = surface.prepare({
      base: incompleteRead.note,
      edit: [],
      headerFields: [{ name: "updated", value: "2027-03-10" }],
      privacy: "normal",
      intentKey: "missing-required",
      commandIdentity: fixtureCommandIdentity,
    });
    expect(missingRequired.kind).toBe("refused");
    if (missingRequired.kind === "refused") {
      expect(missingRequired.fault.kind).toBe("invalid-edit");
      expect(missingRequired.fault.repair).toContain("status");
      expect(missingRequired.fault.repair).toContain("required");
    }

    const validPrepared = surface.prepare({
      base: baseRead.note,
      edit: [],
      headerFields: [{ name: "updated", value: "2027-03-10" }],
      privacy: "normal",
      intentKey: "preflight-header-conflict",
      commandIdentity: fixtureCommandIdentity,
    });
    expect(validPrepared.kind).toBe("ok");
    if (validPrepared.kind !== "ok") return;

    surface.editHeaderField("person_ada_mercer", "updated", "2027-03-09");
    const preflight = await surface.preflight(validPrepared.prepared);
    expect(preflight.kind).toBe("refused");
    if (preflight.kind === "refused") {
      expect(preflight.fault.kind).toBe("conflict");
    }
  });
});
