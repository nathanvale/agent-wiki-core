import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import { readObject, readString } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";

const fixedClock = "2026-05-15T12:00:00Z";

function mountedCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(fixedClock),
    },
  });
}

function writeLogFile(wiki: string, rows: readonly string[]): void {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "2026.tsv"),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
}

function writeDraft(rows: readonly string[]): string {
  const path = join(testFolder("pattern-decision-draft-"), "draft.tsv");
  writeFileSync(path, `${rows.join("\n")}\n`, "utf8");
  return path;
}

function rowLine(input: {
  readonly id: string;
  readonly date: string;
  readonly week: string;
  readonly record?: string;
  readonly kind: string;
  readonly what?: string;
  readonly evidence?: string;
  readonly refs?: string;
  readonly level?: string;
}): string {
  return [
    input.id,
    input.date,
    input.week,
    input.record ?? "person_ada",
    input.kind,
    input.what ?? "Recurring pattern note.",
    "-",
    input.evidence ?? "chat:held-1",
    input.refs ?? "-",
    "-",
    input.level ?? "normal",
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

async function seedPatternDecisionWiki() {
  const seeded = await writeRecordedBlocks([
    recordedChapter({
      key: "2026-04 April",
      heading: "2026-04 April · Spring notes",
      summaryLine:
        "1 Apr to 30 Apr 2026 · 12 texts · no gaps · approved by Ada",
      window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
      approved: "2026-05-01 by Ada",
      appearance: "approved",
    }),
  ]);
  writeFileSync(
    join(seeded.wiki, "wiki/people/grace.md"),
    [
      "---",
      "family: person",
      "summary: Grace note.",
      "created: 2026-01-01",
      "tags:",
      "  - example-wiki",
      "record_id: person_grace",
      "---",
      "",
      "# Grace",
      "",
      "## Context",
      "",
      "Neighbour down the lane.",
      "",
      "## Evidence",
      "",
      "No evidence yet.",
      "",
    ].join("\n"),
    "utf8",
  );
  const cli = mountedCli(seeded.stateHome);
  await pushBatchInProcess(cli, seeded.wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2026-04-01T00:00:00Z",
      through: "2026-05-15T12:00:00Z",
    },
    records: ["person_ada"],
    items: [
      {
        id: "held-1",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:held-1",
        occurred: "2026-04-10T10:00:00Z",
        channel: "direct",
      },
      {
        id: "held-2",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:held-2",
        occurred: "2026-05-05T10:00:00Z",
        channel: "direct",
      },
    ],
  });
  return { ...seeded, cli };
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
  return outcome.envelope.result.data;
}

describe("pattern decision rows in weekly-log draft audit and apply", () => {
  test("accepts valid pattern-confirmed and pattern-dismissed rows across two spans without chapter refs", async () => {
    const { wiki, cli } = await seedPatternDecisionWiki();
    writeLogFile(wiki, [
      rowLine({
        id: "L1",
        date: "2026-04-10",
        week: "2026-W15",
        kind: "conflict",
        evidence: "chat:held-1",
      }),
      rowLine({
        id: "L2",
        date: "2026-05-05",
        week: "2026-W19",
        kind: "conflict",
        evidence: "chat:held-2",
      }),
    ]);
    const draftPath = writeDraft([
      rowLine({
        id: "L3",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "pattern-confirmed",
        evidence: "chat:held-1, chat:held-2",
        refs: "L1, L2",
      }),
      rowLine({
        id: "L4",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "pattern-dismissed",
        evidence: "chat:held-1, chat:held-2",
        refs: "L1, L2",
      }),
    ]);

    const data = await runDraftAudit(cli, wiki, draftPath);
    expect(readDraftFindings(data)).toEqual([]);

    const applyOutcome = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(applyOutcome.kind).toBe("envelope");
    if (applyOutcome.kind === "envelope") {
      expect(applyOutcome.exitCode, applyOutcome.envelope.message).toBe(0);
    }

    const checkOutcome = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(checkOutcome.kind).toBe("envelope");
    if (checkOutcome.kind === "envelope") {
      expect(
        readFamilyCheckFindings(checkOutcome.envelope.result.data),
      ).toEqual([]);
    }
  });

  test("emits pattern-kind-mixed for different same-record kinds and log-row-refs for another record", async () => {
    const { wiki, cli } = await seedPatternDecisionWiki();
    writeLogFile(wiki, [
      rowLine({
        id: "L1",
        date: "2026-04-10",
        week: "2026-W15",
        kind: "conflict",
        evidence: "chat:held-1",
      }),
      rowLine({
        id: "L2",
        date: "2026-05-05",
        week: "2026-W19",
        kind: "repair",
        evidence: "chat:held-2",
      }),
      rowLine({
        id: "L3",
        date: "2026-05-05",
        week: "2026-W19",
        record: "person_grace",
        kind: "conflict",
        evidence: "chat:held-2",
      }),
    ]);

    for (const kind of ["pattern-confirmed", "pattern-dismissed"] as const) {
      const mixedDraft = writeDraft([
        rowLine({
          id: "L4",
          date: "2026-05-15",
          week: "2026-W20",
          kind,
          evidence: "chat:held-1, chat:held-2",
          refs: "L1, L2",
        }),
      ]);
      const mixedFindings = readDraftFindings(
        await runDraftAudit(cli, wiki, mixedDraft),
      );
      expect(mixedFindings.map((f) => f.kind)).toEqual(["pattern-kind-mixed"]);
    }

    const otherRecordDraft = writeDraft([
      rowLine({
        id: "L4",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "pattern-confirmed",
        evidence: "chat:held-1, chat:held-2",
        refs: "L1, L3",
      }),
    ]);
    const otherFindings = readDraftFindings(
      await runDraftAudit(cli, wiki, otherRecordDraft),
    );
    expect(otherFindings.map((f) => f.kind)).toEqual(["log-row-refs"]);
  });

  test("emits pattern-refs-one-window when cited rows share one span", async () => {
    const { wiki, cli } = await seedPatternDecisionWiki();
    writeLogFile(wiki, [
      rowLine({
        id: "L1",
        date: "2026-04-10",
        week: "2026-W15",
        kind: "conflict",
        evidence: "chat:held-1",
      }),
      rowLine({
        id: "L2",
        date: "2026-04-20",
        week: "2026-W17",
        kind: "conflict",
        evidence: "chat:held-1",
      }),
    ]);

    for (const kind of ["pattern-confirmed", "pattern-dismissed"] as const) {
      const oneSpanDraft = writeDraft([
        rowLine({
          id: "L3",
          date: "2026-05-15",
          week: "2026-W20",
          kind,
          evidence: "chat:held-1",
          refs: "L1, L2",
        }),
      ]);
      const findings = readDraftFindings(
        await runDraftAudit(cli, wiki, oneSpanDraft),
      );
      expect(findings.map((f) => f.kind)).toEqual(["pattern-refs-one-window"]);
    }
  });

  test("emits row-withheld when pattern-confirmed or pattern-dismissed cites a withheld row and weekly-log apply refuses", async () => {
    const { wiki, cli } = await seedPatternDecisionWiki();
    writeLogFile(wiki, [
      rowLine({
        id: "L1",
        date: "2026-04-10",
        week: "2026-W15",
        kind: "conflict",
        evidence: "chat:held-1",
        level: "normal",
      }),
      rowLine({
        id: "L2",
        date: "2026-05-05",
        week: "2026-W19",
        kind: "conflict",
        evidence: "chat:held-2",
        level: "high",
      }),
    ]);

    for (const kind of ["pattern-confirmed", "pattern-dismissed"] as const) {
      const withheldDraft = writeDraft([
        rowLine({
          id: "L3",
          date: "2026-05-15",
          week: "2026-W20",
          kind,
          evidence: "chat:held-1, chat:held-2",
          refs: "L1, L2",
          level: "normal",
        }),
      ]);
      const findings = readDraftFindings(
        await runDraftAudit(cli, wiki, withheldDraft),
      );
      expect(findings.map((f) => f.kind)).toEqual(["row-withheld"]);

      const applyOutcome = await cli.inProcess([
        "weekly-log",
        "apply",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        withheldDraft,
      ]);
      expect(applyOutcome.kind).toBe("envelope");
      if (applyOutcome.kind === "envelope") {
        expect(applyOutcome.exitCode, applyOutcome.envelope.message).not.toBe(
          0,
        );
      }
    }
  });
});

describe("pattern decision rows in family check", () => {
  test("reports hand-kept invalid pattern decision rows for mixed kinds, one window, and withheld refs", async () => {
    const { wiki, cli } = await seedPatternDecisionWiki();
    writeLogFile(wiki, [
      rowLine({
        id: "L1",
        date: "2026-04-10",
        week: "2026-W15",
        kind: "conflict",
        evidence: "chat:held-1",
        level: "normal",
      }),
      rowLine({
        id: "L2",
        date: "2026-04-18",
        week: "2026-W16",
        kind: "conflict",
        evidence: "chat:held-1",
        level: "normal",
      }),
      rowLine({
        id: "L3",
        date: "2026-05-05",
        week: "2026-W19",
        kind: "repair",
        evidence: "chat:held-2",
        level: "normal",
      }),
      rowLine({
        id: "L4",
        date: "2026-05-06",
        week: "2026-W19",
        kind: "conflict",
        evidence: "chat:held-2",
        level: "high",
      }),
      rowLine({
        id: "L5",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "pattern-confirmed",
        evidence: "chat:held-1, chat:held-2",
        refs: "L1, L3",
        level: "normal",
      }),
      rowLine({
        id: "L6",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "pattern-dismissed",
        evidence: "chat:held-1",
        refs: "L1, L2",
        level: "normal",
      }),
      rowLine({
        id: "L7",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "pattern-confirmed",
        evidence: "chat:held-1, chat:held-2",
        refs: "L1, L4",
        level: "normal",
      }),
    ]);

    const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") return;
    const findings = readFamilyCheckFindings(outcome.envelope.result.data);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "pattern-kind-mixed",
      "pattern-refs-one-window",
      "row-withheld",
    ]);
    expect(findings.every((finding) => finding.check === "weekly-log")).toBe(
      true,
    );
  });
});
