import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { checkRecordId } from "agent-wiki-core/note-name";
import { obsidianNoteSurface, parseNote } from "agent-wiki-core/notes";
import {
  filedRecords,
  resolveFiledRecord,
} from "../src/shared/record-resolution.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  newStateHome,
  planArguments,
  pushArguments,
  runFixtureInProcess,
  storedIn,
} from "./support/ingestion-wiki.ts";
import {
  areaNoteWithRecordIdLines,
  areaWiki,
  canonicalPeerNote,
  createFolderTracker,
  noteWithHeader,
  personNoteWithRecordIdLines,
} from "./support/record-id-reading.ts";

const folders = createFolderTracker();

afterEach(() => {
  folders.cleanAll();
});

const ac14ValidSpellings: readonly {
  readonly name: string;
  readonly lines: string;
}[] = [
  { name: "double-quoted key", lines: '"record_id": person_ada_example' },
  { name: "space before colon", lines: "record_id : person_ada_example" },
  { name: "trailing comment", lines: "record_id: person_ada_example # note" },
  {
    name: "literal strip block scalar",
    lines: "record_id: |-\n  person_ada_example",
  },
  {
    name: "folded strip block scalar",
    lines: "record_id: >-\n  person_ada_example",
  },
  {
    name: "anchor and alias",
    lines: "record_anchor: &rec_id person_ada_example\nrecord_id: *rec_id",
  },
];

async function verifyFullIngestionFlow(
  wiki: string,
  targetId: string,
  targetPath: string,
): Promise<void> {
  expect(await checkRecordId({ wikiRoot: wiki, recordId: targetId })).toEqual({
    kind: "held",
    path: targetPath,
  });

  const surface = obsidianNoteSurface({
    wikiRoot: wiki,
    families: ["area", "person"],
  });
  const listed = await filedRecords(surface);
  expect(listed.ok).toBe(true);
  if (listed.ok) {
    const resolved = resolveFiledRecord(listed.filed, targetId);
    expect(resolved.kind).toBe("one");
    if (resolved.kind === "one") {
      expect(resolved.record.location.label).toBe(targetPath);
    }
  }

  const readOutcome = await surface.read(targetId, "Overview");
  expect(readOutcome.kind).toBe("read");
  if (readOutcome.kind === "read") {
    expect(readOutcome.note.recordId).toBe(targetId);
  }

  const stateHome = folders.track(newStateHome());
  const batch = chatBatch([chatItem("m1", { record: targetId })], {
    records: [targetId],
  });
  const planRun = await runFixtureInProcess(
    stateHome,
    planArguments(wiki, batch),
  );
  expect(planRun).toMatchObject({ kind: "envelope", exitCode: 0 });
  const pushRun = await runFixtureInProcess(
    stateHome,
    pushArguments(wiki, batch),
  );
  expect(pushRun).toMatchObject({ kind: "envelope", exitCode: 0 });
  const stored = storedIn(stateHome);
  expect(stored.recordMarks[targetId]).toBe("filed");
}

describe("AC-14 and C2: valid YAML record_id spellings", () => {
  for (const spelling of ac14ValidSpellings) {
    test(`${spelling.name}: checkRecordId says held, ingestion resolves, and surface read plus ingestion push succeed identically to canonical twin`, async () => {
      const targetId = "person_ada_example";
      const targetPath = "wiki/people/ada-example.md";
      const noteText = personNoteWithRecordIdLines(spelling.lines);
      const canonicalText = personNoteWithRecordIdLines(
        `record_id: ${targetId}`,
      );
      const wiki = areaWiki({ [targetPath]: noteText }, folders.track);
      const canonicalWiki = areaWiki(
        { [targetPath]: canonicalText },
        folders.track,
      );

      const parsed = parseNote(targetPath, noteText);
      expect(parsed.recordId).toBe(targetId);
      expect(parsed.recordIdReading).toEqual({
        kind: "id",
        recordId: targetId,
      });

      await verifyFullIngestionFlow(wiki, targetId, targetPath);
      await verifyFullIngestionFlow(canonicalWiki, targetId, targetPath);

      rmSync(join(wiki, targetPath));
      expect(
        await checkRecordId({ wikiRoot: wiki, recordId: targetId }),
      ).toEqual({ kind: "free" });
    });
  }
});

describe("AC-14: blank and null values are not holders", () => {
  for (const [label, line] of [
    ["tilde", "record_id: ~"],
    ["null", "record_id: null"],
    ["empty value", "record_id:"],
    ["empty quotes", 'record_id: ""'],
  ] as const) {
    test(`${label} reads blank and is not a holder`, async () => {
      const targetPath = "wiki/areas/example.md";
      const noteText = areaNoteWithRecordIdLines(line);
      const parsed = parseNote(targetPath, noteText);
      expect(parsed.recordId).toBeNull();
      expect(parsed.recordIdReading).toEqual({ kind: "blank" });

      const wiki = areaWiki(
        {
          [targetPath]: noteText,
          "wiki/people/peer.md": canonicalPeerNote,
        },
        folders.track,
      );
      const surface = obsidianNoteSurface({
        wikiRoot: wiki,
        families: ["area", "person"],
      });
      const listed = await filedRecords(surface);
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        expect(listed.filed.records.size).toBe(1);
        expect(listed.filed.records.has("person_peer_example")).toBe(true);
        expect(listed.filed.refused.size).toBe(0);
      }
    });
  }
});

describe("AC-14 and C1: unclear headers refuse candidates while the rest of the list still reads", () => {
  test("invalid YAML holding quoted, spaced, or trailing-comment record_id lists refused under area_example and leaves peers readable", async () => {
    const cases: readonly { readonly name: string; readonly line: string }[] = [
      { name: "double-quoted key", line: '"record_id": area_example' },
      { name: "single-quoted key", line: "'record_id': area_example" },
      { name: "space before colon", line: "record_id : area_example" },
      { name: "trailing comment", line: "record_id: area_example # c" },
    ];
    for (const entry of cases) {
      const brokenPath = "wiki/areas/example.md";
      const brokenText = noteWithHeader(
        [
          "family: area",
          "broken: [unclosed",
          entry.line,
          'title: "Broken Area"',
        ].join("\n"),
      );
      const parsed = parseNote(brokenPath, brokenText);
      expect(parsed.recordId, entry.name).toBeNull();
      expect(parsed.recordIdReading, entry.name).toEqual({
        kind: "unclear",
        candidates: ["area_example"],
        malformedValues: [],
      });

      const wiki = areaWiki(
        {
          [brokenPath]: brokenText,
          "wiki/people/peer.md": canonicalPeerNote,
        },
        folders.track,
      );
      const surface = obsidianNoteSurface({
        wikiRoot: wiki,
        families: ["area", "person"],
      });
      const listed = await filedRecords(surface);
      expect(listed.ok, entry.name).toBe(true);
      if (listed.ok) {
        expect(listed.filed.records.has("person_peer_example")).toBe(true);
        const fault = listed.filed.refused.get("area_example");
        expect(fault?.kind, entry.name).toBe("unsupported-content");
        expect(fault?.repair, entry.name).toContain(brokenPath);
        expect(fault?.repair, entry.name).toContain("record_id");
      }

      const checked = await checkRecordId({
        wikiRoot: wiki,
        recordId: "area_example",
      });
      expect(checked.kind, entry.name).toBe("refused");
      if (checked.kind === "refused") {
        expect(checked.fault.kind).toBe("unsupported-content");
      }
      expect(
        await checkRecordId({
          wikiRoot: wiki,
          recordId: "person_peer_example",
        }),
      ).toEqual({ kind: "held", path: "wiki/people/peer.md" });
    }
  });

  test("invalid YAML in a family-free folder still refuses its candidate ID without breaking the list", async () => {
    const brokenPath = "wiki/notes/broken.md";
    const brokenText = noteWithHeader(
      ["family: area", "broken: [unclosed", "record_id: area_example"].join(
        "\n",
      ),
    );
    const wiki = areaWiki(
      {
        [brokenPath]: brokenText,
        "wiki/people/peer.md": canonicalPeerNote,
      },
      folders.track,
    );
    const checked = await checkRecordId({
      wikiRoot: wiki,
      recordId: "area_example",
    });
    expect(checked.kind).toBe("refused");
    if (checked.kind === "refused") {
      expect(checked.fault.kind).toBe("unsupported-content");
      expect(checked.fault.repair).toContain(brokenPath);
    }
    expect(
      await checkRecordId({
        wikiRoot: wiki,
        recordId: "person_peer_example",
      }),
    ).toEqual({ kind: "held", path: "wiki/people/peer.md" });
  });

  test("C1: indented record_id in a block scalar or nested map and a full-line comment give no candidate in invalid YAML", () => {
    const cases: readonly { readonly name: string; readonly header: string }[] =
      [
        {
          name: "indented inside block scalar",
          header: [
            "family: area",
            "broken: [unclosed",
            "summary: |",
            "  record_id: area_example",
          ].join("\n"),
        },
        {
          name: "indented inside nested map",
          header: [
            "family: area",
            "broken: [unclosed",
            "nested:",
            "  record_id: area_example",
          ].join("\n"),
        },
        {
          name: "full-line comment",
          header: [
            "family: area",
            "broken: [unclosed",
            "# record_id: area_example",
          ].join("\n"),
        },
      ];

    for (const entry of cases) {
      const parsed = parseNote(
        "wiki/areas/example.md",
        noteWithHeader(entry.header),
      );
      expect(parsed.recordId, entry.name).toBeNull();
      expect(parsed.recordIdReading, entry.name).toEqual({ kind: "absent" });
    }
  });

  test("AC-14: duplicate record_id keys refuse both candidates and the rest of the list still reads", async () => {
    const duplicatePath = "wiki/areas/example.md";
    const duplicateText = areaNoteWithRecordIdLines(
      "record_id: area_first\nrecord_id: area_second",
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
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["area", "person"],
    });
    const listed = await filedRecords(surface);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.filed.records.has("person_peer_example")).toBe(true);
      expect(listed.filed.refused.get("area_first")?.kind).toBe(
        "unsupported-content",
      );
      expect(listed.filed.refused.get("area_second")?.kind).toBe(
        "unsupported-content",
      );
    }

    for (const candidate of ["area_first", "area_second"]) {
      const outcome = await checkRecordId({
        wikiRoot: wiki,
        recordId: candidate,
      });
      expect(outcome.kind, candidate).toBe("refused");
      if (outcome.kind === "refused") {
        expect(outcome.fault.kind).toBe("unsupported-content");
        expect(outcome.fault.repair).toContain(duplicatePath);
      }
    }
  });

  test("AC-14: numeric record_id reads unclear and does not break the rest of the list", async () => {
    const numericPath = "wiki/areas/example.md";
    const numericText = areaNoteWithRecordIdLines("record_id: 42");
    const parsed = parseNote(numericPath, numericText);
    expect(parsed.recordId).toBeNull();
    expect(parsed.recordIdReading).toEqual({
      kind: "unclear",
      candidates: [],
      malformedValues: [],
    });

    const wiki = areaWiki(
      {
        [numericPath]: numericText,
        "wiki/people/peer.md": canonicalPeerNote,
      },
      folders.track,
    );
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["area", "person"],
    });
    const listed = await filedRecords(surface);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.filed.records.has("person_peer_example")).toBe(true);
    }
  });
});

describe("generated class test: key spellings across valid and invalid headers", () => {
  test("every combination of YAML key spelling and valid record ID value yields id in valid headers and unclear candidate in invalid headers", () => {
    const keyForms = [
      (value: string) => `record_id: ${value}`,
      (value: string) => `"record_id": ${value}`,
      (value: string) => `'record_id': ${value}`,
      (value: string) => `record_id : ${value}`,
    ] as const;
    const valueForms = [
      (id: string) => id,
      (id: string) => `"${id}"`,
      (id: string) => `'${id}'`,
      (id: string) => `${id} # trailing`,
      (id: string) => `|-\n  ${id}`,
    ] as const;
    const sampleIds = ["area_example", "person_ada_2", "project_alpha_beta"];

    let checkedCount = 0;
    for (const id of sampleIds) {
      for (const formatKey of keyForms) {
        for (const formatValue of valueForms) {
          const line = formatKey(formatValue(id));
          const validNote = parseNote(
            "wiki/areas/generated.md",
            areaNoteWithRecordIdLines(line),
          );
          expect(validNote.recordId, line).toBe(id);
          expect(validNote.recordIdReading, line).toEqual({
            kind: "id",
            recordId: id,
          });

          const invalidNote = parseNote(
            "wiki/areas/generated.md",
            noteWithHeader(`family: area\nbroken: [unclosed\n${line}`),
          );
          expect(invalidNote.recordId, `invalid ${line}`).toBeNull();
          expect(invalidNote.recordIdReading, `invalid ${line}`).toEqual({
            kind: "unclear",
            candidates: [id],
            malformedValues: [],
          });
          checkedCount += 1;
        }
      }
    }
    expect(checkedCount).toBe(
      sampleIds.length * keyForms.length * valueForms.length,
    );
  });
});
