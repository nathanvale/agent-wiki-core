import { describe, expect, test } from "bun:test";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readFamilyCheckRun, runCoreCli } from "./support/family-wiki.ts";
import { readString, readStringArray } from "./support/json.ts";
import { runNoteCheck } from "./support/note-check.ts";
import {
  composedArchetypesFor,
  effectiveChapterLengthFor,
  expectedApprovedChapterKeys,
  expectedVolumeYears,
  extractH2Section,
  frontMatterKeyOrder,
  loadArchetypeTable,
  noteBody,
  parseCalloutBlocks,
  parseFrontMatterRecord,
  parseStrictChapterTitle,
  parseStrictDraftTitle,
  personNoteFiles,
  personNoteWikiRoot,
  readPersonNote,
  sampleArchetypeNames,
  shortMonthNames,
  turnOrderCuesFor,
} from "./support/person-note.ts";
import type { CalloutBlock, ChapterLength } from "./support/person-note.ts";
import { testFolder } from "./support/test-folder.ts";
import { fingerprint } from "./support/wiki.ts";

const expectedNoteCountOracle = 3;

const expectedBaseOrderOracle: readonly string[] = [
  "family",
  "summary",
  "created",
  "updated",
  "status",
  "tags",
  "record_id",
  "aliases",
  "contact_sources",
  "relationship",
  "next_time",
  "ask_about",
  "open_loops",
  "last_chapter",
  "chapter_closes",
  "last_on_record",
];

const expectedAdaOrderOracle: readonly string[] = [
  ...expectedBaseOrderOracle,
  "quiet_on_record",
];

const expectedParentOrderOracle: readonly string[] = [
  ...expectedBaseOrderOracle.slice(0, 10),
  "archetypes",
  "chapter_length",
  ...expectedBaseOrderOracle.slice(10),
];

const sampleArchetypeNameSet = new Set<string>(sampleArchetypeNames);

const expectedMomentTitlesOracle = new Set<string>([
  "A quiet, steady quarter",
  "Rain on the ridge",
  "Opening the kiln shed",
  "Back to Sunday walks",
  "The move to Brampton Bay",
  "Building a steady friendship",
  "Cooking through the November storm",
  "Keeping Friday nights quiet",
  "A quiet, steady month",
  "Winter baking on Willow Street",
  "Midwinter coastal walk",
  "Clearing the study shelves",
  "Hosting Sunday soup night",
  "Easter weekend by the river",
  "Late summer market mornings",
  "Planning the autumn garden",
  "Starting the year at the cove",
  "Settling into Willow Street",
  "Moving in together on Willow Street",
  "First summer along the river",
  "Finding an easy Thursday routine",
  "Setting up the veranda bench",
  "Starting weekly physiotherapy",
  "Pruning the lemon tree",
  "Winter roast at Cedar Cottage",
  "Sorting old family albums",
  "Autumn market morning",
  "Easter lunch on the porch",
  "Planting bulbs along the path",
  "Quiet afternoons in the shade",
  "Moving to monthly check-ins",
  "A steady year at Cedar Cottage",
  "Regular Sunday lunches at Linden Hill",
]);

const nextTimePattern = /^\d{4}-\d{2}-\d{2} · .+$/;
const myNoteLinePattern = new RegExp(
  `^- \\d{1,2} (?:${shortMonthNames.join("|")}) \\d{4}: .+$`,
);
const emailPattern = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const phonePattern =
  /\b(?:\+\d{1,3}[\s-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s-]\d{3,4}[\s-]\d{3,4}\b/;
const volumeTitlePattern = /^(\d{4}) · volume, \d+ chapters · (.+)$/;

function copyFixtureWiki(prefix: string): string {
  const folder = testFolder(prefix);
  cpSync(personNoteWikiRoot, folder, { recursive: true });
  return folder;
}

function assertDraftBlock(
  draft: CalloutBlock | undefined,
  chapterLength: ChapterLength,
): string {
  expect(draft?.kind).toBe("example");
  expect(draft?.foldable).toBe(true);
  const draftKey = parseStrictDraftTitle(draft?.title ?? "", chapterLength);
  expect(draftKey).not.toBeNull();
  expect(draft?.blockId).toBe(`^c-${draftKey ?? ""}`);
  expect(draft?.bodyLines[0]).toContain("so far");
  expect(draft?.bodyLines[0]).toContain("not yet approved");
  const suggestedMatch = /^Suggested moment: (.+)$/.exec(
    draft?.bodyLines[1] ?? "",
  );
  expect(expectedMomentTitlesOracle.has(suggestedMatch?.[1] ?? "")).toBe(true);
  return draftKey ?? "";
}

function assertApprovedChaptersAndVolumes(
  remaining: readonly CalloutBlock[],
  chapterLength: ChapterLength,
  draftKey: string,
  created: string,
): void {
  const chapters = remaining.filter((block) =>
    block.blockId?.startsWith("^c-"),
  );
  const volumes = remaining.filter((block) => block.blockId?.startsWith("^v-"));
  expect(chapters.length).toBeGreaterThan(0);
  expect(volumes.length).toBeGreaterThan(0);
  expect(chapters.length + volumes.length).toBe(remaining.length);
  expect(remaining.slice(0, chapters.length)).toEqual(chapters);
  expect(remaining.slice(chapters.length)).toEqual(volumes);

  const chapterKeys = chapters.map((chapter) => {
    expect(chapter.kind).toBe("success");
    expect(chapter.foldable).toBe(true);
    const parsed = parseStrictChapterTitle(chapter.title, chapterLength);
    expect(parsed).not.toBeNull();
    expect(chapter.blockId).toBe(`^c-${parsed?.key ?? ""}`);
    expect(expectedMomentTitlesOracle.has(parsed?.momentTitle ?? "")).toBe(
      true,
    );
    return parsed?.key ?? "";
  });
  expect(chapterKeys).toEqual(
    expectedApprovedChapterKeys(draftKey, chapterLength),
  );

  const volumeYears = volumes.map((volume) => {
    expect(volume.kind).toBe("success");
    expect(volume.foldable).toBe(true);
    const matched = volumeTitlePattern.exec(volume.title);
    expect(matched).not.toBeNull();
    expect(volume.blockId).toBe(`^v-${matched?.[1] ?? ""}`);
    expect(expectedMomentTitlesOracle.has(matched?.[2] ?? "")).toBe(true);
    return matched?.[1] ?? "";
  });
  expect(volumeYears).toEqual(expectedVolumeYears(created, draftKey));
}

function assertBriefLinksResolve(blocks: readonly CalloutBlock[]): void {
  const blockIds = new Set(
    blocks.flatMap((block) => (block.blockId === null ? [] : [block.blockId])),
  );
  const briefText = (blocks[0]?.bodyLines ?? []).join("\n");
  const linkMatches = [
    ...briefText.matchAll(/\(\[([^\]]+)\]\(#(\^c-\d{4}-\d{2})\)\)/g),
  ];
  expect(linkMatches.length).toBeGreaterThan(0);
  for (const match of linkMatches) {
    expect(blockIds.has(match[2] ?? "")).toBe(true);
  }
}

function assertListOrTableFault(
  wikiPrefix: string,
  fromText: string,
  toText: string,
  expectedRule: "MD032" | "MD058",
): void {
  const faultWiki = copyFixtureWiki(wikiPrefix);
  const target = join(faultWiki, personNoteFiles.ada);
  const adaText = readFileSync(target, "utf8");
  const brokenText = adaText.replace(fromText, toText);
  expect(brokenText).not.toBe(adaText);
  writeFileSync(target, brokenText, "utf8");

  const run = runNoteCheck(["--wiki", faultWiki]);
  expect(run.exitCode).toBe(3);
  expect(run.envelope.result.outcome).toBe("refused");
  expect(run.envelope.result.causeCode).toBe(
    "DOMAIN_NOTES_LIST_AND_TABLE_FORMAT",
  );
  expect(run.envelope.message).toContain("1 Markdown finding in 3 files");
  expect(run.envelope.message).toContain(
    "[DOMAIN_NOTES_LIST_AND_TABLE_FORMAT] list, table and quote layout (1):",
  );
  expect(run.envelope.message).toContain(`[note] ${personNoteFiles.ada}:`);
  expect(run.envelope.message).toContain(`[${expectedRule}]`);
}

describe("person-note fixture wiki", () => {
  test("check 2: passes family check and note check with zero findings and leaves files untouched", () => {
    const beforeFamily = fingerprint(personNoteWikiRoot);
    const familyRun = readFamilyCheckRun(
      runCoreCli(["family", "check", "--wiki", personNoteWikiRoot]),
    );
    expect(familyRun.exitCode).toBe(0);
    expect(familyRun.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(familyRun.notes).toBe(expectedNoteCountOracle);
    expect(familyRun.findings).toEqual([]);
    expect(fingerprint(personNoteWikiRoot)).toBe(beforeFamily);

    const beforeNote = fingerprint(personNoteWikiRoot);
    const noteRun = runNoteCheck(["--wiki", personNoteWikiRoot]);
    expect(noteRun.exitCode).toBe(0);
    expect(noteRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(noteRun.envelope.result.data).toMatchObject({
      filesChecked: expectedNoteCountOracle,
      findingCount: 0,
      findings: [],
    });
    expect(fingerprint(personNoteWikiRoot)).toBe(beforeNote);
  });

  test("check 3: front matter order, overrides, no contact values or H1, tags and My notes", () => {
    const expectedByNote: readonly (readonly [string, readonly string[]])[] = [
      [personNoteFiles.ada, expectedAdaOrderOracle],
      [personNoteFiles.partner, expectedBaseOrderOracle],
      [personNoteFiles.parent, expectedParentOrderOracle],
    ];

    for (const [relativePath, expectedKeys] of expectedByNote) {
      const text = readPersonNote(relativePath);
      const frontMatter = parseFrontMatterRecord(text);

      expect(frontMatterKeyOrder(text)).toEqual([...expectedKeys]);
      expect(Object.hasOwn(frontMatter, "type")).toBe(false);
      expect(Object.hasOwn(frontMatter, "birthday")).toBe(false);
      expect(noteBody(text)).not.toMatch(/^# /m);
      expect(
        readString(frontMatter["next_time"], `${relativePath}.next_time`),
      ).toMatch(nextTimePattern);
      expect(text).not.toMatch(emailPattern);
      expect(text).not.toMatch(phonePattern);

      const tags = readStringArray(frontMatter["tags"], `${relativePath}.tags`);
      expect(tags).toHaveLength(2);
      for (const tag of tags) {
        expect(sampleArchetypeNameSet.has(tag)).toBe(false);
      }

      const myNotes = extractH2Section(text, "My notes");
      expect(myNotes).not.toBe("");
      for (const line of myNotes.split("\n")) {
        expect(line).toMatch(myNoteLinePattern);
      }
    }
  });

  test("check 4: removing the empty quote line above a list or table triggers MD032 or MD058", () => {
    assertListOrTableFault(
      "person-note-md032-",
      "> [!info] The story so far · rebuilt nightly, last 30 Nov 2:15 am\n>\n> - **Next:**",
      "> [!info] The story so far · rebuilt nightly, last 30 Nov 2:15 am\n> - **Next:**",
      "MD032",
    );
    assertListOrTableFault(
      "person-note-md058-",
      "> [!info] Coming up · rebuilt nightly, last 30 Nov 2:15 am\n>\n> | Date",
      "> [!info] Coming up · rebuilt nightly, last 30 Nov 2:15 am\n> | Date",
      "MD058",
    );
  });

  test("check 5: titles, sentence-case moments, block IDs, brief links and outline order", () => {
    const archetypeTable = loadArchetypeTable();

    for (const relativePath of Object.values(personNoteFiles)) {
      const text = readPersonNote(relativePath);
      const frontMatter = parseFrontMatterRecord(text);
      const archetypes = composedArchetypesFor(frontMatter, archetypeTable);
      const expectedSections = archetypes.flatMap(
        (name) => archetypeTable.archetypes[name]?.sections ?? [],
      );
      const blocks = parseCalloutBlocks(extractH2Section(text, "Relationship"));

      for (const index of [0, 1, 2]) {
        expect(blocks[index]?.kind).toBe("info");
        expect(blocks[index]?.foldable).toBe(false);
      }
      expect(blocks[0]?.title).toMatch(
        /^The story so far · rebuilt nightly, last /,
      );
      expect(blocks[1]?.title).toMatch(/^Coming up · rebuilt nightly, last /);
      expect(blocks[2]?.title).toMatch(/^Standing facts · written /);

      let cursor = 3;
      for (const sectionName of expectedSections) {
        expect(blocks[cursor]?.kind).toBe("info");
        expect(blocks[cursor]?.title).toMatch(
          new RegExp(`^${sectionName} · written `),
        );
        cursor += 1;
      }

      const chapterLength = effectiveChapterLengthFor(
        frontMatter,
        archetypes,
        archetypeTable,
      );
      const created = readString(
        frontMatter["created"],
        `${relativePath}.created`,
      );
      const draftKey = assertDraftBlock(blocks[cursor], chapterLength);
      assertApprovedChaptersAndVolumes(
        blocks.slice(cursor + 1),
        chapterLength,
        draftKey,
        created,
      );
      assertBriefLinksResolve(blocks);
    }

    expect(
      parseStrictChapterTitle(
        "2026-07 Q2 Jan to Mar · Rain on the ridge",
        "quarterly",
      ),
    ).toBeNull();
    expect(
      parseStrictChapterTitle(
        "2026-03 November · A quiet, steady month",
        "monthly",
      ),
    ).toBeNull();
    expect(
      parseStrictDraftTitle(
        "2026-10 Q4 Oct to Dec · draft, closes 1 Dec",
        "quarterly",
      ),
    ).toBeNull();
    expect(
      parseStrictDraftTitle(
        "2026-11 November · draft, closes 1 Jan",
        "monthly",
      ),
    ).toBeNull();

    const adaWithMissingChapter = readPersonNote(personNoteFiles.ada).replace(
      /\n> \[!success\]- 2026-04[\s\S]*?\n\^c-2026-04\n/,
      "\n",
    );
    expect(adaWithMissingChapter).not.toBe(readPersonNote(personNoteFiles.ada));
    const brokenBlocks = parseCalloutBlocks(
      extractH2Section(adaWithMissingChapter, "Relationship"),
    );
    expect(() =>
      assertApprovedChaptersAndVolumes(
        brokenBlocks.slice(4),
        "quarterly",
        "2026-10",
        "2024-01-14",
      ),
    ).toThrow("2026-04");
  });

  test("check 6: The story so far cues follow Next first, Open loop last, archetype turn order", () => {
    const archetypeTable = loadArchetypeTable();

    for (const relativePath of Object.values(personNoteFiles)) {
      const text = readPersonNote(relativePath);
      const frontMatter = parseFrontMatterRecord(text);
      const blocks = parseCalloutBlocks(extractH2Section(text, "Relationship"));
      const briefLines = (blocks[0]?.bodyLines ?? []).filter((line) =>
        line.startsWith("- **"),
      );

      expect(briefLines.length).toBeGreaterThanOrEqual(2);
      expect(briefLines.length).toBeLessThanOrEqual(5);

      const cues = briefLines.map(
        (line) => /^- \*\*([^:]+):\*\*/.exec(line)?.[1] ?? "",
      );
      expect(cues[0]).toBe("Next");
      expect(cues[cues.length - 1]).toBe("Open loop");

      const allowedTurnOrder = turnOrderCuesFor(
        composedArchetypesFor(frontMatter, archetypeTable),
        archetypeTable,
      );
      let lastIndex = -1;
      for (const cue of cues.slice(1, -1)) {
        const position = allowedTurnOrder.indexOf(cue);
        expect(position).toBeGreaterThan(lastIndex);
        lastIndex = position;
      }
    }
  });
});
