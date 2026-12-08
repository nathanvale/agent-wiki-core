import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseRawRowLine } from "../src/relationship/weekly-log/parse/line/rules.ts";
import {
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import {
  sealDraftLogRows,
  verifyWeeklyLogChain,
} from "../src/relationship/weekly-log/seal/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

function personWiki() {
  return familyWikiFixture({
    table: relationshipPersonTable,
    notes: {
      "wiki/people/ada-mercer.md": relationshipPersonNote({
        recordId: "person_ada",
      }),
    },
  });
}

function makeCells(
  id: string,
  what: string,
  overrides: {
    readonly date?: string;
    readonly week?: string;
    readonly kind?: string;
    readonly refs?: string;
  } = {},
): string {
  return [
    id,
    overrides.date ?? "2026-04-08",
    overrides.week ?? "2026-W15",
    "person_ada",
    overrides.kind ?? "interaction",
    what,
    "-",
    "chat:msg-1",
    overrides.refs ?? "-",
    "-",
    "normal",
  ].join("\t");
}

function sealLines(cellLines: readonly [string, ...string[]]): string[] {
  const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
  if (path === null) throw new Error("Invalid test path.");
  const empty = verifyWeeklyLogChain({
    rows: [],
    latestFileKey: null,
    hasWeeklyLogFindings: false,
  });
  if (empty.tail === null) throw new Error("Expected empty verified tail.");
  const parsed = cellLines.map((cells, index) => {
    const raw = parseRawRowLine({
      rawLine: `${cells}\t-`,
      path,
      line: index + 2,
    });
    if (!raw.ok) throw new Error("Expected valid raw line.");
    return {
      sealedRowText: raw.sealedRowText,
      seal: { kind: "unsealed" as const },
    };
  });
  const [first, ...rest] = parsed;
  if (first === undefined) throw new Error("Expected at least one row.");
  const sealed = sealDraftLogRows({ tail: empty.tail, rows: [first, ...rest] });
  if (!sealed.ok) throw new Error("Expected sealing to succeed.");
  return sealed.rows.map((row) => row.lineText);
}

function writeLog2026(wiki: string, rows: readonly string[]): void {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "2026.tsv"),
    `${weeklyLogHeader}\n${rows.join("\n")}\n`,
  );
}

async function runFamilyCheck(wiki: string) {
  const cli = fixtureWiki({
    environment: {},
    ingestion: false,
    relationship: defaultRelationshipSettings,
  });
  const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") throw new Error("Expected envelope.");
  return readFamilyCheckFindings(outcome.envelope.result.data);
}

describe("weekly-log family check seal verification (AC 4)", () => {
  test("one-character edit to sealed row A's what emits 1 seal-broken at A", async () => {
    const wiki = personWiki();
    const [rowA, rowB] = sealLines([
      makeCells("L1", "Shared lunch at the north park."),
      makeCells("L2", "Walked home along the canal."),
    ]);
    if (rowA === undefined || rowB === undefined) throw new Error("Missing.");
    writeLog2026(wiki, [rowA.replace("north", "nortz"), rowB]);

    const findings = (await runFamilyCheck(wiki)).filter(
      (finding) => finding.check === "seal",
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.path).toBe("weekly-log/2026.tsv");
    expect(findings[0]?.kind).toBe("seal-broken");
    expect(findings[0]?.detail).toContain("weekly-log/2026.tsv:2:");
    expect(findings[0]?.detail).toContain("weekly-log apply");
  });

  test("removing a sealed row emits 1 seal-broken at the next sealed row", async () => {
    const wiki = personWiki();
    const [rowA, rowB, rowC] = sealLines([
      makeCells("L1", "First sealed event."),
      makeCells("L2", "Second sealed event."),
      makeCells("L3", "Third sealed event."),
    ]);
    if (rowA === undefined || rowB === undefined || rowC === undefined) {
      throw new Error("Missing.");
    }
    writeLog2026(wiki, [rowA, rowC]);

    const sealFindings = (await runFamilyCheck(wiki)).filter(
      (finding) => finding.check === "seal",
    );
    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.kind).toBe("seal-broken");
    expect(sealFindings[0]?.detail).toContain("weekly-log/2026.tsv:3:");
  });

  test("inserting a hand-kept row before a sealed row emits 1 seal-broken at the next sealed row", async () => {
    const wiki = personWiki();
    const [rowA, rowB] = sealLines([
      makeCells("L1", "First sealed event."),
      makeCells("L2", "Second sealed event."),
    ]);
    if (rowA === undefined || rowB === undefined) throw new Error("Missing.");
    const insertedHandKept = `${makeCells("L2", "Inserted hand-kept row.")}\t-`;
    writeLog2026(wiki, [rowA, insertedHandKept, rowB]);

    const sealFindings = (await runFamilyCheck(wiki)).filter(
      (finding) => finding.check === "seal",
    );
    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.kind).toBe("seal-broken");
    expect(sealFindings[0]?.detail).toContain("weekly-log/2026.tsv:4:");
    expect(sealFindings[0]?.detail).toContain("weekly-log/2026.tsv:2");
  });

  test("flipping one hex digit in sealed row B's seal emits 2 seal-broken findings (B and C)", async () => {
    const wiki = personWiki();
    const [rowA, rowB, rowC, rowD] = sealLines([
      makeCells("L1", "Row A."),
      makeCells("L2", "Row B."),
      makeCells("L3", "Row C."),
      makeCells("L4", "Row D."),
    ]);
    if (
      rowA === undefined ||
      rowB === undefined ||
      rowC === undefined ||
      rowD === undefined
    ) {
      throw new Error("Missing.");
    }
    const lastChar = rowB.at(-1);
    const flippedB = `${rowB.slice(0, -1)}${lastChar === "0" ? "1" : "0"}`;
    writeLog2026(wiki, [rowA, flippedB, rowC, rowD]);

    const sealFindings = (await runFamilyCheck(wiki)).filter(
      (finding) => finding.check === "seal",
    );
    expect(sealFindings).toHaveLength(2);
    expect(sealFindings.map((finding) => finding.kind)).toEqual([
      "seal-broken",
      "seal-broken",
    ]);
    expect(sealFindings[0]?.detail).toContain("weekly-log/2026.tsv:3:");
    expect(sealFindings[1]?.detail).toContain("weekly-log/2026.tsv:4:");
  });

  test("swapping sealed rows A and B with C following emits 3 seal-broken findings (B, A, C)", async () => {
    const wiki = personWiki();
    const [rowA, rowB, rowC] = sealLines([
      makeCells("L1", "Row A."),
      makeCells("L2", "Row B."),
      makeCells("L3", "Row C."),
    ]);
    if (rowA === undefined || rowB === undefined || rowC === undefined) {
      throw new Error("Missing.");
    }
    writeLog2026(wiki, [rowB, rowA, rowC]);

    const sealFindings = (await runFamilyCheck(wiki)).filter(
      (finding) => finding.check === "seal",
    );
    expect(sealFindings).toHaveLength(3);
    expect(sealFindings[0]?.detail).toContain("weekly-log/2026.tsv:2:");
    expect(sealFindings[1]?.detail).toContain("weekly-log/2026.tsv:3:");
    expect(sealFindings[2]?.detail).toContain("weekly-log/2026.tsv:4:");
  });

  test("swapping sealed rows A and B at tail emits 2 seal-broken findings (B, A)", async () => {
    const wiki = personWiki();
    const [rowA, rowB] = sealLines([
      makeCells("L1", "Row A."),
      makeCells("L2", "Row B."),
    ]);
    if (rowA === undefined || rowB === undefined) throw new Error("Missing.");
    writeLog2026(wiki, [rowB, rowA]);

    const sealFindings = (await runFamilyCheck(wiki)).filter(
      (finding) => finding.check === "seal",
    );
    expect(sealFindings).toHaveLength(2);
    expect(sealFindings[0]?.detail).toContain("weekly-log/2026.tsv:2:");
    expect(sealFindings[1]?.detail).toContain("weekly-log/2026.tsv:3:");
  });

  test("pasting a copy of sealed row B after C emits 2 seal-broken findings (copy and D)", async () => {
    const wiki = personWiki();
    const [rowA, rowB, rowC, rowD] = sealLines([
      makeCells("L1", "Row A."),
      makeCells("L2", "Row B."),
      makeCells("L3", "Row C."),
      makeCells("L4", "Row D."),
    ]);
    if (
      rowA === undefined ||
      rowB === undefined ||
      rowC === undefined ||
      rowD === undefined
    ) {
      throw new Error("Missing.");
    }
    writeLog2026(wiki, [rowA, rowB, rowC, rowB, rowD]);

    const sealFindings = (await runFamilyCheck(wiki)).filter(
      (finding) => finding.check === "seal",
    );
    expect(sealFindings).toHaveLength(2);
    expect(sealFindings[0]?.detail).toContain("weekly-log/2026.tsv:5:");
    expect(sealFindings[1]?.detail).toContain("weekly-log/2026.tsv:6:");
  });

  test.each([
    { label: "non-hex digest", damagedSeal: `v1:sha256:${"z".repeat(64)}` },
    {
      label: "uppercase hex digest",
      damagedSeal: `v1:sha256:${"A".repeat(64)}`,
    },
    { label: "63-char hex digest", damagedSeal: `v1:sha256:${"a".repeat(63)}` },
    { label: "65-char hex digest", damagedSeal: `v1:sha256:${"a".repeat(65)}` },
    { label: "prefixless hex digest", damagedSeal: "a".repeat(64) },
    { label: "email address", damagedSeal: "ada@example.com" },
  ])(
    "damaged seal ($label) emits seal-malformed without leaking cell text or cascading log-row-refs",
    async ({ damagedSeal }) => {
      const wiki = personWiki();
      const row1 = `${makeCells("L1", "Initial fact.")}\t${damagedSeal}`;
      const row2 = `${makeCells("L2", "Correction to L1.", { kind: "correction", refs: "L1" })}\t-`;
      writeLog2026(wiki, [row1, row2]);

      const findings = await runFamilyCheck(wiki);
      expect(findings).toHaveLength(1);
      expect(findings[0]?.check).toBe("seal");
      expect(findings[0]?.kind).toBe("seal-malformed");
      expect(findings[0]?.path).toBe("weekly-log/2026.tsv");
      expect(findings[0]?.detail).toContain("weekly-log/2026.tsv:2:");
      expect(findings[0]?.detail).not.toContain(damagedSeal);
      expect(findings.some((finding) => finding.kind === "log-row-refs")).toBe(
        false,
      );
    },
  );

  test("all-invalid Spec J rows plus one tampered sealed row still emits seal-broken", async () => {
    const wiki = personWiki();
    const [rowA] = sealLines([makeCells("L1", "Valid sealed row.")]);
    if (rowA === undefined) throw new Error("Missing.");
    const badSealRow = rowA
      .replace("interaction", "not-a-kind")
      .replace("Valid", "Tampr");
    writeLog2026(wiki, [badSealRow]);

    const findings = await runFamilyCheck(wiki);
    expect(
      findings.filter((finding) => finding.kind === "log-row-kind"),
    ).toHaveLength(1);
    const sealFindings = findings.filter((finding) => finding.check === "seal");
    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.kind).toBe("seal-broken");
    expect(sealFindings[0]?.path).toBe("weekly-log/2026.tsv");
    expect(sealFindings[0]?.detail).toContain("weekly-log/2026.tsv:2:");
  });

  test("unreadable log emits log-unreadable and zero seal findings", async () => {
    const wiki = personWiki();
    const [rowA] = sealLines([makeCells("L1", "Row A.")]);
    if (rowA === undefined) throw new Error("Missing.");
    writeLog2026(wiki, [rowA.replace("Row A", "Row Z")]);
    writeFileSync(join(wiki, "weekly-log", "stray.txt"), "stray\n");

    const findings = await runFamilyCheck(wiki);
    expect(findings.map((finding) => finding.kind)).toEqual(["log-unreadable"]);
    expect(findings.filter((finding) => finding.check === "seal")).toEqual([]);
  });

  test("hand-kept-only log emits zero seal findings and positive control confirms seal check runs", async () => {
    const wiki = personWiki();
    writeLog2026(wiki, [
      `${makeCells("L1", "Hand-kept first row.")}\t-`,
      `${makeCells("L2", "Hand-kept second row.")}\t-`,
    ]);
    expect(
      (await runFamilyCheck(wiki)).filter(
        (finding) => finding.check === "seal",
      ),
    ).toEqual([]);

    const [sealedRow] = sealLines([makeCells("L1", "Positive control row.")]);
    if (sealedRow === undefined) throw new Error("Missing.");
    writeLog2026(wiki, [sealedRow.replace("Positive", "Positivz")]);
    expect(
      (await runFamilyCheck(wiki)).filter(
        (finding) => finding.check === "seal",
      ),
    ).toHaveLength(1);
  });

  test("repair text names git diff, git restore, and warning when .git is a directory", async () => {
    const wiki = personWiki();
    mkdirSync(join(wiki, ".git"));
    const [rowA] = sealLines([makeCells("L1", "Row A.")]);
    if (rowA === undefined) throw new Error("Missing.");
    writeLog2026(wiki, [rowA.replace("Row A", "Row X")]);

    const sealFindings = (await runFamilyCheck(wiki)).filter(
      (finding) => finding.check === "seal",
    );
    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.detail).toBe(
      "weekly-log/2026.tsv:2: Row seal does not match this row and the chain before it. Repair: inspect changes from the wiki root with `git diff -- weekly-log/2026.tsv` and restore the file with `git restore -- weekly-log/2026.tsv` (warning: `git restore` drops rows appended since the last commit); to fix a wrong row, append a `correction` row through weekly-log apply.",
    );
  });

  test("repair text names git diff, git restore, and warning when .git is a regular file", async () => {
    const wiki = personWiki();
    writeFileSync(join(wiki, ".git"), "gitdir: ../repo/.git/worktrees/w\n");
    const [rowA] = sealLines([makeCells("L1", "Row A.")]);
    if (rowA === undefined) throw new Error("Missing.");
    writeLog2026(wiki, [rowA.replace("Row A", "Row X")]);

    const sealFindings = (await runFamilyCheck(wiki)).filter(
      (finding) => finding.check === "seal",
    );
    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.detail).toBe(
      "weekly-log/2026.tsv:2: Row seal does not match this row and the chain before it. Repair: inspect changes from the wiki root with `git diff -- weekly-log/2026.tsv` and restore the file with `git restore -- weekly-log/2026.tsv` (warning: `git restore` drops rows appended since the last commit); to fix a wrong row, append a `correction` row through weekly-log apply.",
    );
  });

  test("repair text omits git commands when .git is absent", async () => {
    const plainWiki = personWiki();
    const [rowA] = sealLines([makeCells("L1", "Row A.")]);
    if (rowA === undefined) throw new Error("Missing.");
    writeLog2026(plainWiki, [rowA.replace("Row A", "Row X")]);

    const plainFindings = (await runFamilyCheck(plainWiki)).filter(
      (finding) => finding.check === "seal",
    );
    expect(plainFindings).toHaveLength(1);
    expect(plainFindings[0]?.detail).toBe(
      "weekly-log/2026.tsv:2: Row seal does not match this row and the chain before it. Repair: restore the changed row from the wiki's version history; to fix a wrong row, append a `correction` row through weekly-log apply.",
    );
  });

  test("repair text omits git commands when .git is a symlink", async () => {
    const symlinkWiki = personWiki();
    const [rowA] = sealLines([makeCells("L1", "Row A.")]);
    if (rowA === undefined) throw new Error("Missing.");
    const realGitDir = join(symlinkWiki, "outside-git");
    mkdirSync(realGitDir);
    symlinkSync(realGitDir, join(symlinkWiki, ".git"));
    writeLog2026(symlinkWiki, [rowA.replace("Row A", "Row X")]);

    const symlinkFindings = (await runFamilyCheck(symlinkWiki)).filter(
      (finding) => finding.check === "seal",
    );
    expect(symlinkFindings).toHaveLength(1);
    expect(symlinkFindings[0]?.detail).toBe(
      "weekly-log/2026.tsv:2: Row seal does not match this row and the chain before it. Repair: restore the changed row from the wiki's version history; to fix a wrong row, append a `correction` row through weekly-log apply.",
    );
  });
});
