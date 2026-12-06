import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { partyKey } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "./fixtures/consumer.ts";
import type { ObservedFinding } from "./support/family-wiki.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  personNote,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import type { LeakValue } from "./support/output-checks.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const secretText = "fictional-secret-for-spec-h-check-7-family-check-test";
const secretBytes = new TextEncoder().encode(secretText);
const secretHex = Buffer.from(secretBytes).toString("hex");
const secretBase64 = Buffer.from(secretBytes).toString("base64");
const handleDeleted = "+15550192837";
const handleOutOfRange = "out-of-range@example.test";
const handleDated = "dated-missing@example.test";
const handleNoItems = "no-items@example.test";

function mustPartyKey(handle: string, kind: "phone" | "email"): string {
  const outcome =
    kind === "phone"
      ? partyKey({
          handle,
          kind: "phone",
          defaultCallingCode: "+1",
          secret: secretBytes,
        })
      : partyKey({
          handle,
          kind: "email",
          secret: secretBytes,
        });
  if (!outcome.ok) {
    throw new Error(`Expected valid party key for ${kind}.`);
  }
  return outcome.key;
}

const partyDeleted = mustPartyKey(handleDeleted, "phone");
const partyOutOfRange = mustPartyKey(handleOutOfRange, "email");
const partyDated = mustPartyKey(handleDated, "email");
const partyNoItems = mustPartyKey(handleNoItems, "email");

const secretLeakValues: readonly LeakValue[] = [
  { label: "secretText", value: secretText },
  { label: "secretHex", value: secretHex },
  { label: "secretBase64", value: secretBase64 },
];

const checkSevenLeakValues: readonly LeakValue[] = [
  { label: "partyDeleted", value: partyDeleted },
  { label: "partyOutOfRange", value: partyOutOfRange },
  { label: "partyNoItems", value: partyNoItems },
  { label: "handleDeleted", value: handleDeleted },
  { label: "handleOutOfRange", value: handleOutOfRange },
  { label: "handleNoItems", value: handleNoItems },
  ...secretLeakValues,
];

const datedRowLeakValues: readonly LeakValue[] = [
  { label: "partyDated", value: partyDated },
  { label: "handleDated", value: handleDated },
  ...secretLeakValues,
];

type FamilyCheckOutput =
  | { readonly kind: "in-process"; readonly envelope: unknown }
  | {
      readonly kind: "process";
      readonly stdout: string;
      readonly stderr: string;
      readonly envelope?: unknown;
    };

function scanFamilyCheckOutput(input: {
  readonly output: FamilyCheckOutput;
  readonly leakValues: readonly LeakValue[];
  readonly context: string;
}): void {
  switch (input.output.kind) {
    case "in-process":
      expectNoLeak(JSON.stringify(input.output.envelope), input.leakValues, {
        context: `${input.context} envelope`,
      });
      return;
    case "process":
      expectNoLeak(input.output.stdout, input.leakValues, {
        context: `${input.context} stdout`,
      });
      expectNoLeak(input.output.stderr, input.leakValues, {
        context: `${input.context} stderr`,
      });
      if (input.output.envelope !== undefined) {
        expectNoLeak(JSON.stringify(input.output.envelope), input.leakValues, {
          context: `${input.context} envelope`,
        });
      }
      return;
    default: {
      const unhandled: never = input.output;
      return unhandled;
    }
  }
}

type FamilyCheckData = {
  readonly notes: number;
  readonly findings: readonly ObservedFinding[];
  readonly noteNameNotApplicable: number;
};

function parseObservedFindings(raw: unknown): readonly ObservedFinding[] {
  expect(Array.isArray(raw)).toBe(true);
  if (!Array.isArray(raw)) return [];
  return raw.map((entry, index) =>
    readObject(entry, `findings[${String(index)}]`, (record, path) => ({
      path: readString(record["path"], `${path}.path`),
      check: readString(record["check"], `${path}.check`),
      kind: readString(record["kind"], `${path}.kind`),
      detail: readString(record["detail"], `${path}.detail`),
    })),
  );
}

function readCount(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Expected finite number at ${path}`);
  }
  return value;
}

function readFamilyCheckData(raw: unknown): FamilyCheckData {
  return readObject(raw, "familyCheck.data", (record, path) => ({
    notes: readCount(record["notes"], `${path}.notes`),
    findings: parseObservedFindings(record["findings"]),
    noteNameNotApplicable: readCount(
      record["noteNameNotApplicable"],
      `${path}.noteNameNotApplicable`,
    ),
  }));
}

function partyChatItem(
  id: string,
  party: string,
  occurred: string,
): Readonly<Record<string, unknown>> {
  return {
    id,
    kind: "interaction",
    party,
    locator: `chat:${id}`,
    occurred,
    channel: "direct",
  };
}

function writePeopleList(wiki: string, rows: readonly unknown[]): void {
  writeFileSync(
    join(wiki, "people-list.json"),
    `${JSON.stringify({ version: 1, rows }, null, 2)}\n`,
  );
}

async function seedCheckSevenWorld(): Promise<{
  readonly stateHome: string;
  readonly wiki: string;
  readonly deletedNotePath: string;
}> {
  const stateHome = newStateHome();
  const wiki = ingestionWiki({
    notes: {
      "wiki/people/ada-example.md": personNote(
        "person_ada_example",
        "Ada Example",
      ),
      "wiki/people/deleted-example.md": personNote(
        "person_deleted_example",
        "Deleted Example",
      ),
    },
  });
  const deletedNotePath = join(wiki, "wiki/people/deleted-example.md");

  const batch = chatBatch(
    [
      chatItem("rec-1", {
        record: "person_deleted_example",
        locator: "chat:rec-1",
        occurred: "2025-11-05T10:00:00Z",
      }),
      chatItem("rec-2", {
        record: "person_deleted_example",
        locator: "chat:rec-2",
        occurred: "2025-11-06T10:00:00Z",
      }),
      partyChatItem("party-del-1", partyDeleted, "2025-11-07T10:00:00Z"),
      partyChatItem("party-del-2", partyDeleted, "2025-11-08T10:00:00Z"),
      partyChatItem("party-del-3", partyDeleted, "2025-11-09T10:00:00Z"),
      partyChatItem(
        "party-out-before",
        partyOutOfRange,
        "2025-10-15T10:00:00Z",
      ),
      partyChatItem(
        "party-out-through",
        partyOutOfRange,
        "2025-12-01T00:00:00Z",
      ),
    ],
    {
      window: {
        from: "2025-10-01T00:00:00Z",
        through: "2025-12-15T00:00:00Z",
      },
      records: ["person_deleted_example"],
      parties: [partyDeleted, partyOutOfRange],
    },
  );

  const pushOutcome = await runFixtureInProcess(
    stateHome,
    pushArguments(wiki, batch),
  );
  expect(pushOutcome.kind).toBe("envelope");
  if (pushOutcome.kind === "envelope") {
    expect(pushOutcome.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
  }

  rmSync(deletedNotePath);
  writePeopleList(wiki, [
    { party: partyDeleted, record: "person_deleted_example" },
    {
      party: partyOutOfRange,
      record: "person_out_of_range",
      from: "2025-11-01T00:00:00Z",
      through: "2025-12-01T00:00:00Z",
    },
    { party: partyNoItems, record: "person_no_items" },
  ]);

  return { stateHome, wiki, deletedNotePath };
}

describe("spec H check 7: people-list-record-missing findings in family check", () => {
  test(
    "reports people-list-record-missing beside orphaned-items with separate counts in JSON and plain output, reads no clock, ignores out-of-range rows, and clears once filed",
    async () => {
      const { stateHome, wiki, deletedNotePath } = await seedCheckSevenWorld();
      const storePath = storePathIn(stateHome);
      const bytesBefore = readFileSync(storePath);

      const noClockCli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        familyClock: () => {
          throw new Error("family check must not read a clock");
        },
        ingestionClock: () => {
          throw new Error("family check must not read the ingestion clock");
        },
      });

      const inProcess = await noClockCli.inProcess([
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(inProcess.kind).toBe("envelope");
      if (inProcess.kind !== "envelope") return;
      scanFamilyCheckOutput({
        output: { kind: "in-process", envelope: inProcess.envelope },
        leakValues: checkSevenLeakValues,
        context: "spec H check 7 in-process",
      });
      expect(inProcess.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");

      const checkData = readFamilyCheckData(inProcess.envelope.result.data);
      const itemStoreFindings = checkData.findings.filter(
        (finding) => finding.check === "item-store",
      );
      expect(itemStoreFindings).toEqual([
        {
          path: "wiki/",
          check: "item-store",
          kind: "orphaned-items",
          detail:
            'Record "person_deleted_example" has 2 orphaned items and no filed note of an enabled family. Repair: file a note with that record ID again.',
        },
        {
          path: "wiki/",
          check: "item-store",
          kind: "people-list-record-missing",
          detail:
            'People list row points to record "person_deleted_example", which has 3 party-keyed items and no filed note of an enabled family. Repair: file a note with that record ID or update people-list.json.',
        },
      ]);
      expect(readFileSync(storePath)).toEqual(bytesBefore);

      const jsonRun = runFixtureProcess(stateHome, [
        "family",
        "check",
        "--wiki",
        wiki,
        "--json",
      ]);
      expect(jsonRun.exitCode).toBe(0);
      const processEnvelope = parseProcessEnvelope(jsonRun);
      scanFamilyCheckOutput({
        output: {
          kind: "process",
          stdout: jsonRun.stdout,
          stderr: jsonRun.stderr,
          envelope: processEnvelope,
        },
        leakValues: checkSevenLeakValues,
        context: "spec H check 7 json",
      });
      expect(jsonRun.stderr).toBe("");
      const processResult = readObject(
        processEnvelope["result"],
        "familyCheck.result",
        (record) => record,
      );
      expect(readFamilyCheckData(processResult["data"])).toEqual(checkData);

      const plainRun = runFixtureProcess(stateHome, [
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(plainRun.exitCode).toBe(0);
      scanFamilyCheckOutput({
        output: {
          kind: "process",
          stdout: plainRun.stdout,
          stderr: plainRun.stderr,
        },
        leakValues: checkSevenLeakValues,
        context: "spec H check 7 plain",
      });
      expect(plainRun.stderr).toBe("");
      expect(plainRun.stdout).toContain("people-list-record-missing");
      expect(plainRun.stdout).toContain("orphaned-items");
      expectPlainCovers(checkData, plainRun.stdout, {
        omit: ["noteNameNotApplicable"],
        allowPlainLines: [inProcess.envelope.message],
        context: "family check people-list-record-missing plain",
      });
      expect(readFileSync(storePath)).toEqual(bytesBefore);

      writeFileSync(
        deletedNotePath,
        personNote("person_deleted_example", "Deleted Example"),
      );
      const afterRefile = await noClockCli.inProcess([
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(afterRefile.kind).toBe("envelope");
      if (afterRefile.kind !== "envelope") return;
      scanFamilyCheckOutput({
        output: { kind: "in-process", envelope: afterRefile.envelope },
        leakValues: checkSevenLeakValues,
        context: "spec H check 7 after-refile",
      });
      expect(afterRefile.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      const refiledData = readFamilyCheckData(afterRefile.envelope.result.data);
      expect(
        refiledData.findings.filter(
          (finding) => finding.check === "item-store",
        ),
      ).toEqual([]);
      expect(readFileSync(storePath)).toEqual(bytesBefore);
    },
    testTimeoutForCommands(2),
  );

  test("dated row positive control: fires when event time is inside [from, through) and clears when narrowed to exclude it", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
      },
    });
    const batch = chatBatch(
      [partyChatItem("dated-1", partyDated, `${fixedTestDay}T10:00:00Z`)],
      {
        window: {
          from: `${fixedTestDay}T00:00:00Z`,
          through: "2026-06-16T00:00:00Z",
        },
        records: [],
        parties: [partyDated],
      },
    );
    const pushOutcome = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, batch),
    );
    expect(pushOutcome.kind).toBe("envelope");
    if (pushOutcome.kind === "envelope") {
      expect(pushOutcome.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    }

    writePeopleList(wiki, [
      {
        party: partyDated,
        record: "person_dated_missing",
        from: `${fixedTestDay}T00:00:00Z`,
        through: "2026-06-16T00:00:00Z",
      },
    ]);
    const coveredOutcome = await runFixtureInProcess(stateHome, [
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(coveredOutcome.kind).toBe("envelope");
    if (coveredOutcome.kind !== "envelope") return;
    scanFamilyCheckOutput({
      output: { kind: "in-process", envelope: coveredOutcome.envelope },
      leakValues: datedRowLeakValues,
      context: "spec H check 7 dated-row covered",
    });
    const coveredFindings = readFamilyCheckData(
      coveredOutcome.envelope.result.data,
    ).findings.filter((finding) => finding.check === "item-store");
    expect(coveredFindings).toEqual([
      {
        path: "wiki/",
        check: "item-store",
        kind: "people-list-record-missing",
        detail:
          'People list row points to record "person_dated_missing", which has 1 party-keyed item and no filed note of an enabled family. Repair: file a note with that record ID or update people-list.json.',
      },
    ]);

    writePeopleList(wiki, [
      {
        party: partyDated,
        record: "person_dated_missing",
        from: `${fixedTestDay}T00:00:00Z`,
        through: `${fixedTestDay}T10:00:00Z`,
      },
    ]);
    const excludedOutcome = await runFixtureInProcess(stateHome, [
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(excludedOutcome.kind).toBe("envelope");
    if (excludedOutcome.kind !== "envelope") return;
    scanFamilyCheckOutput({
      output: { kind: "in-process", envelope: excludedOutcome.envelope },
      leakValues: datedRowLeakValues,
      context: "spec H check 7 dated-row excluded",
    });
    const excludedFindings = readFamilyCheckData(
      excludedOutcome.envelope.result.data,
    ).findings.filter((finding) => finding.check === "item-store");
    expect(excludedFindings).toEqual([]);
  });
});

describe("spec H check 9: family check leaks no party key, handle or secret", () => {
  test(
    "in-process JSON, real-process JSON and real-process plain outputs hold no party key, handle or secret bytes",
    async () => {
      const { stateHome, wiki } = await seedCheckSevenWorld();
      const leakValues = [
        { label: "partyDeleted", value: partyDeleted },
        { label: "partyOutOfRange", value: partyOutOfRange },
        { label: "partyNoItems", value: partyNoItems },
        { label: "handleDeleted", value: handleDeleted },
        { label: "handleOutOfRange", value: handleOutOfRange },
        { label: "handleNoItems", value: handleNoItems },
        { label: "secretText", value: secretText },
      ] as const;

      const inProcess = await runFixtureInProcess(stateHome, [
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(inProcess.kind).toBe("envelope");
      if (inProcess.kind !== "envelope") return;
      expectNoLeak(JSON.stringify(inProcess.envelope), leakValues, {
        context: "family check in-process envelope",
      });

      const jsonRun = runFixtureProcess(stateHome, [
        "family",
        "check",
        "--wiki",
        wiki,
        "--json",
      ]);
      expect(jsonRun.exitCode).toBe(0);
      expectNoLeak(jsonRun.stdout, leakValues, {
        context: "family check json stdout",
      });
      expectNoLeak(jsonRun.stderr, leakValues, {
        context: "family check json stderr",
      });

      const plainRun = runFixtureProcess(stateHome, [
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(plainRun.exitCode).toBe(0);
      expectNoLeak(plainRun.stdout, leakValues, {
        context: "family check plain stdout",
      });
      expectNoLeak(plainRun.stderr, leakValues, {
        context: "family check plain stderr",
      });
    },
    testTimeoutForCommands(2),
  );
});
