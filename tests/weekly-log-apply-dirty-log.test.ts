import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseErasureRequestId } from "../src/ingestion/erasure/rules.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { runItemStoreErasure } from "../src/shared/item-store/erasure.ts";
import { epochFloorPathIn } from "./support/ingestion-erasure.ts";
import { storeSelectionIn } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import {
  cleanDraftRow,
  createWeeklyLogApplyCli,
  readWeeklyLogFindingsFromData,
  seedWeeklyLogApplyWiki,
  writeWeeklyLogDraft,
} from "./support/weekly-log-apply.ts";

describe("spec P ticket 2 AC 5: broken or dirty log refusal", () => {
  test("refuses seal-broken, broken earlier row with already-landed tail, and broken chain + bad draft without masking", async () => {
    const { wiki, cli } = await seedWeeklyLogApplyWiki();
    const row1 = cleanDraftRow({
      id: "L1",
      what: "First walk.",
      evidence: "chat:c1",
    });
    const row2 = cleanDraftRow({
      id: "L2",
      date: "2026-05-12",
      week: "2026-W20",
      what: "Second walk.",
      evidence: "chat:c2",
    });
    const initialRun = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      writeWeeklyLogDraft([row1, row2]),
    ]);
    expect(initialRun.kind).toBe("envelope");

    const logPath = join(wiki, "weekly-log", "2026.tsv");
    const brokenText = readFileSync(logPath, "utf8").replace(
      "First walk.",
      "Altered walk.",
    );
    writeFileSync(logPath, brokenText, "utf8");
    const brokenBytes = readFileSync(logPath);

    const retryTrailing = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      writeWeeklyLogDraft([row2]),
    ]);
    expect(retryTrailing.kind).toBe("envelope");
    if (retryTrailing.kind === "envelope") {
      expect(retryTrailing.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      const findings = readWeeklyLogFindingsFromData(
        retryTrailing.envelope.result.data,
      );
      expect(
        findings.some((f) => f.check === "seal" && f.kind === "seal-broken"),
      ).toBe(true);
    }
    expect(readFileSync(logPath).equals(brokenBytes)).toBe(true);

    const badDraftRun = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      writeWeeklyLogDraft([
        cleanDraftRow({ id: "L99", evidence: "chat:missing" }),
      ]),
    ]);
    expect(badDraftRun.kind).toBe("envelope");
    if (badDraftRun.kind === "envelope") {
      expect(badDraftRun.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      const findings = readWeeklyLogFindingsFromData(
        badDraftRun.envelope.result.data,
      );
      expect(findings.some((f) => f.check === "seal")).toBe(true);
    }
    expect(readFileSync(logPath).equals(brokenBytes)).toBe(true);
  });

  test("refuses seal-malformed, parse-invalid tail row, broken earlier year file, and clock earlier than latest file", async () => {
    const { wiki, stateHome, cli } = await seedWeeklyLogApplyWiki();
    const logDir = join(wiki, "weekly-log");
    mkdirSync(logDir, { recursive: true });
    const draft = writeWeeklyLogDraft([cleanDraftRow({ id: "L2" })]);

    const malformedPath = join(logDir, "2026.tsv");
    writeFileSync(
      malformedPath,
      `${weeklyLogHeader}\n${cleanDraftRow({ id: "L1", seal: "v1:sha256:BAD" })}\n`,
      "utf8",
    );
    const malformedBytes = readFileSync(malformedPath);
    const malformedRun = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draft,
    ]);
    expect(malformedRun.kind).toBe("envelope");
    if (malformedRun.kind === "envelope") {
      expect(malformedRun.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      const findings = readWeeklyLogFindingsFromData(
        malformedRun.envelope.result.data,
      );
      expect(
        findings.some((f) => f.check === "seal" && f.kind === "seal-malformed"),
      ).toBe(true);
    }
    expect(readFileSync(malformedPath).equals(malformedBytes)).toBe(true);

    writeFileSync(malformedPath, `${weeklyLogHeader}\nnot-12-cells\n`, "utf8");
    const parseBadBytes = readFileSync(malformedPath);
    const parseBadRun = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draft,
    ]);
    expect(parseBadRun.kind).toBe("envelope");
    if (parseBadRun.kind === "envelope") {
      expect(parseBadRun.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      const findings = readWeeklyLogFindingsFromData(
        parseBadRun.envelope.result.data,
      );
      expect(
        findings.some(
          (f) => f.check === "weekly-log" && f.kind === "log-row-shape",
        ),
      ).toBe(true);
    }
    expect(readFileSync(malformedPath).equals(parseBadBytes)).toBe(true);

    const log2025Path = join(logDir, "2025.tsv");
    writeFileSync(
      log2025Path,
      `${weeklyLogHeader}\n${cleanDraftRow({ id: "L1", date: "2025-12-10", week: "2025-W50", seal: "v1:sha256:0000000000000000000000000000000000000000000000000000000000000000" })}\n`,
      "utf8",
    );
    writeFileSync(malformedPath, `${weeklyLogHeader}\n`, "utf8");
    const earlier2025Bytes = readFileSync(log2025Path);
    const earlier2026Bytes = readFileSync(malformedPath);
    const earlierYearRun = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draft,
    ]);
    expect(earlierYearRun.kind).toBe("envelope");
    if (earlierYearRun.kind === "envelope") {
      expect(earlierYearRun.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      const findings = readWeeklyLogFindingsFromData(
        earlierYearRun.envelope.result.data,
      );
      expect(
        findings.some((f) => f.check === "seal" && f.kind === "seal-broken"),
      ).toBe(true);
    }
    expect(readFileSync(log2025Path).equals(earlier2025Bytes)).toBe(true);
    expect(readFileSync(malformedPath).equals(earlier2026Bytes)).toBe(true);

    writeFileSync(
      log2025Path,
      `${weeklyLogHeader}\n${cleanDraftRow({ id: "L1", date: "2025-12-10", week: "2025-W50" })}\n`,
      "utf8",
    );
    const earlyClock2025Bytes = readFileSync(log2025Path);
    const earlyClock2026Bytes = readFileSync(malformedPath);
    const earlyClockCli = createWeeklyLogApplyCli({
      stateHome,
      clockIso: "2025-05-15T12:00:00Z",
    });
    const earlyClockRun = await earlyClockCli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draft,
    ]);
    expect(earlyClockRun.kind).toBe("envelope");
    if (earlyClockRun.kind === "envelope") {
      expect(earlyClockRun.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      expect(earlyClockRun.envelope.message).toMatch(
        /Clock ISO week-year 2025 is earlier/,
      );
      expect(earlyClockRun.envelope.result.data).toBeNull();
    }
    expect(readFileSync(log2025Path).equals(earlyClock2025Bytes)).toBe(true);
    expect(readFileSync(malformedPath).equals(earlyClock2026Bytes)).toBe(true);
  });
});

describe("spec P ticket 2 AC 8: pending erasure and below-floor refusal even on identical re-send", () => {
  test("refuses identical re-send with DOMAIN_INGESTION_ERASURE_PENDING and DOMAIN_INGESTION_STORE_BELOW_FLOOR", async () => {
    const { wiki, stateHome, cli } = await seedWeeklyLogApplyWiki();
    const draftPath = writeWeeklyLogDraft([cleanDraftRow()]);
    const first = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(first.kind).toBe("envelope");
    if (first.kind !== "envelope") return;
    expect(first.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");

    const storeIdJson = readObject(
      JSON.parse(readFileSync(join(wiki, "item-store-id.json"), "utf8")),
      "item-store-id.json",
      (r, p) => ({ storeId: readString(r["storeId"], `${p}.storeId`) }),
    );
    const requestId = parseErasureRequestId(
      "00000000-0000-4000-8000-000000000001",
    );
    expect(requestId).not.toBeNull();
    if (requestId === null) return;
    try {
      runItemStoreErasure({
        selection: storeSelectionIn(stateHome, storeIdJson.storeId),
        operationId: "op-stop-after-prepare",
        mode: {
          kind: "erase",
          requestId,
          record: "person_ada",
          peopleListRows: [],
        },
        onStep: (mark) => {
          if (mark === "after-prepare-commit") {
            throw new Error("stop-after-prepare");
          }
        },
      });
    } catch (error) {
      if (!(error instanceof Error && error.message === "stop-after-prepare")) {
        throw error;
      }
    }

    const pendingRun = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(pendingRun.kind).toBe("envelope");
    if (pendingRun.kind === "envelope") {
      expect(pendingRun.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_ERASURE_PENDING",
      );
    }

    const floorSeed = await seedWeeklyLogApplyWiki();
    const floorDraft = writeWeeklyLogDraft([cleanDraftRow()]);
    const floorFirst = await floorSeed.cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      floorSeed.wiki,
      "--record",
      "person_ada",
      "--draft",
      floorDraft,
    ]);
    expect(floorFirst.kind).toBe("envelope");
    const floorStoreId = readObject(
      JSON.parse(
        readFileSync(join(floorSeed.wiki, "item-store-id.json"), "utf8"),
      ),
      "item-store-id.json",
      (r, p) => ({ storeId: readString(r["storeId"], `${p}.storeId`) }),
    ).storeId;
    writeFileSync(
      epochFloorPathIn(floorSeed.stateHome, floorStoreId),
      "99\n",
      "utf8",
    );
    const belowFloorRun = await floorSeed.cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      floorSeed.wiki,
      "--record",
      "person_ada",
      "--draft",
      floorDraft,
    ]);
    expect(belowFloorRun.kind).toBe("envelope");
    if (belowFloorRun.kind === "envelope") {
      expect(belowFloorRun.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
      );
    }
  });
});
