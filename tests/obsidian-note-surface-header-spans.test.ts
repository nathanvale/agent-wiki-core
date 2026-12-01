import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { HeaderFieldWrite } from "../src/note-surface/rules.ts";
import {
  fixtureCommandIdentity,
  personHeaderWiki,
} from "./support/header-writes.ts";
import { personNoteFiles } from "./support/person-note.ts";

async function publishHeaderWrites(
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

describe("spec Z check 10: front matter key spans, trivia, guard and immutable record_id", () => {
  test("updating updated preserves a following unquoted key with spaces (my note:) byte for byte", async () => {
    const wiki = personHeaderWiki("obsidian-header-my-note-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = noteWithFrontMatterLines([
      "family: person",
      'summary: "Ada is a friend from the climbing gym."',
      'created: "2026-01-10"',
      "tags: [wiki, people]",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated: "2027-02-01"',
      'my note: "Keep this person line untouched"',
      "status: active",
      "relationship_types: [friend]",
    ]);
    writeFileSync(adaPath, initial, "utf8");

    const { prepared, published } = await publishHeaderWrites(
      wiki,
      [{ name: "updated", value: "2027-03-10" }],
      "updated-before-my-note",
    );
    expect(prepared.kind).toBe("ok");
    expect(published?.kind).toBe("written");
    expect(readFileSync(adaPath, "utf8")).toBe(
      initial.replace('updated: "2027-02-01"', 'updated: "2027-03-10"'),
    );
  });

  test('removing next_time preserves a following double-quoted key ("updated":) byte for byte', async () => {
    const wiki = personHeaderWiki("obsidian-header-quoted-after-remove-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = noteWithFrontMatterLines([
      "family: person",
      'summary: "Ada is a friend from the climbing gym."',
      'created: "2026-01-10"',
      "tags: [wiki, people]",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'next_time: "2027-03-05 · Coffee"',
      '"updated": "2027-02-01"',
      "status: active",
      "relationship_types: [friend]",
    ]);
    writeFileSync(adaPath, initial, "utf8");

    const { prepared, published } = await publishHeaderWrites(
      wiki,
      [{ name: "next_time", value: null }],
      "remove-next-time-before-quoted-updated",
    );
    expect(prepared.kind).toBe("ok");
    expect(published?.kind).toBe("written");
    expect(readFileSync(adaPath, "utf8")).toBe(
      initial.replace('next_time: "2027-03-05 · Coffee"\n', ""),
    );
  });

  test('updating double-quoted "summary": and space-before-colon updated : replaces each in place without duplicates', async () => {
    const wiki = personHeaderWiki("obsidian-header-quoted-and-spaced-update-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = noteWithFrontMatterLines([
      "family: person",
      '"summary": "Ada is a friend from the climbing gym."',
      'created: "2026-01-10"',
      "tags: [wiki, people]",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated : "2027-02-01"',
      "status: active",
      "relationship_types: [friend]",
    ]);
    writeFileSync(adaPath, initial, "utf8");

    const { prepared, published } = await publishHeaderWrites(
      wiki,
      [
        { name: "summary", value: "Ada: steady climbing partner." },
        { name: "updated", value: "2027-03-10" },
      ],
      "update-quoted-summary-and-spaced-updated",
    );
    expect(prepared.kind).toBe("ok");
    expect(published?.kind).toBe("written");
    expect(readFileSync(adaPath, "utf8")).toBe(
      initial
        .replace(
          '"summary": "Ada is a friend from the climbing gym."',
          'summary: "Ada: steady climbing partner."',
        )
        .replace('updated : "2027-02-01"', 'updated: "2027-03-10"'),
    );
  });

  test("removing double-quoted \"next_time\": and single-quoted 'ask_about': deletes them in place", async () => {
    const wiki = personHeaderWiki("obsidian-header-quoted-remove-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = noteWithFrontMatterLines([
      "family: person",
      'summary: "Ada is a friend from the climbing gym."',
      'created: "2026-01-10"',
      "tags: [wiki, people]",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated: "2027-02-01"',
      "status: active",
      "relationship_types: [friend]",
      '"next_time": "2027-03-05 · Coffee"',
      "'ask_about': [\"New route\"]",
    ]);
    writeFileSync(adaPath, initial, "utf8");

    const { prepared, published } = await publishHeaderWrites(
      wiki,
      [
        { name: "next_time", value: null },
        { name: "ask_about", value: null },
      ],
      "remove-quoted-next-time-and-ask-about",
    );
    expect(prepared.kind).toBe("ok");
    expect(published?.kind).toBe("written");
    expect(readFileSync(adaPath, "utf8")).toBe(
      initial
        .replace('"next_time": "2027-03-05 · Coffee"\n', "")
        .replace("'ask_about': [\"New route\"]\n", ""),
    );
  });

  test("updating summary preserves an indented comment-only line immediately after it", async () => {
    const wiki = personHeaderWiki("obsidian-header-indented-comment-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = noteWithFrontMatterLines([
      "family: person",
      'summary: "Ada is a friend from the climbing gym."',
      "  # indented comment",
      'created: "2026-01-10"',
      "tags: [wiki, people]",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated: "2027-02-01"',
      "status: active",
      "relationship_types: [friend]",
    ]);
    writeFileSync(adaPath, initial, "utf8");

    const { prepared, published } = await publishHeaderWrites(
      wiki,
      [{ name: "summary", value: "Ada: met at the bouldering wall." }],
      "update-summary-before-indented-comment",
    );
    expect(prepared.kind).toBe("ok");
    expect(published?.kind).toBe("written");
    expect(readFileSync(adaPath, "utf8")).toBe(
      initial.replace(
        'summary: "Ada is a friend from the climbing gym."',
        'summary: "Ada: met at the bouldering wall."',
      ),
    );
  });

  test("preserves Date met: and non-ASCII naïve: lines after an updated key and after a removed key", async () => {
    const wiki = personHeaderWiki("obsidian-header-date-met-and-non-ascii-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = noteWithFrontMatterLines([
      "family: person",
      'summary: "Ada is a friend from the climbing gym."',
      'created: "2026-01-10"',
      "tags:",
      "- wiki",
      "- people",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated: "2027-02-01"',
      'Date met: "2025-06-15"',
      "status: active",
      "relationship_types: [friend]",
      'next_time: "2027-03-05 · Coffee"',
      'Date met note: "At the local crag"',
      'naïve: "keep non-ASCII key"',
    ]);
    writeFileSync(adaPath, initial, "utf8");

    const { prepared, published } = await publishHeaderWrites(
      wiki,
      [
        { name: "updated", value: "2027-03-10" },
        { name: "next_time", value: null },
      ],
      "preserve-date-met-and-non-ascii",
    );
    expect(prepared.kind).toBe("ok");
    expect(published?.kind).toBe("written");
    expect(readFileSync(adaPath, "utf8")).toBe(
      initial
        .replace('updated: "2027-02-01"', 'updated: "2027-03-10"')
        .replace('next_time: "2027-03-05 · Coffee"\n', ""),
    );

    const wikiAfterRemoved = personHeaderWiki(
      "obsidian-header-date-met-after-removed-",
    );
    const secondPath = join(wikiAfterRemoved, personNoteFiles.ada);
    const secondInitial = noteWithFrontMatterLines([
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
      'Date met: "2025-06-15"',
    ]);
    writeFileSync(secondPath, secondInitial, "utf8");

    const secondRun = await publishHeaderWrites(
      wikiAfterRemoved,
      [{ name: "next_time", value: null }],
      "date-met-after-removed",
    );
    expect(secondRun.prepared.kind).toBe("ok");
    expect(secondRun.published?.kind).toBe("written");
    expect(readFileSync(secondPath, "utf8")).toBe(
      secondInitial.replace('next_time: "2027-03-05 · Coffee"\n', ""),
    );
  });

  test("prepare refuses front matter that YAML cannot parse with invalid-edit instead of writing nothing silently", async () => {
    const wiki = personHeaderWiki("obsidian-header-invalid-yaml-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const brokenNote = noteWithFrontMatterLines([
      "family: person",
      "summary: [unclosed",
      "record_id: person_ada_mercer",
    ]);
    writeFileSync(adaPath, brokenNote, "utf8");
    const bytesBefore = readFileSync(adaPath);

    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const base = await surface.read("person_ada_mercer", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const prepared = surface.prepare({
      base: base.note,
      edit: [],
      headerFields: [{ name: "next_time", value: null }],
      privacy: "normal",
      intentKey: "broken-yaml-front-matter",
      commandIdentity: fixtureCommandIdentity,
    });
    expect(prepared.kind).toBe("refused");
    if (prepared.kind === "refused") {
      expect(prepared.fault.kind).toBe("invalid-edit");
      expect(prepared.fault.repair.toLowerCase()).toContain("yaml");
    }
    expect(readFileSync(adaPath).equals(bytesBefore)).toBe(true);
  });

  test("prepare guard refuses with invalid-edit when the produced front matter does not match the planned header", async () => {
    const wiki = personHeaderWiki("obsidian-header-guard-mismatch-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const explicitKeyNote = noteWithFrontMatterLines([
      "family: person",
      'summary: "Ada is a friend from the climbing gym."',
      'created: "2026-01-10"',
      "tags: [wiki, people]",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated: "2027-02-01"',
      "status: active",
      "relationship_types: [friend]",
      "? next_time",
      ': "2027-03-05 · Coffee"',
    ]);
    writeFileSync(adaPath, explicitKeyNote, "utf8");
    const bytesBefore = readFileSync(adaPath);

    const { prepared } = await publishHeaderWrites(
      wiki,
      [{ name: "next_time", value: null }],
      "explicit-key-guard-mismatch",
    );
    expect(prepared.kind).toBe("refused");
    if (prepared.kind === "refused") {
      expect(prepared.fault.kind).toBe("invalid-edit");
      expect(prepared.fault.repair.toLowerCase()).toContain("front matter");
    }
    expect(readFileSync(adaPath).equals(bytesBefore)).toBe(true);
  });

  test("prepare refuses writing or removing record_id with invalid-edit and leaves the note unchanged", async () => {
    const wiki = personHeaderWiki("obsidian-header-immutable-record-id-");
    const adaPath = join(wiki, personNoteFiles.ada);
    const initial = noteWithFrontMatterLines([
      "family: person",
      'summary: "Ada is a friend from the climbing gym."',
      'created: "2026-01-10"',
      "tags: [wiki, people]",
      "record_id: person_ada_mercer",
      'contact_sources: ["apple:ada-mercer"]',
      'updated: "2027-02-01"',
      "status: active",
      "relationship_types: [friend]",
    ]);
    writeFileSync(adaPath, initial, "utf8");
    const bytesBefore = readFileSync(adaPath);

    for (const write of [
      { name: "record_id", value: "person_ada_renamed" },
      { name: "record_id", value: null },
    ] as const) {
      const { prepared } = await publishHeaderWrites(
        wiki,
        [write],
        `immutable-record-id-${String(write.value)}`,
      );
      expect(prepared.kind).toBe("refused");
      if (prepared.kind === "refused") {
        expect(prepared.fault.kind).toBe("invalid-edit");
        expect(prepared.fault.repair).toContain("record_id");
      }
      expect(readFileSync(adaPath).equals(bytesBefore)).toBe(true);
    }
  });
});
