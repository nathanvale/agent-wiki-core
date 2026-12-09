import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./chapter-plan.ts";
import { writeArchetypeTable } from "./highest-level.ts";
import { writeRecordedBlocks } from "./relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";
import { testFolder } from "./test-folder.ts";
import { cleanDraftRow } from "./weekly-log-apply.ts";

export const withheldClock = "2026-05-15T12:00:00Z";
export const highRowSentinel = "SENTINEL_HIGH_WITHHELD_8471";
export const highRowFactName = "SolsticeHarbour";
export const highRowWhat = `Planned ${highRowFactName} visit ${highRowSentinel}.`;

export function setAdaArchetype(wiki: string, archetype: string): void {
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const current = readFileSync(notePath, "utf8");
  const updated = /archetypes:\n(?:\s+- .+\n)+/.test(current)
    ? current.replace(
        /archetypes:\n(?:\s+- .+\n)+/,
        `archetypes:\n  - ${archetype}\n`,
      )
    : current.replace(
        'record_id: "person_ada"\n',
        `record_id: "person_ada"\narchetypes:\n  - ${archetype}\n`,
      );
  writeFileSync(notePath, updated, "utf8");
}

export function createWithheldCli(stateHome: string, clock = withheldClock) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(clock),
    },
  });
}

export async function seedWikiWithNormalAndHighRows(options?: {
  readonly clock?: string;
  readonly windowStart?: string;
  readonly rowDate?: string;
  readonly rowWeek?: string;
  readonly chapterDue?: boolean;
}) {
  const clock = options?.clock ?? withheldClock;
  const chapterDue = options?.chapterDue ?? false;
  const rowDate = options?.rowDate ?? (chapterDue ? "2026-04-12" : "2026-05-05");
  const rowWeek = options?.rowWeek ?? (chapterDue ? "2026-W15" : "2026-W19");
  const priorChapter = chapterDue
    ? recordedChapter({
        key: "2026-03 March",
        heading: "2026-03 March · Late winter",
        summaryLine:
          "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada",
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        approved: "2026-04-01 by Ada",
        appearance: "approved",
      })
    : recordedChapter({
        key: "2026-04 April",
        heading: "2026-04 April · Spring notes",
        summaryLine:
          "1 Apr to 30 Apr 2026 · 1 text · no gaps · approved by Ada",
        window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
        approved: "2026-05-01 by Ada",
        appearance: "approved",
      });
  const seeded = await writeRecordedBlocks([priorChapter]);
  writeArchetypeTable(seeded.wiki);
  setAdaArchetype(seeded.wiki, "normal-layer");

  const cli = createWithheldCli(seeded.stateHome, clock);
  const batchFrom = chapterDue
    ? "2026-04-01T00:00:00Z"
    : "2026-05-01T00:00:00Z";
  const batchThrough = chapterDue
    ? "2026-05-01T00:00:00Z"
    : "2026-05-15T12:00:00Z";
  const itemDay = chapterDue ? "2026-04-10" : "2026-05-04";
  await pushBatchInProcess(cli, seeded.wiki, {
    version: 1,
    source: "chat",
    window: { from: batchFrom, through: batchThrough },
    records: ["person_ada"],
    items: [
      {
        id: "normal-1",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:normal-1",
        occurred: `${itemDay}T09:00:00Z`,
        channel: "direct",
      },
      {
        id: "high-secret-1",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:high-secret-1",
        occurred: `${itemDay}T11:00:00Z`,
        channel: "direct",
      },
      {
        id: "uncited-open-1",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:uncited-open-1",
        occurred: `${itemDay}T14:00:00Z`,
        channel: "direct",
      },
    ],
  });

  const draftDir = testFolder("withheld-seed-");
  const draftL1 = join(draftDir, "l1.tsv");
  writeFileSync(
    draftL1,
    `${cleanDraftRow({
      id: "L1",
      date: rowDate,
      week: rowWeek,
      kind: "booking",
      what: "Booked ordinary lunch.",
      event: "2026-06-01",
      evidence: "chat:normal-1",
      level: "normal",
    })}\n`,
    "utf8",
  );
  const applyL1 = await cli.inProcess([
    "weekly-log",
    "apply",
    "--wiki",
    seeded.wiki,
    "--record",
    "person_ada",
    "--draft",
    draftL1,
  ]);
  if (applyL1.kind !== "envelope" || applyL1.exitCode !== 0) {
    throw new Error("Failed to apply L1 seed row.");
  }

  setAdaArchetype(seeded.wiki, "high-layer");
  const draftL2 = join(draftDir, "l2.tsv");
  writeFileSync(
    draftL2,
    `${cleanDraftRow({
      id: "L2",
      date: rowDate,
      week: rowWeek,
      kind: "plan",
      what: highRowWhat,
      event: "2026-06-15",
      evidence: "chat:high-secret-1",
      level: "high",
    })}\n`,
    "utf8",
  );
  const applyL2 = await cli.inProcess([
    "weekly-log",
    "apply",
    "--wiki",
    seeded.wiki,
    "--record",
    "person_ada",
    "--draft",
    draftL2,
  ]);
  if (applyL2.kind !== "envelope" || applyL2.exitCode !== 0) {
    throw new Error("Failed to apply L2 seed row.");
  }

  return {
    wiki: seeded.wiki,
    stateHome: seeded.stateHome,
    cli,
    rowDate,
    rowWeek,
    clock,
  };
}
