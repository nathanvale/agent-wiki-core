import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runInProcess } from "agent-cli-kernel";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { sha256File } from "./support/evidence-show.ts";
import {
  ingestionWiki,
  newStateHome,
  runFixtureProcess,
  storeExists,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { relationshipPersonTable } from "./support/relationship.ts";
import {
  buildStrictCheckInContract,
  checkInChatItem,
  checkInPersonNote,
  checkInPlainEnv,
  checkInReflectionItem,
  checkInWeekBatch,
  mountedCheckInCli,
  runRefusedListingCheckIn,
  seedStrictReflectionFixture,
  writeCheckInLogFile,
} from "./support/weekly-log-check-in.ts";
import {
  fingerprint,
  runBunEvalAsync,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(4);
const strictPlainEvalScript = [
  'import { runProcess } from "agent-cli-kernel";',
  'import { buildStrictCheckInContract } from "./tests/support/weekly-log-check-in.ts";',
  'const wikiRoot = process.env["STRICT_CHECK_IN_WIKI"] ?? "";',
  'const argv = ["weekly-log", "plan", "--wiki", wikiRoot, "--check-in"];',
  'const options = process.env["STRICT_CHECK_IN_EXTRA_KINDS"] === "none" ? { extraKinds: {} } : {};',
  "const { contract, setup } = buildStrictCheckInContract(wikiRoot, process.env, options);",
  "await runProcess(contract, setup(argv))(argv);",
].join("\n");

describe("spec T ticket 3: read-only isolation and Spec M privacy in --check-in", () => {
  test("preserves item store and log bytes across two wikis and withholds higher-level log row sentinel", async () => {
    const stateHome = newStateHome();
    const wikiA = ingestionWiki({
      notes: { "wiki/people/Ada.md": checkInPersonNote("person_ada", "Ada") },
    });
    const wikiB = ingestionWiki({
      notes: { "wiki/people/Ben.md": checkInPersonNote("person_ben", "Ben") },
    });
    const cli = mountedCheckInCli(stateHome);
    const withheldSentinel = "WITHHELD_HIGH_ROW_SENTINEL_9482";

    await pushBatchInProcess(
      cli,
      wikiA,
      checkInWeekBatch(
        "chat",
        ["person_ada"],
        [checkInChatItem("ada-1", "person_ada", "2026-05-14T10:00:00Z")],
      ),
    );
    const logPath = writeCheckInLogFile(wikiA, [
      `L1\t2026-05-14\t2026-W20\tperson_ada\tcare\t${withheldSentinel}\t-\tchat:ada-1\t-\t-\thigh\t-`,
    ]);
    expect(readFileSync(logPath, "utf8")).toContain(withheldSentinel);
    expect(storeExists(stateHome)).toBe(true);

    const storePath = storePathIn(stateHome);
    const storeFolder = storeFolderIn(stateHome);
    const storeHashBefore = sha256File(storePath);
    const storeFingerprintBefore = fingerprint(storeFolder);
    const logHashBefore = sha256File(logPath);

    const outcomeA = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wikiA,
      "--check-in",
    ]);
    expect(outcomeA.kind).toBe("envelope");
    if (outcomeA.kind !== "envelope") return;
    expect(outcomeA.exitCode, outcomeA.envelope.message).toBe(0);
    expect(JSON.stringify(outcomeA.envelope)).not.toContain(withheldSentinel);
    expect(sha256File(logPath)).toBe(logHashBefore);
    expect(sha256File(storePath)).toBe(storeHashBefore);
    expect(fingerprint(storeFolder)).toBe(storeFingerprintBefore);

    const plainA = runFixtureProcess(
      stateHome,
      ["weekly-log", "plan", "--wiki", wikiA, "--check-in"],
      { extraEnv: checkInPlainEnv() },
    );
    expect(plainA.exitCode, plainA.stderr).toBe(0);
    expect(plainA.stdout + plainA.stderr).not.toContain(withheldSentinel);
    expect(sha256File(logPath)).toBe(logHashBefore);
    expect(sha256File(storePath)).toBe(storeHashBefore);
    expect(fingerprint(storeFolder)).toBe(storeFingerprintBefore);

    const outcomeB = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wikiB,
      "--check-in",
    ]);
    expect(outcomeB.kind).toBe("envelope");
    if (outcomeB.kind !== "envelope") return;
    expect(
      readObject(outcomeB.envelope.result.data, "wikiB", (r) => r)["seen"],
    ).toEqual([]);
  });

  test("refuses whole --check-in run on strictest weekly-log row above wiki highest level in JSON and plain with zero sentinel leak", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: { "wiki/people/Ada.md": checkInPersonNote("person_ada", "Ada") },
    });
    const cli = mountedCheckInCli(stateHome);
    const logSentinel = "STRICTEST_LOG_ROW_SENTINEL_8831";

    await pushBatchInProcess(
      cli,
      wiki,
      checkInWeekBatch(
        "chat",
        ["person_ada"],
        [checkInChatItem("ada-1", "person_ada", "2026-05-14T10:00:00Z")],
      ),
    );
    writeCheckInLogFile(wiki, [
      `L1\t2026-05-14\t2026-W20\tperson_ada\tcare\t${logSentinel}\t-\tchat:ada-1\t-\t-\tstrictest\t-`,
    ]);

    const jsonOutcome = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--check-in",
    ]);
    expect(jsonOutcome.kind).toBe("envelope");
    if (jsonOutcome.kind !== "envelope") return;
    expect(jsonOutcome.exitCode, jsonOutcome.envelope.message).toBe(3);
    expect(jsonOutcome.envelope.message).toContain("Log row L1 at line 2");
    expect(jsonOutcome.envelope.message).toContain("(privacy-refused)");
    expect(JSON.stringify(jsonOutcome.envelope)).not.toContain(logSentinel);

    const plainOutcome = runFixtureProcess(
      stateHome,
      ["weekly-log", "plan", "--wiki", wiki, "--check-in"],
      { extraEnv: checkInPlainEnv() },
    );
    expect(plainOutcome.exitCode, plainOutcome.stderr).toBe(3);
    expect(plainOutcome.stdout + plainOutcome.stderr).toContain(
      "privacy-refused",
    );
    expect(plainOutcome.stdout + plainOutcome.stderr).not.toContain(
      logSentinel,
    );
  });

  test("refuses whole --check-in run on strictest record above wiki highest level in JSON and plain with zero sentinel leak", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/Ada.md": checkInPersonNote("person_ada", "Ada"),
        "wiki/people/Secret.md": checkInPersonNote(
          "person_secret",
          "Secret",
          "archetypes: [private-role]",
        ),
      },
    });
    writeFileSync(
      join(wiki, "family-table.json"),
      JSON.stringify(relationshipPersonTable),
      "utf8",
    );
    writeFileSync(
      join(wiki, "archetypes.json"),
      JSON.stringify({
        formatVersion: 1,
        archetypes: {
          "private-role": {
            version: 1,
            about: "Strictly private relationship layer.",
            privacyLevel: "strictest",
            sections: [],
            kinds: [],
            questions: ["What stays private?"],
          },
        },
      }),
      "utf8",
    );
    const cli = mountedCheckInCli(stateHome);
    const secretSentinel = "STRICTEST_RECORD_CAPTURED_SENTINEL_7711";

    await pushBatchInProcess(
      cli,
      wiki,
      checkInWeekBatch(
        "chat",
        ["person_secret"],
        [checkInChatItem("s-1", "person_secret", "2026-05-14T10:00:00Z")],
      ),
    );
    await pushBatchInProcess(
      cli,
      wiki,
      checkInWeekBatch(
        "reflection",
        ["person_secret"],
        [
          checkInReflectionItem(
            "s-ref",
            "person_secret",
            "2026-05-14T11:00:00Z",
            secretSentinel,
          ),
        ],
      ),
    );
    const refusedOutcome = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--check-in",
    ]);
    expect(refusedOutcome.kind).toBe("envelope");
    if (refusedOutcome.kind !== "envelope") return;
    expect(refusedOutcome.exitCode, refusedOutcome.envelope.message).toBe(3);
    expect(refusedOutcome.envelope.message).toContain("privacy-refused");
    expect(JSON.stringify(refusedOutcome.envelope)).not.toContain(
      secretSentinel,
    );

    const refusedPlain = runFixtureProcess(
      stateHome,
      ["weekly-log", "plan", "--wiki", wiki, "--check-in"],
      { extraEnv: checkInPlainEnv() },
    );
    expect(refusedPlain.exitCode, refusedPlain.stderr).toBe(3);
    expect(refusedPlain.stdout + refusedPlain.stderr).toContain(
      "privacy-refused",
    );
    expect(refusedPlain.stdout + refusedPlain.stderr).not.toContain(
      secretSentinel,
    );
  });

  test("omits holds strictest reflection text on normal record in both JSON and real CLI plain output", async () => {
    const strictSentinel = "HOLDS_STRICTEST_REFLECTION_SENTINEL_5599";
    const { stateHome, wiki, env } = await seedStrictReflectionFixture({
      reflectionId: "sr1",
      reflectionKind: "strict-reflection",
      sentinel: strictSentinel,
    });
    const { contract, setup } = buildStrictCheckInContract(wiki, env);
    const strictCheckIn = await runInProcess(
      contract,
      setup([]),
    )(["weekly-log", "plan", "--wiki", wiki, "--check-in"]);
    expect(strictCheckIn.kind).toBe("envelope");
    if (strictCheckIn.kind !== "envelope") return;
    expect(strictCheckIn.exitCode, strictCheckIn.envelope.message).toBe(0);
    expect(JSON.stringify(strictCheckIn.envelope)).not.toContain(
      strictSentinel,
    );
    expect(strictCheckIn.envelope.result.data).toEqual({
      week: "2026-W20",
      weekStart: "2026-05-11",
      weekEnd: "2026-05-17",
      seen: [
        {
          record: "person_ada",
          title: "Ada",
          contactCount: 1,
          rows: [],
          pendingSuggestions: [],
          dueNotes: [],
          asked: false,
          questions: [],
          captured: [
            {
              localDay: "2026-05-14",
              source: "reflection",
              kind: "strict-reflection",
              locator: "reflection:sr1",
              withheld: true,
            },
          ],
        },
      ],
      checkInDone: true,
    });

    const strictPlain = await runBunEvalAsync(strictPlainEvalScript, {
      timeoutMilliseconds: realProcessTimeout,
      extraEnv: {
        XDG_STATE_HOME: stateHome,
        STRICT_CHECK_IN_WIKI: wiki,
      },
    });
    expect(strictPlain, strictPlain.stderr).toMatchObject({
      kind: "exited",
      exitCode: 0,
    });
    expect(strictPlain.stderr).toBe("");
    expect(strictPlain.stdout).toContain("2026-05-14 [withheld]");
    expect(strictPlain.stdout + strictPlain.stderr).not.toContain(
      strictSentinel,
    );
  });

  test("fails closed on active shared or refused listing records while safely excluding genuinely unfiled records", async () => {
    const sharedState = newStateHome();
    const sharedWiki = ingestionWiki({
      notes: {
        "wiki/people/Ada-1.md": checkInPersonNote("person_ada", "Ada One"),
      },
    });
    const sharedCli = mountedCheckInCli(sharedState);
    await pushBatchInProcess(
      sharedCli,
      sharedWiki,
      checkInWeekBatch(
        "chat",
        ["person_ada"],
        [checkInChatItem("dup-1", "person_ada", "2026-05-14T10:00:00Z")],
      ),
    );
    writeFileSync(
      join(sharedWiki, "wiki/people/Ada-2.md"),
      checkInPersonNote("person_ada", "Ada Two"),
      "utf8",
    );
    const sharedOutcome = await sharedCli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      sharedWiki,
      "--check-in",
    ]);
    expect(sharedOutcome.kind).toBe("envelope");
    if (sharedOutcome.kind !== "envelope") return;
    expect(sharedOutcome.exitCode, sharedOutcome.envelope.message).toBe(3);
    expect(sharedOutcome.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(sharedOutcome.envelope.message).toContain("person_ada");
    expect(sharedOutcome.envelope.message).toContain("Repair:");

    const unfiledState = newStateHome();
    const unfiledWiki = ingestionWiki({
      notes: {
        "wiki/people/Ada.md": checkInPersonNote("person_ada", "Ada"),
        "wiki/people/Unfiled.md": checkInPersonNote(
          "person_unfiled",
          "Unfiled",
        ),
      },
    });
    const unfiledCli = mountedCheckInCli(unfiledState);
    await pushBatchInProcess(
      unfiledCli,
      unfiledWiki,
      checkInWeekBatch(
        "chat",
        ["person_unfiled"],
        [checkInChatItem("u-1", "person_unfiled", "2026-05-14T10:00:00Z")],
      ),
    );
    rmSync(join(unfiledWiki, "wiki/people/Unfiled.md"));
    const unfiledOutcome = await unfiledCli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      unfiledWiki,
      "--check-in",
    ]);
    expect(unfiledOutcome.kind).toBe("envelope");
    if (unfiledOutcome.kind !== "envelope") return;
    expect(unfiledOutcome.exitCode, unfiledOutcome.envelope.message).toBe(0);
    expect(unfiledOutcome.envelope.result.data).toEqual({
      week: "2026-W20",
      weekStart: "2026-05-11",
      weekEnd: "2026-05-17",
      seen: [],
      checkInDone: true,
    });

    const privacyRefused = await runRefusedListingCheckIn({
      recordId: "person_refused",
      activity: "item",
      fault: {
        kind: "privacy-refused",
        repair:
          "Record person_refused cannot be listed (privacy-refused). Repair: raise the surface highestLevel.",
      },
    });
    expect(privacyRefused.kind).toBe("envelope");
    if (privacyRefused.kind !== "envelope") return;
    expect(privacyRefused.exitCode, privacyRefused.envelope.message).toBe(3);
    expect(privacyRefused.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(privacyRefused.envelope.message).toContain("privacy-refused");

    const unavailableRefused = await runRefusedListingCheckIn({
      recordId: "person_unavailable",
      activity: "row",
      fault: {
        kind: "unavailable",
        repair:
          "Record person_unavailable is temporarily unavailable. Repair: restore access and run again.",
      },
    });
    expect(unavailableRefused.kind).toBe("envelope");
    if (unavailableRefused.kind !== "envelope") return;
    expect(
      unavailableRefused.exitCode,
      unavailableRefused.envelope.message,
    ).toBe(3);
    expect(unavailableRefused.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(unavailableRefused.envelope.message).toContain("unavailable");
  });

  test("withholds reflection text when kind declaration is missing from ingestion.kinds in JSON and plain", async () => {
    const undeclaredSentinel = "UNDECLARED_KIND_SECRET_SENTINEL_4421";
    const { stateHome, wiki, env } = await seedStrictReflectionFixture({
      reflectionId: "ur1",
      reflectionKind: "removed-strict-kind",
      sentinel: undeclaredSentinel,
      seedExtraKinds: {
        "removed-strict-kind": {
          text: { maxCharacters: 2000 },
          holds: "strictest",
        },
      },
    });
    const readContract = buildStrictCheckInContract(wiki, env, {
      extraKinds: {},
    });
    const checkIn = await runInProcess(
      readContract.contract,
      readContract.setup([]),
    )(["weekly-log", "plan", "--wiki", wiki, "--check-in"]);
    expect(checkIn.kind).toBe("envelope");
    if (checkIn.kind !== "envelope") return;
    expect(checkIn.exitCode, checkIn.envelope.message).toBe(0);
    expect(JSON.stringify(checkIn.envelope)).not.toContain(undeclaredSentinel);
    expect(
      readObject(checkIn.envelope.result.data, "undeclared", (r) => r)["seen"],
    ).toEqual([
      {
        record: "person_ada",
        title: "Ada",
        contactCount: 1,
        rows: [],
        pendingSuggestions: [],
        dueNotes: [],
        asked: false,
        questions: [],
        captured: [
          {
            localDay: "2026-05-14",
            source: "reflection",
            kind: "removed-strict-kind",
            locator: "reflection:ur1",
            withheld: true,
          },
        ],
      },
    ]);

    const plain = await runBunEvalAsync(strictPlainEvalScript, {
      timeoutMilliseconds: realProcessTimeout,
      extraEnv: {
        XDG_STATE_HOME: stateHome,
        STRICT_CHECK_IN_WIKI: wiki,
        STRICT_CHECK_IN_EXTRA_KINDS: "none",
      },
    });
    expect(plain, plain.stderr).toMatchObject({ kind: "exited", exitCode: 0 });
    expect(plain.stdout).toContain("2026-05-14 [withheld]");
    expect(plain.stdout + plain.stderr).not.toContain(undeclaredSentinel);
  });
});
