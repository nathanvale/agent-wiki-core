import { describe, expect, test } from "bun:test";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  draftAuditClosingDay,
  readPlanStems,
  runChapterPlanDraftInProcess,
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { readObject, readString } from "./support/json.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  draftChapterPlainWith,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";

function readFamilyCheckRelationshipFindings(data: unknown) {
  const root = readObject(data, "family check data", (record) => record);
  const rawFindings = root["findings"];
  if (!Array.isArray(rawFindings)) {
    throw new Error("Expected findings array in family check data.");
  }
  return rawFindings
    .map((entry: unknown, index) =>
      readObject(entry, `findings[${String(index)}]`, (fields) => ({
        check: readString(fields["check"], "finding.check"),
        kind: readString(fields["kind"], "finding.kind"),
        detail: readString(fields["detail"], "finding.detail"),
      })),
    )
    .filter((finding) => finding.check === "relationship");
}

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

describe("spec I check 4: earlier provenance", () => {
  test("earlier approved chapter with differing provenance gives earlier-chapter-changed; omitted or equal provenance gives none", async () => {
    const marchHeading = "2026-03 March · Spring beds cleared";
    const marchSummary =
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
    const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);
    const recordedMarchFields = chapterFields({
      window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
      counted: "12 texts",
      writtenEpisodes: "2",
      otherEpisodes: "0",
      reflections: "0",
      approved: "2026-04-02 by Ada",
    });

    const base = await writeRecordedBlocks([
      {
        key: "2026-03 March",
        plain: marchPlain,
        appearance: "approved",
        fields: recordedMarchFields,
      },
    ]);
    const cli = createDraftAuditCli(base.stateHome);
    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-05-01T00:00:00+01:00",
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
    const validAprilBlock = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met at the allotment gate."],
      provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });

    const mutatedMarchFields = recordedMarchFields.replace(
      "read-through 901",
      "read-through 999",
    );
    expect(mutatedMarchFields).not.toBe(recordedMarchFields);
    const differingMarchBlock = `${marchPlain}\nprovenance: ${mutatedMarchFields}`;
    const differingDraftPath = writeDraftFile(
      buildDraftSection([validAprilBlock, differingMarchBlock]),
    );
    const differingAudit = await runChapterPlanDraftInProcess(
      cli,
      base.wiki,
      differingDraftPath,
    );
    expect(differingAudit.status).toBe("findings");
    expect(
      differingAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([
      { check: "draft-audit", kind: "earlier-chapter-changed", line: 19 },
    ]);

    const omittedDraftPath = writeDraftFile(
      buildDraftSection([validAprilBlock, marchPlain]),
    );
    expect(
      await runChapterPlanDraftInProcess(cli, base.wiki, omittedDraftPath),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });

    const equalMarchBlock = `${marchPlain}\nprovenance: ${recordedMarchFields}`;
    const equalDraftPath = writeDraftFile(
      buildDraftSection([validAprilBlock, equalMarchBlock]),
    );
    expect(
      await runChapterPlanDraftInProcess(cli, base.wiki, equalDraftPath),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });
  });
});

describe("spec I check 2: declared sources", () => {
  test("new chapter citing an undeclared source gives the same relationship finding in plan --draft and family check; earlier approved chapter gives none in either", async () => {
    const marchHeading = "2026-03 March · Spring beds cleared";
    const marchSummary =
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
    const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);

    const base = await writeRecordedBlocks([
      {
        key: "2026-03 March",
        plain: marchPlain,
        appearance: "approved",
        fields: chapterFields({
          window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
          counted: "12 texts",
          writtenEpisodes: "2",
          otherEpisodes: "0",
          reflections: "0",
          claimEvidence: "1: fax:old-1",
          approved: "2026-04-02 by Ada",
        }),
      },
    ]);
    const cli = createDraftAuditCli(base.stateHome);
    await pushBatchInProcess(cli, base.wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-05-01T00:00:00+01:00",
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

    const earlierCheck = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      base.wiki,
    ]);
    expect(earlierCheck.kind).toBe("envelope");
    if (earlierCheck.kind !== "envelope") return;
    expect(
      readFamilyCheckRelationshipFindings(earlierCheck.envelope.result.data),
    ).toEqual([]);

    const cleanDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We met at the allotment gate."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
        marchPlain,
      ]),
    );
    expect(
      await runChapterPlanDraftInProcess(cli, base.wiki, cleanDraftPath),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });

    const undeclaredDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We confirmed plans by fax."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: fax:1; approved ${draftAuditClosingDay} by Ada`,
        }),
        marchPlain,
      ]),
    );
    const draftAudit = await runChapterPlanDraftInProcess(
      cli,
      base.wiki,
      undeclaredDraftPath,
    );
    const draftRelationshipFindings = draftAudit.findings.filter(
      (finding) => finding.check === "relationship",
    );
    expect(
      draftRelationshipFindings.map(({ kind, line }) => ({ kind, line })),
    ).toEqual([{ kind: "evidence-undeclared-source", line: 11 }]);

    const draftBlockPlain = draftChapterPlainWith(
      "2026-04 April · draft, closes 1 May",
      `${stems.summaryStem.replace("2026", "2026 so far")} · not yet approved`,
    ).replace(
      "- Observed: We checked in twice about the winter roster.",
      "- Observed: We confirmed plans by fax.",
    );
    const familyCompareBase = await writeRecordedBlocks([
      {
        key: "2026-04 April",
        plain: draftBlockPlain,
        appearance: "draft",
        fields: `${stems.provenanceStem}; claim evidence 1: fax:1`,
      },
      {
        key: "2026-03 March",
        plain: marchPlain,
        appearance: "approved",
        fields: chapterFields({
          window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
          counted: "12 texts",
          writtenEpisodes: "2",
          otherEpisodes: "0",
          reflections: "0",
          claimEvidence: "1: fax:old-1",
          approved: "2026-04-02 by Ada",
        }),
      },
    ]);
    const familyCompareCli = createDraftAuditCli(familyCompareBase.stateHome);
    const familyCompare = await familyCompareCli.inProcess([
      "family",
      "check",
      "--wiki",
      familyCompareBase.wiki,
    ]);
    expect(familyCompare.kind).toBe("envelope");
    if (familyCompare.kind !== "envelope") return;
    const familyFindings = readFamilyCheckRelationshipFindings(
      familyCompare.envelope.result.data,
    );
    expect(familyFindings.map(({ kind }) => kind)).toEqual([
      "evidence-undeclared-source",
    ]);
    expect(draftRelationshipFindings[0]?.detail).toContain(
      'cites undeclared source "fax" in "fax:1"',
    );
    expect(familyFindings[0]?.detail).toContain(
      'cites undeclared source "fax" in "fax:1"',
    );
  });
});

describe("spec I check 5: coverage gaps", () => {
  test("a draft keeping a stale coverage gap gives exactly provenance-differs naming coverage gaps; recording the plan's own gap gives zero findings", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    await pushBatchInProcess(fixture.cli, fixture.wiki, {
      version: 1,
      source: "mail",
      window: {
        from: "2026-04-01T00:00:00+01:00",
        through: "2026-04-16T00:00:00+01:00",
      },
      records: ["person_ada"],
      items: [],
    });
    const stems = await readPlanStems(fixture.cli, fixture.wiki);
    expect(stems.provenanceStem).toContain(
      "coverage gaps mail 2026-04-16 to 2026-04-30",
    );

    const matchingGapDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We met twice at the allotment."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    expect(
      await runChapterPlanDraftInProcess(
        fixture.cli,
        fixture.wiki,
        matchingGapDraftPath,
      ),
    ).toEqual({
      status: "awaiting-approval",
      findings: [],
    });

    const staleGapStem = stems.provenanceStem.replace(
      "coverage gaps mail 2026-04-16 to 2026-04-30",
      "coverage gaps mail 2026-04-01 to 2026-04-30",
    );
    expect(staleGapStem).not.toBe(stems.provenanceStem);
    const staleGapDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We met twice at the allotment."],
          provenanceLine: `${staleGapStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const staleAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      staleGapDraftPath,
    );
    expect(staleAudit.status).toBe("findings");
    expect(
      staleAudit.findings.map(({ check, kind, line }) => ({
        check,
        kind,
        line,
      })),
    ).toEqual([{ check: "draft-audit", kind: "provenance-differs", line: 12 }]);
    expect(provenanceDiffersFieldsOf(staleAudit.findings)).toEqual([
      "coverage gaps",
    ]);
  });
});
