import { describe, expect, test } from "bun:test";
import {
  buildChapterBlock,
  buildDraftSection,
  draftAuditClosingDay,
  runChapterPlanDraftInProcess,
  setupTwoChapterDraftAuditWiki,
  writeDraftFile,
} from "./support/draft-audit.ts";

describe("spec I check 5: provenance stem field comparisons, missing and malformed provenance", () => {
  test("reports provenance-differs naming each mutated stem field, plus provenance-missing and provenance-malformed", async () => {
    const fixture = await setupTwoChapterDraftAuditWiki();
    const otherBasis = `v2:sha256:${"f".repeat(64)}`;

    const stemMutations: readonly {
      readonly field: string;
      readonly mutate: (stem: string) => string;
    }[] = [
      {
        field: "window",
        mutate: (stem) =>
          stem.replace(
            "window 2026-04-01 to 2026-04-30 Europe/Lisbon",
            "window 2026-04-01 to 2026-04-29 Europe/Lisbon",
          ),
      },
      {
        field: "counted",
        mutate: (stem) => stem.replace("counted 2 texts", "counted 9 texts"),
      },
      {
        field: "written episodes",
        mutate: (stem) =>
          stem.replace("written episodes 2", "written episodes 5"),
      },
      {
        field: "other episodes",
        mutate: (stem) => stem.replace("other episodes 0", "other episodes 1"),
      },
      {
        field: "reflections",
        mutate: (stem) => stem.replace("reflections 0", "reflections 1"),
      },
      {
        field: "coverage gaps",
        mutate: (stem) =>
          stem.replace(/coverage gaps [^;]+/, "coverage gaps none"),
      },
      {
        field: "read-through",
        mutate: (stem) => stem.replace("read-through 2", "read-through 99"),
      },
      {
        field: "evidence basis",
        mutate: (stem) =>
          stem.replace(
            /evidence basis v2:sha256:[0-9a-f]{64}/,
            `evidence basis ${otherBasis}`,
          ),
      },
    ];

    for (const mutation of stemMutations) {
      const mutatedStem = mutation.mutate(fixture.stems.provenanceStem);
      expect(mutatedStem, mutation.field).not.toBe(
        fixture.stems.provenanceStem,
      );
      const block = buildChapterBlock({
        heading: "2026-04 April · Seedlings planted",
        summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
        claims: ["- Observed: We met twice at the allotment."],
        provenanceLine: `${mutatedStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
      });
      const draftPath = writeDraftFile(
        buildDraftSection([block, fixture.marchPlain, fixture.febPlain]),
      );
      const audit = await runChapterPlanDraftInProcess(
        fixture.cli,
        fixture.wiki,
        draftPath,
      );
      expect(audit.status, mutation.field).toBe("findings");
      const draftAuditFindings = audit.findings.filter(
        (finding) => finding.check === "draft-audit",
      );
      expect(
        draftAuditFindings.map((finding) => ({
          check: finding.check,
          kind: finding.kind,
          line: finding.line,
        })),
        mutation.field,
      ).toEqual([
        { check: "draft-audit", kind: "provenance-differs", line: 12 },
      ]);
      expect(draftAuditFindings[0]?.detail, mutation.field).toContain(
        mutation.field,
      );
    }

    const missingProvBlock = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: null,
    });
    const missingProvPath = writeDraftFile(
      buildDraftSection([
        missingProvBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const missingProvAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      missingProvPath,
    );
    expect(missingProvAudit.status).toBe("findings");
    expect(
      missingProvAudit.findings
        .filter((finding) => finding.check === "draft-audit")
        .map((finding) => ({
          check: finding.check,
          kind: finding.kind,
          line: finding.line,
        })),
    ).toEqual([{ check: "draft-audit", kind: "provenance-missing", line: 7 }]);

    const malformedProvBlock = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: "not-a-valid-provenance-line",
    });
    const malformedProvPath = writeDraftFile(
      buildDraftSection([
        malformedProvBlock,
        fixture.marchPlain,
        fixture.febPlain,
      ]),
    );
    const malformedProvAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      malformedProvPath,
    );
    expect(malformedProvAudit.status).toBe("findings");
    expect(
      malformedProvAudit.findings
        .filter((finding) => finding.check === "draft-audit")
        .map((finding) => ({
          check: finding.check,
          kind: finding.kind,
          line: finding.line,
        })),
    ).toEqual([
      { check: "draft-audit", kind: "provenance-malformed", line: 12 },
    ]);

    const wrongDateBlock = buildChapterBlock({
      heading: "2026-04 April · Seedlings planted",
      summaryLine: `${fixture.stems.summaryStem} · approved by Ada`,
      claims: ["- Observed: We met twice at the allotment."],
      provenanceLine: `${fixture.stems.provenanceStem}; claim evidence 1: chat:1; approved 2026-05-01 by Ada`,
    });
    const wrongDatePath = writeDraftFile(
      buildDraftSection([wrongDateBlock, fixture.marchPlain, fixture.febPlain]),
    );
    const wrongDateAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      wrongDatePath,
    );
    expect(wrongDateAudit.status).toBe("findings");
    expect(
      wrongDateAudit.findings
        .filter((finding) => finding.check === "draft-audit")
        .map((finding) => ({
          check: finding.check,
          kind: finding.kind,
          line: finding.line,
        })),
    ).toEqual([{ check: "draft-audit", kind: "approval-date", line: 12 }]);
  });
});
