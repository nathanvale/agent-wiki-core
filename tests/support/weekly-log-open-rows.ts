import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseWeeklyLogFiles } from "../../src/relationship/weekly-log/parse/rules.ts";
import {
  type WeeklyLogRow,
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../../src/relationship/weekly-log/rules.ts";
import { parseWeeklyLogFileKey } from "../../src/shared/local-day/rules.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { exampleDeclarationsOracle } from "./ingestion.ts";
import { readObject } from "./json.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";

export const openRowsClock = "2026-05-15T12:00:00Z";
export const scheduledSources = new Set(["calendar"]);
const ingestionSourcesWithCalendar = {
  ...exampleDeclarationsOracle.sources,
  calendar: { channels: ["meeting"], scheduled: true as const },
};

export function mountedOpenRowsCli(stateHome: string, clock = openRowsClock) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    ingestionSources: ingestionSourcesWithCalendar,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(clock),
    },
  });
}

export function writeOpenRowsLogFile(
  wiki: string,
  yearFile: string,
  rows: readonly string[],
): void {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, yearFile),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
}

export function parseTestRows(
  lines: readonly string[],
): readonly WeeklyLogRow[] {
  const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
  const fileKey = parseWeeklyLogFileKey("2026");
  if (path === null || fileKey === null) {
    throw new Error("Invalid test weekly log path.");
  }
  const parsed = parseWeeklyLogFiles([
    { path, fileKey, text: `${[weeklyLogHeader, ...lines].join("\n")}\n` },
  ]);
  if (parsed.findings.length > 0) {
    throw new Error(
      `Invalid test log rows: ${parsed.findings.map((f) => f.detail).join("; ")}`,
    );
  }
  return parsed.rows;
}

export function calendarItem(id: string, occurred: string) {
  return {
    id,
    kind: "interaction",
    record: "person_ada",
    locator: `calendar:${id}`,
    occurred,
    channel: "meeting",
  };
}

export function calendarBatch(
  items: readonly ReturnType<typeof calendarItem>[],
  retractions?: readonly { readonly id: string; readonly record: string }[],
) {
  return {
    version: 1,
    source: "calendar",
    window: { from: "2026-05-01T00:00:00Z", through: "2026-07-01T00:00:00Z" },
    records: ["person_ada"],
    items,
    ...(retractions === undefined ? {} : { retractions }),
  };
}

export async function planRecordEnvelope(
  cli: ReturnType<typeof mountedOpenRowsCli>,
  wiki: string,
  record = "person_ada",
): Promise<{
  readonly data: Record<string, unknown>;
  readonly raw: string;
}> {
  const outcome = await cli.inProcess([
    "weekly-log",
    "plan",
    "--wiki",
    wiki,
    "--record",
    record,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope outcome.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  return {
    data: readObject(outcome.envelope.result.data, "plan data", (r) => r),
    raw: JSON.stringify(outcome.envelope),
  };
}

export async function planRecord(
  cli: ReturnType<typeof mountedOpenRowsCli>,
  wiki: string,
  record = "person_ada",
): Promise<Record<string, unknown>> {
  return (await planRecordEnvelope(cli, wiki, record)).data;
}
