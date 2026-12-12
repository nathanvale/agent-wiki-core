import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { wikiCoreCauses } from "../src/commands/mount.ts";
import {
  eraseArguments,
  firstErasureRequestId,
  pushBatchOk,
  resumeEraseArguments,
} from "./support/ingestion-erasure.ts";
import {
  combinedFixtureEnv,
  createStoreReaderWiki,
  expectNoLeak,
  seedRecordBatch,
  stopErasureAtStep,
} from "./support/ingestion-erasure-settle.ts";
import {
  newStateHome,
  parseProcessEnvelope,
  pushArguments,
  runFixtureProcess,
} from "./support/ingestion-wiki.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

function findDiscoveryRoute(
  discoveryEnvelope: Record<string, unknown>,
  route: readonly string[],
): Record<string, unknown> {
  const result = readObject(
    discoveryEnvelope["result"],
    "discovery result",
    (v) => v,
  );
  const data = readObject(result["data"], "discovery data", (v) => v);
  const commands = Array.isArray(data["commands"]) ? data["commands"] : [];
  for (const entry of commands) {
    const entryRecord = readObject(entry, "command entry", (v) => v);
    const commandMeta = readObject(
      entryRecord["command"],
      "command meta",
      (v) => v,
    );
    const entryRoute = commandMeta["route"];
    if (
      Array.isArray(entryRoute) &&
      entryRoute.length === route.length &&
      entryRoute.every((segment, index) => segment === route[index])
    ) {
      return entryRecord;
    }
  }
  throw new Error(`Expected route ${route.join(" ")} in discovery.`);
}

function stationCauseCodesOf(
  commandEntry: Record<string, unknown>,
): readonly string[] {
  const stations = Array.isArray(commandEntry["stations"])
    ? commandEntry["stations"]
    : [];
  return stations.map((entry) =>
    String(readObject(entry, "station entry", (v) => v)["causeCode"]),
  );
}

describe("spec G check 10: surface and leak scan", () => {
  test(
    "--discover-command exposes --batch, --erase, and --resume-erase under one exclusive constraint, and pushing with none refuses with DOMAIN_PRECONDITION_UNMET",
    () => {
      const stateHome = newStateHome();
      const discover = runFixtureProcess(
        stateHome,
        ["--discover-command", "fixture-wiki.ingestion-batch.push", "--json"],
        { extraEnv: combinedFixtureEnv },
      );
      expect(discover.exitCode, `${discover.stderr}${discover.stdout}`).toBe(0);
      const discoverEnvelope = parseJsonRecord(
        discover.stdout,
        "discover-command",
      );
      const result = readObject(
        discoverEnvelope["result"],
        "discover result",
        (v) => v,
      );
      const data = readObject(result["data"], "discover data", (v) => v);
      const input = readObject(data["input"], "input", (v) => v);
      const options = Array.isArray(input["options"])
        ? input["options"].map((o) => readObject(o, "option", (v) => v))
        : [];
      for (const name of ["--batch", "--erase", "--resume-erase"]) {
        const option = options.find((o) => o["name"] === name);
        expect(option?.["required"]).toBe(false);
      }
      expect(input["constraints"]).toContainEqual({
        kind: "exclusive",
        members: ["--batch", "--erase", "--resume-erase"],
      });

      const { wiki } = createStoreReaderWiki("person_no_mode");
      const noMode = runFixtureProcess(
        stateHome,
        ["ingestion-batch", "push", "--wiki", wiki, "--json"],
        { extraEnv: combinedFixtureEnv },
      );
      expect(noMode.exitCode, `${noMode.stderr}${noMode.stdout}`).toBe(3);
      const envelope = parseProcessEnvelope(noMode);
      expect(envelope["result"]).toMatchObject({
        causeCode: "DOMAIN_PRECONDITION_UNMET",
      });
      expect(String(envelope["message"])).toContain("--batch");
      expect(String(envelope["message"])).toContain("--erase");
      expect(String(envelope["message"])).toContain("--resume-erase");
    },
    testTimeoutForCommands(4),
  );

  test("recorded-surface.json records the 2 store-refusal stations on all 5 store-reading routes and all 4 causes with carriesData and guidance", () => {
    const surface = parseJsonRecord(
      readFileSync(join(root, "recorded-surface.json"), "utf8"),
      "recorded-surface.json",
    );
    const fixtureDiscovery = readObject(
      surface["fixtureDiscovery"],
      "fixtureDiscovery",
      (v) => v,
    );
    const fiveRoutes: readonly (readonly string[])[] = [
      ["chapter", "plan"],
      ["chapter", "apply"],
      ["item-store", "summary"],
      ["ingestion-batch", "plan"],
      ["family", "check"],
    ];
    for (const route of fiveRoutes) {
      const codes = stationCauseCodesOf(
        findDiscoveryRoute(fixtureDiscovery, route),
      );
      expect(codes, route.join(" ")).toContain(
        "DOMAIN_INGESTION_ERASURE_PENDING",
      );
      expect(codes, route.join(" ")).toContain(
        "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
      );
    }

    const pushCodes = stationCauseCodesOf(
      findDiscoveryRoute(fixtureDiscovery, ["ingestion-batch", "push"]),
    );
    const expectedHandoffCauses = [
      "DOMAIN_INGESTION_HELD",
      "DOMAIN_INGESTION_UNRESOLVED",
      "DOMAIN_INGESTION_UNAVAILABLE",
      "DOMAIN_INGESTION_UNCONFIRMED",
    ];
    for (const causeCode of expectedHandoffCauses) {
      expect(pushCodes).toContain(causeCode);
    }
    expect(
      pushCodes.filter((code) => expectedHandoffCauses.includes(code)),
    ).toHaveLength(4);

    expect(wikiCoreCauses.DOMAIN_INGESTION_EPOCH_STALE).toMatchObject({
      guidance: "next",
      carriesData: true,
    });
    expect(wikiCoreCauses.DOMAIN_INGESTION_ERASURE_PENDING).toMatchObject({
      guidance: "next",
      carriesData: true,
    });
    expect(wikiCoreCauses.DOMAIN_INGESTION_ERASURE_REFUSED).toMatchObject({
      guidance: "next",
      carriesData: true,
    });
    expect(wikiCoreCauses.DOMAIN_INGESTION_STORE_BELOW_FLOOR).toMatchObject({
      guidance: "next",
    });
    expect(
      Object.hasOwn(
        wikiCoreCauses.DOMAIN_INGESTION_STORE_BELOW_FLOOR,
        "carriesData",
      ),
    ).toBe(false);
  });

  test(
    "fixture without ingestion exposes none of the erasure modes, stations, or causes",
    () => {
      const stateHome = newStateHome();
      const discover = runFixtureProcess(stateHome, ["--discover"], {
        ingestion: false,
      });
      expect(discover.exitCode, discover.stderr).toBe(0);
      expect(discover.stdout).not.toContain("--erase");
      expect(discover.stdout).not.toContain("--resume-erase");
      expect(discover.stdout).not.toContain("DOMAIN_INGESTION_ERASURE_PENDING");
      expect(discover.stdout).not.toContain(
        "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
      );
      expect(discover.stdout).not.toContain("DOMAIN_INGESTION_ERASURE_REFUSED");
      expect(discover.stdout).not.toContain("DOMAIN_INGESTION_EPOCH_STALE");
    },
    testTimeoutForCommands(2),
  );

  test(
    "zero-leak scan across real-process erase, pending refusal, resume, and state report, plus glossary, ADR 0008, and relationships reference",
    async () => {
      const stateHome = newStateHome();
      const targetRecord = "person_leak_sentinel_9911";
      const { wiki } = createStoreReaderWiki(targetRecord);
      await pushBatchOk(
        stateHome,
        wiki,
        seedRecordBatch(targetRecord, "leak-seed-1"),
      );
      stopErasureAtStep({
        stateHome,
        requestIdText: firstErasureRequestId,
        record: targetRecord,
        stopAt: "after-remove",
      });

      const pendingRun = runFixtureProcess(
        stateHome,
        [
          ...eraseArguments(wiki, {
            version: 1,
            requestId: firstErasureRequestId,
            record: targetRecord,
          }),
          "--json",
        ],
        { extraEnv: combinedFixtureEnv },
      );
      expect(
        pendingRun.exitCode,
        `${pendingRun.stderr}${pendingRun.stdout}`,
      ).toBe(3);
      const reportRun = runFixtureProcess(stateHome, ["state", "report"], {
        extraEnv: combinedFixtureEnv,
      });
      expect(reportRun.exitCode, reportRun.stderr).toBe(0);
      const resumeRun = runFixtureProcess(
        stateHome,
        resumeEraseArguments(wiki, firstErasureRequestId),
        { extraEnv: combinedFixtureEnv },
      );
      expect(resumeRun.exitCode, resumeRun.stderr).toBe(0);

      const staleRun = runFixtureProcess(
        stateHome,
        [
          ...pushArguments(wiki, seedRecordBatch(targetRecord, "stale-1", 0)),
          "--json",
        ],
        { extraEnv: combinedFixtureEnv },
      );
      expect(staleRun.exitCode, `${staleRun.stderr}${staleRun.stdout}`).toBe(3);
      expect(parseProcessEnvelope(staleRun)["result"]).toMatchObject({
        causeCode: "DOMAIN_INGESTION_EPOCH_STALE",
      });

      expectNoLeak({
        texts: [
          pendingRun.stdout,
          pendingRun.stderr,
          reportRun.stdout,
          reportRun.stderr,
          resumeRun.stdout,
          resumeRun.stderr,
          staleRun.stdout,
          staleRun.stderr,
        ],
        stateHome,
        recordId: targetRecord,
      });

      const directStateHome = newStateHome();
      const directRecord = "person_direct_erase_sentinel_9922";
      const directFixture = createStoreReaderWiki(directRecord);
      await pushBatchOk(
        directStateHome,
        directFixture.wiki,
        seedRecordBatch(directRecord, "direct-seed-1"),
      );
      const directEraseRun = runFixtureProcess(
        directStateHome,
        [
          ...eraseArguments(directFixture.wiki, {
            version: 1,
            requestId: firstErasureRequestId,
            record: directRecord,
          }),
          "--json",
        ],
        { extraEnv: combinedFixtureEnv },
      );
      expect(
        directEraseRun.exitCode,
        `${directEraseRun.stderr}${directEraseRun.stdout}`,
      ).toBe(0);
      expectNoLeak({
        texts: [directEraseRun.stdout, directEraseRun.stderr],
        stateHome: directStateHome,
        recordId: directRecord,
      });

      const ingestionGlossary = readFileSync(
        join(root, "docs/ingestion/GLOSSARY.md"),
        "utf8",
      );
      for (const heading of [
        /^\*\*Retraction\*\*:$/gm,
        /^\*\*Eligible item\*\*:$/gm,
        /^\*\*Store epoch\*\*:$/gm,
      ]) {
        expect(ingestionGlossary.match(heading)).toHaveLength(1);
      }
      expect(
        existsSync(
          join(
            root,
            "docs/adr/0008-erasure-raises-the-store-epoch-and-keeps-no-mark.md",
          ),
        ),
      ).toBe(true);
      const relationshipsRef = readFileSync(
        join(root, "skills/wiki/references/relationships.md"),
        "utf8",
      );
      expect(relationshipsRef).toContain("danglingLocators");
    },
    testTimeoutForCommands(6),
  );
});
