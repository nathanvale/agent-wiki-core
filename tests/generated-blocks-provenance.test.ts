import { describe, expect, test } from "bun:test";
import { normalizePlainBlock } from "../src/note-surface/rules.ts";
import { evidenceFindingsForChapter } from "../src/relationship/evidence/rules.ts";
import { resolveEvidenceEntry } from "../src/relationship/evidence-show/resolve/rules.ts";
import { parseEvidenceShowReference } from "../src/relationship/evidence-show/reference/rules.ts";
import { standingFactsFindings } from "../src/relationship/fact-tables/check/rules.ts";
import {
  parseStandingFactsBlock,
  parseStandingFactsBlockEntry,
} from "../src/relationship/fact-tables/rules.ts";
import { readModelFindingsForSection } from "../src/relationship/read-model/rules.ts";
import { parseEvidenceEntry } from "../src/relationship/section/claim-evidence/rules.ts";
import {
  formatReadThrough,
  parseReadField,
} from "../src/relationship/section/provenance/read-through/rules.ts";
import {
  parseBriefProvenance,
  parseChapterProvenance,
  parseComingUpProvenance,
} from "../src/relationship/section/provenance/rules.ts";
import { parseBlockLines } from "../src/relationship/section/rules.ts";
import {
  blockOrderFindings,
  blockShapeFindings,
} from "../src/relationship/shape/rules.ts";
import { kindRuleFindings } from "../src/relationship/weekly-log/kind-rules/rules.ts";
import { parseWeeklyLogFiles } from "../src/relationship/weekly-log/parse/rules.ts";
import { auditWeeklyLogDraft } from "../src/relationship/weekly-log/plan/draft-audit/rules.ts";
import {
  type LogRowId,
  type WeeklyLogRow,
  parseLogRowId,
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import { parseContactSourceName } from "../src/shared/generated-blocks/rules.ts";
import { sectionContentLines } from "../src/shared/rules.ts";
import {
  isoWeekOfLocalDay,
  parseLocalDay,
  parseWeeklyLogFileKey,
} from "../src/shared/local-day/rules.ts";

function mustDay(raw: string) {
  const day = parseLocalDay(raw);
  if (day === null) throw new Error(`Invalid day: ${raw}`);
  return day;
}

function mustRowId(raw: string): LogRowId {
  const id = parseLogRowId(raw);
  if (id === null) throw new Error(`Invalid row id: ${raw}`);
  return id;
}

function makeRowLine(input: {
  readonly id: string;
  readonly date: string;
  readonly kind: string;
  readonly what: string;
  readonly evidence?: string;
}): string {
  const day = mustDay(input.date);
  return [
    input.id,
    input.date,
    isoWeekOfLocalDay(day).week,
    "person_ada",
    input.kind,
    input.what,
    "-",
    input.evidence ?? "chat:msg-1",
    "-",
    "-",
    "normal",
    "-",
  ].join("\t");
}

function parseRows(lines: readonly string[]): readonly WeeklyLogRow[] {
  const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
  const fileKey = parseWeeklyLogFileKey("2026");
  if (path === null || fileKey === null) throw new Error("Invalid file meta.");
  const outcome = parseWeeklyLogFiles([
    { path, fileKey, text: `${[weeklyLogHeader, ...lines].join("\n")}\n` },
  ]);
  if (outcome.findings.length > 0) {
    throw new Error(outcome.findings.map((f) => f.detail).join("; "));
  }
  return outcome.rows;
}

describe("generated-blocks provenance, ReadCursor, and Coming up shape", () => {
  test("parseReadField parses cursors, legacy dates, and rejects malformed inputs", () => {
    const readThrough = parseReadField("log L12, store 34");
    expect(readThrough.kind).toBe("read-through");
    if (readThrough.kind === "read-through") {
      expect(formatReadThrough(readThrough.readThrough)).toBe(
        "log L12, store 34",
      );
    }
    const emptyReadThrough = parseReadField("log none, store 0");
    expect(emptyReadThrough.kind).toBe("read-through");
    if (emptyReadThrough.kind === "read-through") {
      expect(formatReadThrough(emptyReadThrough.readThrough)).toBe(
        "log none, store 0",
      );
    }
    const legacy = parseReadField("2026-04-02");
    expect(legacy).toEqual({
      kind: "legacy-date",
      date: mustDay("2026-04-02"),
    });
    expect(parseReadField("log L0, store 1").kind).toBe("malformed");
    expect(parseReadField("log L1, store -1").kind).toBe("malformed");
    expect(parseReadField("log L1, store 1.5").kind).toBe("malformed");
    expect(parseReadField("garbage").kind).toBe("malformed");

    expect(
      parseBriefProvenance("claim evidence none; read 2026-04-02").faults,
    ).toEqual([]);
    expect(
      parseComingUpProvenance("claim evidence none; read 2026-04-02").faults
        .length,
    ).toBeGreaterThan(0);
    expect(
      parseChapterProvenance(
        "window 2026-04-01 to 2026-04-30 UTC; counted none; written episodes 0; other episodes 0; reflections 0; coverage gaps none; read-through 0; evidence basis v1:sha256:" +
          "a".repeat(64) +
          "; claim evidence none; read log L1, store 1",
        true,
      ).faults.some((f) => f.kind === "shape-provenance-unknown-field"),
    ).toBe(true);
  });

  test("Coming up block parses padded Markdown tables and orders between brief and Standing facts", () => {
    const comingUp = parseBlockLines(
      sectionContentLines(
        normalizePlainBlock(
          [
            "### Coming up",
            "| Date       | What          |",
            "| ---------- | ------------- |",
            "| 2026-12-06 | Sunday coffee |",
            "| no date    | Open item     |",
          ].join("\n"),
        ),
      ),
      null,
      false,
    );
    expect(comingUp?.kind).toBe("coming-up");
    if (comingUp === null) return;
    expect(blockShapeFindings(comingUp)).toEqual([]);

    const badDate = parseBlockLines(
      sectionContentLines(
        normalizePlainBlock(
          "### Coming up\n| Date | What |\n| --- | --- |\n| next week | Bad date |",
        ),
      ),
      null,
      false,
    );
    expect(badDate?.kind).toBe("coming-up");
    if (badDate !== null) {
      expect(blockShapeFindings(badDate).map((f) => f.kind)).toEqual([
        "shape-coming-up-date",
      ]);
    }

    const standingFacts = parseBlockLines(
      sectionContentLines(
        normalizePlainBlock(
          "### Standing facts\n| Fact | Value | Since | As of |\n| --- | --- | --- | --- |",
        ),
      ),
      null,
      false,
    );
    if (standingFacts === null) return;
    expect(
      blockOrderFindings({
        carriesSection: true,
        blocks: [comingUp, standingFacts],
      }),
    ).toEqual([]);
    expect(
      blockOrderFindings({
        carriesSection: true,
        blocks: [standingFacts, comingUp],
      }).map((f) => f.kind),
    ).toContain("shape-block-order");
  });
});

describe("contact <source> evidence, Nothing booked yet exemption, and owner-note guards", () => {
  test("contact <source> is allowed only on Coming up Birthday rows and rejected everywhere else", () => {
    const contact = parseEvidenceEntry("contact google");
    expect(contact.kind).toBe("contact");

    const briefBlock = parseBlockLines(
      sectionContentLines(
        normalizePlainBlock(
          "### The story so far\n- **Next:** Sunday 6 December",
        ),
      ),
      {
        seal: "s",
        fields: "claim evidence 1: contact google",
        writtenAt: "2026-12-01T00:00:00Z",
        route: "brief refresh",
        version: 1,
      },
      true,
    );
    const comingUpBirthday = parseBlockLines(
      sectionContentLines(
        normalizePlainBlock(
          "### Coming up\n| Date | What |\n| --- | --- |\n| 2026-12-18 | Birthday |",
        ),
      ),
      {
        seal: "s",
        fields: "claim evidence 1: contact google; read log none, store 0",
        writtenAt: "2026-12-01T00:00:00Z",
        route: "brief refresh",
        version: 1,
      },
      true,
    );
    const comingUpNonBirthday = parseBlockLines(
      sectionContentLines(
        normalizePlainBlock(
          "### Coming up\n| Date | What |\n| --- | --- |\n| 2026-12-18 | Coffee |",
        ),
      ),
      {
        seal: "s",
        fields: "claim evidence 1: contact google; read log none, store 0",
        writtenAt: "2026-12-01T00:00:00Z",
        route: "brief refresh",
        version: 1,
      },
      true,
    );
    if (!briefBlock || !comingUpBirthday || !comingUpNonBirthday) return;

    expect(
      readModelFindingsForSection({
        parsed: { carriesSection: true, blocks: [comingUpBirthday] },
        recordId: "person_ada",
        logRowRecords: { kind: "available", records: new Map() },
      }),
    ).toEqual([]);
    expect(
      readModelFindingsForSection({
        parsed: { carriesSection: true, blocks: [comingUpNonBirthday] },
        recordId: "person_ada",
        logRowRecords: { kind: "available", records: new Map() },
      }).map((f) => f.kind),
    ).toEqual(["read-model-unknown-entry"]);
    expect(
      readModelFindingsForSection({
        parsed: { carriesSection: true, blocks: [briefBlock] },
        recordId: "person_ada",
        logRowRecords: { kind: "available", records: new Map() },
      }).map((f) => f.kind),
    ).toEqual(["read-model-unknown-entry"]);

    const parsedTable = parseStandingFactsBlock({
      bodyLines: sectionContentLines(
        normalizePlainBlock(
          "| Fact | Value | Since | As of |\n| --- | --- | --- | --- |\n| Coffee | Oat latte | 2026-01-01 | 2026-10-01 |",
        ),
      ),
    });
    const tableEntry = parseStandingFactsBlockEntry({
      raw: "row 1: group=people-and-animals; known-by=said; evidence=contact google",
    });
    expect(
      standingFactsFindings({
        parsed: parsedTable,
        headingLine: 1,
        recordId: "person_ada",
        source: {
          kind: "with-store",
          blockEntries: new Map([["Standing facts", tableEntry]]),
        },
        logRowRecords: { kind: "available", records: new Map() },
        hasQuoteRun: () => false,
      }).map((f) => f.kind),
    ).toContain("evidence-unknown-entry");

    const chapterBlock = parseBlockLines(
      sectionContentLines(
        normalizePlainBlock(
          "### 2026-10 October\n1 Oct to 31 Oct 2026 · 1 message · approved by Ada.\n\n- Observed: Met for coffee.",
        ),
      ),
      {
        seal: "s",
        fields:
          "window 2026-10-01 to 2026-10-31 UTC; counted 1 message; written episodes 1; other episodes 0; reflections 0; coverage gaps none; read-through 1; evidence basis v1:sha256:" +
          "a".repeat(64) +
          "; claim evidence 1: contact google; approved 2026-11-01 by Ada",
        writtenAt: "2026-11-01T00:00:00Z",
        route: "chapter apply",
        version: 1,
      },
      true,
    );
    if (chapterBlock?.kind === "chapter") {
      expect(
        evidenceFindingsForChapter({
          block: chapterBlock,
          recordId: "person_ada",
          logRowRecords: { kind: "available", records: new Map() },
        }).map((f) => f.kind),
      ).toContain("evidence-unknown-entry");
    }

    const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
    const fileKey = parseWeeklyLogFileKey("2026");
    if (path !== null && fileKey !== null) {
      const logParse = parseWeeklyLogFiles([
        {
          path,
          fileKey,
          text: `${weeklyLogHeader}\n${makeRowLine({
            id: "L1",
            date: "2026-11-01",
            kind: "commitment",
            what: "Bad contact evidence",
            evidence: "contact google",
          })}\n`,
        },
      ]);
      expect(logParse.findings.map((f) => f.kind)).toContain(
        "log-row-evidence",
      );
    }

    const ref = parseEvidenceShowReference("contact google");
    expect(ref.ok).toBe(true);
    if (ref.ok && ref.target.kind === "entry") {
      const resolved = resolveEvidenceEntry(ref.target.entry, {
        recordId: "person_ada",
        draftLevel: "normal",
        timeZone: "UTC",
        reflectionSource: "reflection",
        sourcesWithLocatorScheme: new Set(),
        itemsByLocator: new Map(),
        chaptersByKey: new Map(),
        visibleLogById: new Map(),
        withheldLogById: new Map(),
        linkAnswers: new Map(),
      });
      const expectedSource = parseContactSourceName("google");
      if (expectedSource === null) throw new Error("Invalid source");
      expect(resolved).toEqual({
        kind: "contact",
        raw: "contact google",
        source: expectedSource,
      });
    }
  });

  test("Nothing booked yet exemption is byte-for-byte exact in readModelFindingsForSection", () => {
    const exact = parseBlockLines(
      sectionContentLines(
        normalizePlainBlock(
          "### The story so far\n- **Next:** Nothing booked yet",
        ),
      ),
      {
        seal: "s",
        fields: "claim evidence none; read log none, store 0",
        writtenAt: "2026-12-01T00:00:00Z",
        route: "brief refresh",
        version: 1,
      },
      true,
    );
    const trailingPeriod = parseBlockLines(
      sectionContentLines(
        normalizePlainBlock(
          "### The story so far\n- **Next:** Nothing booked yet.",
        ),
      ),
      {
        seal: "s",
        fields: "claim evidence none; read log none, store 0",
        writtenAt: "2026-12-01T00:00:00Z",
        route: "brief refresh",
        version: 1,
      },
      true,
    );
    if (!exact || !trailingPeriod) return;
    expect(
      readModelFindingsForSection({
        parsed: { carriesSection: true, blocks: [exact] },
        recordId: "person_ada",
        logRowRecords: { kind: "available", records: new Map() },
      }),
    ).toEqual([]);
    expect(
      readModelFindingsForSection({
        parsed: { carriesSection: true, blocks: [trailingPeriod] },
        recordId: "person_ada",
        logRowRecords: { kind: "available", records: new Map() },
      }).map((f) => f.kind),
    ).toEqual(["read-model-evidence-missing"]);
  });

  test("owner-note is rejected in suggestion rows and weekly-log draft audit", async () => {
    const suggestionRows = parseRows([
      makeRowLine({
        id: "L1",
        date: "2026-11-01",
        kind: "suggestion",
        what: "owner-note: Should not be proposed",
      }),
    ]);
    const row = suggestionRows[0];
    if (row === undefined) return;
    expect(
      kindRuleFindings({
        row,
        rowsById: new Map([[mustRowId("L1"), row]]),
        archetypeTable: null,
        activeArchetypes: new Set(),
      }).map((f) => f.kind),
    ).toEqual(["suggestion-kind"]);

    const draftAudit = await auditWeeklyLogDraft({
      draftText: `${makeRowLine({
        id: "L1",
        date: "2026-11-01",
        kind: "owner-note",
        what: "Kept from a hand edit to The story so far.",
      })}\n`,
      today: mustDay("2026-11-02"),
      targetRecordId: "person_ada",
      existingFiles: [],
      existingRows: [],
      resolveRecord: () => "found",
      chapterKeysForRecord: () => null,
      declaredSources: new Set(["chat"]),
      heldSourceLocators: new Set(["chat:msg-1"]),
      labelWords: [],
      archetypeTable: null,
      recordArchetypes: new Set(),
      expectedLevel: "normal",
      detectorSpans: [],
    });
    expect(draftAudit.status).toBe("findings");
    if (draftAudit.status === "findings") {
      expect(
        draftAudit.findings.some(
          (f) =>
            f.kind === "log-row-kind" &&
            f.detail.includes("brief refresh --rescue"),
        ),
      ).toBe(true);
    }
  });
});
