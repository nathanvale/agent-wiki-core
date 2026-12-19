import { afterEach, describe, expect, test } from "bun:test";
import { checkRecordId } from "agent-wiki-core/note-name";
import { obsidianNoteSurface, parseNote } from "agent-wiki-core/notes";
import { filedRecords } from "../src/shared/record-resolution.ts";
import {
  areaWiki,
  canonicalPeerNote,
  createFolderTracker,
  noteWithHeader,
} from "./support/record-id-reading.ts";

const folders = createFolderTracker();

afterEach(() => {
  folders.cleanAll();
});

describe("AC-14: flow-style mapping headers", () => {
  test("flow header with duplicate record_id holds both candidates, refuses under each, and leaves peers readable", async () => {
    const duplicatePath = "wiki/areas/flow-duplicate.md";
    const duplicateText = noteWithHeader(
      "{family: area, title: Example, record_id: area_first, record_id: area_second}",
    );
    const parsed = parseNote(duplicatePath, duplicateText);
    expect(parsed.recordId).toBeNull();
    expect(parsed.recordIdReading).toEqual({
      kind: "unclear",
      candidates: ["area_first", "area_second"],
      malformedValues: [],
    });

    const wiki = areaWiki(
      {
        [duplicatePath]: duplicateText,
        "wiki/people/peer.md": canonicalPeerNote,
      },
      folders.track,
    );
    const listed = await filedRecords(
      obsidianNoteSurface({ wikiRoot: wiki, families: ["area", "person"] }),
    );
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.filed.records.has("person_peer_example")).toBe(true);
      for (const candidate of ["area_first", "area_second"]) {
        const fault = listed.filed.refused.get(candidate);
        expect(fault?.kind, candidate).toBe("unsupported-content");
        expect(fault?.repair, candidate).toContain(duplicatePath);
      }
    }

    for (const candidate of ["area_first", "area_second"]) {
      const checked = await checkRecordId({
        wikiRoot: wiki,
        recordId: candidate,
      });
      expect(checked.kind, candidate).toBe("refused");
      if (checked.kind === "refused") {
        expect(checked.fault.kind).toBe("unsupported-content");
        expect(checked.fault.repair).toContain(duplicatePath);
      }
    }
  });

  test("flow header with one record_id reads id, nested flow map gives no candidate, and duplicate variants hold all candidates", async () => {
    const cases: readonly {
      readonly name: string;
      readonly header: string;
      readonly expected: ReturnType<typeof parseNote>["recordIdReading"];
    }[] = [
      {
        name: "single record_id",
        header: "{family: area, title: Example, record_id: area_only}",
        expected: { kind: "id", recordId: "area_only" },
      },
      {
        name: "single record_id with trailing brace in comment",
        header: "{family: area, title: Example, record_id: area_only} # }",
        expected: { kind: "id", recordId: "area_only" },
      },
      {
        name: "nested flow map holding record_id only",
        header:
          "{family: area, title: Example, nested: {record_id: area_nested}}",
        expected: { kind: "absent" },
      },
      {
        name: "multiline quoted duplicates with nested flow map",
        header:
          "{\n  family: area,\n  nested: {record_id: area_nested},\n  \"record_id\": area_first,\n  'record_id': area_second\n}",
        expected: {
          kind: "unclear",
          candidates: ["area_first", "area_second"],
          malformedValues: [],
        },
      },
      {
        name: "duplicate with alias value and leading comment",
        header:
          "# { leading\n{b: &b area_first, record_id: *b, record_id: area_second}",
        expected: {
          kind: "unclear",
          candidates: ["area_first", "area_second"],
          malformedValues: [],
        },
      },
      {
        name: "implicit null duplicate before explicit value",
        header: "{family: area, record_id, record_id: area_second}",
        expected: {
          kind: "unclear",
          candidates: ["area_second"],
          malformedValues: [],
        },
      },
    ];

    for (const entry of cases) {
      const parsed = parseNote(
        "wiki/areas/flow-case.md",
        noteWithHeader(entry.header),
      );
      expect(parsed.recordIdReading, entry.name).toEqual(entry.expected);
    }

    const wiki = areaWiki(
      {
        "wiki/areas/single.md": noteWithHeader(
          "{family: area, title: Example, record_id: area_only}",
        ),
        "wiki/areas/nested.md": noteWithHeader(
          "{family: area, title: Example, nested: {record_id: area_nested}}",
        ),
      },
      folders.track,
    );
    expect(
      await checkRecordId({ wikiRoot: wiki, recordId: "area_only" }),
    ).toEqual({
      kind: "held",
      path: "wiki/areas/single.md",
    });
    expect(
      await checkRecordId({ wikiRoot: wiki, recordId: "area_nested" }),
    ).toEqual({
      kind: "free",
    });
  });
});
