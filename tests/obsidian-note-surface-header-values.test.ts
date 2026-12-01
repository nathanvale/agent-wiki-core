import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { HeaderFieldWrite } from "agent-wiki-core/notes";
import { verifyProducedFrontMatter } from "../src/note-surface/obsidian-header.ts";
import {
  fixtureCommandIdentity,
  personHeaderWiki,
} from "./support/header-writes.ts";
import { personNoteFiles } from "./support/person-note.ts";

async function publishObsidianHeaderWrites(
  wiki: string,
  headerFields: readonly HeaderFieldWrite[],
  intentKey: string,
) {
  const surface = obsidianNoteSurface({
    wikiRoot: wiki,
    families: ["person"],
  });
  const base = await surface.read("person_ada_mercer", "Fixture blocks");
  expect(base.kind).toBe("read");
  if (base.kind !== "read") {
    throw new Error("Expected note read to succeed.");
  }
  const prepared = surface.prepare({
    base: base.note,
    edit: [],
    headerFields,
    privacy: "normal",
    intentKey,
    commandIdentity: fixtureCommandIdentity,
  });
  if (prepared.kind !== "ok") {
    return { prepared, published: null };
  }
  const published = await surface.publish(prepared.prepared, {
    operationId: `op-${intentKey}`,
    commandIdentity: fixtureCommandIdentity,
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  return { prepared, published };
}

function noteWithFrontMatterLines(frontMatterLines: readonly string[]): string {
  return [
    "---",
    ...frontMatterLines,
    "---",
    "",
    "## Fixture blocks",
    "",
    "## My notes",
    "",
    "- Keep my hand-written note untouched.",
    "",
  ].join("\n");
}

describe("spec Z check 10: multi-line header values, shared record_id rule, and numeric keys", () => {
  test("updating or removing a block scalar whose indented line starts with # removes the whole value and keeps a column-0 comment", async () => {
    const wiki = personHeaderWiki("obsidian-header-block-scalar-hash-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = noteWithFrontMatterLines([
      "family: person",
      "summary: |",
      "  Ada is a friend from climbing.",
      "  #family climbing",
      "# Keep this column-0 comment",
      'created: "2026-01-10"',
      "tags: [wiki, people]",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated: "2027-02-01"',
      "status: active",
      "relationship_types: [friend]",
      "next_time: |",
      "  2027-03-05",
      "  #coffee plan",
    ]);
    writeFileSync(adaPath, initial, "utf8");

    const { prepared, published } = await publishObsidianHeaderWrites(
      wiki,
      [
        { name: "summary", value: "Ada: steady climbing friend." },
        { name: "next_time", value: null },
      ],
      "block-scalar-hash-lines",
    );
    expect(prepared.kind).toBe("ok");
    expect(published?.kind).toBe("written");
    expect(readFileSync(adaPath, "utf8")).toBe(
      noteWithFrontMatterLines([
        "family: person",
        'summary: "Ada: steady climbing friend."',
        "# Keep this column-0 comment",
        'created: "2026-01-10"',
        "tags: [wiki, people]",
        "record_id: person_ada_mercer",
        'contact_sources: ["apple:ada-mercer"]',
        'updated: "2027-02-01"',
        "status: active",
        "relationship_types: [friend]",
      ]),
    );
  });

  test("updating or removing a multi-line double-quoted value whose last line starts with # replaces the whole value", async () => {
    const wiki = personHeaderWiki("obsidian-header-quoted-hash-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = noteWithFrontMatterLines([
      "family: person",
      'summary: "Ada is a friend',
      '  #climbing"',
      'created: "2026-01-10"',
      "tags: [wiki, people]",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated: "2027-02-01"',
      "status: active",
      "relationship_types: [friend]",
      'next_time: "2027-03-05',
      '  #coffee"',
    ]);
    writeFileSync(adaPath, initial, "utf8");

    const { prepared, published } = await publishObsidianHeaderWrites(
      wiki,
      [
        { name: "summary", value: "Ada: bouldering partner." },
        { name: "next_time", value: null },
      ],
      "quoted-multiline-hash-line",
    );
    expect(prepared.kind).toBe("ok");
    expect(published?.kind).toBe("written");
    expect(readFileSync(adaPath, "utf8")).toBe(
      noteWithFrontMatterLines([
        "family: person",
        'summary: "Ada: bouldering partner."',
        'created: "2026-01-10"',
        "tags: [wiki, people]",
        "record_id: person_ada_mercer",
        'contact_sources: ["apple:ada-mercer"]',
        'updated: "2027-02-01"',
        "status: active",
        "relationship_types: [friend]",
      ]),
    );
  });

  test('updating or removing a block list with - "#tag" or an indented # continuation line replaces the whole list', async () => {
    const wiki = personHeaderWiki("obsidian-header-block-list-hash-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = noteWithFrontMatterLines([
      "family: person",
      'summary: "Ada is a friend from climbing."',
      'created: "2026-01-10"',
      "tags:",
      "  - wiki",
      '  - "#tag"',
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated: "2027-02-01"',
      "status: active",
      "relationship_types: [friend]",
      "ask_about:",
      '  - "#tag"',
      "  - |",
      "    Climb",
      "    #family",
    ]);
    writeFileSync(adaPath, initial, "utf8");

    const { prepared, published } = await publishObsidianHeaderWrites(
      wiki,
      [
        { name: "tags", value: ["wiki", "people"] },
        { name: "ask_about", value: ["New route"] },
      ],
      "block-list-hash-continuation",
    );
    expect(prepared.kind).toBe("ok");
    expect(published?.kind).toBe("written");
    expect(readFileSync(adaPath, "utf8")).toBe(
      noteWithFrontMatterLines([
        "family: person",
        'summary: "Ada is a friend from climbing."',
        'created: "2026-01-10"',
        "tags: [wiki, people]",
        "record_id: person_ada_mercer",
        'contact_sources: ["apple:ada-mercer"]',
        'updated: "2027-02-01"',
        "status: active",
        "relationship_types: [friend]",
        'ask_about: ["New route"]',
      ]),
    );
  });

  test("inserting a key after an untouched multi-line key whose last line starts with # places the new key after the full value", async () => {
    const wiki = personHeaderWiki("obsidian-header-untouched-multiline-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = noteWithFrontMatterLines([
      "family: person",
      'summary: "Ada is a friend from climbing."',
      'created: "2026-01-10"',
      "tags: [wiki, people]",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated: "2027-02-01"',
      "status: active",
      "relationship_types:",
      '  - "friend',
      '    #climbing"',
      'chapter_closes: "2027-04-01"',
    ]);
    writeFileSync(adaPath, initial, "utf8");

    const { prepared, published } = await publishObsidianHeaderWrites(
      wiki,
      [{ name: "last_chapter", value: "2027-03" }],
      "insert-after-untouched-multiline",
    );
    expect(prepared.kind).toBe("ok");
    expect(published?.kind).toBe("written");
    expect(readFileSync(adaPath, "utf8")).toBe(
      noteWithFrontMatterLines([
        "family: person",
        'summary: "Ada is a friend from climbing."',
        'created: "2026-01-10"',
        "tags: [wiki, people]",
        "record_id: person_ada_mercer",
        'contact_sources: ["apple:ada-mercer"]',
        'updated: "2027-02-01"',
        "status: active",
        "relationship_types:",
        '  - "friend',
        '    #climbing"',
        'last_chapter: "2027-03"',
        'chapter_closes: "2027-04-01"',
      ]),
    );
  });

  test("both surfaces refuse changing or removing record_id and allow setting record_id to its current value as unchanged", async () => {
    const wiki = personHeaderWiki("obsidian-header-shared-record-id-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = noteWithFrontMatterLines([
      "family: person",
      'summary: "Ada is a friend from climbing."',
      'created: "2026-01-10"',
      "tags: [wiki, people]",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated: "2027-02-01"',
      "status: active",
      "relationship_types: [friend]",
    ]);
    writeFileSync(adaPath, initial, "utf8");

    const sameObsidian = await publishObsidianHeaderWrites(
      wiki,
      [{ name: "record_id", value: "person_ada_mercer" }],
      "obsidian-same-record-id",
    );
    expect(sameObsidian.prepared.kind).toBe("ok");
    if (sameObsidian.prepared.kind === "ok") {
      expect(sameObsidian.prepared.prepared.changed).toBe(false);
    }
    expect(sameObsidian.published?.kind).toBe("unchanged");
    expect(readFileSync(adaPath, "utf8")).toBe(initial);

    const memory = memoryNoteSurface({
      wikiRoot: wiki,
      records: [
        {
          recordId: "person_ada_mercer",
          family: "person",
          location: { label: personNoteFiles.ada, href: null },
          headerFields: {
            family: "person",
            summary: "Ada is a friend from climbing.",
            created: "2026-01-10",
            tags: ["wiki", "people"],
            record_id: "person_ada_mercer",
            contact_sources: ["apple:ada-mercer"],
            updated: "2027-02-01",
            status: "active",
            relationship_types: ["friend"],
          },
          sections: { "Fixture blocks": [] },
        },
      ],
    });
    const memBase = await memory.read("person_ada_mercer", "Fixture blocks");
    expect(memBase.kind).toBe("read");
    if (memBase.kind !== "read") return;

    for (const write of [
      { name: "record_id", value: "person_ada_renamed" },
      { name: "record_id", value: null },
    ] as const) {
      const refused = memory.prepare({
        base: memBase.note,
        edit: [],
        headerFields: [write],
        privacy: "normal",
        intentKey: `memory-refuse-record-id-${String(write.value)}`,
        commandIdentity: fixtureCommandIdentity,
      });
      expect(refused.kind).toBe("refused");
      if (refused.kind === "refused") {
        expect(refused.fault.kind).toBe("invalid-edit");
        expect(refused.fault.repair).toContain("record_id");
      }
    }

    const memSame = memory.prepare({
      base: memBase.note,
      edit: [],
      headerFields: [{ name: "record_id", value: "person_ada_mercer" }],
      privacy: "normal",
      intentKey: "memory-same-record-id",
      commandIdentity: fixtureCommandIdentity,
    });
    expect(memSame.kind).toBe("ok");
    if (memSame.kind !== "ok") return;
    expect(memSame.prepared.changed).toBe(false);
    const memPublished = await memory.publish(memSame.prepared, {
      operationId: "op-memory-same-record-id",
      commandIdentity: fixtureCommandIdentity,
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => Promise.resolve(),
    });
    expect(memPublished.kind).toBe("unchanged");
  });

  test("inserting a contract field lands at its contract position when a numeric custom key is present", async () => {
    const wiki = personHeaderWiki("obsidian-header-numeric-key-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = noteWithFrontMatterLines([
      "family: person",
      'summary: "Ada is a friend from climbing."',
      'created: "2026-01-10"',
      "tags: [wiki, people]",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated: "2027-02-01"',
      "status: active",
      "relationship_types: [friend]",
      'chapter_closes: "2027-04-01"',
      '2026: "moved house"',
    ]);
    writeFileSync(adaPath, initial, "utf8");

    const { prepared, published } = await publishObsidianHeaderWrites(
      wiki,
      [{ name: "last_chapter", value: "2027-03" }],
      "insert-with-numeric-custom-key",
    );
    expect(prepared.kind).toBe("ok");
    expect(published?.kind).toBe("written");
    expect(readFileSync(adaPath, "utf8")).toBe(
      noteWithFrontMatterLines([
        "family: person",
        'summary: "Ada is a friend from climbing."',
        'created: "2026-01-10"',
        "tags: [wiki, people]",
        "record_id: person_ada_mercer",
        'contact_sources: ["apple:ada-mercer"]',
        'updated: "2027-02-01"',
        "status: active",
        "relationship_types: [friend]",
        'last_chapter: "2027-03"',
        'chapter_closes: "2027-04-01"',
        '2026: "moved house"',
      ]),
    );
  });

  test("produced front matter guard refuses byte differences outside written keys including orphan or dropped comments", () => {
    const original = noteWithFrontMatterLines([
      "family: person",
      "# Keep this comment",
      "summary: |",
      "  Ada is a friend from climbing.",
      "  #family climbing",
      "created: '2026-01-10'",
    ]);
    const baseFields = {
      family: "person",
      summary: "Ada is a friend from climbing.\n#family climbing\n",
      created: "2026-01-10",
    };
    const plannedFields = {
      family: "person",
      summary: "Ada: steady climbing friend.",
      created: "2026-01-10",
    };
    const writtenKeys = new Set(["summary"]);

    const cleanProduced = noteWithFrontMatterLines([
      "family: person",
      "# Keep this comment",
      'summary: "Ada: steady climbing friend."',
      "created: '2026-01-10'",
    ]);
    expect(
      verifyProducedFrontMatter(
        original,
        cleanProduced,
        baseFields,
        plannedFields,
        writtenKeys,
      ),
    ).toBeNull();

    const orphanCommentProduced = noteWithFrontMatterLines([
      "family: person",
      "# Keep this comment",
      'summary: "Ada: steady climbing friend."',
      "  #family climbing",
      "created: '2026-01-10'",
    ]);
    const orphanFault = verifyProducedFrontMatter(
      original,
      orphanCommentProduced,
      baseFields,
      plannedFields,
      writtenKeys,
    );
    expect(orphanFault?.kind).toBe("invalid-edit");

    const droppedCommentProduced = noteWithFrontMatterLines([
      "family: person",
      'summary: "Ada: steady climbing friend."',
      "created: '2026-01-10'",
    ]);
    const droppedFault = verifyProducedFrontMatter(
      original,
      droppedCommentProduced,
      baseFields,
      plannedFields,
      writtenKeys,
    );
    expect(droppedFault?.kind).toBe("invalid-edit");

    const alteredUntouchedQuoteProduced = noteWithFrontMatterLines([
      "family: person",
      "# Keep this comment",
      'summary: "Ada: steady climbing friend."',
      'created: "2026-01-10"',
    ]);
    const quoteFault = verifyProducedFrontMatter(
      original,
      alteredUntouchedQuoteProduced,
      baseFields,
      plannedFields,
      writtenKeys,
    );
    expect(quoteFault?.kind).toBe("invalid-edit");
  });
});
