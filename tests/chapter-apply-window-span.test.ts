import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  runChapterApplyInProcess,
} from "./support/chapter-apply.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  readPlanStems,
  runChapterPlanDraftInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  checkRecordedBlocks,
  recordedRelationshipWiki,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

describe("spec I check 2 and spec O check 2: irregular windows through draft audit, chapter apply and family check", () => {
  test("case 2 draft built from plan stems passes chapter plan --draft and chapter apply with irregular dates in stems", async () => {
    const handKeptPlain = [
      "### 2026-04 April · Hand-kept April note",
      "",
      "3 Apr to 20 Apr 2026 · approved by Ada",
      "",
      "- Observed: We pruned the apple tree together.",
    ].join("\n");
    const wiki = recordedRelationshipWiki({ relationship: handKeptPlain });
    const stateHome = newStateHome();
    const cli = createChapterApplyCli({
      stateHome,
      clock: "2026-06-15T12:00:00Z",
      chapterLength: "monthly",
    });

    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-21T00:00:00+01:00",
        through: "2026-06-01T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [
        {
          id: "apr-24",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:apr-24",
          occurred: "2026-04-24T09:00:00+01:00",
        },
      ],
    });

    const stems = await readPlanStems(cli, wiki);
    expect(stems.chapterKey).toBe("2026-04");
    expect(stems.summaryStem).toBe("21 Apr to 31 May 2026 · 1 text · 1 gap");
    expect(stems.provenanceStem).toContain(
      "window 2026-04-21 to 2026-05-31 Europe/Lisbon;",
    );

    const draftPath = writeDraftFile(
      buildDraftWithFrontMatter(null, [
        buildChapterBlock({
          heading: "2026-04 Apr to May · Late April and May",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We planted tomatoes in late April."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:apr-24; approved 2026-06-15 by Ada`,
        }),
        handKeptPlain,
      ]),
    );

    const audit = await runChapterPlanDraftInProcess(cli, wiki, draftPath);
    expect(audit).toEqual({ status: "awaiting-approval", findings: [] });

    const applied = await runChapterApplyInProcess(cli, wiki, draftPath);
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(applied.envelope.result.data).toEqual({
      status: "written",
      record: "person_ada",
      headingsWritten: ["2026-04 Apr to May · Late April and May"],
      chapterKey: "2026-04",
      location: "wiki/people/ada-mercer.md",
    });

    const noteText = readFileSync(`${wiki}/wiki/people/ada-mercer.md`, "utf8");
    expect(noteText).toContain("2026-04 Apr to May · Late April and May");
    expect(noteText).toContain("21 Apr to 31 May 2026 · 1 text · 1 gap");
  });

  test("case 1 quarterly transition passes draft audit, chapter apply and family check, while wrong span end or reversed same-key order fails", async () => {
    const januaryPlain = approvedChapterPlainWith(
      "2026-01 January · Winter seed list",
      "1 Jan to 31 Jan 2026 · 12 texts · no gaps · approved by Ada",
    );
    const base = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-01 January",
        heading: "2026-01 January · Winter seed list",
        summaryLine:
          "1 Jan to 31 Jan 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-01-01 to 2026-01-31 Europe/Lisbon",
        approved: "2026-02-02 by Ada",
        appearance: "approved",
      }),
    ]);
    const cli = createChapterApplyCli({
      stateHome: base.stateHome,
      clock: "2026-07-05T12:00:00Z",
      chapterLength: "quarterly",
    });
    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-02-01T00:00:00Z",
        through: "2026-07-01T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [
        {
          id: "feb-10",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:feb-10",
          occurred: "2026-02-10T10:00:00Z",
        },
      ],
    });
    const stems = await readPlanStems(cli, base.wiki);
    expect(stems.chapterKey).toBe("2026-02");
    expect(stems.summaryStem).toBe("1 Feb to 30 Jun 2026 · 1 text · 1 gap");

    const draftPath = writeDraftFile(
      buildDraftWithFrontMatter(null, [
        buildChapterBlock({
          heading: "2026-02 Feb to Jun · Spring transition",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We sorted seeds in February."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:feb-10; approved 2026-07-05 by Ada`,
        }),
        januaryPlain,
      ]),
    );
    expect(
      await runChapterPlanDraftInProcess(cli, base.wiki, draftPath),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
    const applied = await runChapterApplyInProcess(cli, base.wiki, draftPath);
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(applied.envelope.result.data).toEqual({
      status: "written",
      record: "person_ada",
      headingsWritten: ["2026-02 Feb to Jun · Spring transition"],
      chapterKey: "2026-02",
      location: "wiki/people/ada-mercer.md",
    });

    const checkRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      base.wiki,
    ]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") return;
    expect(checkRun.exitCode).toBe(0);
    expect(
      readFamilyCheckFindings(checkRun.envelope.result.data).filter(
        (finding) => finding.check === "relationship",
      ),
    ).toEqual([]);

    const wrongSpanEnd = await checkRecordedBlocks([
      {
        key: "2026-04 Apr to May",
        plain: approvedChapterPlainWith(
          "2026-04 Apr to May · Short irregular end",
          "21 Apr to 15 May 2026 · 5 texts · no gaps · approved by Ada",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-04-21 to 2026-05-15 Europe/Lisbon",
          counted: "5 texts",
        }),
      },
    ]);
    expect(wrongSpanEnd.map((finding) => finding.kind)).toEqual([
      "summary-mismatch",
    ]);

    const reversedSameKey = await checkRecordedBlocks([
      {
        key: "2026-04 April",
        plain: approvedChapterPlainWith(
          "2026-04 April · Earlier April",
          "1 Apr to 20 Apr 2026 · 5 texts · no gaps · approved by Ada",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-04-01 to 2026-04-20 Europe/Lisbon",
          counted: "5 texts",
        }),
      },
      {
        key: "2026-04 Apr to May",
        plain: approvedChapterPlainWith(
          "2026-04 Apr to May · Later April and May",
          "21 Apr to 31 May 2026 · 5 texts · no gaps · approved by Ada",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-04-21 to 2026-05-31 Europe/Lisbon",
          counted: "5 texts",
        }),
      },
    ]);
    expect(
      reversedSameKey.some((finding) => finding.kind === "shape-chapter-order"),
    ).toBe(true);
  });
});
