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

const defaultRow: Readonly<Record<string, string>> = {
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
};

function makeRow(overrides: Readonly<Record<string, string>> = {}): string {
  const fields: Readonly<Record<string, string>> = {
    ...defaultRow,
    ...overrides,
  };
  return Object.keys(defaultRow)
    .map((key) => fields[key])
    .join("\t");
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
      })
        .replaceAll("Ada Mercer", "Ben Okafor")
        .replace('summary: "Ada ', 'summary: "Ben '),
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
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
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
      readonly expectedDetail: string;
    }[] = [
      {
        name: "wrong header",
        content: `id\tdate\tweek\n${makeRow()}\n`,
        expectedKind: "log-header-invalid",
        expectedDetail: `weekly-log/2026.tsv:1: Invalid weekly log header; expected "${validHeader}".`,
      },
      {
        name: "11 cells",
        content: `${validHeader}\n${makeRow().split("\t").slice(0, 11).join("\t")}\n`,
        expectedKind: "log-row-shape",
        expectedDetail:
          "weekly-log/2026.tsv:2: Expected 12 tab-separated cells, found 11.",
      },
      {
        name: "13 cells",
        content: `${validHeader}\n${makeRow()}\textra\n`,
        expectedKind: "log-row-shape",
        expectedDetail:
          "weekly-log/2026.tsv:2: Expected 12 tab-separated cells, found 13.",
      },
      {
        name: "skipped ID",
        content: `${validHeader}\n${makeRow({ id: "L1" })}\n${makeRow({ id: "L3" })}\n`,
        expectedKind: "log-row-id",
        expectedDetail:
          'weekly-log/2026.tsv:3: Skipped row ID: got "L3", expected "L2".',
      },
      {
        name: "repeated ID",
        content: `${validHeader}\n${makeRow({ id: "L1" })}\n${makeRow({ id: "L1" })}\n`,
        expectedKind: "log-row-id",
        expectedDetail:
          'weekly-log/2026.tsv:3: Repeated row ID "L1"; expected "L2".',
      },
      {
        name: "backwards ID",
        content: `${validHeader}\n${makeRow({ id: "L2" })}\n${makeRow({ id: "L1" })}\n`,
        expectedKind: "log-row-id",
        expectedDetail:
          'weekly-log/2026.tsv:3: Backwards row ID "L1"; expected "L3".',
      },
      {
        name: "missing trailing LF",
        content: `${validHeader}\n${makeRow()}`,
        expectedKind: "log-file-shape",
        expectedDetail:
          "weekly-log/2026.tsv:2: Weekly log file must end with a single LF newline.",
      },
      {
        name: "carriage return on line 2",
        content: `${validHeader}\n${makeRow()}\r\n`,
        expectedKind: "log-row-shape",
        expectedDetail:
          "weekly-log/2026.tsv:2: Carriage return characters are not allowed; use LF line endings.",
      },
    ];

    const observed = [];
    for (const entry of cases) {
      const wiki = twoPersonWiki();
      writeLogFile(wiki, "2026.tsv", entry.content);
      const findings = await runRelationshipFamilyCheck(wiki);
      const match = findings.find(
        (finding) =>
          finding.kind === entry.expectedKind &&
          finding.detail === entry.expectedDetail,
      );
      observed.push({
        name: entry.name,
        check: match?.check,
        path: match?.path,
        kind: match?.kind,
        detail: match?.detail,
      });
    }

    expect(observed).toEqual(
      cases.map((entry) => ({
        name: entry.name,
        check: "weekly-log",
        path: "weekly-log/2026.tsv",
        kind: entry.expectedKind,
        detail: entry.expectedDetail,
      })),
    );
  });

  test("reports ISO week mismatch and later ISO week-year faults including Dec/Jan boundaries", async () => {
    const cases = [
      {
        name: "2020-12-31 with wrong week 2020-W52",
        fileName: "2020.tsv",
        overrides: { date: "2020-12-31", week: "2020-W52" },
        expectedKind: "log-row-week",
        expectedPath: "weekly-log/2020.tsv",
        expectedDetail:
          'weekly-log/2020.tsv:2: Week "2020-W52" does not match date "2020-12-31" (expected "2020-W53").',
      },
      {
        name: "2025-12-29 with wrong week 2025-W52",
        fileName: "2026.tsv",
        overrides: { date: "2025-12-29", week: "2025-W52" },
        expectedKind: "log-row-week",
        expectedPath: "weekly-log/2026.tsv",
        expectedDetail:
          'weekly-log/2026.tsv:2: Week "2025-W52" does not match date "2025-12-29" (expected "2026-W01").',
      },
      {
        name: "2025-12-29 in 2025.tsv (ISO week-year 2026 > 2025)",
        fileName: "2025.tsv",
        overrides: { date: "2025-12-29", week: "2026-W01" },
        expectedKind: "log-row-date",
        expectedPath: "weekly-log/2025.tsv",
        expectedDetail:
          'weekly-log/2025.tsv:2: Date "2025-12-29" falls in ISO week-year 2026, which is later than file year 2025.',
      },
    ] as const;

    const observed = [];
    for (const entry of cases) {
      const wiki = twoPersonWiki();
      writeLogFile(
        wiki,
        entry.fileName,
        `${validHeader}\n${makeRow(entry.overrides)}\n`,
      );
      const finding = (await runRelationshipFamilyCheck(wiki))[0];
      observed.push({
        name: entry.name,
        check: finding?.check,
        kind: finding?.kind,
        path: finding?.path,
        detail: finding?.detail,
      });
    }

    expect(observed).toEqual(
      cases.map((entry) => ({
        name: entry.name,
        check: "weekly-log",
        kind: entry.expectedKind,
        path: entry.expectedPath,
        detail: entry.expectedDetail,
      })),
    );
  });

  test("reports kind, refs, evidence, record, event date, level, archetype, and seal faults individually", async () => {
    const cases: readonly {
      readonly name: string;
      readonly rows: readonly string[];
      readonly expectedCheck?: string;
      readonly expectedKind: string;
      readonly expectedDetail: string;
    }[] = [
      {
        name: "unknown kind",
        rows: [makeRow({ kind: "rumour" })],
        expectedKind: "log-row-kind",
        expectedDetail: "weekly-log/2026.tsv:2: Unknown log kind.",
      },
      {
        name: "correction with refs = -",
        rows: [makeRow({ kind: "correction", refs: "-" })],
        expectedKind: "log-row-refs",
        expectedDetail:
          'weekly-log/2026.tsv:2: Log kind "correction" requires at least one earlier row ID in refs.',
      },
      {
        name: "fact-change with refs = -",
        rows: [makeRow({ kind: "fact-change", refs: "-" })],
        expectedKind: "log-row-refs",
        expectedDetail:
          'weekly-log/2026.tsv:2: Log kind "fact-change" requires at least one earlier row ID in refs.',
      },
      {
        name: "refs naming later row",
        rows: [makeRow({ id: "L1", refs: "L2" }), makeRow({ id: "L2" })],
        expectedKind: "log-row-refs",
        expectedDetail:
          'weekly-log/2026.tsv:2: Ref "L2" does not name an earlier row.',
      },
      {
        name: "refs naming missing row",
        rows: [
          makeRow({ id: "L1" }).split("\t").slice(0, 11).join("\t"),
          makeRow({ id: "L2", refs: "L1" }),
        ],
        expectedKind: "log-row-refs",
        expectedDetail: 'weekly-log/2026.tsv:3: Ref "L1" names a missing row.',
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
        expectedDetail:
          'weekly-log/2026.tsv:3: Ref "L1" belongs to record "person_ben_okafor", not "person_ada_mercer".',
      },
      {
        name: "empty evidence",
        rows: [makeRow({ evidence: "-" })],
        expectedKind: "log-row-evidence",
        expectedDetail:
          "weekly-log/2026.tsv:2: Evidence cell is empty; cite at least one source locator or chapter reference.",
      },
      {
        name: "malformed locator",
        rows: [makeRow({ evidence: "not_a_locator" })],
        expectedKind: "log-row-evidence",
        expectedDetail:
          "weekly-log/2026.tsv:2: Malformed evidence entry; expected a source locator, chapter reference, or link reference.",
      },
      {
        name: "record with no filed note",
        rows: [makeRow({ record: "person_clara_chen" })],
        expectedKind: "log-record-missing",
        expectedDetail:
          'weekly-log/2026.tsv:2: Record "person_clara_chen" does not resolve to one filed record.',
      },
      {
        name: "invalid event date",
        rows: [makeRow({ event: "2026-02-29" })],
        expectedKind: "log-row-event-date",
        expectedDetail:
          "weekly-log/2026.tsv:2: Invalid event date; expected '-', a date (YYYY, YYYY-MM, YYYY-MM-DD), or an ascending span.",
      },
      {
        name: "inverted event span",
        rows: [makeRow({ event: "2026-06-10..2026-06-01" })],
        expectedKind: "log-row-event-date",
        expectedDetail:
          "weekly-log/2026.tsv:2: Invalid event date; expected '-', a date (YYYY, YYYY-MM, YYYY-MM-DD), or an ascending span.",
      },
      {
        name: "same-endpoint event span",
        rows: [makeRow({ event: "2026-05-01..2026-05-01" })],
        expectedKind: "log-row-event-date",
        expectedDetail:
          "weekly-log/2026.tsv:2: Invalid event date; expected '-', a date (YYYY, YYYY-MM, YYYY-MM-DD), or an ascending span.",
      },
      {
        name: "level outside normal | high | strictest",
        rows: [makeRow({ level: "secret" })],
        expectedKind: "log-row-level",
        expectedDetail:
          'weekly-log/2026.tsv:2: Invalid privacy level; expected "normal", "high" or "strictest".',
      },
      {
        name: "non-hyphen archetype",
        rows: [makeRow({ archetype: "partner" })],
        expectedKind: "log-row-archetype",
        expectedDetail: "weekly-log/2026.tsv:2: Archetype cell must be '-'.",
      },
      {
        name: "non-hyphen seal",
        rows: [makeRow({ seal: "v1:sha256:abcd" })],
        expectedCheck: "seal",
        expectedKind: "seal-malformed",
        expectedDetail:
          'weekly-log/2026.tsv:2: Row seal cell is malformed; expected "-" or "v1:sha256:<64 lower-case hex>". Repair: restore the changed row from the wiki\'s version history; to fix a wrong row, append a `correction` row through weekly-log apply.',
      },
      {
        name: "C1 control character U+0085 in what cell",
        rows: [makeRow({ what: "Met at gate\u0085today." })],
        expectedKind: "log-row-what",
        expectedDetail:
          "weekly-log/2026.tsv:2: Row summary must be 1 to 200 visible characters and not '-'.",
      },
    ];

    const observed = [];
    for (const entry of cases) {
      const wiki = twoPersonWiki();
      writeLogFile(
        wiki,
        "2026.tsv",
        `${validHeader}\n${entry.rows.join("\n")}\n`,
      );
      const findings = await runRelationshipFamilyCheck(wiki);
      const match = findings.find(
        (finding) =>
          finding.kind === entry.expectedKind &&
          finding.detail === entry.expectedDetail,
      );
      observed.push({
        name: entry.name,
        check: match?.check,
        path: match?.path,
        kind: match?.kind,
        detail: match?.detail,
      });
    }

    expect(observed).toEqual(
      cases.map((entry) => ({
        name: entry.name,
        check: entry.expectedCheck ?? "weekly-log",
        path: "weekly-log/2026.tsv",
        kind: entry.expectedKind,
        detail: entry.expectedDetail,
      })),
    );
  });

  test("accepts hyphenated Spec A record IDs, refuses '-', and rejects contact values in record without echoing them", async () => {
    const hyphenatedWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person-ada",
        }),
      },
    });
    writeLogFile(
      hyphenatedWiki,
      "2026.tsv",
      `${validHeader}\n${makeRow({ record: "person-ada" })}\n`,
    );
    expect(await runRelationshipFamilyCheck(hyphenatedWiki)).toEqual([
      {
        path: "weekly-log/2026.tsv",
        check: "weekly-log",
        kind: "log-record-missing",
        line: 2,
        detail:
          'weekly-log/2026.tsv:2: Record "person-ada" does not resolve to one filed record.',
      },
    ]);

    const hyphenCellWiki = twoPersonWiki();
    writeLogFile(
      hyphenCellWiki,
      "2026.tsv",
      `${validHeader}\n${makeRow({ record: "-" })}\n`,
    );
    const hyphenFindings = await runRelationshipFamilyCheck(hyphenCellWiki);
    expect(hyphenFindings).toEqual([
      {
        path: "weekly-log/2026.tsv",
        check: "weekly-log",
        kind: "log-row-record",
        line: 2,
        detail:
          "weekly-log/2026.tsv:2: Invalid record ID; expected a valid record ID.",
      },
    ]);

    const contactRecords = [
      "ada@example.com",
      "+61412345678",
      "0412345678",
    ] as const;
    for (const record of contactRecords) {
      const wiki = twoPersonWiki();
      writeLogFile(
        wiki,
        "2026.tsv",
        `${validHeader}\n${makeRow({ record })}\n`,
      );
      const findings = await runRelationshipFamilyCheck(wiki);
      expect(findings).toEqual([
        {
          path: "weekly-log/2026.tsv",
          check: "weekly-log",
          kind: "log-row-record",
          line: 2,
          detail: "weekly-log/2026.tsv:2: Record ID contains a contact value.",
        },
      ]);
      expect(findings[0]?.detail).not.toContain(record);
    }
  });

  test("carriage return on line 2 does not hide valid line 3 from record and contact audits", async () => {
    const wiki = twoPersonWiki();
    const line2 = `${makeRow({ id: "L1" })}\r`;
    const line3 = makeRow({
      id: "L2",
      record: "person_unfiled_guest",
      what: "Left number 0412 345 678 at the gate.",
    });
    writeLogFile(wiki, "2026.tsv", `${validHeader}\n${line2}\n${line3}\n`);
    const findings = await runRelationshipFamilyCheck(wiki);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "log-row-shape",
      "log-record-missing",
      "log-contact-value",
    ]);
    expect(findings[0]?.detail).toBe(
      "weekly-log/2026.tsv:2: Carriage return characters are not allowed; use LF line endings.",
    );
  });
});
