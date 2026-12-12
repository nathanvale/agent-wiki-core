import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readObject, readString } from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";
import { cleanDraftRow } from "./support/weekly-log-apply.ts";
import {
  highRowFactName,
  highRowSentinel,
  seedWikiWithNormalAndHighRows,
  setAdaArchetype,
} from "./support/withheld-rows.ts";

type AuditFindingSummary = {
  readonly check: string;
  readonly kind: string;
  readonly detail: string;
};

function readChapterPlanStems(data: unknown): {
  readonly summaryStem: string;
  readonly provenanceStem: string;
} {
  return readObject(data, "chapterPlanData", (fields) => ({
    summaryStem: readString(fields["summaryStem"], "summaryStem"),
    provenanceStem: readString(fields["provenanceStem"], "provenanceStem"),
  }));
}

function readDraftFindings(data: unknown): readonly AuditFindingSummary[] {
  const plan = readObject(data, "chapterPlanData", (fields) => fields);
  const draft = readObject(plan["draft"], "draft", (fields) => fields);
  const raw = draft["findings"];
  if (!Array.isArray(raw)) throw new Error("Expected draft.findings array.");
  return raw.map((entry, index) =>
    readObject(entry, `findings[${String(index)}]`, (fields) => ({
      check: readString(fields["check"], "check"),
      kind: readString(fields["kind"], "kind"),
      detail: readString(fields["detail"], "detail"),
    })),
  );
}

function buildDueChapterDraft(input: {
  readonly summaryStem: string;
  readonly provenanceStem: string;
  readonly claimLine: string;
  readonly claimEvidence: string;
  readonly briefSection?: readonly string[];
  readonly standingFactRow?: {
    readonly fact: string;
    readonly value: string;
    readonly evidence: string;
  };
}): string {
  const standingSection =
    input.standingFactRow === undefined
      ? []
      : [
          "### Standing facts",
          "",
          "| Fact | Value | Since | As of |",
          "| --- | --- | --- | --- |",
          `| ${input.standingFactRow.fact} | ${input.standingFactRow.value} | 2026-04-12 | 2026-05-15 |`,
          "",
          `provenance: row 1: group=situation; known-by=said; evidence=${input.standingFactRow.evidence}`,
          "",
        ];
  return `${[
    "---",
    "summary: Ada kept a steady rhythm through April with ordinary plans.",
    "---",
    "",
    "## Relationship",
    "",
    ...(input.briefSection ?? []),
    ...standingSection,
    "### 2026-04 April · Steady spring rhythm",
    "",
    `${input.summaryStem} · approved by Ada`,
    "",
    `- ${input.claimLine}`,
    "",
    `provenance: ${input.provenanceStem}; claim evidence 1: ${input.claimEvidence}; approved 2026-05-15 by Ada`,
    "",
    "### 2026-03 March · Late winter",
    "",
    "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada",
    "",
    "- Observed: We checked in once during March.",
  ].join("\n")}\n`;
}

describe("spec M ticket 2: draft audit row-withheld, fact-retention isolation, and release by new row", () => {
  test("fact-retention ignores withheld row cells at normal level and sees them at high level", async () => {
    const seeded = await seedWikiWithNormalAndHighRows({ chapterDue: true });
    setAdaArchetype(seeded.wiki, "normal-layer");

    const normalPlan = await seeded.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(normalPlan.kind).toBe("envelope");
    if (normalPlan.kind !== "envelope") return;
    const stems = readChapterPlanStems(normalPlan.envelope.result.data);

    const draftPath = join(testFolder("withheld-retention-"), "draft.md");
    writeFileSync(
      draftPath,
      buildDueChapterDraft({
        summaryStem: stems.summaryStem,
        provenanceStem: stems.provenanceStem,
        claimLine: `Observed: We discussed ${highRowFactName} during April.`,
        claimEvidence: "chat:normal-1",
      }),
      "utf8",
    );

    const normalAudit = await seeded.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(normalAudit.kind).toBe("envelope");
    if (normalAudit.kind !== "envelope") return;
    const normalFindings = readDraftFindings(normalAudit.envelope.result.data);
    expect(
      normalFindings.some((finding) => finding.kind === "fact-not-retained"),
    ).toBe(true);

    setAdaArchetype(seeded.wiki, "high-layer");
    const highAudit = await seeded.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(highAudit.kind).toBe("envelope");
    if (highAudit.kind !== "envelope") return;
    const highFindings = readDraftFindings(highAudit.envelope.result.data);
    expect(
      highFindings.some((finding) => finding.kind === "fact-not-retained"),
    ).toBe(false);
  });

  test("chapter claim citing a withheld row emits row-withheld, and fact-table row citing it emits fact-privacy-exceeds-note once without row-withheld", async () => {
    const seeded = await seedWikiWithNormalAndHighRows({ chapterDue: true });
    setAdaArchetype(seeded.wiki, "normal-layer");

    const planRun = await seeded.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind !== "envelope") return;
    const stems = readChapterPlanStems(planRun.envelope.result.data);
    const dir = testFolder("withheld-claim-");

    const claimDraftPath = join(dir, "claim-cites-withheld.md");
    writeFileSync(
      claimDraftPath,
      buildDueChapterDraft({
        summaryStem: stems.summaryStem,
        provenanceStem: stems.provenanceStem,
        claimLine: "Observed: We made a quiet spring check-in.",
        claimEvidence: "log L2",
      }),
      "utf8",
    );
    const claimAudit = await seeded.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
      "--draft",
      claimDraftPath,
    ]);
    expect(claimAudit.kind).toBe("envelope");
    if (claimAudit.kind !== "envelope") return;
    const claimFindings = readDraftFindings(claimAudit.envelope.result.data);
    const withheldFindings = claimFindings.filter(
      (finding) => finding.kind === "row-withheld",
    );
    expect(withheldFindings).toHaveLength(1);
    expect(withheldFindings[0]?.check).toBe("draft-audit");
    expect(JSON.stringify(claimFindings)).not.toContain(highRowSentinel);

    const tableDraftPath = join(dir, "table-cites-withheld.md");
    writeFileSync(
      tableDraftPath,
      buildDueChapterDraft({
        summaryStem: stems.summaryStem,
        provenanceStem: stems.provenanceStem,
        claimLine: "Observed: We had an ordinary lunch.",
        claimEvidence: "log L1",
        standingFactRow: {
          fact: "Summer trip",
          value: "Coast",
          evidence: "log L2",
        },
      }),
      "utf8",
    );
    const tableAudit = await seeded.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
      "--draft",
      tableDraftPath,
    ]);
    expect(tableAudit.kind).toBe("envelope");
    if (tableAudit.kind !== "envelope") return;
    const tableFindings = readDraftFindings(tableAudit.envelope.result.data);
    expect(
      tableFindings.filter(
        (finding) => finding.kind === "fact-privacy-exceeds-note",
      ),
    ).toHaveLength(1);
    expect(
      tableFindings.filter((finding) => finding.kind === "row-withheld"),
    ).toHaveLength(0);
  });

  test("new normal row naming withheld L2 in refs passes weekly-log audit and apply, leaves L2 withheld, and can be cited without row-withheld", async () => {
    const seeded = await seedWikiWithNormalAndHighRows({ chapterDue: true });
    setAdaArchetype(seeded.wiki, "normal-layer");
    const logPath = join(seeded.wiki, "weekly-log/2026.tsv");
    const beforeLog = readFileSync(logPath, "utf8");
    const l2LineBefore = beforeLog
      .split("\n")
      .find((line) => line.startsWith("L2\t"));
    expect(l2LineBefore).toBeDefined();

    const dir = testFolder("withheld-release-");
    const releaseDraftPath = join(dir, "release-l3.tsv");
    writeFileSync(
      releaseDraftPath,
      `${cleanDraftRow({
        id: "L3",
        date: "2026-04-14",
        week: "2026-W16",
        kind: "interaction",
        what: "Released ordinary summary of spring plans.",
        event: "2026-06-20",
        evidence: "chat:normal-1",
        refs: "L2",
        level: "normal",
      })}\n`,
      "utf8",
    );

    const logDraftPlan = await seeded.cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
      "--draft",
      releaseDraftPath,
    ]);
    expect(logDraftPlan.kind).toBe("envelope");
    if (logDraftPlan.kind !== "envelope") return;
    const logDraftObj = readObject(
      logDraftPlan.envelope.result.data,
      "weeklyLogPlanData",
      (fields) => readObject(fields["draft"], "draft", (d) => d),
    );
    expect(readString(logDraftObj["status"], "draft.status")).toBe(
      "awaiting-approval",
    );

    const applyRun = await seeded.cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
      "--draft",
      releaseDraftPath,
    ]);
    expect(applyRun.kind).toBe("envelope");
    if (applyRun.kind !== "envelope") return;
    expect(applyRun.exitCode, applyRun.envelope.message).toBe(0);

    const afterLog = readFileSync(logPath, "utf8");
    expect(afterLog.split("\n").find((line) => line.startsWith("L2\t"))).toBe(
      l2LineBefore,
    );

    const postPlan = await seeded.cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(postPlan.kind).toBe("envelope");
    if (postPlan.kind !== "envelope") return;
    const postJson = JSON.stringify(postPlan.envelope.result.data);
    expect(postJson).toContain("Released ordinary summary of spring plans.");
    expect(postJson).not.toContain(highRowSentinel);

    const chapterPlan = await seeded.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(chapterPlan.kind).toBe("envelope");
    if (chapterPlan.kind !== "envelope") return;
    const stems = readChapterPlanStems(chapterPlan.envelope.result.data);
    const chapterDraftPath = join(dir, "cite-l3.md");
    writeFileSync(
      chapterDraftPath,
      buildDueChapterDraft({
        summaryStem: stems.summaryStem,
        provenanceStem: stems.provenanceStem,
        claimLine: "Observed: We talked through ordinary spring plans.",
        claimEvidence: "log L3",
      }),
      "utf8",
    );
    const chapterAudit = await seeded.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
      "--draft",
      chapterDraftPath,
    ]);
    expect(chapterAudit.kind).toBe("envelope");
    if (chapterAudit.kind !== "envelope") return;
    const chapterFindings = readDraftFindings(
      chapterAudit.envelope.result.data,
    );
    expect(
      chapterFindings.filter((finding) => finding.kind === "row-withheld"),
    ).toHaveLength(0);
  });

  test("drafting The story so far citing withheld log row L2 emits view-drafted with zero sentinel leak", async () => {
    const seeded = await seedWikiWithNormalAndHighRows({ chapterDue: true });
    setAdaArchetype(seeded.wiki, "normal-layer");

    const planRun = await seeded.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind !== "envelope") return;
    const stems = readChapterPlanStems(planRun.envelope.result.data);
    const draftPath = join(testFolder("withheld-brief-"), "brief-withheld.md");
    writeFileSync(
      draftPath,
      buildDueChapterDraft({
        summaryStem: stems.summaryStem,
        provenanceStem: stems.provenanceStem,
        claimLine: "Observed: We had an ordinary lunch.",
        claimEvidence: "log L1",
        briefSection: [
          "### The story so far",
          "",
          "- **Current note:** Keep an eye on upcoming spring plans.",
          "",
          "provenance: claim evidence 1: log L2; read 2026-05-15",
          "",
        ],
      }),
      "utf8",
    );

    const auditRun = await seeded.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(auditRun.kind).toBe("envelope");
    if (auditRun.kind !== "envelope") return;
    const findings = readDraftFindings(auditRun.envelope.result.data);
    const viewDraftedFindings = findings.filter(
      (finding) => finding.kind === "view-drafted",
    );
    expect(viewDraftedFindings).toHaveLength(1);
    expect(viewDraftedFindings[0]?.check).toBe("draft-audit");
    expect(JSON.stringify(auditRun.envelope)).not.toContain(highRowSentinel);
  });

  test("chapter apply refuses a draft citing a withheld log row with row-withheld, zero sentinel leak, and target note unchanged", async () => {
    const seeded = await seedWikiWithNormalAndHighRows({ chapterDue: true });
    setAdaArchetype(seeded.wiki, "normal-layer");
    const notePath = join(seeded.wiki, "wiki/people/ada-mercer.md");
    const beforeNote = readFileSync(notePath, "utf8");

    const planRun = await seeded.cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind !== "envelope") return;
    const stems = readChapterPlanStems(planRun.envelope.result.data);
    const draftPath = join(testFolder("withheld-apply-"), "apply-withheld.md");
    writeFileSync(
      draftPath,
      buildDueChapterDraft({
        summaryStem: stems.summaryStem,
        provenanceStem: stems.provenanceStem,
        claimLine: "Observed: We made a quiet spring check-in.",
        claimEvidence: "log L2",
      }),
      "utf8",
    );

    const applyRun = await seeded.cli.inProcess([
      "chapter",
      "apply",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(applyRun.kind).toBe("envelope");
    if (applyRun.kind !== "envelope") return;
    expect(applyRun.exitCode, applyRun.envelope.message).not.toBe(0);
    const serialized = JSON.stringify(applyRun.envelope);
    expect(serialized).toContain("row-withheld");
    expect(serialized).not.toContain(highRowSentinel);
    expect(readFileSync(notePath, "utf8")).toBe(beforeNote);
  });
});
