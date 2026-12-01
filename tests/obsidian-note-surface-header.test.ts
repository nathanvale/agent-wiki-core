import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  fixtureCommandIdentity,
  personHeaderWiki,
} from "./support/header-writes.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { personNoteFiles } from "./support/person-note.ts";
import { currentUtcDay } from "./support/seal-check.ts";

function personNoteWithoutLastChapter(eol: "\n" | "\r\n" = "\n"): string {
  return [
    "---",
    "family: person",
    'summary: "Ada is a friend from the climbing gym."',
    'created: "2026-01-10"',
    "tags: [wiki, people]",
    "record_id: person_ada_mercer",
    'contact_sources: ["apple:ada-mercer"]',
    'updated: "2027-02-01"',
    "status: active",
    "relationship_types: [friend]",
    'next_time: "2027-03-05 · Coffee"',
    'chapter_closes: "2027-04-01"',
    'ask_about: ["New route"]',
    "---",
    "",
    "## Fixture blocks",
    "",
    "## My notes",
    "",
    "- Keep my hand-written note untouched.",
    "",
  ].join(eol);
}

describe("spec Z check 10: header fields written into a note's front matter", () => {
  test("quotes summary with colon and link, keeps lists as one-line flow lists, places first last_chapter at its contract position, and leaves invalid writes byte for byte unchanged", async () => {
    const stateHome = newStateHome();
    const wiki = personHeaderWiki("obsidian-header-check10-");
    const adaPath = join(wiki, personNoteFiles.ada);
    writeFileSync(adaPath, personNoteWithoutLastChapter(), "utf8");

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: (mount) => obsidianNoteSurface(mount),
      commandOwnedSections: ["Fixture blocks"],
    });

    const headerWrites = [
      {
        name: "summary",
        value: "Ada: steady friend, see [[Climbing Gym]]",
      },
      {
        name: "ask_about",
        value: ["Check: route, gear", "[[Climbing Gym]]", "crag-guide"],
      },
      { name: "last_chapter", value: "2027-03" },
      { name: "updated", value: "2027-03-10" },
      { name: "next_time", value: null },
      {
        name: "quiet_on_record",
        value: "nothing recorded for 41 days, usually 30",
      },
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
      currentUtcDay(),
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

    const diskAfterWrite = readFileSync(adaPath, "utf8");
    const frontMatterMatch = /^---\n([\s\S]*?)\n---/.exec(diskAfterWrite);
    expect(frontMatterMatch).not.toBeNull();
    const frontMatter = frontMatterMatch?.[1] ?? "";
    expect(frontMatter).not.toContain("\t");
    const frontMatterLines = frontMatter.split("\n");
    expect(frontMatterLines).toEqual([
      "family: person",
      'summary: "Ada: steady friend, see [[Climbing Gym]]"',
      'created: "2026-01-10"',
      "tags: [wiki, people]",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated: "2027-03-10"',
      "status: active",
      "relationship_types: [friend]",
      'last_chapter: "2027-03"',
      'chapter_closes: "2027-04-01"',
      'quiet_on_record: "nothing recorded for 41 days, usually 30"',
      'ask_about: ["Check: route, gear", "[[Climbing Gym]]", crag-guide]',
    ]);

    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const readAfter = await surface.read("person_ada_mercer", "Fixture blocks");
    expect(readAfter.kind).toBe("read");
    if (readAfter.kind !== "read") return;
    expect(readAfter.note.context.headerFields["summary"]).toBe(
      "Ada: steady friend, see [[Climbing Gym]]",
    );
    expect(readAfter.note.context.headerFields["ask_about"]).toEqual([
      "Check: route, gear",
      "[[Climbing Gym]]",
      "crag-guide",
    ]);
    expect(readAfter.note.context.headerFields["last_chapter"]).toBe("2027-03");
    expect(
      Object.hasOwn(readAfter.note.context.headerFields, "next_time"),
    ).toBe(false);

    const bytesBeforeInvalid = readFileSync(adaPath);
    const invalidCases = [
      { name: "mood", value: "bright" },
      { name: "updated", value: "2027-02-30" },
      { name: "summary", value: "Wrong first word." },
      { name: "status", value: null },
    ];
    for (const badWrite of invalidCases) {
      const prepared = surface.prepare({
        base: readAfter.note,
        edit: readAfter.note.blocks.map((block) => ({ kind: "keep", block })),
        headerFields: [badWrite],
        privacy: "normal",
        intentKey: `invalid-${badWrite.name}`,
        commandIdentity: fixtureCommandIdentity,
      });
      expect(prepared.kind).toBe("refused");
      if (prepared.kind === "refused") {
        expect(prepared.fault.kind).toBe("invalid-edit");
      }
      expect(readFileSync(adaPath).equals(bytesBeforeInvalid)).toBe(true);
    }
  });

  test("preserves untouched bytes, comments, untouched block lists, quoting, and CRLF line endings, and reads block lists as Obsidian writes them", async () => {
    const wiki = personHeaderWiki("obsidian-header-preserve-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initialCrlf = [
      "---",
      "family: person",
      "# Summary comment stays",
      "summary: 'Ada is a friend from climbing.'",
      "created: 2026-01-10",
      "tags:",
      "  - wiki",
      "  - people",
      "",
      "# Contact section comment stays",
      "record_id: person_ada_mercer",
      "contact_sources:",
      '  - "apple:ada-mercer"',
      'updated: "2027-02-01"',
      "status: active",
      "relationship_types: [friend]",
      'chapter_closes: "2027-04-01"',
      "ask_about:",
      '  - "Old: question"',
      "  - Second item",
      "---",
      "",
      "## Fixture blocks",
      "",
      "## My notes",
      "",
      "Body with CRLF.",
      "",
    ].join("\r\n");
    writeFileSync(adaPath, initialCrlf, "utf8");

    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const base = await surface.read("person_ada_mercer", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    expect(base.note.context.headerFields["tags"]).toEqual(["wiki", "people"]);
    expect(base.note.context.headerFields["contact_sources"]).toEqual([
      "apple:ada-mercer",
    ]);
    expect(base.note.context.headerFields["ask_about"]).toEqual([
      "Old: question",
      "Second item",
    ]);

    const prepared = surface.prepare({
      base: base.note,
      edit: [],
      headerFields: [
        { name: "updated", value: "2027-03-10" },
        { name: "last_chapter", value: "2027-03" },
        { name: "ask_about", value: ["New: item, [[Note]]"] },
      ],
      privacy: "normal",
      intentKey: "preserve-crlf-and-comments",
      commandIdentity: fixtureCommandIdentity,
    });
    expect(prepared.kind).toBe("ok");
    if (prepared.kind !== "ok") return;

    const published = await surface.publish(prepared.prepared, {
      operationId: "op-preserve",
      commandIdentity: fixtureCommandIdentity,
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => Promise.resolve(),
    });
    expect(published.kind).toBe("written");

    const expectedCrlf = [
      "---",
      "family: person",
      "# Summary comment stays",
      "summary: 'Ada is a friend from climbing.'",
      "created: 2026-01-10",
      "tags:",
      "  - wiki",
      "  - people",
      "",
      "# Contact section comment stays",
      "record_id: person_ada_mercer",
      "contact_sources:",
      '  - "apple:ada-mercer"',
      'updated: "2027-03-10"',
      "status: active",
      "relationship_types: [friend]",
      'last_chapter: "2027-03"',
      'chapter_closes: "2027-04-01"',
      'ask_about: ["New: item, [[Note]]"]',
      "---",
      "",
      "## Fixture blocks",
      "",
      "## My notes",
      "",
      "Body with CRLF.",
      "",
    ].join("\r\n");
    expect(readFileSync(adaPath, "utf8")).toBe(expectedCrlf);

    const afterRead = await surface.read("person_ada_mercer", "Fixture blocks");
    expect(afterRead.kind).toBe("read");
    if (afterRead.kind !== "read") return;
    const deleteBlockList = surface.prepare({
      base: afterRead.note,
      edit: [],
      headerFields: [{ name: "ask_about", value: null }],
      privacy: "normal",
      intentKey: "delete-optional-list",
      commandIdentity: fixtureCommandIdentity,
    });
    expect(deleteBlockList.kind).toBe("ok");
    if (deleteBlockList.kind !== "ok") return;
    const afterDelete = await surface.publish(deleteBlockList.prepared, {
      operationId: "op-delete-list",
      commandIdentity: fixtureCommandIdentity,
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => Promise.resolve(),
    });
    expect(afterDelete.kind).toBe("written");
    expect(readFileSync(adaPath, "utf8")).toBe(
      expectedCrlf.replace('ask_about: ["New: item, [[Note]]"]\r\n', ""),
    );
  });

  test("header-only writes keep plain lowercase words bare and use atomic compare-before-rename", async () => {
    const wiki = personHeaderWiki("obsidian-header-atomic-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = personNoteWithoutLastChapter();
    writeFileSync(adaPath, initial, "utf8");

    const externalText = `${initial}External line.\n`;
    const racingSurface = createObsidianNoteSurface(
      { wikiRoot: wiki, families: ["person"] },
      {
        beforeRename() {
          writeFileSync(adaPath, externalText, "utf8");
        },
      },
    );

    const base = await racingSurface.read(
      "person_ada_mercer",
      "Fixture blocks",
    );
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const prepared = racingSurface.prepare({
      base: base.note,
      edit: [],
      headerFields: [{ name: "updated", value: "2027-03-11" }],
      privacy: "normal",
      intentKey: "atomic-header-race",
      commandIdentity: fixtureCommandIdentity,
    });
    expect(prepared.kind).toBe("ok");
    if (prepared.kind !== "ok") return;

    const raced = await racingSurface.publish(prepared.prepared, {
      operationId: "op-header-race",
      commandIdentity: fixtureCommandIdentity,
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => Promise.resolve(),
    });
    expect(raced.kind).toBe("unconfirmed");
    expect(readFileSync(adaPath, "utf8")).toBe(externalText);
    const peopleDir = join(wiki, "wiki/people");
    expect(readdirSync(peopleDir).some((name) => name.endsWith(".tmp"))).toBe(
      false,
    );

    const normalSurface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const reread = await normalSurface.read(
      "person_ada_mercer",
      "Fixture blocks",
    );
    expect(reread.kind).toBe("read");
    if (reread.kind !== "read") return;

    const noop = normalSurface.prepare({
      base: reread.note,
      edit: [],
      headerFields: [{ name: "updated", value: "2027-02-01" }],
      privacy: "normal",
      intentKey: "header-noop",
      commandIdentity: fixtureCommandIdentity,
    });
    expect(noop.kind).toBe("ok");
    if (noop.kind !== "ok") return;
    expect(noop.prepared.changed).toBe(false);
    const unchanged = await normalSurface.publish(noop.prepared, {
      operationId: "op-header-noop",
      commandIdentity: fixtureCommandIdentity,
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => Promise.resolve(),
    });
    expect(unchanged.kind).toBe("unchanged");
    expect(readFileSync(adaPath, "utf8")).toBe(externalText);

    const tablePath = join(wiki, "family-table.json");
    writeFileSync(
      tablePath,
      readFileSync(tablePath, "utf8").replaceAll(
        '"writer": "owner"',
        `"writer": "${fixtureCommandIdentity}"`,
      ),
    );
    const bareBase = await normalSurface.read(
      "person_ada_mercer",
      "Fixture blocks",
    );
    expect(bareBase.kind).toBe("read");
    if (bareBase.kind !== "read") return;
    const barePrepared = normalSurface.prepare({
      base: bareBase.note,
      edit: [],
      headerFields: [
        { name: "status", value: "archived" },
        { name: "chapter_length", value: "monthly" },
        { name: "tags", value: ["wiki"] },
        { name: "archetypes", value: ["parent", "care"] },
      ],
      privacy: "normal",
      intentKey: "bare-plain-words",
      commandIdentity: fixtureCommandIdentity,
    });
    expect(barePrepared.kind).toBe("ok");
    if (barePrepared.kind !== "ok") return;
    const barePublished = await normalSurface.publish(barePrepared.prepared, {
      operationId: "op-bare-words",
      commandIdentity: fixtureCommandIdentity,
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => Promise.resolve(),
    });
    expect(barePublished.kind).toBe("written");
    const diskBare = readFileSync(adaPath, "utf8");
    expect(diskBare).toContain("\nstatus: archived\n");
    expect(diskBare).toContain("\nchapter_length: monthly\n");
    expect(diskBare).toContain("\ntags: [wiki]\n");
    expect(diskBare).toContain("\narchetypes: [parent, care]\n");
  });
});
