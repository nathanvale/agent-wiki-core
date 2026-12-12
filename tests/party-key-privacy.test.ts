import { describe, expect, test } from "bun:test";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { partyKey } from "agent-wiki-core/ingestion";
import {
  ingestionWiki,
  newStateHome,
  pushArguments,
  runFixtureProcess,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { expectNoLeak } from "./support/output-checks.ts";
import { fixedTestDay } from "./support/seal-check.ts";

const fixedSecret = new Uint8Array(
  Array.from({ length: 32 }, (_, index) => index),
);
const secretHex = Buffer.from(fixedSecret).toString("hex");
const secretBase64 = Buffer.from(fixedSecret).toString("base64");
const handleSpellings = [
  "+61 491 570 156",
  "+61491570156",
  "0491 570 156",
  "0491570156",
];

function walkFiles(folder: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(folder)) {
    const full = join(folder, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      found.push(...walkFiles(full));
    } else if (stats.isFile()) {
      found.push(full);
    }
  }
  return found.toSorted();
}

function findByteNeedle(buffer: Buffer, needles: readonly Buffer[]): number {
  for (const needle of needles) {
    const offset = buffer.indexOf(needle);
    if (offset !== -1) return offset;
  }
  return -1;
}

function scanDiagnosticsForKey(
  stateHome: string,
  key: string,
): {
  readonly diagnosticsFiles: readonly string[];
  readonly leakedFiles: readonly string[];
} {
  const keyBytes = Buffer.from(key, "utf8");
  const diagnosticsFiles = walkFiles(stateHome).filter(
    (filePath) =>
      filePath.includes("/diagnostics/") && filePath.endsWith(".jsonl"),
  );
  const leakedFiles = diagnosticsFiles.filter(
    (filePath) => readFileSync(filePath).indexOf(keyBytes) !== -1,
  );
  return { diagnosticsFiles, leakedFiles };
}

describe("spec H check 9: no handle or secret in store, state home, journal or output; no party key in diagnostics", () => {
  test("pushes built from fictional handles leak no handle or secret bytes and put no party key in diagnostics, with positive controls", () => {
    const derived = partyKey({
      kind: "phone",
      handle: handleSpellings[0] ?? "",
      defaultCallingCode: "+61",
      secret: fixedSecret,
    });
    expect(derived.ok).toBe(true);
    if (!derived.ok) return;
    const key = derived.key;

    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    writeFileSync(
      join(wiki, "people-list.json"),
      JSON.stringify({
        version: 1,
        rows: [{ party: key, record: "person_ada_example" }],
      }),
    );

    const batch = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2025-12-08T00:00:00Z",
      },
      records: [],
      parties: [key],
      items: [
        {
          id: "noleak-msg-1",
          kind: "interaction",
          party: key,
          locator: "chat:noleak-msg-1",
          occurred: "2025-12-02T09:00:00Z",
          channel: "direct",
        },
      ],
    };

    const pushEnv = {
      FIXTURE_WIKI_INGESTION: "on",
      FIXTURE_WIKI_RELATIONSHIP: "on",
      FIXTURE_WIKI_INGESTION_CLOCK: `${fixedTestDay}T10:00:00Z`,
      FIXTURE_WIKI_CLOCK: `${fixedTestDay}T12:00:00Z`,
    };
    const pushJson = runFixtureProcess(
      stateHome,
      [...pushArguments(wiki, batch), "--json"],
      { extraEnv: pushEnv },
    );
    expect(pushJson.exitCode, `${pushJson.stderr}${pushJson.stdout}`).toBe(0);

    const pushPlain = runFixtureProcess(stateHome, pushArguments(wiki, batch), {
      extraEnv: pushEnv,
    });
    expect(pushPlain.exitCode, pushPlain.stderr).toBe(0);

    const planJson = runFixtureProcess(
      stateHome,
      [
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada_example",
        "--json",
      ],
      { extraEnv: pushEnv },
    );
    expect(planJson.exitCode, `${planJson.stderr}${planJson.stdout}`).toBe(0);

    const planPlain = runFixtureProcess(
      stateHome,
      ["chapter", "plan", "--wiki", wiki, "--record", "person_ada_example"],
      { extraEnv: pushEnv },
    );
    expect(planPlain.exitCode, planPlain.stderr).toBe(0);

    const refusedBatch = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2025-12-08T00:00:00Z",
      },
      records: [],
      parties: [],
      items: [
        {
          id: "noleak-refused-1",
          kind: "interaction",
          party: key,
          locator: "chat:noleak-refused-1",
          occurred: "2025-12-03T09:00:00Z",
          channel: "direct",
        },
      ],
    };
    const refusedPush = runFixtureProcess(
      stateHome,
      [...pushArguments(wiki, refusedBatch), "--json"],
      { extraEnv: pushEnv },
    );
    expect(
      refusedPush.exitCode,
      `${refusedPush.stderr}${refusedPush.stdout}`,
    ).toBe(3);

    const textLeaks = [...handleSpellings, secretHex, secretBase64];
    for (const [label, output] of [
      ["push json stdout", pushJson.stdout],
      ["push json stderr", pushJson.stderr],
      ["push plain stdout", pushPlain.stdout],
      ["push plain stderr", pushPlain.stderr],
      ["plan json stdout", planJson.stdout],
      ["plan json stderr", planJson.stderr],
      ["plan plain stdout", planPlain.stdout],
      ["plan plain stderr", planPlain.stderr],
      ["refused push json stdout", refusedPush.stdout],
      ["refused push json stderr", refusedPush.stderr],
    ] as const) {
      expectNoLeak(output, textLeaks, { context: label });
    }

    const byteNeedles = [
      Buffer.from(fixedSecret),
      ...textLeaks.map((value) => Buffer.from(value, "utf8")),
    ];
    const storePath = storePathIn(stateHome);
    const walkedFiles = walkFiles(stateHome);
    expect(walkedFiles).toContain(storePath);
    const journalFiles = walkedFiles.filter(
      (filePath) =>
        filePath.includes("/state/operations/") &&
        (filePath.endsWith("/events") || filePath.endsWith("/intent")),
    );
    expect(journalFiles.length).toBeGreaterThan(0);

    for (const filePath of walkedFiles) {
      const bytes = readFileSync(filePath);
      expect(findByteNeedle(bytes, byteNeedles), filePath).toBe(-1);
    }
    for (const journalFile of journalFiles) {
      const bytes = readFileSync(journalFile);
      expect(bytes.indexOf(Buffer.from(key, "utf8")), journalFile).toBe(-1);
    }

    const diagnosticsScan = scanDiagnosticsForKey(stateHome, key);
    expect(diagnosticsScan.diagnosticsFiles.length).toBeGreaterThan(0);
    expect(diagnosticsScan.leakedFiles).toEqual([]);

    const controlHome = newStateHome();
    const controlWiki = ingestionWiki();
    const controlBatch = {
      version: 1,
      source: "reflection",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2025-12-08T00:00:00Z",
      },
      records: [],
      parties: [key],
      items: [
        {
          id: "control-leak-1",
          kind: "own-words",
          party: key,
          locator: "reflection:control-leak-1",
          occurred: "2025-12-02T09:00:00Z",
          text: `Control ${handleSpellings[0] ?? ""} ${secretHex}`,
        },
      ],
    };
    const controlPush = runFixtureProcess(
      controlHome,
      [...pushArguments(controlWiki, controlBatch), "--json"],
      { extraEnv: pushEnv },
    );
    expect(
      controlPush.exitCode,
      `${controlPush.stderr}${controlPush.stdout}`,
    ).toBe(0);
    const controlStorePath = storePathIn(controlHome);
    const controlStoreBytes = readFileSync(controlStorePath);
    expect(findByteNeedle(controlStoreBytes, byteNeedles)).not.toBe(-1);
    const controlWalked = walkFiles(controlHome);
    expect(controlWalked).toContain(controlStorePath);
    expect(
      controlWalked.some(
        (filePath) =>
          findByteNeedle(readFileSync(filePath), byteNeedles) !== -1,
      ),
    ).toBe(true);
    const syntheticJournalWithLeak = Buffer.from(
      `{"event":"planted","key":"${key}","handle":"${handleSpellings[0] ?? ""}"}`,
      "utf8",
    );
    expect(findByteNeedle(syntheticJournalWithLeak, byteNeedles)).not.toBe(-1);
    expect(syntheticJournalWithLeak.indexOf(Buffer.from(key, "utf8"))).not.toBe(
      -1,
    );

    const plantedDiagnosticsDir = join(
      controlHome,
      "fixture-wiki",
      "fixture-wiki",
      "diagnostics",
    );
    mkdirSync(plantedDiagnosticsDir, { recursive: true });
    const plantedDiagnosticsFile = join(plantedDiagnosticsDir, "planted.jsonl");
    writeFileSync(
      plantedDiagnosticsFile,
      `{"event":"planted","party":"${key}"}\n`,
      "utf8",
    );
    const plantedScan = scanDiagnosticsForKey(controlHome, key);
    expect(plantedScan.diagnosticsFiles).toContain(plantedDiagnosticsFile);
    expect(plantedScan.leakedFiles).toContain(plantedDiagnosticsFile);
  });
});
