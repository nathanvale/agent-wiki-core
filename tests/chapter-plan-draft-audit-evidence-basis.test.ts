import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  draftAuditClosingDay,
  readPlanStems,
  runChapterPlanDraftInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import {
  approvedChapterPlainWith,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { relationshipPersonNote } from "./support/relationship.ts";

function provenanceDiffersFieldsOf(
  findings: readonly {
    readonly check: string;
    readonly kind: string;
    readonly detail: string;
  }[],
): readonly string[] {
  return findings
    .filter(
      (finding) =>
        finding.check === "draft-audit" &&
        finding.kind === "provenance-differs",
    )
    .map((finding) => {
      const matched = /Provenance field "([^"]+)"/.exec(finding.detail);
      if (matched?.[1] === undefined) {
        throw new Error(
          `Unexpected provenance-differs detail: ${finding.detail}`,
        );
      }
      return matched[1];
    });
}

async function setupMovedEvidenceStore() {
  const marchHeading = "2026-03 March · Spring beds cleared";
  const marchSummary =
    "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
  const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);

  const base = await writeRecordedBlocks([
    recordedChapter({
      key: "2026-03 March",
      heading: marchHeading,
      summaryLine: marchSummary,
      window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
      approved: "2026-04-02 by Ada",
      appearance: "approved",
    }),
  ]);
  writeFileSync(
    join(base.wiki, "wiki/people/sam.md"),
    relationshipPersonNote({
      title: "Sam Mercer",
      recordId: "person_sam",
    }),
    "utf8",
  );
  const cli = createDraftAuditCli(base.stateHome);
  await pushBatchInProcess(cli, base.wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2026-04-01T00:00:00+01:00",
      through: "2026-04-16T00:00:00+01:00",
    },
    records: ["person_ada"],
    items: [
      {
        id: "chat-1",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:1",
        occurred: "2026-04-10T10:00:00+01:00",
      },
    ],
  });
  const stems = await readPlanStems(cli, base.wiki);
  const draftPath = writeDraftFile(
    buildDraftSection([
      buildChapterBlock({
        heading: "2026-04 April · Seedlings planted",
        summaryLine: `${stems.summaryStem} · approved by Ada`,
        claims: ["- Observed: We checked in about the seed order."],
        provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
      }),
      marchPlain,
    ]),
  );
  return { wiki: base.wiki, stateHome: base.stateHome, cli, stems, draftPath };
}

describe("spec I check 6", () => {
  test("unchanged rerun passes, while each evidence move gives provenance-differs naming its exact changed fields", async () => {
    const unchanged = await setupMovedEvidenceStore();
    expect(
      await runChapterPlanDraftInProcess(
        unchanged.cli,
        unchanged.wiki,
        unchanged.draftPath,
      ),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
    expect(
      await runChapterPlanDraftInProcess(
        unchanged.cli,
        unchanged.wiki,
        unchanged.draftPath,
      ),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });

    const newlyEligible = await setupMovedEvidenceStore();
    await pushBatchInProcess(newlyEligible.cli, newlyEligible.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-16T00:00:00+01:00",
        through: "2026-05-01T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [
        {
          id: "chat-2",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:2",
          occurred: "2026-04-20T10:00:00+01:00",
        },
      ],
    });
    const newlyEligibleAudit = await runChapterPlanDraftInProcess(
      newlyEligible.cli,
      newlyEligible.wiki,
      newlyEligible.draftPath,
    );
    expect(newlyEligibleAudit.status).toBe("findings");
    expect(provenanceDiffersFieldsOf(newlyEligibleAudit.findings)).toEqual([
      "counted",
      "written episodes",
      "coverage gaps",
      "read-through",
      "evidence basis",
    ]);

    const lateItem = await setupMovedEvidenceStore();
    await pushBatchInProcess(lateItem.cli, lateItem.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-04-16T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [
        {
          id: "chat-late",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:late",
          occurred: "2026-04-10T14:00:00+01:00",
        },
      ],
    });
    const lateItemAudit = await runChapterPlanDraftInProcess(
      lateItem.cli,
      lateItem.wiki,
      lateItem.draftPath,
    );
    expect(lateItemAudit.status).toBe("findings");
    expect(provenanceDiffersFieldsOf(lateItemAudit.findings)).toEqual([
      "counted",
      "read-through",
      "evidence basis",
    ]);

    const changedRevision = await setupMovedEvidenceStore();
    await pushBatchInProcess(changedRevision.cli, changedRevision.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-04-16T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [
        {
          id: "chat-1",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:1",
          occurred: "2026-04-10T11:30:00+01:00",
        },
      ],
    });
    const changedRevisionAudit = await runChapterPlanDraftInProcess(
      changedRevision.cli,
      changedRevision.wiki,
      changedRevision.draftPath,
    );
    expect(changedRevisionAudit.status).toBe("findings");
    expect(provenanceDiffersFieldsOf(changedRevisionAudit.findings)).toEqual([
      "read-through",
      "evidence basis",
    ]);

    const coverageOnly = await setupMovedEvidenceStore();
    await pushBatchInProcess(coverageOnly.cli, coverageOnly.wiki, {
      version: 1,
      source: "mail",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-05-01T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [],
    });
    const coverageOnlyAudit = await runChapterPlanDraftInProcess(
      coverageOnly.cli,
      coverageOnly.wiki,
      coverageOnly.draftPath,
    );
    expect(coverageOnlyAudit.status).toBe("findings");
    expect(provenanceDiffersFieldsOf(coverageOnlyAudit.findings)).toEqual([
      "coverage gaps",
      "evidence basis",
    ]);

    const otherRecord = await setupMovedEvidenceStore();
    await pushBatchInProcess(otherRecord.cli, otherRecord.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-04-16T00:00:00+01:00",
      },
      records: ["person_sam"],
      items: [
        {
          id: "chat-sam-1",
          kind: "interaction",
          record: "person_sam",
          channel: "direct",
          locator: "chat:sam-1",
          occurred: "2026-04-10T15:00:00+01:00",
        },
      ],
    });
    const otherRecordAudit = await runChapterPlanDraftInProcess(
      otherRecord.cli,
      otherRecord.wiki,
      otherRecord.draftPath,
    );
    expect(otherRecordAudit.status).toBe("findings");
    expect(provenanceDiffersFieldsOf(otherRecordAudit.findings)).toEqual([
      "read-through",
      "evidence basis",
    ]);
  });
});
