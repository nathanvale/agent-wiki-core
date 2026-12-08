import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogCheckFindings } from "../src/family/weekly-log-check.ts";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { parseWeeklyLogFiles } from "../src/relationship/weekly-log/parse/rules.ts";
import { parseWeeklyLogRelativePath } from "../src/relationship/weekly-log/rules.ts";
import { readFamilyTable } from "../src/shared/family-table.ts";
import { parseWeeklyLogFileKey } from "../src/shared/local-day/rules.ts";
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
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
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

function writeLogFile(wiki: string, name: string, content: string): void {
  const folder = join(wiki, "weekly-log");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name), content);
}

function personWiki(recordId = "person_ada_mercer"): string {
  return familyWikiFixture({
    table: relationshipPersonTable,
    notes: {
      "wiki/people/ada-mercer.md": relationshipPersonNote({ recordId }),
    },
  });
}

describe("weekly-log audit redaction, year-0000 ISO week, and single-walk chapters", () => {
  test("undeclared source locator does not echo contact values in finding detail or CLI output", async () => {
    const wiki = personWiki();
    writeLogFile(
      wiki,
      "2026.tsv",
      `${validHeader}\n${makeRow({ evidence: "pigeon-post:ada@example.com" })}\n`,
    );
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      relationship: defaultCombinedRelationshipSettings,
    });
    const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") {
      throw new Error("Expected envelope from family check.");
    }
    expect(outcome.exitCode).toBe(0);
    const findings = readFamilyCheckFindings(outcome.envelope.result.data);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "log-evidence-undeclared-source",
    ]);
    expect(findings[0]?.detail).not.toContain("ada@example.com");
    expect(JSON.stringify(outcome.envelope)).not.toContain("ada@example.com");
  });

  test("undeclared source name containing phone digits is redacted while ordinary undeclared source names stay readable", async () => {
    const wiki = personWiki();
    writeLogFile(
      wiki,
      "2026.tsv",
      [
        validHeader,
        makeRow({ id: "L1", evidence: "x-0412345678:msg-1" }),
        makeRow({ id: "L2", evidence: "pigeon-post:msg-1" }),
      ].join("\n") + "\n",
    );
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      relationship: defaultCombinedRelationshipSettings,
    });
    const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") {
      throw new Error("Expected envelope from family check.");
    }
    expect(outcome.exitCode).toBe(0);
    const findings = readFamilyCheckFindings(outcome.envelope.result.data);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "log-evidence-undeclared-source",
      "log-evidence-undeclared-source",
    ]);
    expect(findings[0]?.detail).not.toContain("0412345678");
    expect(findings[0]?.detail).toContain("[redacted-phone]");
    expect(JSON.stringify(outcome.envelope)).not.toContain("0412345678");
    expect(findings[1]?.detail).toContain('"pigeon-post"');
  });

  test("malformed cells containing contact values report parser findings without echoing them in family check or draft-audit", async () => {
    const cases = [
      {
        field: "evidence",
        overrides: { evidence: "ada@example.com" },
        expectedKind: "log-row-evidence",
      },
      {
        field: "id",
        overrides: { id: "ada@example.com" },
        expectedKind: "log-row-id",
      },
      {
        field: "kind",
        overrides: { kind: "ada@example.com" },
        expectedKind: "log-row-kind",
      },
      {
        field: "event",
        overrides: { event: "ada@example.com" },
        expectedKind: "log-row-event-date",
      },
      {
        field: "refs",
        overrides: { refs: "ada@example.com" },
        expectedKind: "log-row-refs",
      },
      {
        field: "seal",
        overrides: { seal: "ada@example.com" },
        expectedKind: "log-row-seal",
      },
    ] as const;

    const cli = fixtureWiki({
      environment: {},
      ingestion: false,
      relationship: defaultRelationshipSettings,
    });

    for (const entry of cases) {
      const wiki = personWiki();
      writeLogFile(
        wiki,
        "2026.tsv",
        `${validHeader}\n${makeRow(entry.overrides)}\n`,
      );
      const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
      expect(outcome.kind).toBe("envelope");
      if (outcome.kind !== "envelope") {
        throw new Error("Expected envelope from family check.");
      }
      const findings = readFamilyCheckFindings(outcome.envelope.result.data);
      expect(
        findings.some((finding) => finding.kind === entry.expectedKind),
        `expected ${entry.expectedKind} for ${entry.field}`,
      ).toBe(true);
      for (const finding of findings) {
        expect(finding.detail).not.toContain("ada@example.com");
      }
      expect(JSON.stringify(outcome.envelope)).not.toContain("ada@example.com");
    }

    const marchHeading = "2026-03 March · Spring beds cleared";
    const marchSummary =
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
    const base = await writeRecordedBlocks([
      {
        key: "2026-03 March",
        plain: approvedChapterPlainWith(marchHeading, marchSummary),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
          counted: "12 texts",
          writtenEpisodes: "2",
          otherEpisodes: "0",
          reflections: "0",
          approved: "2026-04-02 by Ada",
        }),
      },
    ]);
    writeLogFile(
      base.wiki,
      "2026.tsv",
      [
        validHeader,
        makeRow({
          id: "L1",
          date: "2026-04-08",
          week: "2026-W15",
          record: "person_ada",
          evidence: "chat:april-1",
        }),
        makeRow({
          id: "L2",
          date: "2026-04-09",
          week: "2026-W15",
          record: "person_ada",
          evidence: "ada@example.com",
        }),
      ].join("\n") + "\n",
    );
    const draftCli = createDraftAuditCli(base.stateHome);
    await pushBatchInProcess(draftCli, base.wiki, {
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
    const stems = await readPlanStems(draftCli, base.wiki);
    const draftPath = writeDraftFile(
      buildDraftSection([
        buildChapterBlock({
          heading: "2026-04 April · South fence planted",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: Planted beans along the south fence."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: log L1; approved ${draftAuditClosingDay} by Ada`,
        }),
        buildChapterBlock({
          heading: marchHeading,
          summaryLine: marchSummary,
          claims: [
            "- Observed: We met twice for coffee after the August mix-up.",
          ],
        }),
      ]),
      "contact-redacted.md",
    );
    const draftOutcome = await runChapterPlanDraftInProcess(
      draftCli,
      base.wiki,
      draftPath,
    );
    expect(draftOutcome.status).toBe("findings");
    expect(
      draftOutcome.findings.some(
        (finding) => finding.kind === "weekly-log-invalid",
      ),
    ).toBe(true);
    for (const finding of draftOutcome.findings) {
      expect(finding.detail).not.toContain("ada@example.com");
    }
  });

  test("dates 0000-01-01 and 0000-01-02 produce line-specific log-row-date findings without throwing", async () => {
    const path = parseWeeklyLogRelativePath("weekly-log/0000.tsv");
    const fileKey = parseWeeklyLogFileKey("0000");
    if (path === null || fileKey === null) {
      throw new Error("Bad test path.");
    }
    const text =
      [
        validHeader,
        makeRow({ id: "L1", date: "0000-01-01", week: "0000-W01" }),
        makeRow({ id: "L2", date: "0000-01-02", week: "0000-W01" }),
      ].join("\n") + "\n";

    const parsed = parseWeeklyLogFiles([{ path, fileKey, text }]);
    expect(parsed.rows).toEqual([]);
    expect(
      parsed.findings.map((finding) => ({
        line: finding.line,
        kind: finding.kind,
      })),
    ).toEqual([
      { line: 2, kind: "log-row-date" },
      { line: 3, kind: "log-row-date" },
    ]);

    const wiki = personWiki();
    writeLogFile(wiki, "0000.tsv", text);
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
    const findings = readFamilyCheckFindings(outcome.envelope.result.data);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "log-row-date",
      "log-row-date",
    ]);
    expect(findings[0]?.detail).toContain("weekly-log/0000.tsv:2:");
    expect(findings[1]?.detail).toContain("weekly-log/0000.tsv:3:");
  });

  test("weeklyLogCheckFindings walks the wiki at most once when checking chapters across 3+ filed records", async () => {
    const chapterBody = [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
      "",
      "- Observed: Cleared the north garden bed.",
    ].join("\n");
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada_mercer",
          relationship: chapterBody,
        }),
        "wiki/people/ben-okafor.md": relationshipPersonNote({
          recordId: "person_ben_okafor",
          relationship: chapterBody,
        }).replaceAll("Ada Mercer", "Ben Okafor"),
        "wiki/people/clara-chen.md": relationshipPersonNote({
          recordId: "person_clara_chen",
          relationship: chapterBody,
        }).replaceAll("Ada Mercer", "Clara Chen"),
        "wiki/people/david-silva.md": relationshipPersonNote({
          recordId: "person_david_silva",
          relationship: chapterBody,
        }).replaceAll("Ada Mercer", "David Silva"),
      },
    });
    writeLogFile(
      wiki,
      "2026.tsv",
      [
        validHeader,
        makeRow({
          id: "L1",
          record: "person_ada_mercer",
          evidence: "chapter 2026-07",
        }),
        makeRow({
          id: "L2",
          record: "person_ben_okafor",
          evidence: "chapter 2026-07",
        }),
        makeRow({
          id: "L3",
          record: "person_clara_chen",
          evidence: "chapter 2026-07",
        }),
        makeRow({
          id: "L4",
          record: "person_david_silva",
          evidence: "chapter 2026-06",
        }),
      ].join("\n") + "\n",
    );

    const loadedTable = readFamilyTable(wiki);
    if (!loadedTable.ok) {
      throw new Error("Expected valid family table in fixture.");
    }
    let walkCount = 0;
    const outcome = await weeklyLogCheckFindings(wiki, loadedTable.table, {
      relationship: {
        ...defaultRelationshipSettings,
        rules: () => [],
      },
      noteSurface: (mount) =>
        createObsidianNoteSurface(mount, {
          onWikiWalk: () => {
            walkCount += 1;
          },
        }),
    });

    expect(outcome.kind).toBe("ok");
    if (outcome.kind !== "ok") {
      throw new Error("Expected ok outcome from weeklyLogCheckFindings.");
    }
    expect(walkCount).toBe(1);
    expect(outcome.findings.map((finding) => finding.kind)).toEqual([
      "log-evidence-chapter-missing",
    ]);
    expect(outcome.findings[0]?.detail).toContain("chapter 2026-06");
    expect(outcome.findings[0]?.detail).toContain("person_david_silva");
  });
});
