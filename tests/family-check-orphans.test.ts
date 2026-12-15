import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import type { ObservedFinding } from "./support/family-wiki.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  personNote,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  secondStoreId,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { expectNoLeak } from "./support/output-checks.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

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

function readFindingsFromInProcess(
  outcome: Awaited<ReturnType<typeof runFixtureInProcess>>,
): readonly ObservedFinding[] {
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") return [];
  expect(outcome.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
  const data = outcome.envelope.result.data;
  expect(typeof data).toBe("object");
  expect(data).not.toBeNull();
  if (typeof data !== "object" || data === null) return [];
  return parseObservedFindings(Reflect.get(data, "findings"));
}

function readFindingsFromProcess(
  run: ReturnType<typeof runFixtureProcess>,
): readonly ObservedFinding[] {
  expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(0);
  const envelope = parseProcessEnvelope(run);
  const result = envelope["result"];
  expect(typeof result).toBe("object");
  expect(result).not.toBeNull();
  if (typeof result !== "object" || result === null) return [];
  expect(Reflect.get(result, "causeCode")).toBe("SUCCESS_UNCHANGED");
  const data: unknown = Reflect.get(result, "data");
  expect(typeof data).toBe("object");
  expect(data).not.toBeNull();
  if (typeof data !== "object" || data === null) return [];
  return parseObservedFindings(Reflect.get(data, "findings"));
}

describe("spec F check 6: waiting and filed mark lifecycle in family check", () => {
  test(
    "waiting records and unfiled-then-filed-then-deleted records raise no orphan; filed push then delete raises one and refiling clears it",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada-example.md": personNote("person_ada_example", "Ada"),
          "wiki/people/empty-example.md": personNote(
            "person_empty_example",
            "Empty",
          ),
        },
      });
      const secretText = "private-orphan-check-body-text";
      const secretLocator = "reflection:locator-secret-9001";

      const waitingPush = await runFixtureInProcess(
        stateHome,
        pushArguments(
          wiki,
          chatBatch(
            [
              {
                id: "m-waiting",
                kind: "own-words",
                record: "person_waiting_only",
                locator: "reflection:waiting-1",
                occurred: "2026-11-02T09:00:00+11:00",
                text: "waiting-body",
              },
              {
                id: "m-lifecycle",
                kind: "own-words",
                record: "person_lifecycle",
                locator: secretLocator,
                occurred: "2026-11-02T09:00:00+11:00",
                text: secretText,
              },
              {
                id: "m-ada",
                kind: "own-words",
                record: "person_ada_example",
                locator: "reflection:ada-1",
                occurred: "2026-11-02T09:00:00+11:00",
                text: "ada-body",
              },
            ],
            {
              source: "reflection",
              records: [
                "person_waiting_only",
                "person_lifecycle",
                "person_ada_example",
                "person_empty_example",
              ],
              unfiled: [
                { record: "person_waiting_only", family: "person" },
                { record: "person_lifecycle", family: "person" },
              ],
            },
          ),
        ),
      );
      expect(waitingPush.kind).toBe("envelope");
      if (waitingPush.kind === "envelope") {
        expect(waitingPush.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
      }

      const lifecyclePath = join(wiki, "wiki/people/lifecycle-example.md");
      writeFileSync(
        lifecyclePath,
        personNote("person_lifecycle", "Lifecycle Example"),
      );
      rmSync(lifecyclePath);
      rmSync(join(wiki, "wiki/people/ada-example.md"));
      rmSync(join(wiki, "wiki/people/empty-example.md"));

      const storePath = storePathIn(stateHome);
      const bytesBeforeFirstCheck = readFileSync(storePath);

      const firstCheck = readFindingsFromInProcess(
        await runFixtureInProcess(stateHome, [
          "family",
          "check",
          "--wiki",
          wiki,
        ]),
      );
      const firstOrphans = firstCheck.filter(
        (finding) => finding.check === "item-store",
      );
      expect(firstOrphans).toEqual([
        {
          path: "wiki/",
          check: "item-store",
          kind: "orphaned-items",
          detail:
            'Record "person_ada_example" has 1 orphaned item and no filed note of an enabled family. Repair: file a note with that record ID again, or erase the record\'s items with ingestion-batch push --wiki <root> --erase.',
        },
      ]);
      expect(readFileSync(storePath)).toEqual(bytesBeforeFirstCheck);

      writeFileSync(
        lifecyclePath,
        personNote("person_lifecycle", "Lifecycle Example"),
      );
      writeFileSync(
        join(wiki, "wiki/people/ada-example.md"),
        personNote("person_ada_example", "Ada"),
      );

      const secondPush = await runFixtureInProcess(
        stateHome,
        pushArguments(
          wiki,
          chatBatch(
            [
              {
                id: "m-lifecycle-2",
                kind: "own-words",
                record: "person_lifecycle",
                locator: "reflection:locator-secret-9002",
                occurred: "2026-11-02T09:00:00+11:00",
                text: "second-private-text",
              },
            ],
            {
              source: "reflection",
              records: ["person_lifecycle"],
            },
          ),
        ),
      );
      expect(secondPush.kind).toBe("envelope");
      if (secondPush.kind === "envelope") {
        expect(secondPush.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
      }

      rmSync(lifecyclePath);
      const bytesBeforeSecondCheck = readFileSync(storePath);

      const realRun = runFixtureProcess(stateHome, [
        "family",
        "check",
        "--wiki",
        wiki,
        "--json",
      ]);
      const realFindings = readFindingsFromProcess(realRun);
      const realOrphans = realFindings.filter(
        (finding) => finding.check === "item-store",
      );
      expect(realOrphans).toEqual([
        {
          path: "wiki/",
          check: "item-store",
          kind: "orphaned-items",
          detail:
            'Record "person_lifecycle" has 2 orphaned items and no filed note of an enabled family. Repair: file a note with that record ID again, or erase the record\'s items with ingestion-batch push --wiki <root> --erase.',
        },
      ]);
      expect(realRun.stderr).toBe("");
      expect(realRun.stdout).toContain("orphaned-items");
      expectNoLeak(realRun.stdout, [
        { label: "item text", value: secretText },
        { label: "locator", value: secretLocator },
      ]);
      expect(readFileSync(storePath)).toEqual(bytesBeforeSecondCheck);

      writeFileSync(
        lifecyclePath,
        personNote("person_lifecycle", "Lifecycle Example"),
      );
      const afterRefile = readFindingsFromInProcess(
        await runFixtureInProcess(stateHome, [
          "family",
          "check",
          "--wiki",
          wiki,
        ]),
      );
      expect(
        afterRefile.filter((finding) => finding.check === "item-store"),
      ).toEqual([]);
      expect(readFileSync(storePath)).toEqual(bytesBeforeSecondCheck);
    },
    testTimeoutForCommands(1),
  );

  test("one mounted tool selects each wiki's store at call time for overlapping record IDs without changing store bytes", async () => {
    const stateHome = newStateHome();
    const firstWiki = ingestionWiki({
      storeId: firstStoreId,
      notes: {
        "wiki/people/shared-id.md": personNote("person_overlap", "Overlap One"),
      },
    });
    const secondWiki = ingestionWiki({
      storeId: secondStoreId,
      notes: {
        "wiki/people/shared-id.md": personNote("person_overlap", "Overlap Two"),
      },
    });

    const mounted = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
    });

    const pushOne = await mounted.inProcess(
      pushArguments(
        firstWiki,
        chatBatch(
          [
            chatItem("item-shared", { record: "person_overlap" }),
            chatItem("item-extra", { record: "person_overlap" }),
          ],
          { records: ["person_overlap"] },
        ),
      ),
    );
    expect(pushOne.kind).toBe("envelope");
    if (pushOne.kind === "envelope") {
      expect(pushOne.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    }

    const pushTwo = await mounted.inProcess(
      pushArguments(
        secondWiki,
        chatBatch([chatItem("item-shared", { record: "person_overlap" })], {
          records: ["person_overlap"],
        }),
      ),
    );
    expect(pushTwo.kind).toBe("envelope");
    if (pushTwo.kind === "envelope") {
      expect(pushTwo.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    }

    rmSync(join(firstWiki, "wiki/people/shared-id.md"));

    const firstStoreBytes = readFileSync(storePathIn(stateHome, firstStoreId));
    const secondStoreBytes = readFileSync(
      storePathIn(stateHome, secondStoreId),
    );

    const firstFindings = readFindingsFromInProcess(
      await mounted.inProcess(["family", "check", "--wiki", firstWiki]),
    );
    const secondFindings = readFindingsFromInProcess(
      await mounted.inProcess(["family", "check", "--wiki", secondWiki]),
    );

    expect(
      firstFindings.filter((finding) => finding.check === "item-store"),
    ).toEqual([
      {
        path: "wiki/",
        check: "item-store",
        kind: "orphaned-items",
        detail:
          'Record "person_overlap" has 2 orphaned items and no filed note of an enabled family. Repair: file a note with that record ID again, or erase the record\'s items with ingestion-batch push --wiki <root> --erase.',
      },
    ]);
    expect(
      secondFindings.filter((finding) => finding.check === "item-store"),
    ).toEqual([]);
    expect(readFileSync(storePathIn(stateHome, firstStoreId))).toEqual(
      firstStoreBytes,
    );
    expect(readFileSync(storePathIn(stateHome, secondStoreId))).toEqual(
      secondStoreBytes,
    );
  });
});
