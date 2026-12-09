import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import { readObject, readString } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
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
  const path = join(testFolder("pattern-decision-evidence-"), "draft.tsv");
  writeFileSync(path, `${rows.join("\n")}\n`, "utf8");
  return path;
}

function rowLine(input: {
  readonly id: string;
  readonly date: string;
  readonly week: string;
  readonly kind: string;
  readonly evidence: string;
  readonly refs?: string;
}): string {
  return [
    input.id,
    input.date,
    input.week,
    "person_ada",
    input.kind,
    "Recurring pattern note.",
    "-",
    input.evidence,
    input.refs ?? "-",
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

async function seedEvidenceWiki() {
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
      {
        id: "held-3",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:held-3",
        occurred: "2026-05-06T10:00:00Z",
        channel: "direct",
      },
    ],
  });
  writeLogFile(seeded.wiki, [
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
  return { ...seeded, cli };
}

async function runDraft(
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

describe("P2-2: weekly-log plan --draft enforces sighting evidence on pattern decision rows", () => {
  test("rejects unrelated or omitted sighting evidence with log-row-evidence and accepts deduplicated sighting evidence", async () => {
    const { wiki, cli } = await seedEvidenceWiki();

    const unrelatedDraft = writeDraft([
      rowLine({
        id: "L3",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "pattern-confirmed",
        evidence: "chat:held-1, chat:held-3",
        refs: "L1, L2",
      }),
    ]);
    const unrelatedFindings = await runDraft(cli, wiki, unrelatedDraft);
    expect(unrelatedFindings.map((finding) => finding.kind)).toEqual([
      "log-row-evidence",
    ]);
    expect(unrelatedFindings[0]?.detail).toContain("Repair:");
    expect(unrelatedFindings[0]?.detail).toContain("chat:held-1, chat:held-2");

    const omittedDraft = writeDraft([
      rowLine({
        id: "L3",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "pattern-dismissed",
        evidence: "chat:held-1",
        refs: "L1, L2",
      }),
    ]);
    const omittedFindings = await runDraft(cli, wiki, omittedDraft);
    expect(omittedFindings.map((finding) => finding.kind)).toEqual([
      "log-row-evidence",
    ]);
    expect(omittedFindings[0]?.detail).toContain("chat:held-1, chat:held-2");

    const reorderedMatchingDraft = writeDraft([
      rowLine({
        id: "L3",
        date: "2026-05-15",
        week: "2026-W20",
        kind: "pattern-confirmed",
        evidence: "chat:held-2, chat:held-1",
        refs: "L1, L2",
      }),
    ]);
    expect(await runDraft(cli, wiki, reorderedMatchingDraft)).toEqual([]);
  });
});
