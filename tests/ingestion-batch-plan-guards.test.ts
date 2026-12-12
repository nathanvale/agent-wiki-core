import { describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { mustPartyKey } from "./support/ingestion-plan.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  planArguments,
  pushArguments,
  readPragmaUserVersion,
  runFixtureInProcess,
  runFixtureProcess,
  storeExists,
  storeFolderIn,
  storePathIn,
  writeBatchFile,
} from "./support/ingestion-wiki.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import { expectNoLeak } from "./support/output-checks.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

const fixedSecret = new Uint8Array(
  Array.from({ length: 32 }, (_, index) => index + 11),
);
const secretHex = Buffer.from(fixedSecret).toString("hex");
const secretBase64 = Buffer.from(fixedSecret).toString("base64");
const handleA = "+61 491 570 156";
const handleB = "grace.example@example.com";

const partyA = mustPartyKey("phone", handleA, fixedSecret);
const partyB = mustPartyKey("email", handleB, fixedSecret);
const formatFourFixturePath = join(
  root,
  "tests/fixtures/ingestion/receipt-arrival-store",
  `${firstStoreId}.sqlite`,
);

function validPartyBatch() {
  return {
    version: 1,
    source: "chat",
    window: {
      from: "2025-10-01T00:00:00Z",
      through: "2025-12-01T00:00:00Z",
    },
    records: [],
    parties: [partyA, partyB],
    items: [
      {
        id: "guard-a-1",
        kind: "interaction",
        party: partyA,
        locator: "chat:guard-a-1",
        occurred: "2025-10-10T09:00:00Z",
        channel: "direct",
      },
      {
        id: "guard-a-2",
        kind: "interaction",
        party: partyA,
        locator: "chat:guard-a-2",
        occurred: "2025-11-20T09:00:00Z",
        channel: "direct",
      },
      {
        id: "guard-b-1",
        kind: "interaction",
        party: partyB,
        locator: "chat:guard-b-1",
        occurred: "2025-10-15T09:00:00Z",
        channel: "direct",
      },
    ],
  };
}

function unknownRecordBatch() {
  return {
    version: 1,
    source: "chat",
    window: {
      from: "2025-10-01T00:00:00Z",
      through: "2025-10-08T00:00:00Z",
    },
    records: ["person_missing_example"],
    items: [
      {
        id: "bad-rec-1",
        kind: "interaction",
        record: "person_missing_example",
        locator: "chat:bad-rec-1",
        occurred: "2025-10-02T09:00:00Z",
        channel: "direct",
      },
    ],
  };
}

function scanFolderText(folder: string): string {
  if (!existsSync(folder)) return "";
  const chunks: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) walk(fullPath);
      else chunks.push(readFileSync(fullPath, "utf8"));
    }
  };
  walk(folder);
  return chunks.join("\n");
}

describe("spec H check 8: ingestion-batch plan clock, store lifecycle, reader refusals and unlinked rule", () => {
  test("plan reads no clock while push with the same throwing clock refuses", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
      },
    });
    const batchPath = writeBatchFile(validPartyBatch());
    const throwingClock = (): Date => {
      throw new Error("clock unavailable");
    };

    const planRun = await runFixtureInProcess(
      stateHome,
      planArguments(wiki, batchPath),
      { ingestionClock: throwingClock },
    );
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind !== "envelope") {
      throw new Error("Expected envelope from plan.");
    }
    expect(planRun.exitCode, planRun.envelope.message).toBe(0);
    const data = readObject(
      planRun.envelope.result.data,
      "plan.data",
      (record) => record,
    );
    expect(data["wouldRefuse"]).toBe(false);
    expect(data["wouldAdd"]).toBe(3);

    const pushRun = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, batchPath),
      { ingestionClock: throwingClock },
    );
    expect(pushRun.kind).toBe("envelope");
    if (pushRun.kind !== "envelope") {
      throw new Error("Expected envelope from push.");
    }
    expect(pushRun.exitCode, pushRun.envelope.message).toBe(3);
    expect(pushRun.envelope.message).toMatch(/clock/i);
  });

  test("plan never creates a missing store and never upgrades a format 4 store", async () => {
    const emptyStateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
      },
    });
    const batchPath = writeBatchFile(validPartyBatch());

    const emptyPlan = await runFixtureInProcess(
      emptyStateHome,
      planArguments(wiki, batchPath),
    );
    expect(emptyPlan.kind).toBe("envelope");
    if (emptyPlan.kind !== "envelope") {
      throw new Error("Expected envelope from empty-store plan.");
    }
    expect(emptyPlan.exitCode, emptyPlan.envelope.message).toBe(0);
    expect(storeExists(emptyStateHome)).toBe(false);

    const formatFourStateHome = newStateHome();
    mkdirSync(storeFolderIn(formatFourStateHome), { recursive: true });
    const targetPath = storePathIn(formatFourStateHome, firstStoreId);
    copyFileSync(formatFourFixturePath, targetPath);
    const bytesBefore = readFileSync(targetPath);
    expect(readPragmaUserVersion(targetPath)).toBe(4);

    const formatFourPlan = await runFixtureInProcess(
      formatFourStateHome,
      planArguments(wiki, batchPath),
    );
    expect(formatFourPlan.kind).toBe("envelope");
    if (formatFourPlan.kind !== "envelope") {
      throw new Error("Expected envelope from format 4 plan.");
    }
    expect(formatFourPlan.exitCode, formatFourPlan.envelope.message).toBe(0);
    expect(readPragmaUserVersion(targetPath)).toBe(4);
    expect(readFileSync(targetPath)).toEqual(bytesBefore);
  });

  test("reader refusals win over wouldRefuse: corrupt store, invalid people list and invalid identity file", async () => {
    const badBatchPath = writeBatchFile(unknownRecordBatch());

    const corruptStateHome = newStateHome();
    const corruptWiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
      },
    });
    mkdirSync(storeFolderIn(corruptStateHome), { recursive: true });
    writeFileSync(
      storePathIn(corruptStateHome, firstStoreId),
      "not-a-sqlite-database",
    );
    const corruptRun = await runFixtureInProcess(
      corruptStateHome,
      planArguments(corruptWiki, badBatchPath),
    );
    expect(corruptRun.kind).toBe("envelope");
    if (corruptRun.kind !== "envelope") {
      throw new Error("Expected envelope for corrupt store.");
    }
    expect(corruptRun.exitCode, corruptRun.envelope.message).toBe(3);
    expect(corruptRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );

    const overlapStateHome = newStateHome();
    const overlapWiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
      },
    });
    writeFileSync(
      join(overlapWiki, "people-list.json"),
      JSON.stringify({
        version: 1,
        rows: [
          {
            party: partyA,
            record: "person_ada_example",
            through: "2025-11-20T00:00:00Z",
          },
          {
            party: partyA,
            record: "person_ada_example",
            from: "2025-11-15T00:00:00Z",
          },
        ],
      }),
    );
    const overlapRun = await runFixtureInProcess(
      overlapStateHome,
      planArguments(overlapWiki, badBatchPath),
    );
    expect(overlapRun.kind).toBe("envelope");
    if (overlapRun.kind !== "envelope") {
      throw new Error("Expected envelope for overlapping people list.");
    }
    expect(overlapRun.exitCode, overlapRun.envelope.message).toBe(3);
    expect(overlapRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(overlapRun.envelope.message).toContain("rows.1");
    expect(overlapRun.envelope.message).toContain("overlap");

    const identityStateHome = newStateHome();
    const identityWiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
      },
    });
    writeFileSync(join(identityWiki, "item-store-id.json"), "{bad-json");
    const identityRun = await runFixtureInProcess(
      identityStateHome,
      planArguments(identityWiki, badBatchPath),
    );
    expect(identityRun.kind).toBe("envelope");
    if (identityRun.kind !== "envelope") {
      throw new Error("Expected envelope for invalid identity file.");
    }
    expect(identityRun.exitCode, identityRun.envelope.message).toBe(3);
    expect(identityRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
  });

  test("counts unlinked party keys with #273 rule: dated row covering only some items still links its key", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
      },
    });
    writeFileSync(
      join(wiki, "people-list.json"),
      JSON.stringify({
        version: 1,
        rows: [
          {
            party: partyA,
            record: "person_ada_example",
            through: "2025-11-01T00:00:00Z",
          },
        ],
      }),
    );
    const batchPath = writeBatchFile(validPartyBatch());
    const run = await runFixtureInProcess(
      stateHome,
      planArguments(wiki, batchPath),
    );
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") {
      throw new Error("Expected envelope from plan.");
    }
    expect(run.exitCode, run.envelope.message).toBe(0);
    const data = readObject(
      run.envelope.result.data,
      "plan.data",
      (record) => record,
    );
    expect(data["unlinkedPartyKeys"]).toBe(1);
  });
});

describe("spec H check 9: ingestion-batch plan leaks no handle, secret or logged party key", () => {
  test(
    "stdout, stderr and JSON envelope hold no handle or secret, and diagnostics/journal hold no party key",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada-example.md": personNote(
            "person_ada_example",
            "Ada Example",
          ),
        },
      });
      const batchPath = writeBatchFile(validPartyBatch());
      const leakValues = [
        { label: "handleA", value: handleA },
        { label: "handleB", value: handleB },
        { label: "secretHex", value: secretHex },
        { label: "secretBase64", value: secretBase64 },
      ];

      const inProcess = await runFixtureInProcess(
        stateHome,
        planArguments(wiki, batchPath),
      );
      expect(inProcess.kind).toBe("envelope");
      if (inProcess.kind !== "envelope") {
        throw new Error("Expected envelope from in-process plan.");
      }
      expectNoLeak(JSON.stringify(inProcess.envelope), leakValues, {
        context: "in-process plan JSON",
      });

      const jsonProc = runFixtureProcess(stateHome, [
        ...planArguments(wiki, batchPath),
        "--json",
      ]);
      expect(jsonProc.exitCode, `${jsonProc.stderr}${jsonProc.stdout}`).toBe(0);
      expectNoLeak(`${jsonProc.stdout}\n${jsonProc.stderr}`, leakValues, {
        context: "real-process plan JSON",
      });

      const plainProc = runFixtureProcess(
        stateHome,
        planArguments(wiki, batchPath),
      );
      expect(plainProc.exitCode, plainProc.stderr).toBe(0);
      expectNoLeak(`${plainProc.stdout}\n${plainProc.stderr}`, leakValues, {
        context: "real-process plan plain",
      });

      const stateText = scanFolderText(stateHome);
      expectNoLeak(
        stateText,
        [
          ...leakValues,
          { label: "partyA", value: partyA },
          { label: "partyB", value: partyB },
        ],
        { context: "state home after plan" },
      );

      const plantedDiagnostics = join(stateHome, "planted-diagnostics.jsonl");
      writeFileSync(
        plantedDiagnostics,
        `${JSON.stringify({ event: "planted", party: partyA })}\n`,
      );
      expect(() =>
        expectNoLeak(
          scanFolderText(stateHome),
          [{ label: "partyA", value: partyA }],
          { context: "planted diagnostics negative control" },
        ),
      ).toThrow(/Private value leaked/);
    },
    testTimeoutForCommands(3),
  );
});

describe("spec H check 10: recorded-surface.json lists fixture-wiki.ingestion-batch.plan", () => {
  test("recorded-surface.json lists fixture-wiki.ingestion-batch.plan under fixtureDiscovery", () => {
    const recorded = parseJsonRecord(
      readFileSync(join(root, "recorded-surface.json"), "utf8"),
      "recorded-surface.json",
    );
    const fixtureDiscovery = readObject(
      recorded["fixtureDiscovery"],
      "recorded-surface.json.fixtureDiscovery",
      (record) => record,
    );
    const availablePaths = fixtureDiscovery["availablePaths"];
    expect(Array.isArray(availablePaths)).toBe(true);
    expect(availablePaths).toContain("fixture-wiki.ingestion-batch.plan");
  });
});
