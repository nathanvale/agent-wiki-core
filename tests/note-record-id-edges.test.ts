import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { checkRecordId } from "agent-wiki-core/note-name";
import {
  localDayOf,
  obsidianNoteSurface,
  parseNoteEditChanges,
  planNoteEdit,
  type NoteEditChanges,
} from "agent-wiki-core/notes";
import { filedRecords } from "../src/shared/record-resolution.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { runFixtureCliProcess } from "./support/fixture-process.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readRecord, readString } from "./support/json.ts";
import {
  exampleAreaNote,
  exampleAreaNoteWithRecordId,
  makeRecordIdCli,
  makeRecordIdWiki,
  readDataStatus,
  readPlanFingerprint as planFingerprintFrom,
  readSinglePlanEntry,
  recordIdTestTable,
  sha256Of,
} from "./support/note-record-id.ts";

const familyTableText = JSON.stringify(recordIdTestTable);
const encoder = new TextEncoder();
const fixedDay = localDayOf("2026-12-14T12:00:00.000Z", "UTC");

describe("C6: repeated header field names refuse in planNoteEdit", () => {
  test("refuses repeated summary, title, and record_id from parseNoteEditChanges and hand-built changes", () => {
    const baseBytes = encoder.encode(exampleAreaNote);
    for (const [field, first, second] of [
      ["summary", "First summary.", "Second summary."],
      ["title", "First Title", "Second Title"],
      ["record_id", "area_first", "area_second"],
    ] as const) {
      const parsed = parseNoteEditChanges({
        headerWrites: [
          { name: field, value: first },
          { name: field, value: second },
        ],
      });
      expect(parsed.ok, `parseNoteEditChanges should accept ${field}`).toBe(
        true,
      );
      if (!parsed.ok) continue;

      const parsedOutcome = planNoteEdit({
        notePath: "wiki/areas/example.md",
        noteBytes: baseBytes,
        familyTableText,
        commandOwnedSections: [],
        changes: parsed.changes,
        day: fixedDay,
      });
      expect(parsedOutcome.kind, `parsed repeated ${field} must refuse`).toBe(
        "refused",
      );
      if (parsedOutcome.kind === "refused") {
        expect(parsedOutcome.reason).toBe("header-write-repeated");
        expect(parsedOutcome.message).toContain(field);
      }

      if (parsed.changes.kind !== "header-only") continue;
      const brandedKey = parsed.changes.headerWrites[0].name;
      const handBuilt: NoteEditChanges = {
        kind: "header-only",
        headerWrites: [
          { name: brandedKey, value: first },
          { name: brandedKey, value: second },
        ],
      };
      const handOutcome = planNoteEdit({
        notePath: "wiki/areas/example.md",
        noteBytes: baseBytes,
        familyTableText,
        commandOwnedSections: [],
        changes: handBuilt,
        day: fixedDay,
      });
      expect(handOutcome.kind, `hand-built repeated ${field} must refuse`).toBe(
        "refused",
      );
      if (handOutcome.kind === "refused") {
        expect(handOutcome.reason).toBe("header-write-repeated");
        expect(handOutcome.message).toContain(field);
      }
    }

    const singleSummary = parseNoteEditChanges({
      headerWrites: [{ name: "summary", value: "Updated summary." }],
    });
    expect(singleSummary.ok).toBe(true);
    if (!singleSummary.ok) return;
    const positive = planNoteEdit({
      notePath: "wiki/areas/example.md",
      noteBytes: baseBytes,
      familyTableText,
      commandOwnedSections: [],
      changes: singleSummary.changes,
      day: fixedDay,
    });
    expect(positive.kind).toBe("ready");
  });
});

describe("C10: CRLF, BOM, no final newline, header-only, and mixed EOL", () => {
  test("preserves line 0 EOL, BOM, body bytes, and filedRecords reads the new holder", async () => {
    const cases: readonly {
      readonly name: string;
      readonly before: string;
      readonly expected: string;
    }[] = [
      {
        name: "CRLF",
        before: exampleAreaNote.replaceAll("\n", "\r\n"),
        expected: exampleAreaNoteWithRecordId.replaceAll("\n", "\r\n"),
      },
      {
        name: "BOM",
        before: `\uFEFF${exampleAreaNote}`,
        expected: `\uFEFF${exampleAreaNoteWithRecordId}`,
      },
      {
        name: "no-final-newline",
        before: exampleAreaNote.slice(0, -1),
        expected: exampleAreaNoteWithRecordId.slice(0, -1),
      },
      {
        name: "header-only",
        before: [
          "---",
          "family: area",
          'title: "Example"',
          'summary: "Example area."',
          'created: "2026-10-01"',
          "tags: [example-wiki]",
          "status: active",
          "---",
        ].join("\n"),
        expected: [
          "---",
          "family: area",
          'title: "Example"',
          'summary: "Example area."',
          'created: "2026-10-01"',
          "tags: [example-wiki]",
          "record_id: area_example",
          "status: active",
          "---",
        ].join("\n"),
      },
      {
        name: "mixed-EOL",
        before:
          '---\r\nfamily: area\ntitle: "Example"\nsummary: "Example area."\ncreated: "2026-10-01"\ntags: [example-wiki]\nstatus: active\n---\n\n## Overview\n\n- Mixed body.\n',
        expected:
          '---\r\nfamily: area\ntitle: "Example"\nsummary: "Example area."\ncreated: "2026-10-01"\ntags: [example-wiki]\nrecord_id: area_example\r\nstatus: active\n---\n\n## Overview\n\n- Mixed body.\n',
      },
    ];

    for (const item of cases) {
      const wiki = makeRecordIdWiki({ "wiki/areas/example.md": item.before });
      const cli = makeRecordIdCli();
      const planned = await cli.inProcess([
        "note",
        "record-id",
        "plan",
        "--wiki",
        wiki,
        "--note",
        "wiki/areas/example.md",
      ]);
      expect(planned.kind, item.name).toBe("envelope");
      if (planned.kind !== "envelope") continue;
      expect(
        planned.exitCode,
        `${item.name}: ${planned.envelope.message}`,
      ).toBe(0);
      const planFp = planFingerprintFrom(planned.envelope.result.data);
      const applied = await cli.inProcess([
        "note",
        "record-id",
        "apply",
        "--wiki",
        wiki,
        "--note",
        "wiki/areas/example.md",
        "--plan-fingerprint",
        planFp,
      ]);
      expect(applied.kind, item.name).toBe("envelope");
      if (applied.kind !== "envelope") continue;
      expect(
        applied.exitCode,
        `${item.name}: ${applied.envelope.message}`,
      ).toBe(0);
      const actualBytes = readFileSync(join(wiki, "wiki/areas/example.md"));
      expect(
        actualBytes.equals(Buffer.from(item.expected, "utf8")),
        item.name,
      ).toBe(true);
      const listed = await filedRecords(
        obsidianNoteSurface({ wikiRoot: wiki, families: ["area", "project"] }),
      );
      expect(listed.ok, item.name).toBe(true);
      if (listed.ok) {
        expect(
          listed.filed.records.get("area_example")?.location.label,
          item.name,
        ).toBe("wiki/areas/example.md");
      }
    }
  });
});

describe("C11: kill seams before and after rename", () => {
  test("kill before rename leaves note unchanged with no stray .md and rerun writes once; kill after rename before state makes rerun complete with no second rename", async () => {
    const wiki1 = makeRecordIdWiki();
    const stateHome1 = newStateHome();
    let renameCalls1 = 0;
    const cli1 = makeRecordIdCli({
      stateHome: stateHome1,
      fileSeam: {
        rename(from, to) {
          renameCalls1 += 1;
          renameSync(from, to);
        },
      },
    });
    const plan1 = await cli1.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki1,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(plan1.kind).toBe("envelope");
    if (plan1.kind !== "envelope") return;
    const fp1 = planFingerprintFrom(plan1.envelope.result.data);

    const crashedBefore = await runFixtureCliProcess({
      script: "crash-consumer-cli.ts",
      argv: [
        "note",
        "record-id",
        "apply",
        "--wiki",
        wiki1,
        "--note",
        "wiki/areas/example.md",
        "--plan-fingerprint",
        fp1,
      ],
      env: {
        XDG_STATE_HOME: stateHome1,
        FIXTURE_WIKI_STATE_ONLY: "on",
        FIXTURE_CRASH_AT: "before-rename",
      },
    });
    expect(crashedBefore.kind).toBe("signalled");
    expect(readFileSync(join(wiki1, "wiki/areas/example.md"), "utf8")).toBe(
      exampleAreaNote,
    );
    const mdFiles1 = readdirSync(join(wiki1, "wiki/areas")).filter((name) =>
      name.endsWith(".md"),
    );
    expect(mdFiles1).toEqual(["example.md"]);

    const rerun1 = await cli1.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki1,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      fp1,
    ]);
    expect(rerun1.kind).toBe("envelope");
    if (rerun1.kind !== "envelope") return;
    expect(rerun1.exitCode, rerun1.envelope.message).toBe(0);
    expect(renameCalls1).toBe(1);
    expect(readFileSync(join(wiki1, "wiki/areas/example.md"), "utf8")).toBe(
      exampleAreaNoteWithRecordId,
    );

    const wiki2 = makeRecordIdWiki();
    const stateHome2 = newStateHome();
    let renameCalls2 = 0;
    const cli2 = makeRecordIdCli({
      stateHome: stateHome2,
      fileSeam: {
        rename(from, to) {
          renameCalls2 += 1;
          renameSync(from, to);
        },
      },
    });
    const plan2 = await cli2.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki2,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(plan2.kind).toBe("envelope");
    if (plan2.kind !== "envelope") return;
    const fp2 = planFingerprintFrom(plan2.envelope.result.data);

    const crashedAfter = await runFixtureCliProcess({
      script: "crash-consumer-cli.ts",
      argv: [
        "note",
        "record-id",
        "apply",
        "--wiki",
        wiki2,
        "--note",
        "wiki/areas/example.md",
        "--plan-fingerprint",
        fp2,
      ],
      env: {
        XDG_STATE_HOME: stateHome2,
        FIXTURE_WIKI_STATE_ONLY: "on",
        FIXTURE_CRASH_AT: "after-rename",
      },
    });
    expect(crashedAfter.kind).toBe("signalled");
    expect(readFileSync(join(wiki2, "wiki/areas/example.md"), "utf8")).toBe(
      exampleAreaNoteWithRecordId,
    );

    const rerun2 = await cli2.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki2,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      fp2,
    ]);
    expect(rerun2.kind).toBe("envelope");
    if (rerun2.kind !== "envelope") return;
    expect(rerun2.exitCode, rerun2.envelope.message).toBe(0);
    expect(readDataStatus(rerun2.envelope.result.data)).toBe("complete");
    expect(renameCalls2).toBe(0);
    expect(
      (await checkRecordId({ wikiRoot: wiki2, recordId: "area_example" })).kind,
    ).toBe("held");
  });
});

describe("C14: title corpus matches note create", () => {
  test("derived record ID equals note create across NFC, NFD, sharp s, slashed o, ligatures, full-width digits, emoji, and generated punctuation combinations", async () => {
    const generated = ["Alpha", "Beta 2026", "Ops/Plan"].flatMap((word) =>
      [" - ", ": ", " & "].map((sep) => ({
        label: `gen-${word}-${sep.trim()}`,
        title: `${word}${sep}North`,
      })),
    );
    const corpus: readonly {
      readonly label: string;
      readonly title: string;
    }[] = [
      { label: "NFC", title: "Caf\u00E9 Plan" },
      { label: "NFD", title: "Cafe\u0301 Plan" },
      { label: "sharp-s", title: "Stra\u00DFe Plan" },
      { label: "slashed-o", title: "S\u00F8ren Plan" },
      { label: "ligature", title: "\uFB01nance Report" },
      { label: "full-width-digits", title: "Quarter \uFF12\uFF10\uFF12\uFF16" },
      { label: "emoji", title: "Launch \u{1F680} Ops" },
      ...generated,
    ];

    for (const item of corpus) {
      const note = [
        "---",
        "family: area",
        `title: ${JSON.stringify(item.title)}`,
        'summary: "Corpus area."',
        'created: "2026-10-01"',
        "tags: [example-wiki]",
        "status: active",
        "---",
        "",
        "## Overview",
        "",
        "- Corpus body.",
        "",
      ].join("\n");
      const wikiPlan = makeRecordIdWiki({ "wiki/areas/corpus.md": note });
      const wikiCreate = familyWikiFixture({
        table: {
          ...recordIdTestTable,
          families: recordIdTestTable.families.map((entry) =>
            entry.family === "area"
              ? { ...entry, recordIdRequired: true }
              : entry,
          ),
        },
        notes: {},
      });
      const cli = makeRecordIdCli();

      const planned = await cli.inProcess([
        "note",
        "record-id",
        "plan",
        "--wiki",
        wikiPlan,
        "--note",
        "wiki/areas/corpus.md",
      ]);
      expect(planned.kind, item.label).toBe("envelope");
      if (planned.kind !== "envelope") continue;
      expect(
        planned.exitCode,
        `${item.label}: ${planned.envelope.message}`,
      ).toBe(0);
      const plannedId = readSinglePlanEntry(
        planned.envelope.result.data,
      ).recordId;

      const created = await cli.inProcess([
        "note",
        "create",
        "--wiki",
        wikiCreate,
        "--family",
        "area",
        "--title",
        item.title,
      ]);
      expect(created.kind, item.label).toBe("envelope");
      if (created.kind !== "envelope") continue;
      expect(
        created.exitCode,
        `${item.label}: ${created.envelope.message}`,
      ).toBe(0);
      const createdId = readString(
        readRecord(created.envelope.result.data, "note create data")[
          "recordId"
        ],
        "recordId",
      );
      expect(plannedId, `${item.label} (sha ${sha256Of(item.title)})`).toBe(
        createdId,
      );
    }
  });
});
