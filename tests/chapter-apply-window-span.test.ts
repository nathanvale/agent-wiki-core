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

  test("case 3 recorded early closing passes draft audit, chapter apply and family check, while wrong span end or reversed order fails", async () => {
    const earlyMarchPlain = approvedChapterPlainWith(
      "2026-03 March · Early March closing",
      "1 Mar to 14 Mar 2026 · 12 texts · no gaps · approved by Ada",
    );
    const base = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-03 March",
        heading: "2026-03 March · Early March closing",
        summaryLine:
          "1 Mar to 14 Mar 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-03-01 to 2026-03-14 Europe/Lisbon",
        approved: "2026-03-14 by Ada",
        appearance: "approved",
      }),
    ]);
    const cli = createChapterApplyCli({
      stateHome: base.stateHome,
      clock: "2026-05-02T12:00:00Z",
      chapterLength: "monthly",
    });
    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-03-15T00:00:00Z",
        through: "2026-05-01T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [
        {
          id: "mar-20",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:mar-20",
          occurred: "2026-03-20T10:00:00Z",
        },
      ],
    });
    const stems = await readPlanStems(cli, base.wiki);
    expect(stems.chapterKey).toBe("2026-03");
    expect(stems.summaryStem).toBe("15 Mar to 30 Apr 2026 · 1 text · 1 gap");

    const draftPath = writeDraftFile(
      buildDraftWithFrontMatter(null, [
        buildChapterBlock({
          heading: "2026-03 Mar to Apr · Late March and April",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We sorted seeds after mid-March."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:mar-20; approved 2026-05-02 by Ada`,
        }),
        earlyMarchPlain,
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
      headingsWritten: ["2026-03 Mar to Apr · Late March and April"],
      chapterKey: "2026-03",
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
    const relationshipFindings = readFamilyCheckFindings(
      checkRun.envelope.result.data,
    ).filter((finding) => finding.check === "relationship");
    expect(
      relationshipFindings.filter(
        (finding) => !finding.detail.includes("2026-03 March"),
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
