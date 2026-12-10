import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  runChapterApplyInProcess,
} from "./support/chapter-apply.ts";
import {
  pushBatchInProcess,
  recordedChapter,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  defaultDraftThroughLine,
  readPlanStems,
  runChapterPlanDraftInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { expectPlainCovers } from "./support/output-checks.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  checkRecordedBlocks,
  draftChapterPlainWith,
  recordedRelationshipWiki,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(3);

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
      buildDraftWithFrontMatter(defaultDraftThroughLine, [
        buildChapterBlock({
          heading: "2026-04 Apr to May · Late April and May",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We planted tomatoes in late April."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:apr-24; approved 2026-06-15 by Ada`,
        }),
        handKeptPlain,
      ]),
    );
    expect(await runChapterPlanDraftInProcess(cli, wiki, draftPath)).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
    const applied = await runChapterApplyInProcess(cli, wiki, draftPath);
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(applied.envelope.result.data).toEqual({
      status: "written",
      record: "person_ada",
      headingsWritten: [
        "The story so far",
        "Coming up",
        "2026-04 Apr to May · Late April and May",
      ],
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
      buildDraftWithFrontMatter(defaultDraftThroughLine, [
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
      headingsWritten: [
        "The story so far",
        "Coming up",
        "2026-02 Feb to Jun · Spring transition",
      ],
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

  test(
    "F1 probe: quarterly span plan prints windowLabel in JSON and plain output, and wrong title guesses repair to the span label",
    async () => {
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

      const planData = readObject(
        await runChapterPlanInProcess(cli, base.wiki),
        "planData",
        (record) => record,
      );
      expect(planData["windowLabel"]).toBe("2026-02 Feb to Jun");

      const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
      const plainRun = spawnCliPlain(
        consumerCliPath,
        ["chapter", "plan", "--wiki", base.wiki, "--record", "person_ada"],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: {
            XDG_STATE_HOME: base.stateHome,
            FIXTURE_WIKI_INGESTION: "on",
            FIXTURE_WIKI_RELATIONSHIP: "on",
            FIXTURE_WIKI_CLOCK: "2026-07-05T12:00:00Z",
            FIXTURE_WIKI_CHAPTER_LENGTH: "quarterly",
          },
        },
      );
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stdout).toContain("Window label: 2026-02 Feb to Jun");
      expect(plainRun.stdout).toContain("Summary stem: 1 Feb to 30 Jun 2026");
      expect(plainRun.stdout).toContain(
        "Provenance stem: window 2026-02-01 to 2026-06-30 Europe/Lisbon;",
      );
      expectPlainCovers(planData, plainRun.stdout, {
        omit: [
          "dueOn",
          "skippedSpan",
          "counted",
          "items",
          "contactEpisodes",
          "reflections",
          "rememberedLater",
          "readThrough",
          "evidenceBasis",
          "summaryNow",
        ],
        allowPlainLines: [/^Chapter plan for person_ada:/],
        format: {
          due: (value) => (value === true ? "Status: due" : "Status: not due"),
        },
      });

      const stems = await readPlanStems(cli, base.wiki);
      const wrongMonthDraft = writeDraftFile(
        buildDraftWithFrontMatter(defaultDraftThroughLine, [
          buildChapterBlock({
            heading: "2026-02 February · Wrong month guess",
            summaryLine: `${stems.summaryStem} · approved by Ada`,
            claims: ["- Observed: We sorted seeds in February."],
            provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:feb-10; approved 2026-07-05 by Ada`,
          }),
          januaryPlain,
        ]),
        "wrong-month.md",
      );
      const wrongMonthAudit = await runChapterPlanDraftInProcess(
        cli,
        base.wiki,
        wrongMonthDraft,
      );
      const wrongMonthSummaryMatch = wrongMonthAudit.findings.filter(
        (finding) => finding.kind === "summary-mismatch",
      );
      expect(wrongMonthSummaryMatch.map((finding) => finding.detail)).toEqual([
        'Chapter "2026-02 February · Wrong month guess" title ("2026-02 February") does not match span window ("2026-02-01 to 2026-06-30", expected "2026-02 Feb to Jun"). Repair: title the chapter "2026-02 Feb to Jun".',
      ]);

      const wrongQuarterDraft = writeDraftFile(
        buildDraftWithFrontMatter(defaultDraftThroughLine, [
          buildChapterBlock({
            heading: "2026-02 Q1 Jan to Mar · Wrong quarter guess",
            summaryLine: `${stems.summaryStem} · approved by Ada`,
            claims: ["- Observed: We sorted seeds in February."],
            provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:feb-10; approved 2026-07-05 by Ada`,
          }),
          januaryPlain,
        ]),
        "wrong-quarter.md",
      );
      const wrongQuarterAudit = await runChapterPlanDraftInProcess(
        cli,
        base.wiki,
        wrongQuarterDraft,
      );
      const wrongQuarterSummaryMatch = wrongQuarterAudit.findings.filter(
        (finding) => finding.kind === "summary-mismatch",
      );
      expect(wrongQuarterSummaryMatch.map((finding) => finding.detail)).toEqual(
        [
          'Chapter "2026-02 Q1 Jan to Mar · Wrong quarter guess" approved window ("2026-02-01 to 2026-06-30") is a span window requiring title "2026-02 Feb to Jun". Repair: title the chapter "2026-02 Feb to Jun".',
        ],
      );
    },
    realProcessTimeout,
  );

  test("F3: approved plain-month title with a two-month span window fails family check", async () => {
    const findings = await checkRecordedBlocks([
      {
        key: "2026-04 April",
        plain: approvedChapterPlainWith(
          "2026-04 April · Mislabelled",
          "21 Apr to 31 May 2026 · 5 texts · no gaps · approved by Ada",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-04-21 to 2026-05-31 Europe/Lisbon",
          counted: "5 texts",
        }),
      },
    ]);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "summary-mismatch",
    ]);
    expect(findings.map((finding) => finding.detail)).toEqual([
      'Chapter "2026-04 April · Mislabelled" title ("2026-04 April") does not match span window ("2026-04-21 to 2026-05-31", expected "2026-04 Apr to May"). Repair: title the chapter "2026-04 Apr to May".',
    ]);
  });

  test("F4 and F9: overlapping windows across different keys fail shape-chapter-order with key-and-window repair messages", async () => {
    const approvedSpan = {
      key: "2026-04 Apr to May",
      plain: approvedChapterPlainWith(
        "2026-04 Apr to May · Late April and May",
        "21 Apr to 31 May 2026 · 5 texts · no gaps · approved by Ada",
      ),
      appearance: "approved" as const,
      fields: chapterFields({
        window: "2026-04-21 to 2026-05-31 Europe/Lisbon",
        counted: "5 texts",
      }),
    };
    const draftMay = {
      key: "2026-05 May",
      plain: draftChapterPlainWith(
        "2026-05 May · draft, closes 1 Jun",
        "1 May to 15 May 2026 so far · 5 texts · no gaps · not yet approved",
      ),
      appearance: "draft" as const,
      fields: chapterFields({
        window: "2026-05-01 to 2026-05-15 Europe/Lisbon",
        counted: "5 texts",
        approved: null,
      }),
    };

    const overlappingApproved = await checkRecordedBlocks([
      {
        key: "2026-05 May",
        plain: approvedChapterPlainWith(
          "2026-05 May · Overlapping May",
          "1 May to 31 May 2026 · 5 texts · no gaps · approved by Ada",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-05-01 to 2026-05-31 Europe/Lisbon",
          counted: "5 texts",
        }),
      },
      approvedSpan,
    ]);
    expect(
      overlappingApproved
        .filter((finding) => finding.kind === "shape-chapter-order")
        .map((finding) => finding.detail),
    ).toEqual([
      "Approved chapters must appear in strictly descending key and non-overlapping window order. Repair: order approved chapters newest first with non-overlapping windows.",
    ]);

    const orderDetails = (
      findings: readonly { readonly kind: string; readonly detail: string }[],
    ) =>
      findings
        .filter((f) => f.kind === "shape-chapter-order")
        .map((f) => f.detail);
    expect(
      orderDetails(await checkRecordedBlocks([draftMay, approvedSpan])),
    ).toEqual([
      'Draft chapter "2026-05" must come after approved chapter "2026-04" by key and non-overlapping window. Repair: start the draft chapter after approved chapter "2026-04" ends.',
    ]);
    expect(
      orderDetails(
        await checkRecordedBlocks([
          draftMay,
          {
            key: "2026-04 Apr to May",
            plain: draftChapterPlainWith(
              "2026-04 Apr to May · draft, closes 1 Jun",
              "21 Apr to 31 May 2026 so far · 5 texts · no gaps · not yet approved",
            ),
            appearance: "draft",
            fields: chapterFields({
              window: "2026-04-21 to 2026-05-31 Europe/Lisbon",
              counted: "5 texts",
              approved: null,
            }),
          },
        ]),
      ),
    ).toEqual([
      "Draft chapters must appear in strictly descending key and non-overlapping window order. Repair: order draft chapters newest first with non-overlapping windows.",
    ]);
  });
});
