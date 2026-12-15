import { describe, expect, test } from "bun:test";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  buildDraftWithFrontMatter,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import {
  runChapterReopenInProcess,
  writeReasonFile,
} from "./support/chapter-reopen.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { readObject, readString } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

const revisionClock = "2026-06-10T12:00:00Z";
const revisionDay = "2026-06-10";
const revisionReason = "Late reflection clarified the autumn seed swap.";
const throughLine =
  "Ada is a friend from the allotment who shared seeds across winter.";

type AuditFixture = {
  readonly wiki: string;
  readonly stateHome: string;
  readonly cli: ReturnType<typeof fixtureWiki>;
  readonly revKey: string;
  readonly summaryStem: string;
  readonly provenanceStem: string;
  readonly summaryRevisionTail: string;
  readonly provenanceRevisionTail: string;
  readonly originalApprovedDate: string;
  readonly v1Heading: string;
  readonly v1SummaryLine: string;
  readonly v1Claim: string;
  readonly decBlockPlain: string;
};

async function setupTwoChapterRevisionFixture(): Promise<AuditFixture> {
  const first = await setupCleanFirstChapterWiki();
  const appliedFirst = await runChapterApplyInProcess(
    first.cli,
    first.wiki,
    first.draftPath,
  );
  expect(appliedFirst.exitCode, appliedFirst.envelope.message).toBe(0);

  const decStems = await readPlanStems(first.cli, first.wiki);
  const decPlainBlock = [
    `### ${decStems.chapterKey} December · Winter check`,
    `${decStems.summaryStem} · approved by Ada`,
    "",
    "- Observed: Checked the greenhouse latch before frost.",
  ].join("\n");
  const decDraftBlock = `${decPlainBlock}\nprovenance: ${decStems.provenanceStem}; claim evidence 1: chat:1; approved ${first.closingDay} by Ada`;
  const v1Heading = `${first.stems.chapterKey} November · Seedlings planted`;
  const v1SummaryLine = `${first.stems.summaryStem} · approved by Ada`;
  const v1Claim = "- Observed: We traded tomato seedlings on Saturday morning.";
  const v1PlainBlock = [`### ${v1Heading}`, v1SummaryLine, "", v1Claim].join(
    "\n",
  );
  const secondDraftPath = writeDraftFile(
    buildDraftWithFrontMatter(throughLine, [decDraftBlock, v1PlainBlock]),
  );
  const appliedSecond = await runChapterApplyInProcess(
    first.cli,
    first.wiki,
    secondDraftPath,
  );
  expect(appliedSecond.exitCode, appliedSecond.envelope.message).toBe(0);

  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: first.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      labelWords: ["stubborn"],
      clock: () => new Date(revisionClock),
    },
  });
  const reasonPath = writeReasonFile(first.wiki, revisionReason);
  const opened = await runChapterReopenInProcess(cli, [
    "--wiki",
    first.wiki,
    "--record",
    "person_ada",
    "--reference",
    first.stems.chapterKey,
    "--because-file",
    reasonPath,
  ]);
  expect(opened.exitCode, opened.envelope.message).toBe(0);

  const planRes = await cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    first.wiki,
    "--record",
    "person_ada",
    "--revise",
    first.stems.chapterKey,
  ]);
  expect(planRes.kind).toBe("envelope");
  if (planRes.kind !== "envelope") {
    throw new Error("Expected envelope from chapter plan --revise");
  }
  expect(planRes.exitCode, planRes.envelope.message).toBe(0);
  const data = readObject(
    planRes.envelope.result.data,
    "revisePlan",
    (value) => value,
  );
  return {
    wiki: first.wiki,
    stateHome: first.stateHome,
    cli,
    revKey: first.stems.chapterKey,
    summaryStem: readString(data["summaryStem"], "summaryStem"),
    provenanceStem: readString(data["provenanceStem"], "provenanceStem"),
    summaryRevisionTail: readString(
      data["summaryRevisionTail"],
      "summaryRevisionTail",
    ),
    provenanceRevisionTail: readString(
      data["provenanceRevisionTail"],
      "provenanceRevisionTail",
    ),
    originalApprovedDate: readString(
      data["originalApprovedDate"],
      "originalApprovedDate",
    ),
    v1Heading,
    v1SummaryLine,
    v1Claim,
    decBlockPlain: decPlainBlock,
  };
}

function buildRevisedDraftBlock(
  fixture: AuditFixture,
  overrides: {
    readonly heading?: string;
    readonly summaryLine?: string;
    readonly reasonLine?: string | null;
    readonly claims?: readonly string[];
    readonly provenanceLine?: string;
  } = {},
): string {
  const lines = [
    `### ${overrides.heading ?? `${fixture.revKey} November · Seed swap clarified`}`,
    overrides.summaryLine ??
      `${fixture.summaryStem} · approved by Ada${fixture.summaryRevisionTail}`,
  ];
  if (overrides.reasonLine !== null) {
    lines.push(overrides.reasonLine ?? `Revised because: ${revisionReason}`);
  }
  lines.push(
    "",
    ...(overrides.claims ?? [
      "- Observed: Traded heirloom tomato seedlings after market.",
    ]),
    `provenance: ${overrides.provenanceLine ?? `${fixture.provenanceStem}; claim evidence 1: chat:1; approved ${fixture.originalApprovedDate} by Ada; ${fixture.provenanceRevisionTail}`}`,
  );
  return lines.join("\n");
}

async function auditRevisionDraft(
  fixture: AuditFixture,
  draftBlocks: readonly string[],
): Promise<{
  readonly status: string;
  readonly kinds: readonly string[];
}> {
  const draftPath = writeDraftFile(
    buildDraftWithFrontMatter(throughLine, draftBlocks),
  );
  const res = await fixture.cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    fixture.wiki,
    "--record",
    "person_ada",
    "--revise",
    fixture.revKey,
    "--draft",
    draftPath,
  ]);
  expect(res.kind).toBe("envelope");
  if (res.kind !== "envelope") {
    throw new Error("Expected envelope from chapter plan --draft --revise");
  }
  expect(res.exitCode, res.envelope.message).toBe(0);
  const data = readObject(res.envelope.result.data, "planData", (v) => v);
  const draft = readObject(data["draft"], "draft", (v) => v);
  const rawFindings = draft["findings"];
  expect(
    Array.isArray(rawFindings),
    "Expected draft.findings to be an array",
  ).toBe(true);
  if (!Array.isArray(rawFindings)) {
    throw new Error("Expected draft.findings to be an array");
  }
  const findings = rawFindings.map((entry) =>
    readString(readObject(entry, "finding", (v) => v)["kind"], "finding.kind"),
  );
  return {
    status: readString(draft["status"], "draft.status"),
    kinds: findings,
  };
}

describe("Spec I chapter plan --draft --revise audit", () => {
  test("refuses --draft --revise without an open reopen request", async () => {
    const first = await setupCleanFirstChapterWiki();
    const applied = await runChapterApplyInProcess(
      first.cli,
      first.wiki,
      first.draftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    const res = await first.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      first.wiki,
      "--record",
      "person_ada",
      "--revise",
      first.stems.chapterKey,
      "--draft",
      first.draftPath,
    ]);
    expect(res.kind).toBe("envelope");
    if (res.kind !== "envelope") return;
    expect(res.exitCode, res.envelope.message).toBe(3);
    expect(res.envelope.message).toContain(
      `chapter reopen --wiki <root> --record person_ada --reference ${first.stems.chapterKey} --because-file <path>`,
    );
  });

  test("passes a clean revision draft with a changed moment title keeping the chapter key", async () => {
    const fixture = await setupTwoChapterRevisionFixture();
    const audited = await auditRevisionDraft(fixture, [
      fixture.decBlockPlain,
      buildRevisedDraftBlock(fixture),
    ]);
    expect(audited.status).toBe("awaiting-approval");
    expect(audited.kinds).toEqual([]);
  });

  test("isolates revision-unchanged, new-chapter-count, revision-reason, and earlier-chapter-changed", async () => {
    const fixture = await setupTwoChapterRevisionFixture();
    const unchangedBlock = [
      `### ${fixture.v1Heading}`,
      fixture.v1SummaryLine,
      "",
      fixture.v1Claim,
    ].join("\n");
    expect(
      (
        await auditRevisionDraft(fixture, [
          fixture.decBlockPlain,
          unchangedBlock,
        ])
      ).kinds,
    ).toEqual(["revision-unchanged"]);

    const extraChapter = buildChapterBlock({
      heading: "2026-01 January · Extra chapter",
      summaryLine:
        "1 Jan to 31 Jan 2026 · no messages · no gaps · approved by Ada",
      claims: ["- Observed: Met in January."],
      provenanceLine: `window 2026-01-01 to 2026-01-31 Europe/Lisbon; counted none; written episodes 0; other episodes 0; reflections 0; coverage gaps none; read-through 1; evidence basis v2:sha256:${"c".repeat(64)}; claim evidence 1: chat:1; approved ${revisionDay} by Ada`,
    });
    expect(
      (
        await auditRevisionDraft(fixture, [
          extraChapter,
          fixture.decBlockPlain,
          buildRevisedDraftBlock(fixture),
        ])
      ).kinds,
    ).toEqual(["new-chapter-count"]);

    expect(
      (
        await auditRevisionDraft(fixture, [
          fixture.decBlockPlain,
          buildRevisedDraftBlock(fixture, {
            reasonLine: "Revised because: Different reason text.",
          }),
        ])
      ).kinds,
    ).toEqual(["revision-reason"]);

    const editedDec = fixture.decBlockPlain.replace(
      "before frost.",
      "after frost.",
    );
    expect(
      (
        await auditRevisionDraft(fixture, [
          editedDec,
          buildRevisedDraftBlock(fixture),
        ])
      ).kinds,
    ).toEqual(["earlier-chapter-changed"]);
  });

  test("isolates summary-mismatch, summary-differs, provenance-differs, and both approval-date checks", async () => {
    const fixture = await setupTwoChapterRevisionFixture();
    expect(
      (
        await auditRevisionDraft(fixture, [
          fixture.decBlockPlain,
          buildRevisedDraftBlock(fixture, {
            summaryLine: `${fixture.summaryStem} · approved by Ada · revised 9 Jun 2026`,
          }),
        ])
      ).kinds,
    ).toEqual(["summary-mismatch"]);

    const wrongSeal = `v1:sha256:${"f".repeat(64)}`;
    expect(
      (
        await auditRevisionDraft(fixture, [
          fixture.decBlockPlain,
          buildRevisedDraftBlock(fixture, {
            provenanceLine: `${fixture.provenanceStem}; claim evidence 1: chat:1; approved ${fixture.originalApprovedDate} by Ada; revised ${revisionDay}; replaces ${wrongSeal}`,
          }),
        ])
      ).kinds,
    ).toEqual(["provenance-differs"]);

    const summaryWithoutTail = await auditRevisionDraft(fixture, [
      fixture.decBlockPlain,
      buildRevisedDraftBlock(fixture, {
        summaryLine: `${fixture.summaryStem} · approved by Ada`,
      }),
    ]);
    expect(summaryWithoutTail.kinds).toEqual([
      "summary-mismatch",
      "summary-differs",
    ]);

    const yesterdayTail = fixture.provenanceRevisionTail.replace(
      revisionDay,
      "2026-06-09",
    );
    expect(
      (
        await auditRevisionDraft(fixture, [
          fixture.decBlockPlain,
          buildRevisedDraftBlock(fixture, {
            summaryLine: `${fixture.summaryStem} · approved by Ada · revised 9 Jun 2026`,
            provenanceLine: `${fixture.provenanceStem}; claim evidence 1: chat:1; approved ${fixture.originalApprovedDate} by Ada; ${yesterdayTail}`,
          }),
        ])
      ).kinds,
    ).toEqual(["approval-date"]);

    expect(
      (
        await auditRevisionDraft(fixture, [
          fixture.decBlockPlain,
          buildRevisedDraftBlock(fixture, {
            provenanceLine: `${fixture.provenanceStem}; claim evidence 1: chat:1; approved ${revisionDay} by Ada; ${fixture.provenanceRevisionTail}`,
          }),
        ])
      ).kinds,
    ).toEqual(["approval-date"]);
  });

  test("runs Label, Quote, and locator checks on the revised chapter and Revised because: line", async () => {
    const fixture = await setupTwoChapterRevisionFixture();
    expect(
      (
        await auditRevisionDraft(fixture, [
          fixture.decBlockPlain,
          buildRevisedDraftBlock(fixture, {
            claims: ["- Observed: Ada was stubborn about the seed tray."],
          }),
        ])
      ).kinds,
    ).toEqual(["label-word"]);

    expect(
      (
        await auditRevisionDraft(fixture, [
          fixture.decBlockPlain,
          buildRevisedDraftBlock(fixture, {
            claims: [
              '- Observed: She wrote "we should definitely meet soon" in chat.',
            ],
          }),
        ])
      ).kinds,
    ).toEqual(["quote-run"]);

    expect(
      (
        await auditRevisionDraft(fixture, [
          fixture.decBlockPlain,
          buildRevisedDraftBlock(fixture, {
            provenanceLine: `${fixture.provenanceStem}; claim evidence 1: chat:missing-999; approved ${fixture.originalApprovedDate} by Ada; ${fixture.provenanceRevisionTail}`,
          }),
        ])
      ).kinds,
    ).toEqual(["locator-not-held"]);

    const labelInReason = await auditRevisionDraft(fixture, [
      fixture.decBlockPlain,
      buildRevisedDraftBlock(fixture, {
        reasonLine:
          'Revised because: She seemed stubborn and said "we should definitely meet soon".',
      }),
    ]);
    expect(labelInReason.kinds).toEqual([
      "quote-run",
      "label-word",
      "revision-reason",
    ]);
  });
});
