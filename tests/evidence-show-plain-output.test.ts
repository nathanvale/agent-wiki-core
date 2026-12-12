import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import {
  captureProcessRun,
  consumerEnvForEvidenceShow,
  evidenceShowCli,
  evidenceShowConsumerCliPath,
  seedEvidenceShowWiki,
} from "./support/evidence-show.ts";
import { writeArchetypeTable } from "./support/highest-level.ts";
import {
  approvedChapterPlainWith,
  briefPlain,
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { testFolder } from "./support/test-folder.ts";
import { cleanDraftRow } from "./support/weekly-log-apply.ts";
import { spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";
import { setAdaArchetype } from "./support/withheld-rows.ts";

const realProcessTimeout = testTimeoutForCommands(2);

async function applyLogRow(input: {
  readonly cli: ReturnType<typeof evidenceShowCli>;
  readonly wiki: string;
  readonly fileName: string;
  readonly fields: Parameters<typeof cleanDraftRow>[0];
}): Promise<void> {
  const draftPath = join(
    testFolder("evidence-show-plain-log-"),
    input.fileName,
  );
  writeFileSync(draftPath, `${cleanDraftRow(input.fields)}\n`, "utf8");
  const result = await input.cli.inProcess([
    "weekly-log",
    "apply",
    "--wiki",
    input.wiki,
    "--record",
    "person_ada",
    "--draft",
    draftPath,
  ]);
  if (result.kind !== "envelope" || result.exitCode !== 0) {
    throw new Error(
      `weekly-log apply failed (${input.fileName}): ${result.kind === "envelope" ? result.envelope.message : result.kind}`,
    );
  }
}

describe("spec M ticket 4: plain output provenance and log refs parity", () => {
  test("prints all held provenance fields and log row refs in plain output", async () => {
    const aprilPlain = [
      "### 2026-04 April · Quiet planning walk",
      "",
      "1 Apr to 30 Apr 2026 · 2 texts, 1 reflection · 1 gap · approved by Ada",
      "",
      "- Observed: Log row with refs.",
    ].join("\n");
    const aprilFields = [
      "window 2026-04-01 to 2026-04-30 Europe/Lisbon",
      "skipped 2026-03-15 to 2026-03-31",
      "counted 2 texts, 1 reflection",
      "written episodes 2",
      "other episodes 1",
      "reflections 1",
      "remembered later 3",
      "log rows 2 through L3",
      "archetype versions close-friend@2",
      "coverage gaps mail 2026-04-05 to 2026-04-08",
      "read-through 4",
      "evidence basis v2:sha256:0000000000000000000000000000000000000000000000000000000000000000",
      "claim evidence 1: log L3",
      "approved 2026-05-01 by Ada",
      "revised 2026-05-02",
      "replaces 2026-04",
      "links 2",
    ].join("; ");
    const volumePlain = [
      "### 2025 · volume, 2 chapters · Quiet year",
      "",
      "1 Jan to 31 Dec 2025 · 2 approved chapters folded on 2 Jan 2026.",
      "",
      "- Observed: Folded year summary.",
    ].join("\n");
    const volumeFields =
      "foldedChapters 2025-07, 2025-10; claim evidence 1: chapter 2025-07";

    const seeded = await writeRecordedBlocks([
      {
        key: "2026-04 April",
        plain: aprilPlain,
        appearance: "approved",
        fields: aprilFields,
      },
      {
        key: "2025",
        plain: volumePlain,
        appearance: "approved",
        fields: volumeFields,
      },
    ]);
    writeArchetypeTable(seeded.wiki);
    setAdaArchetype(seeded.wiki, "normal-layer");

    const cli = evidenceShowCli({ stateHome: seeded.stateHome });
    await pushBatchInProcess(cli, seeded.wiki, {
      version: 1,
      source: "chat",
      window: { from: "2026-04-01T00:00:00Z", through: "2026-05-01T00:00:00Z" },
      records: ["person_ada"],
      items: [
        {
          id: "ada-april",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:ada-april",
          occurred: "2026-04-12T10:00:00Z",
        },
      ],
    });
    await applyLogRow({
      cli,
      wiki: seeded.wiki,
      fileName: "row-l1.tsv",
      fields: {
        id: "L1",
        date: "2026-04-12",
        week: "2026-W15",
        kind: "fact-new",
        level: "normal",
        what: "Initial walk schedule.",
        evidence: "chat:ada-april",
      },
    });
    await applyLogRow({
      cli,
      wiki: seeded.wiki,
      fileName: "row-l2.tsv",
      fields: {
        id: "L2",
        date: "2026-04-14",
        week: "2026-W16",
        kind: "fact-new",
        level: "normal",
        what: "Second walk detail.",
        evidence: "chat:ada-april",
      },
    });
    await applyLogRow({
      cli,
      wiki: seeded.wiki,
      fileName: "row-l3.tsv",
      fields: {
        id: "L3",
        date: "2026-04-20",
        week: "2026-W17",
        kind: "fact-change",
        level: "normal",
        what: "Updated walk schedule.",
        evidence: "chat:ada-april",
        refs: "L1, L2",
      },
    });

    const plainRun = await captureProcessRun(cli, [
      "evidence",
      "show",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
    ]);
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expect(plainRun.stderr).toBe("");
    const plain = plainRun.stdout;
    expect(plain).toMatch(
      /Status: recorded \(approved, seal ok, written \d{4}-\d{2}-\d{2}\)/,
    );
    expect(plain).toContain("Skipped: 2026-03-15 to 2026-03-31");
    expect(plain).toContain("Counted: 2 texts, 1 reflection");
    expect(plain).toContain("Remembered later: 3");
    expect(plain).toContain("Log rows: 2 through L3");
    expect(plain).toContain("Archetype versions: close-friend@2");
    expect(plain).toContain("Coverage gaps: mail 2026-04-05 to 2026-04-08");
    expect(plain).toContain("Revised: 2026-05-02");
    expect(plain).toContain("Replaces: 2026-04");
    expect(plain).toContain("Links: 2");
    expect(plain).toContain("Folded chapters: 2025-07, 2025-10");
    expect(plain).toContain("Refs: L1, L2");
  });

  test(
    "omits approved label on non-chapter recorded blocks and prints empty counted, empty gaps, and empty log rows",
    async () => {
      const emptyBase = await writeRecordedBlocks([
        {
          key: "The story so far",
          plain: briefPlain.replaceAll("2026-07", "2026-03"),
          appearance: "generated",
          fields: "claim evidence 1: chapter 2026-03; read 2026-05-01",
        },
        {
          key: "2026-03 March",
          plain: approvedChapterPlainWith(
            "2026-03 March · Spring beds cleared",
            "1 Mar to 31 Mar 2026 · nothing counted · no gaps · approved by Ada",
          ),
          appearance: "approved",
          fields: chapterFields({
            window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
            counted: "none",
            writtenEpisodes: "0",
            otherEpisodes: "0",
            reflections: "0",
            coverageGaps: "none",
            approved: "2026-04-01 by Ada",
          }).replace("; coverage gaps", "; log rows 0; coverage gaps"),
        },
      ]);
      const emptyCli = evidenceShowCli({ stateHome: emptyBase.stateHome });
      const emptyRun = await captureProcessRun(emptyCli, [
        "evidence",
        "show",
        "--wiki",
        emptyBase.wiki,
        "--record",
        "person_ada",
      ]);
      expect(emptyRun.exitCode, emptyRun.stderr).toBe(0);
      const [briefOutput = "", chapterOutput = ""] = emptyRun.stdout
        .split("### 2026-03 March")
        .map((part) => part.split("### The story so far").at(-1) ?? "");
      expect(briefOutput).toMatch(
        /Status: recorded \(seal ok, written \d{4}-\d{2}-\d{2}\)/,
      );
      expect(briefOutput).not.toContain("(approved,");
      expect(briefOutput).toContain("Read: 2026-05-01");
      expect(chapterOutput).toContain("Counted: none");
      expect(chapterOutput).toContain("Coverage gaps: none");
      expect(chapterOutput).toContain("Log rows: 0");

      const { wiki, stateHome } = await seedEvidenceShowWiki();
      const realRun = spawnCliPlain(
        evidenceShowConsumerCliPath,
        ["evidence", "show", "--wiki", wiki, "--record", "person_ada"],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: consumerEnvForEvidenceShow(stateHome),
        },
      );
      expect(realRun.exitCode, realRun.stderr).toBe(0);
      const briefSection = realRun.stdout.split("### 2026-05 May")[0] ?? "";
      expect(briefSection).toContain("### The story so far");
      expect(briefSection).not.toContain("(approved,");
      expect(briefSection).toContain("Read: 2026-05-01");
      expect(realRun.stdout).toContain("Counted: 1 reflection, 1 text");
      expect(realRun.stdout).toContain("Coverage gaps: none");
      expect(realRun.stdout).toContain("Links: 1");
    },
    realProcessTimeout,
  );

  test(
    "omits unrecorded episode counts while preserving explicitly recorded zero counts in real CLI plain output",
    async () => {
      const reflectionOnlyPlain = [
        "### 2026-04 April · Reflection only",
        "",
        "1 Apr to 30 Apr 2026 · 2 reflections · no gaps · approved by Ada",
        "",
        "- Observed: Reflection only month.",
      ].join("\n");
      const explicitZeroPlain = [
        "### 2026-03 March · Explicit zero written",
        "",
        "1 Mar to 31 Mar 2026 · 1 reflection · no gaps · approved by Ada",
        "",
        "- Observed: Explicit zero written episodes.",
      ].join("\n");
      const seeded = await writeRecordedBlocks([
        {
          key: "2026-04 April",
          plain: reflectionOnlyPlain,
          appearance: "approved",
          fields:
            "window 2026-04-01 to 2026-04-30 Europe/Lisbon; reflections 2; approved 2026-05-01 by Ada",
        },
        {
          key: "2026-03 March",
          plain: explicitZeroPlain,
          appearance: "approved",
          fields:
            "window 2026-03-01 to 2026-03-31 Europe/Lisbon; written episodes 0; reflections 1; approved 2026-04-01 by Ada",
        },
      ]);
      writeArchetypeTable(seeded.wiki);
      setAdaArchetype(seeded.wiki, "normal-layer");

      const realRun = spawnCliPlain(
        evidenceShowConsumerCliPath,
        ["evidence", "show", "--wiki", seeded.wiki, "--record", "person_ada"],
        {
          timeoutMilliseconds: realProcessTimeout,
          extraEnv: consumerEnvForEvidenceShow(seeded.stateHome),
        },
      );
      expect(realRun.exitCode, realRun.stderr).toBe(0);
      const [aprilSection, marchSection] =
        realRun.stdout.split("### 2026-03 March");
      expect(aprilSection).toContain("Episodes: reflections 2");
      expect(aprilSection).not.toContain("written 0");
      expect(aprilSection).not.toContain("other 0");
      expect(marchSection).toContain("Episodes: written 0, reflections 1");
      expect(marchSection).not.toContain("other 0");
    },
    realProcessTimeout,
  );
});
