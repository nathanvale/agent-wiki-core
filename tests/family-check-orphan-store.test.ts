import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { ObservedFinding } from "./support/family-wiki.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  personNote,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  secondStoreId,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

const formatOneFixturePath = join(
  root,
  "tests/fixtures/ingestion/format-1-store",
  `${firstStoreId}.sqlite`,
);

const formatTwoFixturePath = join(
  root,
  "tests/fixtures/ingestion/format-2-store",
  `${firstStoreId}.sqlite`,
);

const brokenNote = [
  "---",
  "family: person",
  'title: "Broken Note"',
  'summary: "Missing overview content."',
  'created: "2026-11-01"',
  "tags: [example-wiki]",
  'record_id: "person_broken_example"',
  "---",
  "",
  "# Broken Note",
  "",
  "## Overview",
  "",
].join("\n");

function copyFixtureStore(fixturePath: string, stateHome: string): string {
  const folder = storeFolderIn(stateHome);
  mkdirSync(folder, { recursive: true });
  const target = storePathIn(stateHome, firstStoreId);
  copyFileSync(fixturePath, target);
  return target;
}

function readPragmaUserVersion(storePath: string): number {
  const database = new Database(storePath, { readonly: true });
  try {
    const row = database
      .query<{ user_version: number }, []>("PRAGMA user_version")
      .get();
    return row?.user_version ?? -1;
  } finally {
    database.close();
  }
}

function readInProcessFindings(
  outcome: Awaited<ReturnType<typeof runFixtureInProcess>>,
): readonly ObservedFinding[] {
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") return [];
  expect(outcome.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
  const data = outcome.envelope.result.data;
  expect(typeof data === "object" && data !== null).toBe(true);
  if (typeof data !== "object" || data === null) return [];
  const findings: unknown = Reflect.get(data, "findings");
  expect(Array.isArray(findings)).toBe(true);
  if (!Array.isArray(findings)) return [];
  return findings.map((entry, index) =>
    readObject(entry, `findings[${String(index)}]`, (record, path) => ({
      path: readString(record["path"], `${path}.path`),
      check: readString(record["check"], `${path}.check`),
      kind: readString(record["kind"], `${path}.kind`),
      detail: readString(record["detail"], `${path}.detail`),
    })),
  );
}

function expectInProcessRefusal(
  outcome: Awaited<ReturnType<typeof runFixtureInProcess>>,
  expectedPattern: RegExp,
): string {
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") return "";
  expect(outcome.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
  expect(outcome.envelope.result.data).toBeNull();
  const message = outcome.envelope.message;
  expect(message).toContain("Repair:");
  expect(message).toMatch(expectedPattern);
  return message;
}

function expectProcessRefusal(
  run: ReturnType<typeof runFixtureProcess>,
  expectedPattern: RegExp,
): string {
  expect(run.exitCode).toBe(3);
  const envelope = parseProcessEnvelope(run);
  const message = envelope["message"];
  expect(typeof message).toBe("string");
  if (typeof message !== "string") return "";
  expect(message).toContain("Repair:");
  expect(message).toMatch(expectedPattern);
  const result = envelope["result"];
  expect(typeof result === "object" && result !== null).toBe(true);
  if (typeof result === "object" && result !== null) {
    expect(Reflect.get(result, "causeCode")).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(Reflect.get(result, "data")).toBeNull();
  }
  return message;
}

function writeMismatchedStore(storePath: string, wrongId: string): void {
  const database = new Database(storePath, { create: true, readwrite: true });
  try {
    database.run(
      "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    );
    database
      .query("INSERT INTO meta (key, value) VALUES (?, ?)")
      .run("store_id", wrongId);
    database
      .query("INSERT INTO meta (key, value) VALUES (?, ?)")
      .run("fingerprint_algorithm", "1");
    database.run("PRAGMA user_version = 3");
  } finally {
    database.close();
  }
}

function writeNewerFormatStore(storePath: string, version: number): void {
  const database = new Database(storePath, { create: true, readwrite: true });
  try {
    database.run(`PRAGMA user_version = ${String(version)}`);
  } finally {
    database.close();
  }
}

describe("spec F check 7: family check store cases and ingestion off", () => {
  test("wiki with no identity file and wiki with missing database keep note findings and create no store file", async () => {
    const stateHome = newStateHome();
    const noIdentityWiki = ingestionWiki({
      storeId: null,
      notes: { "wiki/people/broken-example.md": brokenNote },
    });
    const missingDbWiki = ingestionWiki({
      storeId: firstStoreId,
      notes: { "wiki/people/broken-example.md": brokenNote },
    });

    const noIdentityFindings = readInProcessFindings(
      await runFixtureInProcess(stateHome, [
        "family",
        "check",
        "--wiki",
        noIdentityWiki,
      ]),
    );
    expect(
      noIdentityFindings.filter((finding) => finding.check === "item-store"),
    ).toEqual([]);
    expect(
      noIdentityFindings.some(
        (finding) =>
          finding.check === "heading-rule" &&
          finding.kind === "required-section-empty",
      ),
    ).toBe(true);
    expect(existsSync(storePathIn(stateHome, firstStoreId))).toBe(false);

    const missingDbFindings = readInProcessFindings(
      await runFixtureInProcess(stateHome, [
        "family",
        "check",
        "--wiki",
        missingDbWiki,
      ]),
    );
    expect(
      missingDbFindings.filter((finding) => finding.check === "item-store"),
    ).toEqual([]);
    expect(
      missingDbFindings.some(
        (finding) =>
          finding.check === "heading-rule" &&
          finding.kind === "required-section-empty",
      ),
    ).toBe(true);
    expect(existsSync(storePathIn(stateHome, firstStoreId))).toBe(false);
  });

  test(
    "corrupt store, busy store, mismatched database, invalid identity file, unresolvable state folder and invalid record mark refuse with exit 3 and repair",
    async () => {
      const corruptState = newStateHome();
      const corruptWiki = ingestionWiki();
      mkdirSync(storeFolderIn(corruptState), { recursive: true });
      writeFileSync(storePathIn(corruptState), "not a sqlite database");
      expectInProcessRefusal(
        await runFixtureInProcess(corruptState, [
          "family",
          "check",
          "--wiki",
          corruptWiki,
        ]),
        /corrupt/i,
      );
      expectProcessRefusal(
        runFixtureProcess(corruptState, [
          "family",
          "check",
          "--wiki",
          corruptWiki,
          "--json",
        ]),
        /corrupt/i,
      );

      const busyState = newStateHome();
      const busyWiki = ingestionWiki();
      const busyPush = await runFixtureInProcess(
        busyState,
        pushArguments(
          busyWiki,
          chatBatch([chatItem("m-busy", { record: "person_ada_example" })]),
        ),
      );
      expect(busyPush.kind).toBe("envelope");
      const holder = new Database(storePathIn(busyState), {
        create: false,
        readwrite: true,
      });
      holder.run("BEGIN EXCLUSIVE");
      try {
        expectProcessRefusal(
          runFixtureProcess(busyState, [
            "family",
            "check",
            "--wiki",
            busyWiki,
            "--json",
          ]),
          /busy|locked/i,
        );
      } finally {
        holder.run("ROLLBACK");
        holder.close();
      }

      const mismatchState = newStateHome();
      const mismatchWiki = ingestionWiki({ storeId: firstStoreId });
      mkdirSync(storeFolderIn(mismatchState), { recursive: true });
      writeMismatchedStore(storePathIn(mismatchState), secondStoreId);
      expectInProcessRefusal(
        await runFixtureInProcess(mismatchState, [
          "family",
          "check",
          "--wiki",
          mismatchWiki,
        ]),
        /another store ID/i,
      );

      const badIdentityState = newStateHome();
      const badIdentityWiki = ingestionWiki({
        rawIdentity: '{"version": 1, "storeId": "not-a-uuid"}',
      });
      expectInProcessRefusal(
        await runFixtureInProcess(badIdentityState, [
          "family",
          "check",
          "--wiki",
          badIdentityWiki,
        ]),
        /item-store-id\.json/i,
      );

      const unresolvedWiki = ingestionWiki({ storeId: firstStoreId });
      expectInProcessRefusal(
        await runFixtureInProcess(null, [
          "family",
          "check",
          "--wiki",
          unresolvedWiki,
        ]),
        /state folder|XDG_STATE_HOME|HOME/i,
      );
      expectProcessRefusal(
        runFixtureProcess(null, [
          "family",
          "check",
          "--wiki",
          unresolvedWiki,
          "--json",
        ]),
        /state folder|XDG_STATE_HOME|HOME/i,
      );

      const badMarkState = newStateHome();
      const badMarkWiki = ingestionWiki();
      const badMarkStorePath = copyFixtureStore(
        formatOneFixturePath,
        badMarkState,
      );
      const tampered = new Database(badMarkStorePath, {
        create: false,
        readwrite: true,
      });
      try {
        tampered
          .query("UPDATE record_marks SET mark = ? WHERE record = ?")
          .run("unknown-mark", "person_ada_example");
      } finally {
        tampered.close();
      }
      expectInProcessRefusal(
        await runFixtureInProcess(badMarkState, [
          "family",
          "check",
          "--wiki",
          badMarkWiki,
        ]),
        /invalid record mark/i,
      );
    },
    testTimeoutForCommands(3),
  );

  test(
    "with ingestion off, family check gives the same result whether the store is absent, valid with orphans, or corrupt",
    async () => {
      const absentState = newStateHome();
      const absentWiki = ingestionWiki({
        notes: { "wiki/people/broken-example.md": brokenNote },
      });
      const absentFindings = readInProcessFindings(
        await runFixtureInProcess(
          absentState,
          ["family", "check", "--wiki", absentWiki],
          { ingestion: false },
        ),
      );

      const validState = newStateHome();
      const validWiki = ingestionWiki({
        notes: {
          "wiki/people/ada-example.md": personNote("person_ada_example", "Ada"),
          "wiki/people/broken-example.md": brokenNote,
        },
      });
      const pushed = await runFixtureInProcess(
        validState,
        pushArguments(
          validWiki,
          chatBatch([chatItem("m-off", { record: "person_ada_example" })]),
        ),
      );
      expect(pushed.kind).toBe("envelope");
      rmSync(join(validWiki, "wiki/people/ada-example.md"));
      const validFindings = readInProcessFindings(
        await runFixtureInProcess(
          validState,
          ["family", "check", "--wiki", validWiki],
          { ingestion: false },
        ),
      );

      const corruptState = newStateHome();
      const corruptWiki = ingestionWiki({
        notes: { "wiki/people/broken-example.md": brokenNote },
      });
      mkdirSync(storeFolderIn(corruptState), { recursive: true });
      writeFileSync(storePathIn(corruptState), "corrupt-bytes-ignored");
      const corruptFindings = readInProcessFindings(
        await runFixtureInProcess(
          corruptState,
          ["family", "check", "--wiki", corruptWiki],
          { ingestion: false },
        ),
      );
      const corruptProcess = runFixtureProcess(
        corruptState,
        ["family", "check", "--wiki", corruptWiki, "--json"],
        { ingestion: false },
      );
      expect(corruptProcess.exitCode).toBe(0);

      expect(validFindings).toEqual(absentFindings);
      expect(corruptFindings).toEqual(absentFindings);
      expect(
        absentFindings.filter((finding) => finding.check === "item-store"),
      ).toEqual([]);
    },
    testTimeoutForCommands(1),
  );
});

describe("spec F check 10: family check reads format 1/2 stores and refuses newer store format", () => {
  test("committed format 1 and format 2 stores report orphans as filed with zero bytes changed", async () => {
    const fixtures = [
      { label: "format 1", path: formatOneFixturePath, expectedVersion: 1 },
      { label: "format 2", path: formatTwoFixturePath, expectedVersion: 2 },
    ] as const;

    for (const fixture of fixtures) {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({ notes: {} });
      const storePath = copyFixtureStore(fixture.path, stateHome);
      const bytesBefore = readFileSync(storePath);

      const findings = readInProcessFindings(
        await runFixtureInProcess(stateHome, [
          "family",
          "check",
          "--wiki",
          wiki,
        ]),
      );
      expect(
        findings.filter((finding) => finding.check === "item-store"),
        fixture.label,
      ).toEqual([
        {
          path: "wiki/",
          check: "item-store",
          kind: "orphaned-items",
          detail:
            'Record "person_ada_example" has 2 orphaned items and no filed note of an enabled family. Repair: file a note with that record ID again.',
        },
      ]);
      expect(readFileSync(storePath), fixture.label).toEqual(bytesBefore);
      expect(readPragmaUserVersion(storePath), fixture.label).toBe(
        fixture.expectedVersion,
      );
    }
  });

  test(
    "store above this core's format version makes family check refuse with repair naming the core pin",
    async () => {
      for (const newerVersion of [4, 7, 99]) {
        const stateHome = newStateHome();
        const wiki = ingestionWiki();
        mkdirSync(storeFolderIn(stateHome), { recursive: true });
        writeNewerFormatStore(storePathIn(stateHome), newerVersion);

        const message = expectInProcessRefusal(
          await runFixtureInProcess(stateHome, [
            "family",
            "check",
            "--wiki",
            wiki,
          ]),
          /core pin/i,
        );
        expect(message).toContain(String(newerVersion));
      }

      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      mkdirSync(storeFolderIn(stateHome), { recursive: true });
      writeNewerFormatStore(storePathIn(stateHome), 4);
      expectProcessRefusal(
        runFixtureProcess(stateHome, [
          "family",
          "check",
          "--wiki",
          wiki,
          "--json",
        ]),
        /core pin/i,
      );
    },
    testTimeoutForCommands(1),
  );
});
