import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  detectorSpansFor,
  latestPatternDecisionByKind,
  patternDecisionKindOf,
} from "../src/relationship/pattern/decisions/rules.ts";
import { parseWeeklyLogFiles } from "../src/relationship/weekly-log/parse/rules.ts";
import {
  type LogRowId,
  type WeeklyLogRow,
  parseLogRowId,
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../src/relationship/weekly-log/rules.ts";
import { parseWeeklyLogFileKey } from "../src/shared/local-day/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import { readObject, readString } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";

function mustRowId(raw: string): LogRowId {
  const id = parseLogRowId(raw);
  if (id === null) throw new Error(`Invalid row ID: ${raw}`);
  return id;
}

function parseUnitRows(lines: readonly string[]): readonly WeeklyLogRow[] {
  const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
  const fileKey = parseWeeklyLogFileKey("2026");
  if (path === null || fileKey === null) {
    throw new Error("Invalid weekly log file metadata.");
  }
  const outcome = parseWeeklyLogFiles([
    { path, fileKey, text: `${[weeklyLogHeader, ...lines].join("\n")}\n` },
  ]);
  if (outcome.findings.length > 0) {
    throw new Error(outcome.findings.map((f) => f.detail).join("; "));
  }
  return outcome.rows;
}

function mountedMonthlyCli(input: {
  readonly stateHome: string;
  readonly clockIso: string;
  readonly onClockRead?: () => void;
}) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: input.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => {
        input.onClockRead?.();
        return new Date(input.clockIso);
      },
    },
  });
}

function writeLogYearFile(
  wiki: string,
  year: string,
  rows: readonly string[],
): void {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${year}.tsv`),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
}

function writeDraft(rows: readonly string[]): string {
  const path = join(testFolder("pattern-decision-spans-"), "draft.tsv");
  writeFileSync(path, `${rows.join("\n")}\n`, "utf8");
  return path;
}

function rowLine(
  id: string,
  date: string,
  week: string,
  kind: string,
  evidence: string,
  refs = "-",
): string {
  return [
    id,
    date,
    week,
    "person_ada",
    kind,
    "Recurring pattern note.",
    "-",
    evidence,
    refs,
    "-",
    "normal",
    "-",
  ].join("\t");
}

function readDraftFindings(data: unknown): readonly {
  readonly check: string;
  readonly kind: string;
  readonly detail: string;
}[] {
  const root = readObject(data, "planData", (fields) => fields);
  const draft = readObject(root["draft"], "draft", (fields) => fields);
  const raw = draft["findings"];
  if (!Array.isArray(raw)) throw new Error("Expected draft.findings array.");
  return raw.map((item, index) =>
    readObject(item, `findings[${String(index)}]`, (fields) => ({
      check: readString(fields["check"], "check"),
      kind: readString(fields["kind"], "kind"),
      detail: readString(fields["detail"], "detail"),
    })),
  );
}

async function pushInteractions(input: {
  readonly cli: ReturnType<typeof fixtureWiki>;
  readonly wiki: string;
  readonly from: string;
  readonly through: string;
  readonly items: readonly { readonly id: string; readonly occurred: string }[];
}) {
  await pushBatchInProcess(input.cli, input.wiki, {
    version: 1,
    source: "chat",
    window: { from: input.from, through: input.through },
    records: ["person_ada"],
    items: input.items.map((item) => ({
      id: item.id,
      kind: "interaction",
      record: "person_ada",
      locator: `chat:${item.id}`,
      occurred: item.occurred,
      channel: "direct",
    })),
  });
}

async function runDraftAudit(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftPath: string,
) {
  const outcome = await cli.inProcess([
    "weekly-log",
    "plan",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--draft",
    draftPath,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from weekly-log plan --draft.");
  }
  return readDraftFindings(outcome.envelope.result.data);
}

describe("pattern decision span rejection and shared clock parity", () => {
  test("patternDecisionKindOf rejects cited gap or post-window rows alongside two valid chapters while deduplicating same-span sightings", () => {
    const spans = detectorSpansFor({
      approvedChapters: [
        {
          chapterKey: "2026-01",
          window: { firstLocalDate: "2026-01-01", lastLocalDate: "2026-01-31" },
          readThrough: null,
        },
        {
          chapterKey: "2026-03",
          window: { firstLocalDate: "2026-03-01", lastLocalDate: "2026-03-31" },
          readThrough: null,
        },
      ],
      openWindow: { firstLocalDate: "2026-04-01", lastLocalDate: "2026-04-20" },
    });
    const rows = parseUnitRows([
      rowLine("L1", "2026-01-10", "2026-W02", "conflict", "chat:jan-1"),
      rowLine("L2", "2026-01-20", "2026-W04", "conflict", "chat:jan-2"),
      rowLine("L3", "2026-02-15", "2026-W07", "conflict", "chat:feb-gap"),
      rowLine("L4", "2026-03-10", "2026-W11", "conflict", "chat:mar-1"),
      rowLine("L5", "2026-04-25", "2026-W17", "conflict", "chat:post"),
      rowLine(
        "L6",
        "2026-04-10",
        "2026-W15",
        "pattern-confirmed",
        "chat:jan-1, chat:feb-gap, chat:mar-1",
        "L1, L3, L4",
      ),
    ]);
    const rowsById = new Map(rows.map((row) => [row.id, row]));

    expect(
      patternDecisionKindOf({
        recordId: "person_ada",
        refs: [mustRowId("L1"), mustRowId("L3"), mustRowId("L4")],
        rowsById,
        spans,
        withheldIds: new Set(),
        withdrawnIds: new Set(),
      }),
    ).toEqual({ kind: "invalid", reason: "outside-span" });

    expect(
      patternDecisionKindOf({
        recordId: "person_ada",
        refs: [mustRowId("L1"), mustRowId("L4"), mustRowId("L5")],
        rowsById,
        spans,
        withheldIds: new Set(),
        withdrawnIds: new Set(),
      }),
    ).toEqual({ kind: "invalid", reason: "outside-span" });

    const deduped = patternDecisionKindOf({
      recordId: "person_ada",
      refs: [mustRowId("L1"), mustRowId("L2"), mustRowId("L4")],
      rowsById,
      spans,
      withheldIds: new Set(),
      withdrawnIds: new Set(),
    });
    expect(deduped.kind).toBe("decided");
    if (deduped.kind === "decided") {
      expect(deduped.spanIds.length).toBe(2);
    }

    const latest = latestPatternDecisionByKind({
      recordId: "person_ada",
      rows,
      spans,
    });
    expect(latest.get("conflict")).toBeUndefined();
  });

  test("rejects pattern-confirmed citing a coverage-gap row alongside two valid chapters in draft audit and family check", async () => {
    const seeded = await writeRecordedBlocks([
      recordedChapter({
        key: "2026-03 March",
        heading: "2026-03 March · Early spring notes",
        summaryLine:
          "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        approved: "2026-04-01 by Ada",
        appearance: "approved",
      }),
      recordedChapter({
        key: "2026-01 January",
        heading: "2026-01 January · Winter notes",
        summaryLine:
          "1 Jan to 31 Jan 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-01-01 to 2026-01-31 Europe/Lisbon",
        approved: "2026-02-01 by Ada",
        appearance: "approved",
      }),
    ]);
    const cli = mountedMonthlyCli({
      stateHome: seeded.stateHome,
      clockIso: "2026-04-15T12:00:00Z",
    });
    await pushInteractions({
      cli,
      wiki: seeded.wiki,
      from: "2026-01-01T00:00:00Z",
      through: "2026-04-15T12:00:00Z",
      items: [
        { id: "jan-1", occurred: "2026-01-10T10:00:00Z" },
        { id: "feb-gap", occurred: "2026-02-15T10:00:00Z" },
        { id: "mar-1", occurred: "2026-03-10T10:00:00Z" },
      ],
    });
    const sightings = [
      rowLine("L1", "2026-01-10", "2026-W02", "conflict", "chat:jan-1"),
      rowLine("L2", "2026-02-15", "2026-W07", "conflict", "chat:feb-gap"),
      rowLine("L3", "2026-03-10", "2026-W11", "conflict", "chat:mar-1"),
    ];
    writeLogYearFile(seeded.wiki, "2026", sightings);

    const decisionRow = rowLine(
      "L4",
      "2026-04-15",
      "2026-W16",
      "pattern-confirmed",
      "chat:jan-1, chat:feb-gap, chat:mar-1",
      "L1, L2, L3",
    );
    const draftFindings = await runDraftAudit(
      cli,
      seeded.wiki,
      writeDraft([decisionRow]),
    );
    expect(draftFindings.map((finding) => finding.kind)).toEqual([
      "pattern-refs-one-window",
    ]);
    expect(draftFindings[0]?.detail).toContain("outside any detector span");

    writeLogYearFile(seeded.wiki, "2026", [...sightings, decisionRow]);
    const checkOutcome = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      seeded.wiki,
    ]);
    expect(checkOutcome.kind).toBe("envelope");
    if (checkOutcome.kind !== "envelope") return;
    const checkFindings = readFamilyCheckFindings(
      checkOutcome.envelope.result.data,
    );
    expect(checkFindings.map((finding) => finding.kind)).toEqual([
      "pattern-refs-one-window",
    ]);
    expect(checkFindings[0]?.detail).toContain("outside any detector span");
  });

  test("monthly catch-up with no approved chapters at 2026-05-15 passes both draft audit and family check and reads clock once", async () => {
    const seeded = await writeRecordedBlocks([]);
    let clockReads = 0;
    const cli = mountedMonthlyCli({
      stateHome: seeded.stateHome,
      clockIso: "2026-05-15T12:00:00Z",
      onClockRead: () => {
        clockReads += 1;
      },
    });
    await pushInteractions({
      cli,
      wiki: seeded.wiki,
      from: "2025-10-01T00:00:00Z",
      through: "2026-05-15T12:00:00Z",
      items: [
        { id: "oct-1", occurred: "2025-10-10T10:00:00Z" },
        { id: "nov-1", occurred: "2025-11-10T10:00:00Z" },
      ],
    });
    writeLogYearFile(seeded.wiki, "2025", [
      rowLine("L1", "2025-10-10", "2025-W41", "conflict", "chat:oct-1"),
      rowLine("L2", "2025-11-10", "2025-W46", "conflict", "chat:nov-1"),
    ]);

    const decisionDraft = writeDraft([
      rowLine(
        "L3",
        "2025-11-20",
        "2025-W47",
        "pattern-confirmed",
        "chat:oct-1, chat:nov-1",
        "L1, L2",
      ),
      rowLine(
        "L4",
        "2025-11-21",
        "2025-W47",
        "pattern-dismissed",
        "chat:oct-1, chat:nov-1",
        "L1, L2",
      ),
    ]);
    expect(await runDraftAudit(cli, seeded.wiki, decisionDraft)).toEqual([]);

    const applyOutcome = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      seeded.wiki,
      "--record",
      "person_ada",
      "--draft",
      decisionDraft,
    ]);
    expect(applyOutcome.kind).toBe("envelope");
    if (applyOutcome.kind === "envelope") {
      expect(applyOutcome.exitCode, applyOutcome.envelope.message).toBe(0);
    }

    clockReads = 0;
    const checkOutcome = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      seeded.wiki,
    ]);
    expect(checkOutcome.kind).toBe("envelope");
    if (checkOutcome.kind !== "envelope") return;
    expect(readFamilyCheckFindings(checkOutcome.envelope.result.data)).toEqual(
      [],
    );
    expect(clockReads).toBe(1);
  });

  test("approved chapter older than 183 days rejects a skipped-gap sighting in both draft audit and family check", async () => {
    const seeded = await writeRecordedBlocks([
      recordedChapter({
        key: "2025-06 June",
        heading: "2025-06 June · Summer notes",
        summaryLine:
          "1 Jun to 30 Jun 2025 · 12 texts · no gaps · approved by Ada",
        window: "2025-06-01 to 2025-06-30 Europe/Lisbon",
        approved: "2025-07-01 by Ada",
        appearance: "approved",
      }),
    ]);
    const cli = mountedMonthlyCli({
      stateHome: seeded.stateHome,
      clockIso: "2026-05-15T12:00:00Z",
    });
    await pushInteractions({
      cli,
      wiki: seeded.wiki,
      from: "2025-06-01T00:00:00Z",
      through: "2026-05-15T12:00:00Z",
      items: [
        { id: "jun-1", occurred: "2025-06-15T10:00:00Z" },
        { id: "jul-gap", occurred: "2025-07-15T10:00:00Z" },
      ],
    });
    const sightings = [
      rowLine("L1", "2025-06-15", "2025-W24", "conflict", "chat:jun-1"),
      rowLine("L2", "2025-07-15", "2025-W29", "conflict", "chat:jul-gap"),
    ];
    writeLogYearFile(seeded.wiki, "2025", sightings);

    const gapDecisionRow = rowLine(
      "L3",
      "2025-07-20",
      "2025-W29",
      "pattern-confirmed",
      "chat:jun-1, chat:jul-gap",
      "L1, L2",
    );
    const draftFindings = await runDraftAudit(
      cli,
      seeded.wiki,
      writeDraft([gapDecisionRow]),
    );
    expect(draftFindings.map((finding) => finding.kind)).toEqual([
      "pattern-refs-one-window",
    ]);

    writeLogYearFile(seeded.wiki, "2025", [...sightings, gapDecisionRow]);
    const checkOutcome = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      seeded.wiki,
    ]);
    expect(checkOutcome.kind).toBe("envelope");
    if (checkOutcome.kind !== "envelope") return;
    const checkFindings = readFamilyCheckFindings(
      checkOutcome.envelope.result.data,
    );
    expect(checkFindings.map((finding) => finding.kind)).toEqual([
      "pattern-refs-one-window",
    ]);
  });
});
