import { describe, expect, test } from "bun:test";
import { originKey } from "agent-wiki-core/ingestion";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { rescueCaptureIdFor } from "../src/relationship/reflection/rules.ts";
import { writeCaptureItem } from "../src/relationship/reflection/write.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { readStoredItemSnapshots } from "../src/shared/item-store/read-items.ts";
import { parseLocalDay } from "../src/shared/local-day/rules.ts";
import type { LocalDay } from "../src/shared/local-day/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import {
  eraseRecordOk,
  firstErasureRequestId,
} from "./support/ingestion-erasure.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  planArguments,
  pushArguments,
  storeSelectionIn,
  storedIn,
} from "./support/ingestion-wiki.ts";

const secret32 = new Uint8Array(32).fill(0x3c);

const undatedDeclarations: IngestionDeclarations = {
  ...exampleDeclarationsOracle,
  sources: {
    ...exampleDeclarationsOracle.sources,
    reminders: { channels: [] },
  },
  kinds: {
    ...exampleDeclarationsOracle.kinds,
    followup: { text: false, undated: true },
    note: { text: false, undated: true },
  },
};

function mustLocalDay(value: string): LocalDay {
  const parsed = parseLocalDay(value);
  if (parsed === null) throw new Error(`Invalid local day: ${value}`);
  return parsed;
}

function remindersBatch(
  items: readonly Readonly<Record<string, unknown>>[],
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    version: 1,
    source: "reminders",
    window: {
      from: "2026-11-01T00:00:00Z",
      through: "2026-11-08T00:00:00Z",
    },
    records: ["person_ada_example"],
    items,
    ...overrides,
  };
}

describe("S2: snooze/completion revisions, subject move A->B, kind change, erasure of A, and walking-skeleton read-back", () => {
  test("pushing undated state item, snoozing due date, completing, and reading back via readStoredItemSnapshots", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const key = originKey({
      origin: "https://example.org/work/1",
      secret: secret32,
    });
    if (!key.ok) throw new Error("Expected valid origin key.");

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: undatedDeclarations.sources,
      ingestionKinds: undatedDeclarations.kinds,
    });
    const first = await cli.inProcess(
      pushArguments(
        wiki,
        remindersBatch([
          {
            id: "state-1",
            kind: "followup",
            record: "person_ada_example",
            locator: "reminders:state-1",
            createdAt: "2026-11-01T08:00:00Z",
            due: { kind: "day", day: "2026-11-10" },
            completion: { kind: "open" },
            originKey: key.key,
          },
        ]),
      ),
    );
    expect(first).toMatchObject({ kind: "envelope", exitCode: 0 });

    const snoozed = await cli.inProcess(
      pushArguments(
        wiki,
        remindersBatch([
          {
            id: "state-1",
            kind: "followup",
            record: "person_ada_example",
            locator: "reminders:state-1",
            createdAt: "2026-11-01T08:00:00Z",
            due: { kind: "day", day: "2027-01-15" },
            completion: { kind: "open" },
            originKey: key.key,
          },
        ]),
      ),
    );
    expect(snoozed).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (snoozed.kind !== "envelope") return;
    expect(snoozed.envelope.result.data).toMatchObject({
      added: 0,
      revised: 1,
      unchanged: 0,
    });

    const completed = await cli.inProcess(
      pushArguments(
        wiki,
        remindersBatch([
          {
            id: "state-1",
            kind: "followup",
            record: "person_ada_example",
            locator: "reminders:state-1",
            createdAt: "2026-11-01T08:00:00Z",
            due: { kind: "day", day: "2027-01-15" },
            completion: { kind: "completed", at: "2026-11-06T12:00:00Z" },
            originKey: key.key,
          },
        ]),
      ),
    );
    expect(completed).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (completed.kind !== "envelope") return;
    expect(completed.envelope.result.data).toMatchObject({
      added: 0,
      revised: 1,
      unchanged: 0,
    });

    const snapshot = readStoredItemSnapshots(
      storeSelectionIn(stateHome, firstStoreId),
    );
    expect(snapshot.kind).toBe("items");
    if (snapshot.kind !== "items") return;
    expect(snapshot.items).toEqual([
      {
        source: "reminders",
        id: "state-1",
        kind: "followup",
        subject: { kind: "record", record: "person_ada_example" },
        locator: "reminders:state-1",
        eventTime: { kind: "undated" },
        createdAt: {
          at: "2026-11-01T08:00:00Z",
          atMilliseconds: Date.parse("2026-11-01T08:00:00Z"),
        },
        due: { kind: "day", day: mustLocalDay("2027-01-15") },
        completion: {
          kind: "completed",
          at: "2026-11-06T12:00:00Z",
          atMilliseconds: Date.parse("2026-11-06T12:00:00Z"),
        },
        originKey: key.key,
        channel: null,
        text: null,
        refersTo: null,
        consent: { kind: "none" },
        eligibility: "eligible",
        arrival: 3,
        arrivedAt: snapshot.items[0]?.arrivedAt ?? "",
        revisionCount: 3,
      },
    ]);
  });

  test("subject move A -> B and kind change update current revision, refuse retraction with old record A, and erasing A removes all revisions", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": personNote("person_ada_example", "Ada"),
        "wiki/people/ben.md": personNote("person_ben_example", "Ben"),
      },
    });

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: undatedDeclarations.sources,
      ingestionKinds: undatedDeclarations.kinds,
    });
    const first = await cli.inProcess(
      pushArguments(
        wiki,
        remindersBatch(
          [
            {
              id: "movable-1",
              kind: "followup",
              record: "person_ada_example",
              locator: "reminders:movable-1",
            },
          ],
          { records: ["person_ada_example"] },
        ),
      ),
    );
    expect(first).toMatchObject({ kind: "envelope", exitCode: 0 });

    const moved = await cli.inProcess(
      pushArguments(
        wiki,
        remindersBatch(
          [
            {
              id: "movable-1",
              kind: "note",
              record: "person_ben_example",
              locator: "reminders:movable-1",
            },
          ],
          { records: ["person_ben_example"] },
        ),
      ),
    );
    expect(moved).toMatchObject({ kind: "envelope", exitCode: 0 });

    const current = storedIn(stateHome).items.find(
      (item) => item.id === "movable-1",
    );
    expect(current?.subject).toEqual({
      kind: "record",
      record: "person_ben_example",
    });
    expect(current?.kind).toBe("note");
    expect(current?.revisionCount).toBe(2);

    const badRetract = await cli.inProcess(
      pushArguments(
        wiki,
        remindersBatch([], {
          records: ["person_ada_example"],
          retractions: [{ id: "movable-1", record: "person_ada_example" }],
        }),
      ),
    );
    expect(badRetract).toMatchObject({ kind: "envelope", exitCode: 3 });
    if (badRetract.kind === "envelope") {
      expect(badRetract.envelope.result.data).toMatchObject({
        findings: [
          {
            position: "retractions.0",
            kind: "retraction-subject",
            id: "movable-1",
          },
        ],
      });
    }

    await eraseRecordOk(
      stateHome,
      wiki,
      firstErasureRequestId,
      "person_ada_example",
    );
    const afterErase = storedIn(stateHome);
    expect(afterErase.revisions).toEqual([]);
    expect(afterErase.items).toEqual([]);
  });

  test("undated -> dated kind change inside a covered window keeps plan wouldBeLate=0 matching readItemStore late=false while a first-dated arrival in that window is late", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: undatedDeclarations.sources,
      ingestionKinds: undatedDeclarations.kinds,
    });

    const firstPush = await cli.inProcess(
      pushArguments(
        wiki,
        remindersBatch([
          {
            id: "undated-then-dated",
            kind: "followup",
            record: "person_ada_example",
            locator: "reminders:undated-then-dated",
          },
        ]),
      ),
    );
    expect(firstPush).toMatchObject({ kind: "envelope", exitCode: 0 });

    const datedBatch = remindersBatch([
      {
        id: "undated-then-dated",
        kind: "interaction",
        record: "person_ada_example",
        locator: "reminders:undated-then-dated",
        occurred: "2026-11-03T10:00:00Z",
      },
    ]);
    const secondPush = await cli.inProcess(pushArguments(wiki, datedBatch));
    expect(secondPush).toMatchObject({ kind: "envelope", exitCode: 0 });

    const stored = storedIn(stateHome);
    const revisedItem = stored.items.find(
      (item) => item.id === "undated-then-dated",
    );
    expect(revisedItem?.late).toBe(false);

    const planned = await cli.inProcess(planArguments(wiki, datedBatch));
    expect(planned).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (planned.kind !== "envelope") return;
    expect(planned.envelope.result.data).toMatchObject({
      wouldRefuse: false,
      unchanged: 1,
      wouldBeLate: 0,
    });

    const lateControlBatch = remindersBatch([
      {
        id: "first-dated-late",
        kind: "interaction",
        record: "person_ada_example",
        locator: "reminders:first-dated-late",
        occurred: "2026-11-04T10:00:00Z",
      },
    ]);
    const plannedControl = await cli.inProcess(
      planArguments(wiki, lateControlBatch),
    );
    expect(plannedControl).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (plannedControl.kind !== "envelope") return;
    expect(plannedControl.envelope.result.data).toMatchObject({
      wouldAdd: 1,
      wouldBeLate: 1,
    });
  });

  test("writeCaptureItem recognizes an existing undated item as existing while writing a new capture ID", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const existingCaptureId = rescueCaptureIdFor({
      recordId: "person_ada_example",
      heading: "Notes",
      keptLines: ["Keep existing undated line."],
    });
    const freshCaptureId = rescueCaptureIdFor({
      recordId: "person_ada_example",
      heading: "Notes",
      keptLines: ["Write a fresh capture line."],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: undatedDeclarations.sources,
      ingestionKinds: undatedDeclarations.kinds,
    });

    const seeded = await cli.inProcess(
      pushArguments(wiki, {
        version: 1,
        source: "reflection",
        window: {
          from: "2026-11-01T00:00:00Z",
          through: "2026-11-08T00:00:00Z",
        },
        records: ["person_ada_example"],
        items: [
          {
            id: existingCaptureId,
            kind: "followup",
            record: "person_ada_example",
            locator: `reflection:${existingCaptureId}`,
          },
        ],
      }),
    );
    expect(seeded).toMatchObject({ kind: "envelope", exitCode: 0 });

    const selection = storeSelectionIn(stateHome, firstStoreId);
    const onUndated = writeCaptureItem({
      selection,
      declarations: undatedDeclarations,
      reflectionSource: "reflection",
      reflectionKind: "own-words",
      recordId: "person_ada_example",
      captureId: existingCaptureId,
      locator: `reflection:${existingCaptureId}`,
      text: "Keep existing undated line.",
      nowIso: "2026-11-05T10:00:00Z",
      operationId: "op-undated-existing",
    });
    expect(onUndated).toEqual({ kind: "existing" });

    const onFresh = writeCaptureItem({
      selection,
      declarations: undatedDeclarations,
      reflectionSource: "reflection",
      reflectionKind: "own-words",
      recordId: "person_ada_example",
      captureId: freshCaptureId,
      locator: `reflection:${freshCaptureId}`,
      text: "Write a fresh capture line.",
      nowIso: "2026-11-05T10:00:00Z",
      operationId: "op-fresh-capture",
    });
    expect(onFresh.kind).toBe("written");

    const stored = storedIn(stateHome);
    const preserved = stored.items.find(
      (item) => item.id === existingCaptureId,
    );
    expect(preserved?.eventTime).toEqual({ kind: "undated" });
    expect(preserved?.revisionCount).toBe(1);
  });

  test("dated late revision revised to undated clears late to false in readItemStore while dated late control stays late=true", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: undatedDeclarations.sources,
      ingestionKinds: undatedDeclarations.kinds,
    });

    const coverPush = await cli.inProcess(
      pushArguments(wiki, remindersBatch([])),
    );
    expect(coverPush).toMatchObject({ kind: "envelope", exitCode: 0 });

    const latePush = await cli.inProcess(
      pushArguments(
        wiki,
        remindersBatch([
          {
            id: "dated-then-undated",
            kind: "interaction",
            record: "person_ada_example",
            locator: "reminders:dated-then-undated",
            occurred: "2026-11-03T10:00:00Z",
          },
          {
            id: "dated-stays-dated",
            kind: "interaction",
            record: "person_ada_example",
            locator: "reminders:dated-stays-dated",
            occurred: "2026-11-04T10:00:00Z",
          },
        ]),
      ),
    );
    expect(latePush).toMatchObject({ kind: "envelope", exitCode: 0 });

    const undatedRevision = await cli.inProcess(
      pushArguments(
        wiki,
        remindersBatch([
          {
            id: "dated-then-undated",
            kind: "followup",
            record: "person_ada_example",
            locator: "reminders:dated-then-undated",
          },
        ]),
      ),
    );
    expect(undatedRevision).toMatchObject({ kind: "envelope", exitCode: 0 });

    const outcome = readItemStore(storeSelectionIn(stateHome, firstStoreId), {
      readOnly: true,
    });
    expect(outcome.kind).toBe("ok");
    if (outcome.kind !== "ok") return;
    const nowUndated = outcome.value.items.find(
      (item) => item.id === "dated-then-undated",
    );
    const stillDated = outcome.value.items.find(
      (item) => item.id === "dated-stays-dated",
    );
    expect(nowUndated?.eventTime).toEqual({ kind: "undated" });
    expect(nowUndated?.revisionCount).toBe(2);
    expect(nowUndated?.late).toBe(false);
    expect(stillDated?.eventTime.kind).toBe("dated");
    expect(stillDated?.late).toBe(true);
  });
});
