import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  appliedBriefWiki,
  calendarBriefCli,
  handEditBrief,
  handEditedPlainLine,
  pushCalendarItems,
  writeSecondPerson,
} from "./support/brief-refresh.ts";
import {
  deleteMarkedBlock,
  overwriteNoteFile,
} from "./support/chapter-apply.ts";
import { testTimeoutForCommands } from "./support/fixture-process.ts";
import { resultOf, storePathIn, storedIn } from "./support/ingestion-wiki.ts";
import { bytesOfFolders } from "./support/rhythm-status.ts";
import {
  dataOf,
  expectOwnerRequired,
  ownerRequiredText,
  runRelationshipRoute,
  unattendedVariable,
} from "./support/unattended-runs.ts";

const scheduledCalendar = { FIXTURE_WIKI_SCHEDULED_CALENDAR: "1" } as const;

function refreshArguments(
  wiki: string,
  ...options: readonly string[]
): readonly string[] {
  return ["brief", "refresh", "--wiki", wiki, ...options];
}

function weeklyLogText(wiki: string): string {
  const folder = join(wiki, "weekly-log");
  if (!existsSync(folder)) return "";
  return readdirSync(folder)
    .toSorted()
    .map((name) => `${name}\n${readFileSync(join(folder, name), "utf8")}`)
    .join("\n");
}

function ownerNoteRowCount(wiki: string): number {
  return weeklyLogText(wiki)
    .split("\n")
    .filter((line) => line.split("\t")[4] === "owner-note").length;
}

function reflectionTexts(stateHome: string): readonly (string | null)[] {
  return storedIn(stateHome)
    .items.filter((item) => item.source === "reflection")
    .map((item) => item.text);
}

const runColumns: ReadonlySet<string> = new Set(["operation_id", "arrived_at"]);

function storeRowsWithoutRunValues(
  stateHome: string,
): Readonly<Record<string, readonly unknown[]>> {
  const database = new Database(storePathIn(stateHome), { readonly: true });
  try {
    const tables = database
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
    return Object.fromEntries(
      tables.map((table) => [
        table,
        database
          .query<Record<string, unknown>, []>(`SELECT * FROM "${table}"`)
          .all()
          .map((row) =>
            Object.fromEntries(
              Object.entries(row).filter(([column]) => !runColumns.has(column)),
            ),
          ),
      ]),
    );
  } finally {
    database.close();
  }
}

async function twoRecordWiki() {
  const fixture = await appliedBriefWiki();
  const secondNote = writeSecondPerson(fixture.wiki, "person_bea");
  await pushCalendarItems(calendarBriefCli(fixture.stateHome), fixture.wiki, [
    { id: "cal-1", record: "person_bea", occurred: "2026-05-20T09:00:00Z" },
  ]);
  return { ...fixture, secondNote };
}

describe("brief refresh in unattended mode", () => {
  test(
    "--rescue is refused on DOMAIN_OWNER_REQUIRED by the option with --all and with --record, and by WIKI_UNATTENDED alone with --all: no reflection, no log row, no byte changed; attended --all --rescue rescues",
    async () => {
      const fixture = await appliedBriefWiki();
      handEditBrief(fixture.notePath);
      const folders = [fixture.stateHome, fixture.wiki];
      const before = bytesOfFolders(folders);
      const refused = ownerRequiredText("brief refresh --rescue", "option");

      expectOwnerRequired(
        runRelationshipRoute(fixture.stateHome, [
          ...refreshArguments(fixture.wiki, "--all", "--rescue"),
          "--unattended",
        ]),
        refused,
      );
      expectOwnerRequired(
        runRelationshipRoute(fixture.stateHome, [
          ...refreshArguments(
            fixture.wiki,
            "--record",
            "person_ada",
            "--rescue",
          ),
          "--unattended",
        ]),
        refused,
      );
      expectOwnerRequired(
        runRelationshipRoute(
          fixture.stateHome,
          refreshArguments(fixture.wiki, "--all", "--rescue"),
          unattendedVariable,
        ),
        ownerRequiredText("brief refresh --rescue", "variable"),
      );
      expectOwnerRequired(
        runRelationshipRoute(fixture.stateHome, [
          ...refreshArguments(join(fixture.wiki, "no-wiki-here"), "--all"),
          "--rescue",
          "--unattended",
        ]),
        refused,
      );
      expect(bytesOfFolders(folders)).toEqual(before);
      expect(reflectionTexts(fixture.stateHome)).toEqual([]);
      expect(ownerNoteRowCount(fixture.wiki)).toBe(0);

      const attended = runRelationshipRoute(
        fixture.stateHome,
        refreshArguments(fixture.wiki, "--all", "--rescue"),
      );
      expect(dataOf(attended)).toMatchObject({
        records: [{ status: "rescued", record: "person_ada" }],
      });
      expect(reflectionTexts(fixture.stateHome)).toEqual([handEditedPlainLine]);
      expect(ownerNoteRowCount(fixture.wiki)).toBe(1);
    },
    testTimeoutForCommands(6),
  );

  test(
    "brief refresh --all --unattended and brief refresh --all end in the same note and log bytes and the same store rows once operation IDs and receipt times are left out",
    async () => {
      const twins = [await twoRecordWiki(), await twoRecordWiki()];
      for (const twin of twins) {
        overwriteNoteFile(
          twin.notePath,
          deleteMarkedBlock(readFileSync(twin.notePath, "utf8"), "Coming up"),
        );
      }
      const [unattended, attended] = twins;
      if (unattended === undefined || attended === undefined) {
        throw new Error("Expected two twin wikis.");
      }
      const noteBefore = readFileSync(unattended.notePath, "utf8");
      const secondBefore = readFileSync(unattended.secondNote, "utf8");
      const unattendedData = dataOf(
        runRelationshipRoute(
          unattended.stateHome,
          [...refreshArguments(unattended.wiki, "--all"), "--unattended"],
          scheduledCalendar,
        ),
      );
      const attendedData = dataOf(
        runRelationshipRoute(
          attended.stateHome,
          refreshArguments(attended.wiki, "--all"),
          scheduledCalendar,
        ),
      );
      expect(unattendedData).toMatchObject({
        records: [
          { status: "written", record: "person_ada" },
          { status: "written", record: "person_bea" },
        ],
      });
      expect(unattendedData).toEqual(attendedData);
      expect(readFileSync(unattended.notePath, "utf8")).not.toBe(noteBefore);
      expect(readFileSync(unattended.secondNote, "utf8")).not.toBe(
        secondBefore,
      );
      expect(readFileSync(unattended.notePath, "utf8")).toBe(
        readFileSync(attended.notePath, "utf8"),
      );
      expect(readFileSync(unattended.secondNote, "utf8")).toBe(
        readFileSync(attended.secondNote, "utf8"),
      );
      expect(weeklyLogText(unattended.wiki)).toBe(weeklyLogText(attended.wiki));
      const storeRows = storeRowsWithoutRunValues(unattended.stateHome);
      expect(Object.keys(storeRows)).toContain("receipts");
      expect(storeRows).toEqual(storeRowsWithoutRunValues(attended.stateHome));
    },
    testTimeoutForCommands(6),
  );

  test(
    "on a hand-edited brief, brief refresh --all --unattended refuses that record with the --rescue repair, leaves its note as it is and rebuilds the other record",
    async () => {
      const fixture = await twoRecordWiki();
      handEditBrief(fixture.notePath);
      const editedNote = readFileSync(fixture.notePath);
      const secondBefore = readFileSync(fixture.secondNote, "utf8");
      const run = runRelationshipRoute(
        fixture.stateHome,
        [...refreshArguments(fixture.wiki, "--all"), "--unattended"],
        scheduledCalendar,
      );
      const data = dataOf(run);
      expect(resultOf(run)["causeCode"]).toBe("SUCCESS_COMPLETED");
      expect(data).toMatchObject({
        records: [
          {
            status: "refused",
            record: "person_ada",
            finding:
              "The story so far was edited by hand. Repair: run brief refresh --wiki <root> --record person_ada --rescue",
          },
          { status: "written", record: "person_bea" },
        ],
      });
      expect(readFileSync(fixture.notePath)).toEqual(editedNote);
      expect(readFileSync(fixture.secondNote, "utf8")).not.toBe(secondBefore);
      expect(reflectionTexts(fixture.stateHome)).toEqual([]);
      expect(ownerNoteRowCount(fixture.wiki)).toBe(0);
    },
    testTimeoutForCommands(4),
  );
});
