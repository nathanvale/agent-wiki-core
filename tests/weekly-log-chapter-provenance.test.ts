import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  formatLogRowsProvenance,
  parseLogRowsProvenance,
} from "../src/relationship/section/provenance/log-rows/rules.ts";
import {
  parseLogRowCount,
  parseLogRowId,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  draftAuditClosingDay,
  readPlanStems,
  runChapterPlanDraftInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { storeSelectionIn } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const marchHeading = "2026-03 March · Spring beds cleared";
const marchSummary =
  "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada";

function writeLogFile(wiki: string, rows: readonly string[]): string {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, "2026.tsv");
  writeFileSync(filePath, `${[weeklyLogHeader, ...rows].join("\n")}\n`, "utf8");
  return filePath;
}

async function seedAprilPlanWiki() {
  const base = await writeRecordedBlocks([
    {
      key: "2026-03 March",
      plain: approvedChapterPlainWith(marchHeading, marchSummary),
      appearance: "approved",
      fields: chapterFields({
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        counted: "1 text",
        writtenEpisodes: "1",
        otherEpisodes: "0",
        reflections: "0",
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
        id: "april-1",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:april-1",
        occurred: "2026-04-08T10:00:00+01:00",
      },
    ],
  });
  await pushBatchInProcess(cli, base.wiki, {
    version: 1,
    source: "reflection",
    window: {
      from: "2026-04-01T00:00:00+01:00",
      through: "2026-05-01T00:00:00+01:00",
    },
    records: ["person_ada"],
    items: [
      {
        id: "refl-remembered",
        kind: "own-words",
        record: "person_ada",
        locator: "reflection:april-remembered",
        occurred: "2026-04-20T10:00:00+01:00",
        refersTo: { from: "2026-04-05", through: "2026-04-10" },
        text: "I remembered how steady our week felt.",
      },
    ],
  });
  return { base, cli };
}

async function readPlanData(
  cli: ReturnType<typeof createDraftAuditCli>,
  wiki: string,
) {
  const outcome = await cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
  ]);
  if (outcome.kind !== "envelope" || outcome.exitCode !== 0) {
    throw new Error("Expected chapter plan to succeed.");
  }
  return readObject(outcome.envelope.result.data, "chapter plan data", (r) => ({
    provenanceStem: readString(r["provenanceStem"], "provenanceStem"),
    summaryStem: readString(r["summaryStem"], "summaryStem"),
    evidenceBasis: readString(r["evidenceBasis"], "evidenceBasis"),
  }));
}

describe("spec J AC 7: chapter log rows provenance, family check, and chapter apply", () => {
  test("parseLogRowsProvenance and formatLogRowsProvenance accept and write the exact grammar", () => {
    const zero = parseLogRowCount(0);
    const two = parseLogRowCount(2);
    const l5 = parseLogRowId("L5");
    if (zero === null || two === null || l5 === null) {
      throw new Error("Expected valid test brands.");
    }
    expect(parseLogRowsProvenance("0")).toEqual({
      kind: "ok",
      provenance: { kind: "empty" },
    });
    expect(parseLogRowsProvenance("0 through L5")).toEqual({
      kind: "ok",
      provenance: { kind: "through", inWindowCount: zero, throughId: l5 },
    });
    expect(parseLogRowsProvenance("2 through L5")).toEqual({
      kind: "ok",
      provenance: { kind: "through", inWindowCount: two, throughId: l5 },
    });
    expect(formatLogRowsProvenance({ kind: "no-log" })).toBeNull();
    expect(formatLogRowsProvenance({ kind: "empty" })).toBe("log rows 0");
    expect(
      formatLogRowsProvenance({
        kind: "through",
        inWindowCount: two,
        throughId: l5,
      }),
    ).toBe("log rows 2 through L5");
  });

  test("parseLogRowsProvenance names the one check that refuses each value", () => {
    const refusedValues = [
      { value: "", refusal: "shape" },
      { value: "2", refusal: "shape" },
      { value: "0 extra", refusal: "shape" },
      { value: "00", refusal: "shape" },
      { value: "01 through L5", refusal: "shape" },
      { value: "-1 through L1", refusal: "shape" },
      { value: "1 through L5 L6", refusal: "shape" },
      { value: "9007199254740993 through L1", refusal: "unsafe-count" },
      { value: "1 through L05", refusal: "through-id" },
      { value: "1 through L0", refusal: "through-id" },
      { value: "1 through X1", refusal: "through-id" },
      { value: "1 through L9007199254740993", refusal: "unsafe-through-id" },
    ] as const;
    for (const { value, refusal } of refusedValues) {
      expect(parseLogRowsProvenance(value), `value: "${value}"`).toEqual({
        kind: "refused",
        refusal,
      });
    }
  });

  test("chapter plan emits log rows in exact field order and omits it when no weekly-log folder exists", async () => {
    const { base, cli } = await seedAprilPlanWiki();

    const withoutFolder = await readPlanData(cli, base.wiki);
    expect(withoutFolder.provenanceStem).not.toContain("log rows");

    writeLogFile(base.wiki, []);
    const emptyLog = await readPlanData(cli, base.wiki);
    expect(emptyLog.provenanceStem).toContain(
      "reflections 1; remembered later 1; log rows 0; coverage gaps",
    );

    writeLogFile(base.wiki, [
      "L1\t2026-04-08\t2026-W15\tperson_other\tinteraction\tOther record row only.\t-\tchat:other-1\t-\t-\tnormal\t-",
    ]);
    const otherRecordOnly = await readPlanData(cli, base.wiki);
    expect(otherRecordOnly.provenanceStem).toContain(
      "reflections 1; remembered later 1; log rows 0; coverage gaps",
    );

    writeLogFile(base.wiki, [
      "L1\t2026-03-10\t2026-W11\tperson_ada\tinteraction\tEarlier row outside April window.\t-\tchat:march-1\t-\t-\tnormal\t-",
    ]);
    const earlierOnly = await readPlanData(cli, base.wiki);
    expect(earlierOnly.provenanceStem).toContain(
      "reflections 1; remembered later 1; log rows 0 through L1; coverage gaps",
    );

    writeLogFile(base.wiki, [
      "L1\t2026-03-31\t2026-W14\tperson_ada\tinteraction\tDay before April window.\t-\tchat:march-1\t-\t-\tnormal\t-",
      "L2\t2026-04-01\t2026-W14\tperson_ada\tinteraction\tFirst day of April window.\t-\tchat:april-1\t-\t-\tnormal\t-",
      "L3\t2026-04-09\t2026-W15\tperson_other\tinteraction\tOther record row ignored for Ada.\t-\tchat:other-1\t-\t-\tnormal\t-",
      "L4\t2026-04-30\t2026-W18\tperson_ada\tplan\tLast day of April window.\t2026-05-03\tchat:april-1\t-\t-\tnormal\t-",
      "L5\t2026-04-15\t2026-W16\tperson_other\tinteraction\tHigher row ID owned by another record.\t-\tchat:other-2\t-\t-\tnormal\t-",
    ]);
    const inWindow = await readPlanData(cli, base.wiki);
    expect(inWindow.provenanceStem).toContain(
      "reflections 1; remembered later 1; log rows 2 through L4; coverage gaps",
    );
    expect(inWindow.evidenceBasis).toBe(withoutFolder.evidenceBasis);

    const fillerOtherRows = Array.from(
      { length: 8 },
      (_, index) =>
        `L${String(index + 1)}\t2026-04-02\t2026-W14\tperson_other\tinteraction\tFiller row for another record.\t-\tchat:other-${String(index + 1)}\t-\t-\tnormal\t-`,
    );
    writeLogFile(base.wiki, [
      ...fillerOtherRows,
      "L9\t2026-04-10\t2026-W15\tperson_ada\tinteraction\tSingle-digit row ID in April.\t-\tchat:april-1\t-\t-\tnormal\t-",
      "L10\t2026-05-01\t2026-W18\tperson_ada\tinteraction\tDay after April window with two-digit ID.\t-\tchat:may-1\t-\t-\tnormal\t-",
      "L11\t2026-04-20\t2026-W17\tperson_other\tinteraction\tHigher two-digit ID for another record.\t-\tchat:other-11\t-\t-\tnormal\t-",
    ]);
    const numericOrder = await readPlanData(cli, base.wiki);
    expect(numericOrder.provenanceStem).toContain(
      "reflections 1; remembered later 1; log rows 1 through L10; coverage gaps",
    );
  });

  test("family check accepts valid log rows provenance and rejects malformed or out-of-order log rows", async () => {
    const validBase = await writeRecordedBlocks([
      {
        key: "2026-03 March",
        plain: approvedChapterPlainWith(marchHeading, marchSummary),
        appearance: "approved",
        fields: [
          "window 2026-03-01 to 2026-03-31 Europe/Lisbon",
          "counted 1 text",
          "written episodes 1",
          "other episodes 0",
          "reflections 0",
          "log rows 2 through L4",
          "coverage gaps none",
          "read-through 1",
          `evidence basis v1:sha256:${"a".repeat(64)}`,
          "claim evidence 1: chat:march-1",
          "approved 2026-04-02 by Ada",
        ].join("; "),
      },
    ]);
    const validCli = fixtureWiki({
      environment: { XDG_STATE_HOME: validBase.stateHome },
      ingestion: true,
      relationship: defaultCombinedRelationshipSettings,
    });
    const validRun = await validCli.inProcess([
      "family",
      "check",
      "--wiki",
      validBase.wiki,
    ]);
    expect(validRun).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (validRun.kind === "envelope") {
      expect(readFamilyCheckFindings(validRun.envelope.result.data)).toEqual(
        [],
      );
    }

    const malformedBase = await writeRecordedBlocks([
      {
        key: "2026-03 March",
        plain: approvedChapterPlainWith(marchHeading, marchSummary),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
          counted: "1 text",
          writtenEpisodes: "1",
          otherEpisodes: "0",
          reflections: "0",
          approved: "2026-04-02 by Ada",
        }).replace(
          "reflections 0; coverage gaps",
          "reflections 0; log rows 2; coverage gaps",
        ),
      },
    ]);
    const malformedCli = fixtureWiki({
      environment: { XDG_STATE_HOME: malformedBase.stateHome },
      ingestion: true,
      relationship: defaultCombinedRelationshipSettings,
    });
    const malformedRun = await malformedCli.inProcess([
      "family",
      "check",
      "--wiki",
      malformedBase.wiki,
    ]);
    expect(malformedRun.kind).toBe("envelope");
    if (malformedRun.kind === "envelope") {
      expect(
        readFamilyCheckFindings(malformedRun.envelope.result.data).map(
          (finding) => finding.kind,
        ),
      ).toContain("shape-provenance-malformed");
    }

    const outOfOrderBase = await writeRecordedBlocks([
      {
        key: "2026-03 March",
        plain: approvedChapterPlainWith(marchHeading, marchSummary),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
          counted: "1 text",
          writtenEpisodes: "1",
          otherEpisodes: "0",
          reflections: "0",
          approved: "2026-04-02 by Ada",
        }).replace(
          "coverage gaps none; read-through",
          "coverage gaps none; log rows 0; read-through",
        ),
      },
    ]);
    const outOfOrderCli = fixtureWiki({
      environment: { XDG_STATE_HOME: outOfOrderBase.stateHome },
      ingestion: true,
      relationship: defaultCombinedRelationshipSettings,
    });
    const outOfOrderRun = await outOfOrderCli.inProcess([
      "family",
      "check",
      "--wiki",
      outOfOrderBase.wiki,
    ]);
    expect(outOfOrderRun.kind).toBe("envelope");
    if (outOfOrderRun.kind === "envelope") {
      expect(
        readFamilyCheckFindings(outOfOrderRun.envelope.result.data).map(
          (finding) => finding.kind,
        ),
      ).toContain("shape-provenance-order");
    }
  });

  test("appending a log row triggers provenance-differs while evidenceBasis stays bit-identical, and chapter apply --draft verifies log rows", async () => {
    const { base, cli } = await seedAprilPlanWiki();
    const initialRows = [
      "L1\t2026-04-08\t2026-W15\tperson_ada\tinteraction\tPlanted beans along the south fence.\t-\tchat:april-1\t-\t-\tnormal\t-",
    ];
    writeLogFile(base.wiki, initialRows);

    const beforeAppend = await readPlanData(cli, base.wiki);
    expect(beforeAppend.provenanceStem).toContain("log rows 1 through L1");

    const draftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · South fence planted",
          summaryLine: `${beforeAppend.summaryStem} · approved by Ada`,
          claims: ["- Observed: Planted beans along the south fence."],
          provenanceLine: `${beforeAppend.provenanceStem}; claim evidence 1: log L1; approved ${draftAuditClosingDay} by Ada`,
        }),
        buildChapterBlock({
          heading: marchHeading,
          summaryLine: marchSummary,
          claims: [
            "- Observed: We met twice for coffee after the August mix-up.",
          ],
        }),
      ]),
      "log-rows-draft.md",
    );

    const cleanAudit = await runChapterPlanDraftInProcess(
      cli,
      base.wiki,
      draftPath,
    );
    expect(cleanAudit.status).toBe("awaiting-approval");
    expect(cleanAudit.findings).toEqual([]);

    writeLogFile(base.wiki, [
      ...initialRows,
      "L2\t2026-04-12\t2026-W15\tperson_ada\tinteraction\tPlanned a coastal walk in May.\t2026-05-03\tchat:april-1\t-\t-\tnormal\t-",
    ]);
    const afterAppend = await readPlanData(cli, base.wiki);
    expect(afterAppend.evidenceBasis).toBe(beforeAppend.evidenceBasis);
    expect(afterAppend.provenanceStem).toContain("log rows 2 through L2");

    const staleAudit = await runChapterPlanDraftInProcess(
      cli,
      base.wiki,
      draftPath,
    );
    expect(staleAudit.status).toBe("findings");
    const provenanceFinding = staleAudit.findings.find(
      (finding) => finding.kind === "provenance-differs",
    );
    expect(provenanceFinding).toBeDefined();
    expect(provenanceFinding?.detail).toContain("log rows");

    const staleApply = await cli.inProcess([
      "chapter",
      "apply",
      "--wiki",
      base.wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(staleApply).toMatchObject({ kind: "envelope" });
    expect<unknown>(staleApply).toEqual(
      expect.not.objectContaining({ exitCode: 0 }),
    );
    if (staleApply.kind === "envelope") {
      expect(staleApply.envelope.message).toContain("provenance-differs");
    }

    const updatedStems = await readPlanStems(cli, base.wiki);
    const freshDraftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · South fence planted",
          summaryLine: `${updatedStems.summaryStem} · approved by Ada`,
          claims: ["- Observed: Planted beans along the south fence."],
          provenanceLine: `${updatedStems.provenanceStem}; claim evidence 1: log L2; approved ${draftAuditClosingDay} by Ada`,
        }),
        buildChapterBlock({
          heading: marchHeading,
          summaryLine: marchSummary,
          claims: [
            "- Observed: We met twice for coffee after the August mix-up.",
          ],
        }),
      ]),
      "log-rows-fresh.md",
    );

    const applied = await cli.inProcess([
      "chapter",
      "apply",
      "--wiki",
      base.wiki,
      "--record",
      "person_ada",
      "--draft",
      freshDraftPath,
    ]);
    expect(applied).toMatchObject({ kind: "envelope", exitCode: 0 });
    const store = readItemStore(storeSelectionIn(base.stateHome));
    expect(store.kind).toBe("ok");
    if (store.kind === "ok") {
      const aprilEntry = store.value.blockEntries.find(
        (entry) => entry.blockKey === "2026-04 April",
      );
      expect(aprilEntry?.fields).toContain("log rows 2 through L2");
    }

    const checked = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      base.wiki,
    ]);
    expect(checked).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (checked.kind === "envelope") {
      expect(readFamilyCheckFindings(checked.envelope.result.data)).toEqual([]);
    }
  });
});
