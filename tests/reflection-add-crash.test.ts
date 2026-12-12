import { Database } from "bun:sqlite";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { createChapterApplyWiki } from "./support/chapter-apply.ts";
import {
  newStateHome,
  parseProcessEnvelope,
  runCrashFixtureProcess,
  runFixtureProcess,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readList, readRecord, readString } from "./support/json.ts";
import {
  distinctItemCountIn,
  writeTextFile,
} from "./support/reflection-add.ts";
import { testFolder } from "./support/test-folder.ts";

function writeChatBatch(folder: string): string {
  mkdirSync(folder, { recursive: true });
  const batchPath = join(folder, "chat-batch.json");
  writeFileSync(
    batchPath,
    JSON.stringify({
      version: 1,
      source: "chat",
      window: {
        from: "2026-05-01T00:00:00Z",
        through: "2026-05-02T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "chat-msg-1",
          kind: "interaction",
          record: "person_ada",
          locator: "chat:chat-msg-1",
          occurred: "2026-05-01T11:00:00Z",
          channel: "direct",
        },
      ],
    }),
    "utf8",
  );
  return batchPath;
}

function readReflectionTexts(storePath: string): readonly (string | null)[] {
  const database = new Database(storePath, { readonly: true });
  try {
    return database
      .query<{ text: string | null }, []>(
        "SELECT text FROM revisions WHERE source = 'reflection' ORDER BY arrival ASC",
      )
      .all()
      .map((row) => row.text);
  } finally {
    database.close();
  }
}

const specTRecoveryLine =
  "nothing is blocked, and the next capture closes this; to finish it, run the same capture again today, or on a later day read captured in the check-in for that week and capture the words again only if they are absent";

describe("reflection add crash-before-confirm and state report recovery", () => {
  test("crash after SQLite commit leaves state report working with chmod 000 store, does not block ingestion-batch push, and next capture closes it", () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const folder = testFolder("reflection-crash-");
    const firstFile = writeTextFile(
      folder,
      "first.txt",
      "First captured thought.",
    );
    const batchPath = writeChatBatch(folder);
    const sharedEnv = {
      FIXTURE_WIKI_RELATIONSHIP: "on",
      FIXTURE_WIKI_TIME_ZONE: "UTC",
      FIXTURE_WIKI_CLOCK: "2026-05-01T12:00:00Z",
    };

    const crashed = runCrashFixtureProcess(
      stateHome,
      [
        "reflection",
        "add",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--text-file",
        firstFile,
      ],
      "saved-not-confirmed",
      sharedEnv,
    );
    expect(crashed.killed).toBe(true);

    const storePath = storePathIn(stateHome);
    expect(existsSync(storePath)).toBe(true);

    chmodSync(storePath, 0o000);
    try {
      const reportJson = runFixtureProcess(
        stateHome,
        ["state", "report", "--json"],
        { extraEnv: sharedEnv },
      );
      expect(
        reportJson.exitCode,
        `${reportJson.stderr}${reportJson.stdout}`,
      ).toBe(0);
      const reportEnvelope = parseProcessEnvelope(reportJson);
      const reportData = readRecord(
        readRecord(reportEnvelope["result"], "result")["data"],
        "data",
      );
      const unfinished = readList(reportData["unfinished"], "unfinished");
      const storeConditions = readList(
        reportData["storeConditions"],
        "storeConditions",
      );
      expect(unfinished).toHaveLength(1);
      expect(storeConditions.length).toBeGreaterThanOrEqual(1);
      const entry = readRecord(unfinished[0], "unfinished[0]");
      expect(entry["store"]).toBeNull();
      const resource = readRecord(entry["resource"], "resource");
      expect(readString(resource["kind"], "kind")).toBe("reflection-capture");
      expect(readString(resource["path"], "path")).toBe(wiki);

      const reportPlain = runFixtureProcess(stateHome, ["state", "report"], {
        extraEnv: sharedEnv,
      });
      expect(reportPlain.exitCode, reportPlain.stderr).toBe(0);
      expect(reportPlain.stdout).toContain(specTRecoveryLine);
    } finally {
      chmodSync(storePath, 0o600);
    }
    expect(statSync(storePath).mode & 0o777).toBe(0o600);

    const pushRun = runFixtureProcess(
      stateHome,
      [
        "ingestion-batch",
        "push",
        "--wiki",
        wiki,
        "--batch",
        batchPath,
        "--json",
      ],
      { extraEnv: sharedEnv },
    );
    expect(pushRun.exitCode, `${pushRun.stderr}${pushRun.stdout}`).toBe(0);

    const replay = runFixtureProcess(
      stateHome,
      [
        "reflection",
        "add",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--text-file",
        firstFile,
        "--json",
      ],
      { extraEnv: sharedEnv },
    );
    expect(replay.exitCode, `${replay.stderr}${replay.stdout}`).toBe(0);

    const afterReport = runFixtureProcess(
      stateHome,
      ["state", "report", "--json"],
      { extraEnv: sharedEnv },
    );
    expect(
      afterReport.exitCode,
      `${afterReport.stderr}${afterReport.stdout}`,
    ).toBe(0);
    const afterData = readRecord(
      readRecord(parseProcessEnvelope(afterReport)["result"], "result")["data"],
      "data",
    );
    expect(readList(afterData["unfinished"], "unfinished")).toHaveLength(0);
    expect(readReflectionTexts(storePath)).toEqual(["First captured thought."]);
  });

  test("state report with an unfinished reflection-add entry and no sqlite store succeeds and creates zero sqlite files", () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const folder = testFolder("reflection-absent-");
    const textFile = writeTextFile(
      folder,
      "words.txt",
      "Before store creation.",
    );
    const sharedEnv = {
      FIXTURE_WIKI_RELATIONSHIP: "on",
      FIXTURE_WIKI_TIME_ZONE: "UTC",
      FIXTURE_WIKI_CLOCK: "2026-05-01T12:00:00Z",
    };

    const crashed = runCrashFixtureProcess(
      stateHome,
      [
        "reflection",
        "add",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--text-file",
        textFile,
      ],
      "case-open-nothing-saved",
      sharedEnv,
    );
    expect(crashed.killed).toBe(true);

    const itemStoreFolder = storeFolderIn(stateHome);
    const reportJson = runFixtureProcess(
      stateHome,
      ["state", "report", "--json"],
      { extraEnv: sharedEnv },
    );
    expect(
      reportJson.exitCode,
      `${reportJson.stderr}${reportJson.stdout}`,
    ).toBe(0);
    const data = readRecord(
      readRecord(parseProcessEnvelope(reportJson)["result"], "result")["data"],
      "data",
    );
    const unfinished = readList(data["unfinished"], "unfinished");
    expect(unfinished).toHaveLength(1);
    expect(readList(data["storeConditions"], "storeConditions")).toHaveLength(
      0,
    );
    const entry = readRecord(unfinished[0], "unfinished[0]");
    expect(entry["store"]).toBeNull();
    expect(
      readString(readRecord(entry["resource"], "resource")["path"], "path"),
    ).toBe(wiki);
    const sqliteFiles = existsSync(itemStoreFolder)
      ? readdirSync(itemStoreFolder).filter((name) => name.endsWith(".sqlite"))
      : [];
    expect(sqliteFiles).toHaveLength(0);
  });

  test("later-day capture with new words supersedes an earlier unfinished capture and keeps both items", () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const folder = testFolder("reflection-later-day-");
    const firstFile = writeTextFile(
      folder,
      "day1.txt",
      "First day captured thought.",
    );
    const secondFile = writeTextFile(
      folder,
      "day2.txt",
      "Second day new reflection.",
    );
    const dayOneEnv = {
      FIXTURE_WIKI_RELATIONSHIP: "on",
      FIXTURE_WIKI_TIME_ZONE: "UTC",
      FIXTURE_WIKI_CLOCK: "2026-05-01T12:00:00Z",
    };
    const dayTwoEnv = {
      FIXTURE_WIKI_RELATIONSHIP: "on",
      FIXTURE_WIKI_TIME_ZONE: "UTC",
      FIXTURE_WIKI_CLOCK: "2026-05-02T12:00:00Z",
    };

    const crashed = runCrashFixtureProcess(
      stateHome,
      [
        "reflection",
        "add",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--text-file",
        firstFile,
      ],
      "saved-not-confirmed",
      dayOneEnv,
    );
    expect(crashed.killed).toBe(true);

    const laterDayRun = runFixtureProcess(
      stateHome,
      [
        "reflection",
        "add",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--text-file",
        secondFile,
        "--json",
      ],
      { extraEnv: dayTwoEnv },
    );
    expect(
      laterDayRun.exitCode,
      `${laterDayRun.stderr}${laterDayRun.stdout}`,
    ).toBe(0);

    const afterReport = runFixtureProcess(
      stateHome,
      ["state", "report", "--json"],
      { extraEnv: dayTwoEnv },
    );
    expect(
      afterReport.exitCode,
      `${afterReport.stderr}${afterReport.stdout}`,
    ).toBe(0);
    const afterData = readRecord(
      readRecord(parseProcessEnvelope(afterReport)["result"], "result")["data"],
      "data",
    );
    expect(readList(afterData["unfinished"], "unfinished")).toHaveLength(0);

    const storePath = storePathIn(stateHome);
    expect(distinctItemCountIn(storePath)).toBe(2);
    expect(readReflectionTexts(storePath)).toEqual([
      "First day captured thought.",
      "Second day new reflection.",
    ]);
  });
});
