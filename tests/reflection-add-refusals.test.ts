import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, test } from "bun:test";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { createChapterApplyWiki } from "./support/chapter-apply.ts";
import {
  newStateHome,
  runFixtureProcess,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readNumber, readRecord, readString } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { testFolder } from "./support/test-folder.ts";

function writeTextFile(folder: string, name: string, content: string): string {
  mkdirSync(folder, { recursive: true });
  const filePath = join(folder, name);
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

function storeFingerprint(storePath: string): string {
  if (!existsSync(storePath)) return "missing";
  return createHash("sha256").update(readFileSync(storePath)).digest("hex");
}

function collectFilesRecursively(folder: string): readonly string[] {
  if (!existsSync(folder)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const fullPath = join(folder, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursively(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

function seedPendingErasure(storePath: string): void {
  const database = new Database(storePath, { readwrite: true });
  try {
    database
      .query(
        "INSERT INTO erasure_runs (request_id, first_operation_id, operation_ids, store_format_version, store_epoch, phase) VALUES (?, ?, ?, 6, 0, 'prepared')",
      )
      .run(
        "22222222-2222-4222-8222-222222222222",
        "op-erase-1",
        '["op-erase-1"]',
      );
  } finally {
    database.close();
  }
}

function distinctItemCountIn(storePath: string): number {
  const database = new Database(storePath, { readonly: true });
  try {
    const row = database
      .query<{ count: number }, []>(
        "SELECT COUNT(DISTINCT id) AS count FROM revisions",
      )
      .get();
    return row?.count ?? 0;
  } finally {
    database.close();
  }
}

describe("reflection add idempotency, refusals, byte-identical store, zero-leak, and two-wiki isolation", () => {
  test("same day/text/span is unchanged (count 1), while next day or different span stores a second item (count 2)", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const textFile = writeTextFile(
      testFolder("reflection-idem-"),
      "words.txt",
      "Calm check-in over tea.",
    );
    let currentClock = "2026-05-01T09:00:00Z";
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      calendar: { timeZone: "UTC", clock: () => new Date(currentClock) },
      relationship: { ...defaultCombinedRelationshipSettings, timeZone: "UTC" },
    });

    const first = await cli.inProcess([
      "reflection",
      "add",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--text-file",
      textFile,
      "--refers-to",
      "2026-04-28",
    ]);
    currentClock = "2026-05-01T18:30:00Z";
    const repeat = await cli.inProcess([
      "reflection",
      "add",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--text-file",
      textFile,
      "--refers-to",
      "2026-04-28",
    ]);
    expect(first.kind).toBe("envelope");
    expect(repeat.kind).toBe("envelope");
    if (first.kind !== "envelope" || repeat.kind !== "envelope") return;
    const firstData = readRecord(first.envelope.result.data, "data");
    const repeatData = readRecord(repeat.envelope.result.data, "data");
    expect(readString(repeatData["locator"], "locator")).toBe(
      readString(firstData["locator"], "locator"),
    );
    expect(readNumber(repeatData["unchanged"], "unchanged")).toBe(1);
    expect(distinctItemCountIn(storePathIn(stateHome))).toBe(1);

    const diffSpan = await cli.inProcess([
      "reflection",
      "add",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--text-file",
      textFile,
      "--refers-to",
      "2026-04-29",
    ]);
    expect(diffSpan.kind).toBe("envelope");
    expect(distinctItemCountIn(storePathIn(stateHome))).toBe(2);

    currentClock = "2026-05-02T09:00:00Z";
    const nextDay = await cli.inProcess([
      "reflection",
      "add",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--text-file",
      textFile,
      "--refers-to",
      "2026-04-28",
    ]);
    expect(nextDay.kind).toBe("envelope");
    expect(distinctItemCountIn(storePathIn(stateHome))).toBe(3);
  });
  test("refuses empty, over-limit multibyte UTF-8, >16KiB, symlink, unknown record, and malformed --refers-to with byte-identical store", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const folder = testFolder("reflection-refusals-");
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-05-01T12:00:00Z"),
      },
      relationship: { ...defaultCombinedRelationshipSettings, timeZone: "UTC" },
    });

    const exactFile = writeTextFile(folder, "exact.txt", "🌿".repeat(2000));
    const seed = await cli.inProcess([
      "reflection",
      "add",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--text-file",
      exactFile,
    ]);
    expect(seed.kind).toBe("envelope");
    if (seed.kind !== "envelope") return;
    expect(seed.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");

    const storePath = storePathIn(stateHome);
    const beforeFingerprint = storeFingerprint(storePath);

    const emptyFile = writeTextFile(folder, "empty.txt", "   \n\t ");
    const overLimitFile = writeTextFile(folder, "over.txt", "🌿".repeat(2001));
    const overBytesFile = writeTextFile(
      folder,
      "over-bytes.txt",
      "a".repeat(16 * 1024 + 1),
    );
    const symlinkFile = join(folder, "link.txt");
    symlinkSync(exactFile, symlinkFile);

    const refusalCases = [
      {
        args: ["--record", "person_ada", "--text-file", emptyFile],
        pattern: /empty.*Repair:.*reflection add/is,
      },
      {
        args: ["--record", "person_ada", "--text-file", overLimitFile],
        pattern: /2000.*Repair:.*reflection add/is,
      },
      {
        args: ["--record", "person_ada", "--text-file", overBytesFile],
        pattern: /--text-file.*Repair:.*reflection add/is,
      },
      {
        args: ["--record", "person_ada", "--text-file", symlinkFile],
        pattern: /--text-file.*Repair:.*reflection add/is,
      },
      {
        args: ["--record", "person_unknown", "--text-file", exactFile],
        pattern: /not a filed record.*Repair:.*reflection add/is,
      },
      {
        args: [
          "--record",
          "person_ada",
          "--text-file",
          exactFile,
          "--refers-to",
          "2026-05-10..2026-05-01",
        ],
        pattern: /--refers-to.*Repair:.*reflection add/is,
      },
    ] as const;

    for (const entry of refusalCases) {
      const run = await cli.inProcess([
        "reflection",
        "add",
        "--wiki",
        wiki,
        ...entry.args,
      ]);
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") continue;
      expect(run.envelope.message).toMatch(entry.pattern);
      expect(run.envelope.message).not.toMatch(/\bbatch\b/i);
      expect(run.envelope.message).not.toContain("--draft");
    }

    expect(storeFingerprint(storePath)).toBe(beforeFingerprint);
  });

  test("refuses when erasure is pending with byte-identical store and reflection add repair wording", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const folder = testFolder("reflection-erasure-");
    const textFile = writeTextFile(folder, "words.txt", "Initial capture.");
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-05-01T12:00:00Z"),
      },
      relationship: { ...defaultCombinedRelationshipSettings, timeZone: "UTC" },
    });

    await cli.inProcess([
      "reflection",
      "add",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--text-file",
      textFile,
    ]);
    const storePath = storePathIn(stateHome);
    seedPendingErasure(storePath);
    const beforeFingerprint = storeFingerprint(storePath);

    const refused = await cli.inProcess([
      "reflection",
      "add",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--text-file",
      textFile,
    ]);
    expect(refused.kind).toBe("envelope");
    if (refused.kind !== "envelope") return;
    expect(refused.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_PENDING",
    );
    expect(refused.envelope.message).toMatch(/Repair:.*reflection add/is);
    expect(refused.envelope.message).not.toMatch(/\bbatch\b/i);
    expect(storeFingerprint(storePath)).toBe(beforeFingerprint);
  });

  test("zero-leak byte scan: sentinel phrase stays in SQLite only, absent from stdout, stderr, diagnostics, and state journal", () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const sentinel = "SENTINEL_PRIVATE_REFLECTION_99481";
    const textFile = writeTextFile(
      testFolder("reflection-leak-"),
      "secret.txt",
      `Private thought ${sentinel} about today.`,
    );

    const run = runFixtureProcess(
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
        "--json",
      ],
      {
        extraEnv: {
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_TIME_ZONE: "UTC",
          FIXTURE_WIKI_CLOCK: "2026-05-01T12:00:00Z",
        },
      },
    );
    expect(run.exitCode).toBe(0);
    expect(run.stdout).not.toContain(sentinel);
    expect(run.stderr).not.toContain(sentinel);

    const stateFiles = collectFilesRecursively(stateHome).filter(
      (filePath) => !filePath.endsWith(".sqlite"),
    );
    expect(stateFiles.length).toBeGreaterThan(0);
    for (const filePath of stateFiles) {
      expect(readFileSync(filePath, "utf8")).not.toContain(sentinel);
    }

    const database = new Database(storePathIn(stateHome), { readonly: true });
    try {
      const row = database
        .query<{ text: string | null }, []>(
          "SELECT text FROM revisions LIMIT 1",
        )
        .get();
      expect(row?.text).toContain(sentinel);
    } finally {
      database.close();
    }
  });

  test("one mounted CLI on Wiki A and Wiki B touches only the selected wiki's store", async () => {
    const stateHome = newStateHome();
    const wikiA = createChapterApplyWiki();
    const wikiB = createChapterApplyWiki();
    writeFileSync(
      join(wikiB, "item-store-id.json"),
      `${JSON.stringify({ version: 1, storeId: "22222222-2222-4222-8222-222222222222" })}\n`,
      "utf8",
    );
    const folder = testFolder("reflection-two-wikis-");
    const fileA = writeTextFile(folder, "a.txt", "Reflection for wiki A.");
    const fileB = writeTextFile(folder, "b.txt", "Reflection for wiki B.");
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      calendar: {
        timeZone: "UTC",
        clock: () => new Date("2026-05-01T12:00:00Z"),
      },
      relationship: { ...defaultCombinedRelationshipSettings, timeZone: "UTC" },
    });

    const firstA = await cli.inProcess([
      "reflection",
      "add",
      "--wiki",
      wikiA,
      "--record",
      "person_ada",
      "--text-file",
      fileA,
    ]);
    expect(firstA.kind).toBe("envelope");

    const storeFolder = dirname(storePathIn(stateHome));
    const storesAfterA = readdirSync(storeFolder).filter((name) =>
      name.endsWith(".sqlite"),
    );
    expect(storesAfterA).toHaveLength(1);
    const storeAPath = join(storeFolder, storesAfterA[0] ?? "");
    const storeAMtimeBeforeB = statSync(storeAPath).mtimeMs;
    const storeAFingerprintBeforeB = storeFingerprint(storeAPath);

    const firstB = await cli.inProcess([
      "reflection",
      "add",
      "--wiki",
      wikiB,
      "--record",
      "person_ada",
      "--text-file",
      fileB,
    ]);
    expect(firstB.kind).toBe("envelope");
    if (firstB.kind !== "envelope") return;
    expect(
      readString(
        readRecord(firstB.envelope.result.data, "data")["locator"],
        "locator",
      ),
    ).toMatch(/^reflection:/);

    const storesAfterB = readdirSync(storeFolder).filter((name) =>
      name.endsWith(".sqlite"),
    );
    expect(storesAfterB).toHaveLength(2);
    expect(storeFingerprint(storeAPath)).toBe(storeAFingerprintBeforeB);
    expect(statSync(storeAPath).mtimeMs).toBe(storeAMtimeBeforeB);
  });
});
