import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import {
  cleanDraftRow,
  seedWeeklyLogApplyWiki,
  writeWeeklyLogDraft,
} from "./support/weekly-log-apply.ts";

function sealedLineAfter(previousSeal: string, unsealedRow: string): string {
  const prefix = "v1:sha256:";
  const previousHex = previousSeal.startsWith(prefix)
    ? previousSeal.slice(prefix.length)
    : "";
  const body = unsealedRow.split("\t").slice(0, 11).join("\t");
  const digest = createHash("sha256")
    .update(`${previousHex}\n${body}`, "utf8")
    .digest("hex");
  return `${body}\t${prefix}${digest}`;
}

describe("spec P ticket 2 P1-1: single-read bytes eliminate double-read prepare race", () => {
  test("concurrent append after readWeeklyLog during prepare refuses with DOMAIN_WIKI_WRITE_REFUSED and preserves valid seal chain", async () => {
    const { wiki, stateHome, cli } = await seedWeeklyLogApplyWiki();
    const initialRun = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      writeWeeklyLogDraft([
        cleanDraftRow({
          id: "L1",
          what: "Initial walk.",
          evidence: "chat:c1",
        }),
      ]),
    ]);
    expect(initialRun.kind).toBe("envelope");
    if (initialRun.kind !== "envelope") return;
    expect(initialRun.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");

    const logPath = join(wiki, "weekly-log", "2026.tsv");
    const beforeConcurrentText = readFileSync(logPath, "utf8");
    const firstRowCells =
      beforeConcurrentText.trimEnd().split("\n").at(-1)?.split("\t") ?? [];
    const l1Seal = firstRowCells.at(11) ?? "";
    expect(l1Seal.startsWith("v1:sha256:")).toBe(true);

    const concurrentLine = sealedLineAfter(
      l1Seal,
      cleanDraftRow({
        id: "L2",
        date: "2026-05-12",
        week: "2026-W20",
        what: "Concurrent writer landed first.",
        evidence: "chat:c2",
      }),
    );
    const concurrentFileText = `${beforeConcurrentText}${concurrentLine}\n`;

    let mutateOnAudit = false;
    let mutated = false;
    const baseLabelWords = defaultCombinedRelationshipSettings.labelWords;
    const racingSettings = {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly" as const,
      clock: () => new Date("2026-05-15T12:00:00Z"),
      get labelWords() {
        if (mutateOnAudit) {
          mutateOnAudit = false;
          mutated = true;
          writeFileSync(logPath, concurrentFileText, "utf8");
        }
        return baseLabelWords;
      },
    };
    const racingCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: racingSettings,
    });

    const racingDraft = writeWeeklyLogDraft([
      cleanDraftRow({
        id: "L2",
        date: "2026-05-12",
        week: "2026-W20",
        what: "Stale writer attempting append.",
        evidence: "chat:c2",
      }),
    ]);

    mutateOnAudit = true;
    const racedRun = await racingCli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      racingDraft,
    ]);
    expect(mutated).toBe(true);
    expect(racedRun.kind).toBe("envelope");
    if (racedRun.kind !== "envelope") return;
    expect(racedRun.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    expect(racedRun.envelope.result.transactionState).toBe("unchanged");
    expect(readFileSync(logPath, "utf8")).toBe(concurrentFileText);

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind === "envelope") {
      expect(readFamilyCheckFindings(checkRun.envelope.result.data)).toEqual(
        [],
      );
    }
  });
});
