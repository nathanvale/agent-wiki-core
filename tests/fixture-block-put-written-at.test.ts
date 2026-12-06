import { describe, expect, test } from "bun:test";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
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
    expect(putRun.exitCode).toBe(0);

    const store = readItemStore(storeSelectionIn(stateHome));
    expect(store.kind).toBe("ok");
    if (store.kind !== "ok") return;
    expect(store.value.blockEntries).toHaveLength(1);
    expect(store.value.blockEntries[0]?.writtenAt).toBe(pastInstant);

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") return;
    expect(checkRun.exitCode).toBe(0);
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
      expect(checkRun.exitCode).toBe(0);
      expect(readFamilyCheckFindings(checkRun.envelope.result.data)).toEqual(
        [],
      );
    },
  );
});
