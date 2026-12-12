import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { readObject, readString } from "./support/json.ts";
import {
  ingestionWiki,
  newStateHome,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import {
  putFixtureBlock,
  readFamilyCheckFindings,
  surfaceForSinglePerson,
} from "./support/seal-check.ts";

type WrittenTimeCase = {
  readonly label: string;
  readonly appearance: "command" | "generated";
  readonly writtenOn?: string;
  readonly writtenAt?: string;
  readonly expectedWrittenAt: string;
};

const nonTodayCases: readonly WrittenTimeCase[] = [
  {
    label: "command with explicit UTC --written-at on a past leap day",
    appearance: "command",
    writtenAt: "2024-02-29T14:30:00Z",
    expectedWrittenAt: "2024-02-29T14:30:00Z",
  },
  {
    label: "generated with explicit UTC --written-at on a past leap day",
    appearance: "generated",
    writtenAt: "2024-02-29T14:30:00Z",
    expectedWrittenAt: "2024-02-29T14:30:00Z",
  },
  {
    label:
      "command with offset --written-at crossing UTC midnight onto a future year",
    appearance: "command",
    writtenAt: "2025-12-31T23:30:00-02:00",
    expectedWrittenAt: "2025-12-31T23:30:00-02:00",
  },
  {
    label:
      "generated with offset --written-at crossing UTC midnight onto a future year",
    appearance: "generated",
    writtenAt: "2025-12-31T23:30:00-02:00",
    expectedWrittenAt: "2025-12-31T23:30:00-02:00",
  },
  {
    label: "command deriving writtenAt from date-only --written-on",
    appearance: "command",
    writtenOn: "2025-01-15",
    expectedWrittenAt: "2025-01-15T00:00:00.000Z",
  },
  {
    label: "generated deriving writtenAt from minute --written-on",
    appearance: "generated",
    writtenOn: "2025-01-15T08:45",
    expectedWrittenAt: "2025-01-15T08:45:00.000Z",
  },
  {
    label: "command deriving writtenAt from offset instant --written-on",
    appearance: "command",
    writtenOn: "2025-01-15T08:45:30+02:00",
    expectedWrittenAt: "2025-01-15T06:45:30.000Z",
  },
];

type RefusedWrittenTimeCase = {
  readonly label: string;
  readonly flag: "--written-on" | "--written-at";
  readonly value: string;
  readonly expectedCause: string;
};

const refusedTimeCases: readonly RefusedWrittenTimeCase[] = [
  {
    label: "time-zone-less seconds on --written-on",
    flag: "--written-on",
    value: "2025-01-15T08:45:30",
    expectedCause: "missing timezone offset",
  },
  {
    label: "time-zone-less seconds on --written-at",
    flag: "--written-at",
    value: "2025-01-15T08:45:30",
    expectedCause: "missing timezone offset",
  },
  {
    label: "malformed --written-on",
    flag: "--written-on",
    value: "not-a-date",
    expectedCause: "unrecognized date or instant format",
  },
  {
    label: "malformed --written-at",
    flag: "--written-at",
    value: "not-a-date",
    expectedCause: "unrecognized date or instant format",
  },
  {
    label: "impossible calendar date on --written-on",
    flag: "--written-on",
    value: "2025-02-30",
    expectedCause: "out-of-range date or time component",
  },
  {
    label: "out-of-range hour on --written-at",
    flag: "--written-at",
    value: "2025-01-15T25:00:00Z",
    expectedCause: "out-of-range date or time component",
  },
];

describe("fixture-block put --written-at", () => {
  test("writes a command block with --written-at on a day other than today and passes family check without reading the wall clock", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const pastInstant = "2024-02-29T14:30:00Z";
    const putRun = await cli.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "2024-02 February",
      "--plain",
      "### 2024-02 February\nStamped with an explicit past instant.",
      "--appearance",
      "command",
      "--written-on",
      "2024-02-29",
      "--written-at",
      pastInstant,
      "--fields",
      "counted=1",
    ]);
    expect(putRun.kind).toBe("envelope");
    if (putRun.kind !== "envelope") return;
    expect(putRun.exitCode, putRun.envelope.message).toBe(0);

    const store = readItemStore(storeSelectionIn(stateHome));
    expect(store.kind).toBe("ok");
    if (store.kind !== "ok") return;
    expect(store.value.blockEntries).toHaveLength(1);
    expect(store.value.blockEntries[0]?.writtenAt).toBe(pastInstant);

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") return;
    expect(checkRun.exitCode, checkRun.envelope.message).toBe(0);
    expect(readFamilyCheckFindings(checkRun.envelope.result.data)).toEqual([]);
  });

  test.each(nonTodayCases)(
    "class of non-today written times: $label",
    async (testCase) => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const surface = surfaceForSinglePerson(true);
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        noteSurface: () => surface,
        commandOwnedSections: ["Fixture blocks"],
      });

      await putFixtureBlock(cli, wiki, {
        key: "2025-01 January",
        plain: "### 2025-01 January\nFixed instant block.",
        appearance: testCase.appearance,
        ...(testCase.writtenOn === undefined
          ? {}
          : { writtenOn: testCase.writtenOn }),
        ...(testCase.writtenAt === undefined
          ? {}
          : { writtenAt: testCase.writtenAt }),
      });

      const store = readItemStore(storeSelectionIn(stateHome));
      expect(store.kind).toBe("ok");
      if (store.kind !== "ok") return;
      expect(store.value.blockEntries).toHaveLength(1);
      expect(store.value.blockEntries[0]?.writtenAt).toBe(
        testCase.expectedWrittenAt,
      );

      const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
      expect(checkRun.kind).toBe("envelope");
      if (checkRun.kind !== "envelope") return;
      expect(checkRun.exitCode, checkRun.envelope.message).toBe(0);
      expect(readFamilyCheckFindings(checkRun.envelope.result.data)).toEqual(
        [],
      );
    },
  );

  test.each(refusedTimeCases)(
    "refuses invalid written time before writing: $label",
    async (testCase) => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const surface = surfaceForSinglePerson(true);
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        noteSurface: () => surface,
        commandOwnedSections: ["Fixture blocks"],
      });

      const putRun = await cli.inProcess([
        "fixture-block",
        "put",
        "--wiki",
        wiki,
        "--record",
        "person_ada_example",
        "--key",
        "2025-01 January",
        "--plain",
        "### 2025-01 January\nShould be refused before writing.",
        "--appearance",
        "command",
        testCase.flag,
        testCase.value,
      ]);
      expect(putRun.kind).toBe("envelope");
      if (putRun.kind !== "envelope") return;
      expect(putRun.exitCode, putRun.envelope.message).not.toBe(0);
      expect(putRun.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(putRun.envelope.message).toContain(testCase.flag);
      expect(putRun.envelope.message).toContain(testCase.expectedCause);
      expect(putRun.envelope.message).toContain("Repair:");
      expect(putRun.envelope.message).toContain("YYYY-MM-DD");
      expect(putRun.envelope.message).toContain("YYYY-MM-DDTHH:MM");
      expect(putRun.envelope.message).toContain("Z or +HH:MM/-HH:MM");

      const store = readItemStore(storeSelectionIn(stateHome));
      expect(store.kind).not.toBe("ok");
      const readBack = await surface.read(
        "person_ada_example",
        "Fixture blocks",
      );
      expect(readBack.kind).toBe("read");
      if (readBack.kind !== "read") return;
      expect(readBack.note.blocks).toEqual([]);
    },
  );

  test("--written-on help documents that --written-at overrides it for a generated appearance", async () => {
    const stateHome = newStateHome();
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const helpRun = await cli.inProcess(["fixture-block", "put", "--help"]);
    expect(helpRun.kind).toBe("envelope");
    if (helpRun.kind !== "envelope") return;
    expect(helpRun.exitCode, helpRun.envelope.message).toBe(0);
    const helpData = readObject(
      helpRun.envelope.result.data,
      "help data",
      (record) => ({
        input: readObject(record["input"], "help input", (inputRecord) => ({
          options: inputRecord["options"],
        })),
      }),
    );
    const rawOptions = helpData.input.options;
    expect(Array.isArray(rawOptions)).toBe(true);
    if (!Array.isArray(rawOptions)) return;
    const options = rawOptions.map((entry: unknown, index) =>
      readObject(entry, `help option[${String(index)}]`, (fields) => ({
        name: readString(fields["name"], "option.name"),
        summary: readString(fields["summary"], "option.summary"),
      })),
    );
    const writtenOnEntry = options.find(
      (entry) => entry.name === "--written-on",
    );
    expect(writtenOnEntry).toBeDefined();
    expect(writtenOnEntry?.summary).toContain(
      "--written-at overrides it for a generated appearance",
    );
  });

  test("defaults block_entries.written_at to 2027-03-01T00:00:00.000Z when no time flag or ingestion clock is set", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const putRun = await cli.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "Default instant",
      "--plain",
      "### Default instant\nStamped without time flags or an ingestion clock.",
    ]);
    expect(putRun.kind).toBe("envelope");
    if (putRun.kind !== "envelope") return;
    expect(putRun.exitCode, putRun.envelope.message).toBe(0);

    const database = new Database(storePathIn(stateHome), { readonly: true });
    try {
      const rows = database
        .query<{ readonly block_key: string; readonly written_at: string }, []>(
          "SELECT block_key, written_at FROM block_entries ORDER BY block_key",
        )
        .all();
      expect(rows).toEqual([
        {
          block_key: "Default instant",
          written_at: "2027-03-01T00:00:00.000Z",
        },
      ]);
    } finally {
      database.close();
    }
  });
});
