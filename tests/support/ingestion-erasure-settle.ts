import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseErasureRequestId } from "../../src/ingestion/erasure/rules.ts";
import { runItemStoreErasure } from "../../src/shared/item-store/erasure.ts";
import type { OnErasureStep } from "../../src/ingestion/erasure/rules.ts";
import {
  collectFilesUnder,
  countNeedleOccurrencesInFiles,
  eraseArguments,
  erasureOwnWordsBatch,
  resumeEraseArguments,
  secondErasureRequestId,
} from "./ingestion-erasure.ts";
import {
  firstStoreId,
  ingestionWiki,
  parseProcessEnvelope,
  personNote,
  pushArguments,
  runFixtureProcess,
  storeSelectionIn,
  writeBatchFile,
} from "./ingestion-wiki.ts";
import { readObject } from "./json.ts";
import { testFolder } from "./test-folder.ts";

export const combinedFixtureEnv: Readonly<Record<string, string>> = {
  FIXTURE_WIKI_RELATIONSHIP: "on",
  FIXTURE_WIKI_TIME_ZONE: "Europe/Lisbon",
  FIXTURE_WIKI_INGESTION_CLOCK: "2026-04-20T12:00:00Z",
};

export function seedRecordBatch(
  record: string,
  id: string,
  storeEpoch?: number,
) {
  return erasureOwnWordsBatch(
    [record],
    [
      {
        id,
        record,
        locator: `reflection:${id}`,
        occurred: "2026-04-02T10:00:00Z",
        text: "Spec G check 7 item.",
      },
    ],
    storeEpoch === undefined ? {} : { storeEpoch },
  );
}

export function createStoreReaderWiki(record: string): {
  readonly wiki: string;
  readonly draftPath: string;
  readonly batchPath: string;
} {
  const wiki = ingestionWiki({
    notes: {
      "wiki/people/target-record.md": personNote(record),
    },
  });
  const folder = testFolder("erasure-draft-");
  const draftPath = join(folder, "draft.md");
  writeFileSync(
    draftPath,
    "---\nsummary: Target summary.\n---\n\n## Relationship\n",
  );
  const batchPath = writeBatchFile(seedRecordBatch(record, "plan-seed-1"));
  return { wiki, draftPath, batchPath };
}

export function stopErasureAtStep(input: {
  readonly stateHome: string;
  readonly requestIdText: string;
  readonly record: string;
  readonly stopAt: Parameters<OnErasureStep>[0];
  readonly operationId?: string;
  readonly storeId?: string;
  readonly beforeEachStep?: OnErasureStep;
}): void {
  const requestId = parseErasureRequestId(input.requestIdText);
  if (requestId === null) throw new Error("Invalid test requestId");
  const plannedStop = new Error(`stop-${input.stopAt}`);
  const operationId = input.operationId ?? `op-stop-${input.stopAt}`;
  let outcome: ReturnType<typeof runItemStoreErasure>;
  try {
    outcome = runItemStoreErasure({
      selection: storeSelectionIn(
        input.stateHome,
        input.storeId ?? firstStoreId,
      ),
      operationId,
      mode: {
        kind: "erase",
        requestId,
        record: input.record,
        peopleListRows: [],
      },
      onStep: (mark) => {
        input.beforeEachStep?.(mark);
        if (mark === input.stopAt) throw plannedStop;
      },
    });
  } catch (error) {
    if (error === plannedStop) return;
    throw error;
  }
  throw new Error(
    `Erasure setup ${operationId} ended as ${outcome.kind} before its planned stop at ${input.stopAt}: ${JSON.stringify(outcome)}. Repair: seed the store so the erasure reaches ${input.stopAt}, or stop at a step the erasure reaches.`,
  );
}

function storeReadingCommands(input: {
  readonly wiki: string;
  readonly record: string;
  readonly draftPath: string;
  readonly batchPath: string;
}): readonly { readonly label: string; readonly argv: readonly string[] }[] {
  const { wiki, record, draftPath, batchPath } = input;
  return [
    {
      label: "chapter plan",
      argv: ["chapter", "plan", "--wiki", wiki, "--record", record, "--json"],
    },
    {
      label: "chapter apply --draft",
      argv: [
        "chapter",
        "apply",
        "--wiki",
        wiki,
        "--record",
        record,
        "--draft",
        draftPath,
        "--json",
      ],
    },
    {
      label: "chapter apply --repair",
      argv: [
        "chapter",
        "apply",
        "--wiki",
        wiki,
        "--record",
        record,
        "--repair",
        "--json",
      ],
    },
    {
      label: "item-store summary",
      argv: ["item-store", "summary", "--wiki", wiki, "--json"],
    },
    {
      label: "ingestion-batch plan",
      argv: [
        "ingestion-batch",
        "plan",
        "--wiki",
        wiki,
        "--batch",
        batchPath,
        "--json",
      ],
    },
    {
      label: "family check",
      argv: ["family", "check", "--wiki", wiki, "--json"],
    },
  ];
}

function runRefusedRoute(input: {
  readonly stateHome: string;
  readonly argv: readonly string[];
  readonly label: string;
  readonly expectedCauseCode: string;
  readonly expectedData: unknown;
  readonly forbiddenRecordId?: string;
}): Record<string, unknown> {
  const run = runFixtureProcess(input.stateHome, input.argv, {
    extraEnv: combinedFixtureEnv,
  });
  expect(
    run.exitCode,
    `${input.label} exitCode: ${run.stderr}${run.stdout}`,
  ).toBe(3);
  if (input.forbiddenRecordId !== undefined) {
    expect(run.stdout, `${input.label} stdout leak`).not.toContain(
      input.forbiddenRecordId,
    );
    expect(run.stderr, `${input.label} stderr leak`).not.toContain(
      input.forbiddenRecordId,
    );
  }
  const envelope = parseProcessEnvelope(run);
  expect(envelope["result"], `${input.label} causeCode`).toMatchObject({
    causeCode: input.expectedCauseCode,
    data: input.expectedData,
  });
  return envelope;
}

function assertPendingErasureRoute(input: {
  readonly stateHome: string;
  readonly argv: readonly string[];
  readonly requestId: string;
  readonly label: string;
  readonly forbiddenRecordId?: string;
}): void {
  const envelope = runRefusedRoute({
    stateHome: input.stateHome,
    argv: input.argv,
    label: input.label,
    expectedCauseCode: "DOMAIN_INGESTION_ERASURE_PENDING",
    expectedData: { requestId: input.requestId },
    ...(input.forbiddenRecordId === undefined
      ? {}
      : { forbiddenRecordId: input.forbiddenRecordId }),
  });
  expect(String(envelope["message"]), `${input.label} message`).toContain(
    `ingestion-batch push --wiki <root> --resume-erase ${input.requestId}`,
  );
}

export function assertAllPendingRefusals(input: {
  readonly stateHome: string;
  readonly wiki: string;
  readonly record: string;
  readonly draftPath: string;
  readonly batchPath: string;
  readonly requestId: string;
}): void {
  const readers = storeReadingCommands(input);
  for (const route of readers) {
    assertPendingErasureRoute({
      stateHome: input.stateHome,
      argv: route.argv,
      requestId: input.requestId,
      label: route.label,
    });
  }
  const pushModes = [
    {
      label: "push --batch",
      argv: [
        ...pushArguments(
          input.wiki,
          seedRecordBatch(input.record, "blocked-batch"),
        ),
        "--json",
      ],
    },
    {
      label: "push --erase",
      argv: [
        ...eraseArguments(input.wiki, {
          version: 1,
          requestId: secondErasureRequestId,
          record: input.record,
        }),
        "--json",
      ],
    },
    {
      label: "push --resume-erase wrong id",
      argv: [
        ...resumeEraseArguments(input.wiki, secondErasureRequestId),
        "--json",
      ],
    },
  ];
  for (const mode of pushModes) {
    assertPendingErasureRoute({
      stateHome: input.stateHome,
      argv: mode.argv,
      requestId: input.requestId,
      label: mode.label,
      forbiddenRecordId: input.record,
    });
  }
}

function assertBelowFloorRoute(input: {
  readonly stateHome: string;
  readonly argv: readonly string[];
  readonly label: string;
  readonly storePath: string;
  readonly beforeBytes: Buffer;
  readonly forbiddenRecordId?: string;
}): void {
  runRefusedRoute({
    stateHome: input.stateHome,
    argv: input.argv,
    label: input.label,
    expectedCauseCode: "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
    expectedData: null,
    ...(input.forbiddenRecordId === undefined
      ? {}
      : { forbiddenRecordId: input.forbiddenRecordId }),
  });
  expect(readFileSync(input.storePath).equals(input.beforeBytes)).toBe(true);
}

export function assertAllBelowFloorRefusals(input: {
  readonly stateHome: string;
  readonly wiki: string;
  readonly record: string;
  readonly draftPath: string;
  readonly batchPath: string;
  readonly storePath: string;
  readonly beforeBytes: Buffer;
  readonly requestId: string;
}): void {
  for (const route of storeReadingCommands(input)) {
    assertBelowFloorRoute({
      stateHome: input.stateHome,
      argv: route.argv,
      label: route.label,
      storePath: input.storePath,
      beforeBytes: input.beforeBytes,
    });
  }
  const pushModes = [
    {
      label: "push --batch",
      argv: [
        ...pushArguments(
          input.wiki,
          seedRecordBatch(input.record, "floor-batch", 1),
        ),
        "--json",
      ],
    },
    {
      label: "push --erase",
      argv: [
        ...eraseArguments(input.wiki, {
          version: 1,
          requestId: input.requestId,
          record: input.record,
        }),
        "--json",
      ],
    },
    {
      label: "push --resume-erase",
      argv: [...resumeEraseArguments(input.wiki, input.requestId), "--json"],
    },
  ];
  for (const mode of pushModes) {
    assertBelowFloorRoute({
      stateHome: input.stateHome,
      argv: mode.argv,
      label: mode.label,
      storePath: input.storePath,
      beforeBytes: input.beforeBytes,
      forbiddenRecordId: input.record,
    });
  }
}

export function readStateReportJson(stateHome: string): {
  readonly message: string;
  readonly unfinished: readonly Record<string, unknown>[];
  readonly pendingErasures: readonly Record<string, unknown>[];
  readonly storeConditions: readonly Record<string, unknown>[];
} {
  const run = runFixtureProcess(stateHome, ["state", "report", "--json"], {
    extraEnv: combinedFixtureEnv,
  });
  expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(0);
  const envelope = parseProcessEnvelope(run);
  const result = readObject(
    envelope["result"],
    "state report result",
    (v) => v,
  );
  const data = readObject(result["data"], "state report data", (v) => v);
  const toRecords = (raw: unknown, label: string) => {
    expect(Array.isArray(raw), `${label} list must be an array`).toBe(true);
    if (!Array.isArray(raw)) {
      throw new Error(`Expected ${label} list to be an array.`);
    }
    return raw.map((entry) => readObject(entry, label, (v) => v));
  };
  return {
    message: String(envelope["message"]),
    unfinished: toRecords(data["unfinished"], "unfinished entry"),
    pendingErasures: toRecords(data["pendingErasures"], "pending erasure"),
    storeConditions: toRecords(data["storeConditions"], "store condition"),
  };
}

export function assertAllFiveStoreReadersSucceed(input: {
  readonly stateHome: string;
  readonly wiki: string;
  readonly record: string;
  readonly draftPath: string;
  readonly batchPath: string;
}): void {
  const readers = [
    {
      label: "chapter plan",
      argv: [
        "chapter",
        "plan",
        "--wiki",
        input.wiki,
        "--record",
        input.record,
        "--json",
      ],
    },
    {
      label: "chapter apply --repair",
      argv: [
        "chapter",
        "apply",
        "--wiki",
        input.wiki,
        "--record",
        input.record,
        "--repair",
        "--json",
      ],
    },
    {
      label: "item-store summary",
      argv: ["item-store", "summary", "--wiki", input.wiki, "--json"],
    },
    {
      label: "ingestion-batch plan",
      argv: [
        "ingestion-batch",
        "plan",
        "--wiki",
        input.wiki,
        "--batch",
        input.batchPath,
        "--json",
      ],
    },
    {
      label: "family check",
      argv: ["family", "check", "--wiki", input.wiki, "--json"],
    },
  ];
  for (const route of readers) {
    const run = runFixtureProcess(input.stateHome, route.argv, {
      extraEnv: combinedFixtureEnv,
    });
    expect(
      run.exitCode,
      `${route.label} should succeed: ${run.stderr}${run.stdout}`,
    ).toBe(0);
  }
}

export function expectNoLeak(input: {
  readonly texts: readonly string[];
  readonly stateHome: string;
  readonly recordId: string;
  readonly excludePaths?: readonly string[];
}): void {
  for (const text of input.texts) {
    expect(text).not.toContain(input.recordId);
  }
  const excluded = new Set(input.excludePaths ?? []);
  const files = collectFilesUnder(input.stateHome).filter(
    (filePath) => !excluded.has(filePath),
  );
  expect(countNeedleOccurrencesInFiles(files, input.recordId)).toBe(0);
}
