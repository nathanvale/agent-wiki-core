import {
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, test } from "bun:test";
import { createChapterApplyWiki } from "./support/chapter-apply.ts";
import {
  newStateHome,
  runFixtureProcess,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readNumber, readRecord, readString } from "./support/json.ts";
import {
  collectFilesRecursively,
  distinctItemCountIn,
  readStoredRevisions,
  reflectionAddArgs,
  reflectionFixtureCli,
  retractionCountIn,
  seedPendingErasure,
  storeFingerprint,
  writeTextFile,
} from "./support/reflection-add.ts";
import { testFolder } from "./support/test-folder.ts";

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
    const cli = reflectionFixtureCli(stateHome, () => new Date(currentClock));

    const first = await cli.inProcess(
      reflectionAddArgs(wiki, textFile, { refersTo: "2026-04-28" }),
    );
    currentClock = "2026-05-01T18:30:00Z";
    const repeat = await cli.inProcess(
      reflectionAddArgs(wiki, textFile, { refersTo: "2026-04-28" }),
    );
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

    const diffSpan = await cli.inProcess(
      reflectionAddArgs(wiki, textFile, { refersTo: "2026-04-29" }),
    );
    expect(diffSpan.kind).toBe("envelope");
    expect(distinctItemCountIn(storePathIn(stateHome))).toBe(2);

    currentClock = "2026-05-02T09:00:00Z";
    const nextDay = await cli.inProcess(
      reflectionAddArgs(wiki, textFile, { refersTo: "2026-04-28" }),
    );
    expect(nextDay.kind).toBe("envelope");
    expect(distinctItemCountIn(storePathIn(stateHome))).toBe(3);
  });
  test("refuses empty, over-limit multibyte UTF-8, >16KiB, symlink, unknown record, and malformed --refers-to with byte-identical store", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const folder = testFolder("reflection-refusals-");
    const cli = reflectionFixtureCli(stateHome);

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
      `a${" ".repeat(17 * 1024)}`,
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
        pattern:
          /--text-file cannot be read \(over-limit\).*Repair:.*16384 bytes.*reflection add/is,
      },
      {
        args: ["--record", "person_ada", "--text-file", `${exactFile}/`],
        pattern: /--text-file.*directory.*Repair:.*reflection add/is,
      },
      {
        args: ["--record", "person_ada", "--text-file", ` ${exactFile} `],
        pattern:
          /--text-file cannot be read \(missing\).*Repair:.*reflection add/is,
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
    const cli = reflectionFixtureCli(stateHome);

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
    expect(refused.envelope.message).toContain(
      "run state report and follow its step to finish the pending erasure, then run reflection add again.",
    );
    expect(refused.envelope.message).not.toMatch(/\bbatch\b/i);
    expect(storeFingerprint(storePath)).toBe(beforeFingerprint);
  });

  test("refuses XDG_STATE_HOME inside the wiki root while preserving the outside-the-wiki repair message", async () => {
    const wiki = createChapterApplyWiki();
    const textFile = writeTextFile(
      testFolder("reflection-inside-wiki-"),
      "words.txt",
      "State inside wiki check.",
    );
    const cli = reflectionFixtureCli(join(wiki, "state"));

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
    expect(refused.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(refused.envelope.message).toMatch(
      /inside a wiki root.*Repair:.*outside the wiki/is,
    );
  });

  test("refuses same-day retry of a retracted capture without removing the retraction or reporting success", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const folder = testFolder("reflection-retracted-");
    const textFile = writeTextFile(
      folder,
      "words.txt",
      "Thought that will be retracted.",
    );
    let currentClock = "2026-05-01T12:00:00Z";
    const cli = reflectionFixtureCli(stateHome, () => new Date(currentClock));

    const first = await cli.inProcess([
      "reflection",
      "add",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--text-file",
      textFile,
    ]);
    expect(first.kind).toBe("envelope");
    const storePath = storePathIn(stateHome);
    const storedId = readStoredRevisions(storePath)[0]?.id;
    expect(storedId).toBeDefined();
    if (storedId === undefined) return;

    const retractBatch = writeTextFile(
      folder,
      "retract.json",
      JSON.stringify({
        version: 1,
        source: "reflection",
        window: {
          from: "2026-05-01T00:00:00Z",
          through: "2026-05-02T00:00:00Z",
        },
        records: ["person_ada"],
        items: [],
        retractions: [{ id: storedId, record: "person_ada" }],
      }),
    );
    const retracted = await cli.inProcess([
      "ingestion-batch",
      "push",
      "--wiki",
      wiki,
      "--batch",
      retractBatch,
    ]);
    expect(retracted.kind).toBe("envelope");
    expect(retractionCountIn(storePath)).toBe(1);
    const beforeFingerprint = storeFingerprint(storePath);

    currentClock = "2026-05-01T18:00:00Z";
    const retry = await cli.inProcess([
      "reflection",
      "add",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--text-file",
      textFile,
    ]);
    expect(retry.kind).toBe("envelope");
    if (retry.kind !== "envelope") return;
    expect(retry.exitCode, retry.envelope.message).not.toBe(0);
    expect(retry.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(retry.envelope.message).toMatch(
      /retract.*Repair:.*reflection add/is,
    );
    expect(retry.envelope.message).not.toContain("Captured");
    expect(retry.envelope.message).not.toMatch(/\bbatch\b/i);
    expect(retractionCountIn(storePath)).toBe(1);
    expect(storeFingerprint(storePath)).toBe(beforeFingerprint);
  });

  test("zero-leak byte scan on refusal: sentinel phrase in --text-file never leaks to stdout, stderr, or state files", () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const sentinel = "SENTINEL_REFUSED_REFLECTION_77214";
    const textFile = writeTextFile(
      testFolder("reflection-refusal-leak-"),
      "over-secret.txt",
      `${sentinel} ${"x".repeat(2001)}`,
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
    expect(run.exitCode, `${run.stderr}${run.stdout}`).not.toBe(0);
    expect(run.stdout).not.toContain(sentinel);
    expect(run.stderr).not.toContain(sentinel);
    for (const filePath of collectFilesRecursively(stateHome)) {
      expect(readFileSync(filePath, "utf8")).not.toContain(sentinel);
    }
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
    expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(0);
    expect(run.stdout).not.toContain(sentinel);
    expect(run.stderr).not.toContain(sentinel);

    const stateFiles = collectFilesRecursively(stateHome).filter(
      (filePath) => !filePath.endsWith(".sqlite"),
    );
    expect(stateFiles.length).toBeGreaterThan(0);
    for (const filePath of stateFiles) {
      expect(readFileSync(filePath, "utf8")).not.toContain(sentinel);
    }

    expect(readStoredRevisions(storePathIn(stateHome))[0]?.text).toContain(
      sentinel,
    );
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
    const cli = reflectionFixtureCli(stateHome);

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
