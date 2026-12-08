import { describe, expect, expectTypeOf, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseRawRowLine } from "../src/relationship/weekly-log/parse/line/rules.ts";
import { parseWeeklyLogFiles } from "../src/relationship/weekly-log/parse/rules.ts";
import {
  formatRowSeal,
  parseLogRowSeal,
  parseRowSealValue,
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import {
  type RowSealPrevious,
  sealDraftLogRows,
  verifyWeeklyLogChain,
} from "../src/relationship/weekly-log/seal/rules.ts";
import { parseWeeklyLogFileKey } from "../src/shared/local-day/rules.ts";
import {
  isWeeklyLogTempEntryName,
  readWeeklyLog,
  weeklyLogTempRelativePath,
} from "../src/shared/weekly-log.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const goldenRow1Preimage =
  "\nL1\t2025-12-22\t2025-W52\tperson_ada\tinteraction\tCafé visit and shared résumé notes.\t-\tchat:msg-1\t-\t-\tnormal";
const goldenRow1Digest =
  "541cfb7be5a1d75bd4de298272f98e39906cc86acc78171c7c9862863c377896";
const goldenRow1Cells =
  "L1\t2025-12-22\t2025-W52\tperson_ada\tinteraction\tCafé visit and shared résumé notes.\t-\tchat:msg-1\t-\t-\tnormal";

const goldenRow2Preimage = `${goldenRow1Digest}\nL2\t2026-01-05\t2026-W02\tperson_ada\tplan\tPlanned spring trip to Lyon.\t2026-04\tchat:msg-2\t-\t-\tnormal`;
const goldenRow2Digest =
  "c3e56386c780334f8f2908951d249c48b177c930c9acd3f4e6ece8d678e115f9";
const goldenRow2Cells =
  "L2\t2026-01-05\t2026-W02\tperson_ada\tplan\tPlanned spring trip to Lyon.\t2026-04\tchat:msg-2\t-\t-\tnormal";

function requirePath(raw: string) {
  const path = parseWeeklyLogRelativePath(raw);
  if (path === null) throw new Error(`Invalid test path: ${raw}`);
  return path;
}

function requireFileKey(raw: string) {
  const key = parseWeeklyLogFileKey(raw);
  if (key === null) throw new Error(`Invalid test file key: ${raw}`);
  return key;
}

function requireSealedText(rawLine: string, path: string, line: number) {
  const parsed = parseRawRowLine({
    rawLine,
    path: requirePath(path),
    line,
  });
  if (!parsed.ok) throw new Error(`Expected valid raw line at ${path}:${line}`);
  return parsed.sealedRowText;
}

describe("weekly-log row seal chain golden vectors and types", () => {
  test("golden two-row cross-year vector matches hardcoded SHA-256 digests in sealDraftLogRows, verifyWeeklyLogChain, and family check", async () => {
    expect(goldenRow1Preimage).toBe(`\n${goldenRow1Cells}`);
    expect(goldenRow2Preimage).toBe(`${goldenRow1Digest}\n${goldenRow2Cells}`);

    const empty = verifyWeeklyLogChain({
      rows: [],
      latestFileKey: null,
      hasWeeklyLogFindings: false,
    });
    expect(empty.findings).toEqual([]);
    expect(empty.tail).not.toBeNull();
    if (empty.tail === null) throw new Error("Expected verified empty tail.");

    const sealed = sealDraftLogRows({
      tail: empty.tail,
      rows: [
        {
          sealedRowText: requireSealedText(
            `${goldenRow1Cells}\t-`,
            "weekly-log/2025.tsv",
            2,
          ),
          seal: { kind: "unsealed" },
        },
        {
          sealedRowText: requireSealedText(
            `${goldenRow2Cells}\t-`,
            "weekly-log/2026.tsv",
            2,
          ),
          seal: { kind: "unsealed" },
        },
      ],
    });
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) throw new Error("Expected sealing to succeed.");
    expect(String(sealed.rows[0].value)).toBe(goldenRow1Digest);
    expect(sealed.rows[0].sealText).toBe(`v1:sha256:${goldenRow1Digest}`);
    expect(String(sealed.rows[1]?.value)).toBe(goldenRow2Digest);
    expect(sealed.rows[1]?.sealText).toBe(`v1:sha256:${goldenRow2Digest}`);

    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
        }),
      },
    });
    const folder = join(wiki, "weekly-log");
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "2025.tsv"),
      `${weeklyLogHeader}\n${goldenRow1Cells}\tv1:sha256:${goldenRow1Digest}\n`,
    );
    writeFileSync(
      join(folder, "2026.tsv"),
      `${weeklyLogHeader}\n${goldenRow2Cells}\tv1:sha256:${goldenRow2Digest}\n`,
    );

    const read = readWeeklyLog(wiki);
    expect(read.kind).toBe("valid");
    if (read.kind !== "valid") throw new Error("Expected valid weekly log.");
    const row1Seal = read.rows[0]?.seal;
    expect(row1Seal?.kind).toBe("sealed");
    if (row1Seal?.kind === "sealed") {
      expect(String(row1Seal.value)).toBe(goldenRow1Digest);
    }
    const row2Seal = read.rows[1]?.seal;
    expect(row2Seal?.kind).toBe("sealed");
    if (row2Seal?.kind === "sealed") {
      expect(String(row2Seal.value)).toBe(goldenRow2Digest);
    }
    expect(String(read.tail.latestFileKey)).toBe("2026");
    expect(read.tail.previous.kind).toBe("after");
    expectTypeOf(read.tail.previous).toEqualTypeOf<RowSealPrevious>();
    if (read.tail.previous.kind === "after") {
      expect(String(read.tail.previous.value)).toBe(goldenRow2Digest);
    }

    const cli = fixtureWiki({
      environment: {},
      ingestion: false,
      relationship: defaultRelationshipSettings,
    });
    const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") throw new Error("Expected envelope.");
    expect(readFamilyCheckFindings(outcome.envelope.result.data)).toEqual([]);
  });

  test("parseRowSealValue and parseLogRowSeal reject uppercase, short, long, non-hex, and prefixless values", () => {
    const valid = parseRowSealValue(goldenRow1Digest);
    expect(valid).not.toBeNull();
    if (valid === null) throw new Error("Expected valid RowSealValue.");
    expect(formatRowSeal(valid)).toBe(`v1:sha256:${goldenRow1Digest}`);
    expect(parseRowSealValue(goldenRow1Digest.toUpperCase())).toBeNull();
    expect(parseRowSealValue(goldenRow1Digest.slice(0, 63))).toBeNull();
    expect(parseRowSealValue(`${goldenRow1Digest}a`)).toBeNull();
    expect(parseRowSealValue("g".repeat(64))).toBeNull();
    expect(parseRowSealValue(`v1:sha256:${goldenRow1Digest}`)).toBeNull();

    expect(parseLogRowSeal("-")).toEqual({ kind: "unsealed" });
    expect(parseLogRowSeal(`v1:sha256:${goldenRow1Digest}`)).toEqual({
      kind: "sealed",
      value: valid,
    });
    for (const bad of [
      "",
      goldenRow1Digest,
      `v1:sha256:${goldenRow1Digest.toUpperCase()}`,
      `v1:sha256:${goldenRow1Digest.slice(0, 63)}`,
      `v1:sha256:${goldenRow1Digest}0`,
      `v2:sha256:${goldenRow1Digest}`,
      "ada@example.com",
    ]) {
      expect(parseLogRowSeal(bad)).toEqual({ kind: "malformed" });
    }
  });

  test("sealDraftLogRows refuses any draft row whose seal is not unsealed", () => {
    const empty = verifyWeeklyLogChain({
      rows: [],
      latestFileKey: null,
      hasWeeklyLogFindings: false,
    });
    if (empty.tail === null) throw new Error("Expected verified empty tail.");
    const row1Value = parseRowSealValue(goldenRow1Digest);
    if (row1Value === null) throw new Error("Expected valid RowSealValue.");

    const sealedInput = sealDraftLogRows({
      tail: empty.tail,
      rows: [
        {
          sealedRowText: requireSealedText(
            `${goldenRow1Cells}\tv1:sha256:${goldenRow1Digest}`,
            "weekly-log/2025.tsv",
            2,
          ),
          seal: { kind: "sealed", value: row1Value },
        },
      ],
    });
    expect(sealedInput).toEqual({ ok: false, index: 0 });

    const malformedInput = sealDraftLogRows({
      tail: empty.tail,
      rows: [
        {
          sealedRowText: requireSealedText(
            `${goldenRow1Cells}\t-`,
            "weekly-log/2025.tsv",
            2,
          ),
          seal: { kind: "unsealed" },
        },
        {
          sealedRowText: requireSealedText(
            `${goldenRow2Cells}\tbad`,
            "weekly-log/2026.tsv",
            2,
          ),
          seal: { kind: "malformed" },
        },
      ],
    });
    expect(malformedInput).toEqual({ ok: false, index: 1 });
  });

  test("sealDraftLogRows rejects a spread-copied tail whose previous value was forged", () => {
    const row1Value = parseRowSealValue(goldenRow1Digest);
    if (row1Value === null) throw new Error("Expected valid RowSealValue.");
    const verified = verifyWeeklyLogChain({
      rows: [
        {
          path: requirePath("weekly-log/2025.tsv"),
          line: 2,
          sealedRowText: requireSealedText(
            `${goldenRow1Cells}\tv1:sha256:${goldenRow1Digest}`,
            "weekly-log/2025.tsv",
            2,
          ),
          seal: { kind: "sealed", value: row1Value },
        },
      ],
      latestFileKey: requireFileKey("2025"),
      hasWeeklyLogFindings: false,
    });
    if (verified.tail === null) throw new Error("Expected verified tail.");
    const forgedTail = {
      ...verified.tail,
      previous: { kind: "first" as const },
    };

    expect(() =>
      sealDraftLogRows({
        tail: forgedTail,
        rows: [
          {
            sealedRowText: requireSealedText(
              `${goldenRow2Cells}\t-`,
              "weekly-log/2026.tsv",
              2,
            ),
            seal: { kind: "unsealed" },
          },
        ],
      }),
    ).toThrow("VerifiedLogTail must come from verifyWeeklyLogChain.");
  });

  test("BOM and bad headers do not drop later lines from chain verification", () => {
    const path = requirePath("weekly-log/2025.tsv");
    const fileKey = requireFileKey("2025");
    const tamperedCells = goldenRow1Cells.replace("Café", "Cafi");

    const bomParsed = parseWeeklyLogFiles([
      {
        path,
        fileKey,
        text: `\uFEFF${weeklyLogHeader}\n${tamperedCells}\tv1:sha256:${goldenRow1Digest}\n`,
      },
    ]);
    const bomChain = verifyWeeklyLogChain({
      rows: bomParsed.chainRows,
      latestFileKey: fileKey,
      hasWeeklyLogFindings: bomParsed.findings.length > 0,
    });
    expect(bomChain.findings).toEqual([
      {
        kind: "seal-broken",
        path,
        line: 2,
        span: { kind: "single-row", line: 2 },
      },
    ]);
    expect(bomChain.tail).toBeNull();

    const badHeaderParsed = parseWeeklyLogFiles([
      {
        path,
        fileKey,
        text: `bad\theader\n${tamperedCells}\tv1:sha256:${goldenRow1Digest}\n`,
      },
    ]);
    const badHeaderChain = verifyWeeklyLogChain({
      rows: badHeaderParsed.chainRows,
      latestFileKey: fileKey,
      hasWeeklyLogFindings: badHeaderParsed.findings.length > 0,
    });
    expect(badHeaderChain.findings).toEqual([
      {
        kind: "seal-broken",
        path,
        line: 2,
        span: { kind: "single-row", line: 2 },
      },
    ]);
  });

  test("draft sealCell mode refuses non-hyphen seals while stored mode keeps valid 11-cell rows", () => {
    const path = requirePath("weekly-log/2025.tsv");
    const fileKey = requireFileKey("2025");
    const draftParsed = parseWeeklyLogFiles(
      [
        {
          path,
          fileKey,
          text: `${weeklyLogHeader}\n${goldenRow1Cells}\tv1:sha256:${goldenRow1Digest}\n`,
        },
      ],
      { sealCell: "draft" },
    );
    expect(draftParsed.findings.map((finding) => finding.kind)).toEqual([
      "log-row-seal",
    ]);

    const storedMalformed = parseWeeklyLogFiles(
      [
        {
          path,
          fileKey,
          text: `${weeklyLogHeader}\n${goldenRow1Cells}\tnot-a-seal\n`,
        },
      ],
      { sealCell: "stored" },
    );
    expect(storedMalformed.findings).toEqual([]);
    expect(storedMalformed.rows).toHaveLength(1);
    expect(storedMalformed.rows[0]?.seal).toEqual({ kind: "malformed" });
  });

  test("weeklyLogTempRelativePath and isWeeklyLogTempEntryName match only .YYYY.tsv.tmp", () => {
    expect(weeklyLogTempRelativePath(requireFileKey("2026"))).toBe(
      "weekly-log/.2026.tsv.tmp",
    );
    expect(isWeeklyLogTempEntryName(".2026.tsv.tmp")).toBe(true);
    expect(isWeeklyLogTempEntryName(".0001.tsv.tmp")).toBe(true);
    expect(isWeeklyLogTempEntryName("2026.tsv.tmp")).toBe(false);
    expect(isWeeklyLogTempEntryName(".2026.tsv")).toBe(false);
    expect(isWeeklyLogTempEntryName(".26.tsv.tmp")).toBe(false);
    expect(isWeeklyLogTempEntryName(".2026.tsv.tmp.bak")).toBe(false);
  });
});
