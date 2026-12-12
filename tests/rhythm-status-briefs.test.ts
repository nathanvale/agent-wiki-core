import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { runBriefRefreshInProcess } from "./support/brief-refresh.ts";
import {
  seedGeneratedBlocksOnDisk,
  testRelationshipSettings,
} from "./support/generated-blocks-seed.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import {
  rhythmCli,
  rhythmPersonPath,
  rhythmStatusEnvelope,
  rhythmWiki,
} from "./support/rhythm-status.ts";
import { writeOpenRowsLogFile } from "./support/weekly-log-open-rows.ts";

const builtAt = "2026-05-15T06:00:00Z";
const readAt = "2026-05-15T12:00:00Z";
const birthdayOfBea = (recordId: string) =>
  Promise.resolve(
    recordId === "person_bea"
      ? [{ date: "2026-05-20", contactSource: "google-contacts" }]
      : [],
  );

function briefsOf(data: unknown): unknown {
  return typeof data === "object" && data !== null
    ? Reflect.get(data, "briefs")
    : undefined;
}

async function builtWiki(stateHome: string) {
  const wiki = rhythmWiki([
    { recordId: "person_ada", name: "Ada Mercer" },
    { recordId: "person_bea", name: "Bea Quill" },
    { recordId: "person_cy", name: "Cy Lark" },
  ]);
  const build = rhythmCli(stateHome, {
    clock: builtAt,
    birthdays: birthdayOfBea,
  });
  for (const record of ["person_ada", "person_bea", "person_cy"]) {
    const refreshed = await runBriefRefreshInProcess(build, wiki, [
      "--record",
      record,
    ]);
    expect(refreshed.exitCode, refreshed.envelope.message).toBe(0);
  }
  return wiki;
}

describe("rhythm status briefs.outOfDate", () => {
  test("exactly the record whose log gained a row after its blocks were built is out of date; a birthday-only change is not; rebuilding clears it", async () => {
    const stateHome = newStateHome();
    const wiki = await builtWiki(stateHome);
    expect(readFileSync(rhythmPersonPath(wiki, "Bea Quill"), "utf8")).toContain(
      "| Birthday |",
    );
    writeOpenRowsLogFile(wiki, "2026.tsv", [
      "L1\t2026-05-15\t2026-W20\tperson_ada\tnext-time\tAsk about the seed swap.\t-\tchat:c1\t-\t-\tnormal\t-",
    ]);
    const read = rhythmCli(stateHome, { clock: readAt });
    const before = await rhythmStatusEnvelope(read, wiki);
    expect(briefsOf(before.result.data)).toEqual({
      rebuiltToday: 3,
      outOfDate: [
        { record: "person_ada", outOfDate: true },
        { record: "person_bea", outOfDate: false },
        { record: "person_cy", outOfDate: false },
      ],
    });
    const rebuilt = await runBriefRefreshInProcess(read, wiki, [
      "--record",
      "person_ada",
    ]);
    expect(rebuilt.exitCode, rebuilt.envelope.message).toBe(0);
    const after = await rhythmStatusEnvelope(read, wiki);
    expect(briefsOf(after.result.data)).toEqual({
      rebuiltToday: 3,
      outOfDate: [
        { record: "person_ada", outOfDate: false },
        { record: "person_bea", outOfDate: false },
        { record: "person_cy", outOfDate: false },
      ],
    });
  });

  test("a legacy sealed brief is not out of date", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    await seedGeneratedBlocksOnDisk({
      wiki,
      stateHome,
      timeZone: "UTC",
      writtenAt: new Date("2026-12-01T00:15:00Z"),
      rows: [],
      storeArrival: 0,
      legacyRead: "2026-04-02",
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...testRelationshipSettings("UTC"),
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-12-05T00:00:00Z"),
      },
    });
    const envelope = await rhythmStatusEnvelope(cli, wiki);
    expect(briefsOf(envelope.result.data)).toEqual({
      rebuiltToday: 0,
      outOfDate: [{ record: "person_ada_example", outOfDate: false }],
    });
  });
});
