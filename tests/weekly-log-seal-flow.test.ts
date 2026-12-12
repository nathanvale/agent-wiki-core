import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseRawRowLine } from "../src/relationship/weekly-log/parse/line/rules.ts";
import {
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import { sealDraftLogRows } from "../src/relationship/weekly-log/seal/rules.ts";
import { readWeeklyLog } from "../src/shared/weekly-log.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  draftAuditClosingDay,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  eraseArguments,
  firstErasureRequestId,
  pushCombinedBatch,
  runCombinedInProcess,
} from "./support/ingestion-erasure.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
} from "./support/ingestion-wiki.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

function makeCells(id: string, what: string, record = "person_ada"): string {
  return [
    id,
    "2026-04-08",
    "2026-W15",
    record,
    "interaction",
    what,
    "-",
    "chat:april-1",
    "-",
    "-",
    "normal",
  ].join("\t");
}

function appendSealedRow(wiki: string, cells: string, line: number): string {
  const read = readWeeklyLog(wiki);
  if (read.kind !== "no-folder" && read.kind !== "valid") {
    throw new Error(`Expected valid or no-folder log, got ${read.kind}`);
  }
  const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
  if (path === null) throw new Error("Invalid test path.");
  const raw = parseRawRowLine({ rawLine: `${cells}\t-`, path, line });
  if (!raw.ok) throw new Error("Expected valid raw line.");
  const sealed = sealDraftLogRows({
    tail: read.tail,
    rows: [{ sealedRowText: raw.sealedRowText, seal: { kind: "unsealed" } }],
  });
  if (!sealed.ok) throw new Error("Expected sealing to succeed.");
  return sealed.rows[0].lineText;
}

function writeLog2026(wiki: string, rows: readonly string[]): string {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  const filePath = join(folder, "2026.tsv");
  writeFileSync(filePath, `${weeklyLogHeader}\n${rows.join("\n")}\n`, "utf8");
  return filePath;
}

describe("weekly-log seal integration (AC 6, AC 8, staging temp, draft guards)", () => {
  test("AC 6: hand-kept row at tail is chained past and editing it later breaks next sealed row with span", async () => {
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
        }),
      },
    });
    const row1 = appendSealedRow(wiki, makeCells("L1", "First sealed row."), 2);
    const handKept = `${makeCells("L2", "Hand-kept middle row.")}\t-`;
    writeLog2026(wiki, [row1, handKept]);

    const row3 = appendSealedRow(wiki, makeCells("L3", "Next sealed row."), 4);
    writeLog2026(wiki, [row1, handKept, row3]);

    const cli = fixtureWiki({
      environment: {},
      ingestion: false,
      relationship: defaultRelationshipSettings,
    });
    const cleanOutcome = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(cleanOutcome.kind).toBe("envelope");
    if (cleanOutcome.kind !== "envelope") throw new Error("Expected envelope.");
    expect(readFamilyCheckFindings(cleanOutcome.envelope.result.data)).toEqual(
      [],
    );

    const editedHandKept = handKept.replace("middle", "middlz");
    expect(editedHandKept.endsWith("\t-")).toBe(true);
    writeLog2026(wiki, [row1, editedHandKept, row3]);

    const brokenOutcome = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(brokenOutcome.kind).toBe("envelope");
    if (brokenOutcome.kind !== "envelope")
      throw new Error("Expected envelope.");
    const sealFindings = readFamilyCheckFindings(
      brokenOutcome.envelope.result.data,
    ).filter((finding) => finding.check === "seal");
    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.kind).toBe("seal-broken");
    expect(sealFindings[0]?.detail).toContain("weekly-log/2026.tsv:4:");
    expect(sealFindings[0]?.detail).toContain("weekly-log/2026.tsv:2");
  });

  test("AC 8: erasure leaves sealed log bytes unchanged and family check runs log seal check unconditionally on empty store", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      storeId: firstStoreId,
      notes: {
        "wiki/people/ada-erased.md": personNote("person_ada", "Ada Erased"),
      },
    });
    const pushed = await pushCombinedBatch(stateHome, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-01T00:00:00Z",
        through: "2026-04-15T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "april-1",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:april-1",
          occurred: "2026-04-08T09:00:00Z",
        },
      ],
    });
    expect(pushed).toMatchObject({ kind: "envelope", exitCode: 0 });
    const row1 = appendSealedRow(
      wiki,
      makeCells("L1", "Shared coffee before erasure.", "person_ada"),
      2,
    );
    const logPath = writeLog2026(wiki, [row1]);
    const beforeBytes = readFileSync(logPath);

    const erased = await runCombinedInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: "person_ada",
      }),
    );
    expect(erased).toMatchObject({ kind: "envelope", exitCode: 0 });
    expect(readFileSync(logPath).equals(beforeBytes)).toBe(true);

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: defaultCombinedRelationshipSettings,
    });
    const postEraseCheck = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(postEraseCheck.kind).toBe("envelope");
    if (postEraseCheck.kind !== "envelope")
      throw new Error("Expected envelope.");
    expect(
      readFamilyCheckFindings(postEraseCheck.envelope.result.data).filter(
        (finding) => finding.check === "seal",
      ),
    ).toEqual([]);

    writeLog2026(wiki, [row1.replace("coffee", "coffez")]);
    const tamperedCheck = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(tamperedCheck.kind).toBe("envelope");
    if (tamperedCheck.kind !== "envelope")
      throw new Error("Expected envelope.");
    const sealFindings = readFamilyCheckFindings(
      tamperedCheck.envelope.result.data,
    ).filter((finding) => finding.check === "seal");
    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.kind).toBe("seal-broken");
  });

  test("staging temp regular file .2026.tsv.tmp is skipped by readWeeklyLog", () => {
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
        }),
      },
    });
    const row1 = appendSealedRow(wiki, makeCells("L1", "Sealed row."), 2);
    writeLog2026(wiki, [row1]);
    writeFileSync(
      join(wiki, "weekly-log", ".2026.tsv.tmp"),
      "partial staging bytes",
    );

    const skippedRead = readWeeklyLog(wiki);
    expect(skippedRead.kind).toBe("valid");
  });

  test("symlinked staging temp file .2026.tsv.tmp refuses as entry-symlink", () => {
    const symlinkWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
        }),
      },
    });
    const row1 = appendSealedRow(
      symlinkWiki,
      makeCells("L1", "Sealed row."),
      2,
    );
    writeLog2026(symlinkWiki, [row1]);
    const outsideTarget = join(symlinkWiki, "outside.tmp");
    writeFileSync(outsideTarget, "outside");
    symlinkSync(
      outsideTarget,
      join(symlinkWiki, "weekly-log", ".2026.tsv.tmp"),
    );

    const symlinkRead = readWeeklyLog(symlinkWiki);
    expect(symlinkRead.kind).toBe("unreadable");
    if (symlinkRead.kind !== "unreadable") {
      throw new Error("Expected unreadable weekly log.");
    }
    expect(symlinkRead.failure.kind).toBe("entry-symlink");
    expect(symlinkRead.failure.path).toBe("weekly-log/.2026.tsv.tmp");
  });
});

async function createDraftPlanFixture() {
  const marchHeading = "2026-03 March · Spring beds cleared";
  const marchSummary =
    "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
  const base = await writeRecordedBlocks([
    {
      key: "2026-03 March",
      plain: approvedChapterPlainWith(marchHeading, marchSummary),
      appearance: "approved",
      fields: chapterFields({
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        counted: "12 texts",
        writtenEpisodes: "2",
        otherEpisodes: "0",
        reflections: "0",
        approved: "2026-04-02 by Ada",
      }),
    },
  ]);
  const cli = createDraftAuditCli(base.stateHome, draftAuditClosingDay);
  await pushBatchInProcess(cli, base.wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2026-04-01T00:00:00Z",
      through: "2026-05-01T00:00:00Z",
    },
    records: ["person_ada"],
    items: [
      {
        id: "april-1",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:april-1",
        occurred: "2026-04-08T10:00:00Z",
      },
    ],
  });
  const row1 = appendSealedRow(
    base.wiki,
    makeCells("L1", "Planted beans along the south fence."),
    2,
  );
  const stems = await readPlanStems(cli, base.wiki);
  const chapterDraftPath = writeDraftFile(
    buildDraftSection([
      approvedChapterPlainWith(marchHeading, marchSummary),
      buildChapterBlock({
        heading: "2026-04 April · South fence planted",
        summaryLine: `${stems.summaryStem} · approved 2026-05-05 by Ada`,
        claims: ["- Observed: Planted beans together."],
        provenanceLine: `provenance: ${stems.provenanceStem}; claim evidence 1: chat:april-1; approved 2026-05-05 by Ada`,
      }),
    ]),
    "chapter-draft.md",
  );
  return { wiki: base.wiki, cli, row1, chapterDraftPath };
}

describe("weekly-log and chapter draft plan seal guards", () => {
  test("weekly-log plan --draft refuses non-hyphen seal cells", async () => {
    const { wiki, cli, row1 } = await createDraftPlanFixture();
    const badDraftPath = writeDraftFile(`${row1}\n`, "sealed-draft.tsv");
    const logPlanOutcome = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      badDraftPath,
    ]);
    expect(logPlanOutcome.kind).toBe("envelope");
    if (logPlanOutcome.kind !== "envelope")
      throw new Error("Expected envelope.");
    expect(logPlanOutcome.exitCode, logPlanOutcome.envelope.message).toBe(0);
    expect(JSON.stringify(logPlanOutcome.envelope.result.data)).toContain(
      "log-row-seal",
    );
  });

  test("chapter plan --draft refuses a seal-broken weekly log", async () => {
    const { wiki, cli, row1, chapterDraftPath } =
      await createDraftPlanFixture();
    writeLog2026(wiki, [row1.replace("beans", "beanz")]);
    const brokenOutcome = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      chapterDraftPath,
    ]);
    expect(brokenOutcome).toMatchObject({ kind: "envelope" });
    expect<unknown>(brokenOutcome).toEqual(
      expect.not.objectContaining({ exitCode: 0 }),
    );
    if (brokenOutcome.kind === "envelope") {
      expect(brokenOutcome.envelope.message).toContain(
        "weekly-log/2026.tsv:2:",
      );
      expect(brokenOutcome.envelope.message).toContain("seal-broken");
      expect(brokenOutcome.envelope.message).toContain("Repair:");
    }
  });

  test("chapter plan --draft refuses a seal-malformed weekly log", async () => {
    const { wiki, cli, chapterDraftPath } = await createDraftPlanFixture();
    writeLog2026(wiki, [`${makeCells("L1", "Bad seal.")}\tnot-a-seal`]);
    const malformedOutcome = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      chapterDraftPath,
    ]);
    expect(malformedOutcome).toMatchObject({ kind: "envelope" });
    expect<unknown>(malformedOutcome).toEqual(
      expect.not.objectContaining({ exitCode: 0 }),
    );
    if (malformedOutcome.kind === "envelope") {
      expect(malformedOutcome.envelope.message).toContain(
        "weekly-log/2026.tsv:2:",
      );
      expect(malformedOutcome.envelope.message).toContain("seal-malformed");
      expect(malformedOutcome.envelope.message).toContain("Repair:");
    }
  });
});
