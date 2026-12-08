import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseRawRowLine } from "../src/relationship/weekly-log/parse/line/rules.ts";
import {
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import { sealDraftLogRows } from "../src/relationship/weekly-log/seal/rules.ts";
import { readWeeklyLog } from "../src/shared/weekly-log.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

function personWiki(): string {
  return familyWikiFixture({
    table: relationshipPersonTable,
    notes: {
      "wiki/people/ada-mercer.md": relationshipPersonNote({
        recordId: "person_ada",
      }),
    },
  });
}

function makeCells(input: {
  readonly id: string;
  readonly date: string;
  readonly week: string;
  readonly what: string;
}): string {
  return [
    input.id,
    input.date,
    input.week,
    "person_ada",
    "interaction",
    input.what,
    "-",
    "chat:msg-1",
    "-",
    "-",
    "normal",
  ].join("\t");
}

function writeYearLog(
  wiki: string,
  year: string,
  rows: readonly string[],
): void {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, `${year}.tsv`),
    `${weeklyLogHeader}\n${rows.join("\n")}\n`,
  );
}

function sealRowOnWiki(input: {
  readonly wiki: string;
  readonly path: string;
  readonly line: number;
  readonly cells: string;
}): string {
  const read = readWeeklyLog(input.wiki);
  if (read.kind !== "no-folder" && read.kind !== "valid") {
    throw new Error(`Expected valid or no-folder log, got ${read.kind}`);
  }
  const brandedPath = parseWeeklyLogRelativePath(input.path);
  if (brandedPath === null) throw new Error(`Invalid path: ${input.path}`);
  const raw = parseRawRowLine({
    rawLine: `${input.cells}\t-`,
    path: brandedPath,
    line: input.line,
  });
  if (!raw.ok) throw new Error("Expected valid raw line.");
  const sealed = sealDraftLogRows({
    tail: read.tail,
    rows: [{ sealedRowText: raw.sealedRowText, seal: { kind: "unsealed" } }],
  });
  if (!sealed.ok) throw new Error("Expected sealing to succeed.");
  return sealed.rows[0].lineText;
}

async function runSealCheck(wiki: string) {
  const cli = fixtureWiki({
    environment: {},
    ingestion: false,
    relationship: defaultRelationshipSettings,
  });
  const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") throw new Error("Expected envelope.");
  return readFamilyCheckFindings(outcome.envelope.result.data).filter(
    (finding) => finding.check === "seal",
  );
}

describe("weekly-log seal failure span details", () => {
  test("from-start span pins exact detail when a hand-kept first row precedes a tampered sealed row", async () => {
    const wiki = personWiki();
    const handKeptFirst = `${makeCells({
      id: "L1",
      date: "2026-04-01",
      week: "2026-W14",
      what: "Hand-kept first row.",
    })}\t-`;
    writeYearLog(wiki, "2026", [handKeptFirst]);

    const sealedSecond = sealRowOnWiki({
      wiki,
      path: "weekly-log/2026.tsv",
      line: 3,
      cells: makeCells({
        id: "L2",
        date: "2026-04-08",
        week: "2026-W15",
        what: "Sealed second row.",
      }),
    });
    writeYearLog(wiki, "2026", [
      handKeptFirst,
      sealedSecond.replace("second", "seconz"),
    ]);

    const sealFindings = await runSealCheck(wiki);
    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.kind).toBe("seal-broken");
    expect(sealFindings[0]?.path).toBe("weekly-log/2026.tsv");
    expect(sealFindings[0]?.detail).toBe(
      "weekly-log/2026.tsv:3: Row seal does not match; a row from the start of the weekly log through weekly-log/2026.tsv:3 was changed, added, or removed. Repair: restore the changed row from the wiki's version history; to fix a wrong row, append a `correction` row through weekly-log apply.",
    );
  });

  test("cross-file since-row span pins exact detail referencing weekly-log/2025.tsv", async () => {
    const wiki = personWiki();
    const row2025 = sealRowOnWiki({
      wiki,
      path: "weekly-log/2025.tsv",
      line: 2,
      cells: makeCells({
        id: "L1",
        date: "2025-12-22",
        week: "2025-W52",
        what: "Verified sealed row in 2025.",
      }),
    });
    const handKept2026 = `${makeCells({
      id: "L2",
      date: "2026-01-05",
      week: "2026-W02",
      what: "Hand-kept row in 2026.",
    })}\t-`;
    writeYearLog(wiki, "2025", [row2025]);
    writeYearLog(wiki, "2026", [handKept2026]);

    const sealed2026 = sealRowOnWiki({
      wiki,
      path: "weekly-log/2026.tsv",
      line: 3,
      cells: makeCells({
        id: "L3",
        date: "2026-01-12",
        week: "2026-W03",
        what: "Sealed row in 2026.",
      }),
    });
    writeYearLog(wiki, "2026", [
      handKept2026,
      sealed2026.replace("Sealed", "Sealez"),
    ]);

    const sealFindings = await runSealCheck(wiki);
    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.kind).toBe("seal-broken");
    expect(sealFindings[0]?.path).toBe("weekly-log/2026.tsv");
    expect(sealFindings[0]?.detail).toBe(
      "weekly-log/2026.tsv:3: Row seal does not match; a row between weekly-log/2025.tsv:2 and weekly-log/2026.tsv:3 was changed, added, or removed. Repair: restore the changed row from the wiki's version history; to fix a wrong row, append a `correction` row through weekly-log apply.",
    );
  });
});
