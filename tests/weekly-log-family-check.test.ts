import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const validHeader =
  "id\tdate\tweek\trecord\tkind\twhat\tevent\tevidence\trefs\tarchetype\tlevel\tseal";

function makeRow(overrides: Readonly<Record<string, string>> = {}): string {
  const fields: Readonly<Record<string, string>> = {
    id: "L1",
    date: "2026-05-04",
    week: "2026-W19",
    record: "person_ada_mercer",
    kind: "interaction",
    what: "Met at the community garden gate.",
    event: "-",
    evidence: "chat:msg-1",
    refs: "-",
    archetype: "-",
    level: "normal",
    seal: "-",
    ...overrides,
  };
  return [
    fields["id"],
    fields["date"],
    fields["week"],
    fields["record"],
    fields["kind"],
    fields["what"],
    fields["event"],
    fields["evidence"],
    fields["refs"],
    fields["archetype"],
    fields["level"],
    fields["seal"],
  ].join("\t");
}

function twoPersonWiki(): string {
  return familyWikiFixture({
    table: relationshipPersonTable,
    notes: {
      "wiki/people/ada-mercer.md": relationshipPersonNote({
        recordId: "person_ada_mercer",
      }),
      "wiki/people/ben-okafor.md": relationshipPersonNote({
        recordId: "person_ben_okafor",
      }).replaceAll("Ada Mercer", "Ben Okafor"),
    },
  });
}

function writeLogFile(wiki: string, name: string, content: string): void {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name), content);
}

async function runRelationshipFamilyCheck(wiki: string) {
  const cli = fixtureWiki({
    environment: {},
    ingestion: false,
    relationship: defaultRelationshipSettings,
  });
  const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from family check.");
  }
  expect(outcome.exitCode).toBe(0);
  return readFamilyCheckFindings(outcome.envelope.result.data);
}

describe("weekly-log family check: no-folder invariance and shape rules", () => {
  test("wiki without weekly-log folder gives identical output; adding a broken file produces a weekly-log finding", async () => {
    const wiki = twoPersonWiki();
    const before = await runRelationshipFamilyCheck(wiki);
    expect(before).toEqual([]);

    writeLogFile(
      wiki,
      "2026.tsv",
      `${validHeader}\n${makeRow({ kind: "not-a-kind" })}\n`,
    );
    const after = await runRelationshipFamilyCheck(wiki);
    expect(after).toHaveLength(1);
    expect(after[0]?.check).toBe("weekly-log");
    expect(after[0]?.path).toBe("weekly-log/2026.tsv");
    expect(after[0]?.kind).toBe("log-row-kind");
    expect(after[0]?.detail).toContain("weekly-log/2026.tsv:2:");
  });

  test("reports header, cell count, trailing LF, and ID sequence faults individually", async () => {
    const cases: readonly {
      readonly name: string;
      readonly content: string;
      readonly expectedKind: string;
      readonly expectedLine: string;
    }[] = [
      {
        name: "wrong header",
        content: `id\tdate\tweek\n${makeRow()}\n`,
        expectedKind: "log-header-invalid",
        expectedLine: "weekly-log/2026.tsv:1:",
      },
      {
        name: "11 cells",
        content: `${validHeader}\n${makeRow().split("\t").slice(0, 11).join("\t")}\n`,
        expectedKind: "log-row-shape",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "13 cells",
        content: `${validHeader}\n${makeRow()}\textra\n`,
        expectedKind: "log-row-shape",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "skipped ID",
        content: `${validHeader}\n${makeRow({ id: "L1" })}\n${makeRow({ id: "L3" })}\n`,
        expectedKind: "log-row-id",
        expectedLine: "weekly-log/2026.tsv:3:",
      },
      {
        name: "repeated ID",
        content: `${validHeader}\n${makeRow({ id: "L1" })}\n${makeRow({ id: "L1" })}\n`,
        expectedKind: "log-row-id",
        expectedLine: "weekly-log/2026.tsv:3:",
      },
      {
        name: "backwards ID",
        content: `${validHeader}\n${makeRow({ id: "L2" })}\n${makeRow({ id: "L1" })}\n`,
        expectedKind: "log-row-id",
        expectedLine: "weekly-log/2026.tsv:3:",
      },
      {
        name: "missing trailing LF",
        content: `${validHeader}\n${makeRow()}`,
        expectedKind: "log-file-shape",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
    ];

    const observed: {
      readonly name: string;
      readonly check: string | undefined;
      readonly kind: string | undefined;
      readonly hasLine: boolean;
    }[] = [];

    for (const entry of cases) {
      const wiki = twoPersonWiki();
      writeLogFile(wiki, "2026.tsv", entry.content);
      const findings = await runRelationshipFamilyCheck(wiki);
      const match = findings.find(
        (finding) =>
          finding.kind === entry.expectedKind &&
          finding.detail.includes(entry.expectedLine),
      );
      observed.push({
        name: entry.name,
        check: match?.check,
        kind: match?.kind,
        hasLine: match !== undefined,
      });
    }

    expect(observed).toEqual(
      cases.map((entry) => ({
        name: entry.name,
        check: "weekly-log",
        kind: entry.expectedKind,
        hasLine: true,
      })),
    );
  });

  test("reports ISO week mismatch and later ISO week-year faults including Dec/Jan boundaries", async () => {
    const cases: readonly {
      readonly name: string;
      readonly fileName: string;
      readonly overrides: Readonly<Record<string, string>>;
      readonly expectedKind: string;
    }[] = [
      {
        name: "2020-12-31 with wrong week 2020-W52",
        fileName: "2020.tsv",
        overrides: { date: "2020-12-31", week: "2020-W52" },
        expectedKind: "log-row-week",
      },
      {
        name: "2025-12-29 with wrong week 2025-W52",
        fileName: "2026.tsv",
        overrides: { date: "2025-12-29", week: "2025-W52" },
        expectedKind: "log-row-week",
      },
      {
        name: "2025-12-29 in 2025.tsv (ISO week-year 2026 > 2025)",
        fileName: "2025.tsv",
        overrides: { date: "2025-12-29", week: "2026-W01" },
        expectedKind: "log-row-date",
      },
    ];

    const observed: {
      readonly name: string;
      readonly check: string | undefined;
      readonly kind: string | undefined;
      readonly path: string | undefined;
    }[] = [];

    for (const entry of cases) {
      const wiki = twoPersonWiki();
      writeLogFile(
        wiki,
        entry.fileName,
        `${validHeader}\n${makeRow(entry.overrides)}\n`,
      );
      const findings = await runRelationshipFamilyCheck(wiki);
      const finding = findings[0];
      observed.push({
        name: entry.name,
        check: finding?.check,
        kind: finding?.kind,
        path: finding?.path,
      });
    }

    expect(observed).toEqual([
      {
        name: "2020-12-31 with wrong week 2020-W52",
        check: "weekly-log",
        kind: "log-row-week",
        path: "weekly-log/2020.tsv",
      },
      {
        name: "2025-12-29 with wrong week 2025-W52",
        check: "weekly-log",
        kind: "log-row-week",
        path: "weekly-log/2026.tsv",
      },
      {
        name: "2025-12-29 in 2025.tsv (ISO week-year 2026 > 2025)",
        check: "weekly-log",
        kind: "log-row-date",
        path: "weekly-log/2025.tsv",
      },
    ]);
  });

  test("reports kind, refs, evidence, record, event date, level, archetype, and seal faults individually", async () => {
    const cases: readonly {
      readonly name: string;
      readonly rows: readonly string[];
      readonly expectedKind: string;
      readonly expectedLine: string;
    }[] = [
      {
        name: "unknown kind",
        rows: [makeRow({ kind: "rumour" })],
        expectedKind: "log-row-kind",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "correction with refs = -",
        rows: [makeRow({ kind: "correction", refs: "-" })],
        expectedKind: "log-row-refs",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "fact-change with refs = -",
        rows: [makeRow({ kind: "fact-change", refs: "-" })],
        expectedKind: "log-row-refs",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "refs naming later row",
        rows: [makeRow({ id: "L1", refs: "L2" }), makeRow({ id: "L2" })],
        expectedKind: "log-row-refs",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "refs naming missing row",
        rows: [makeRow({ id: "L1", refs: "L99" })],
        expectedKind: "log-row-refs",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "refs naming another record",
        rows: [
          makeRow({ id: "L1", record: "person_ben_okafor" }),
          makeRow({
            id: "L2",
            record: "person_ada_mercer",
            kind: "correction",
            refs: "L1",
          }),
        ],
        expectedKind: "log-row-refs",
        expectedLine: "weekly-log/2026.tsv:3:",
      },
      {
        name: "empty evidence",
        rows: [makeRow({ evidence: "-" })],
        expectedKind: "log-row-evidence",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "malformed locator",
        rows: [makeRow({ evidence: "not_a_locator" })],
        expectedKind: "log-row-evidence",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "record with no filed note",
        rows: [makeRow({ record: "person_clara_chen" })],
        expectedKind: "log-record-missing",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "invalid event date",
        rows: [makeRow({ event: "2026-02-29" })],
        expectedKind: "log-row-event-date",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "inverted event span",
        rows: [makeRow({ event: "2026-06-10..2026-06-01" })],
        expectedKind: "log-row-event-date",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "same-endpoint event span",
        rows: [makeRow({ event: "2026-05-01..2026-05-01" })],
        expectedKind: "log-row-event-date",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "level outside normal | high",
        rows: [makeRow({ level: "strictest" })],
        expectedKind: "log-row-level",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "non-hyphen archetype",
        rows: [makeRow({ archetype: "partner" })],
        expectedKind: "log-row-archetype",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
      {
        name: "non-hyphen seal",
        rows: [makeRow({ seal: "v1:sha256:abcd" })],
        expectedKind: "log-row-seal",
        expectedLine: "weekly-log/2026.tsv:2:",
      },
    ];

    const observed: {
      readonly name: string;
      readonly matched: boolean;
    }[] = [];

    for (const entry of cases) {
      const wiki = twoPersonWiki();
      writeLogFile(
        wiki,
        "2026.tsv",
        `${validHeader}\n${entry.rows.join("\n")}\n`,
      );
      const findings = await runRelationshipFamilyCheck(wiki);
      const matched = findings.some(
        (finding) =>
          finding.check === "weekly-log" &&
          finding.path === "weekly-log/2026.tsv" &&
          finding.kind === entry.expectedKind &&
          finding.detail.includes(entry.expectedLine),
      );
      observed.push({ name: entry.name, matched });
    }

    expect(observed).toEqual(
      cases.map((entry) => ({ name: entry.name, matched: true })),
    );
  });

  test("shape fault on line 2 does not mask log-record-missing or contact-value on valid line 3", async () => {
    const wiki = twoPersonWiki();
    const brokenLine2 = makeRow({ id: "L1" })
      .split("\t")
      .slice(0, 11)
      .join("\t");
    const validLine3WithSemanticFaults = makeRow({
      id: "L2",
      record: "person_unfiled_guest",
      what: "Shared number 0412 345 678 at the gate.",
    });
    writeLogFile(
      wiki,
      "2026.tsv",
      `${validHeader}\n${brokenLine2}\n${validLine3WithSemanticFaults}\n`,
    );
    const findings = await runRelationshipFamilyCheck(wiki);
    const kinds = findings.map((finding) => finding.kind);
    expect(kinds).toContain("log-row-shape");
    expect(kinds).toContain("log-record-missing");
    expect(kinds).toContain("log-contact-value");
    for (const finding of findings) {
      expect(finding.detail).not.toContain("0412");
      expect(finding.detail).not.toContain("345");
      expect(finding.detail).not.toContain("678");
    }
  });
});
