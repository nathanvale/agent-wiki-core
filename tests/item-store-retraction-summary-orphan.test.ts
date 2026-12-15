import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { expectPlainCovers } from "./support/output-checks.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

async function runSummaryObject(stateHome: string, wiki: string) {
  const outcome = await runFixtureInProcess(stateHome, [
    "item-store",
    "summary",
    "--wiki",
    wiki,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from item-store summary.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  return readObject(
    outcome.envelope.result.data,
    "summary.data",
    (record) => record,
  );
}

describe("spec G check 4: readers and dangling locators", () => {
  test(
    "item-store summary reports storeEpoch, counts.retractions, and counts retracted held items while excluding never-held retractions",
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
      const push1 = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, {
          version: 1,
          source: "chat",
          window: {
            from: "2026-04-01T00:00:00Z",
            through: "2026-04-10T00:00:00Z",
          },
          records: ["person_ada_example"],
          items: [
            {
              id: "held-1",
              kind: "interaction",
              record: "person_ada_example",
              locator: "chat:held-1",
              occurred: "2026-04-02T10:00:00Z",
              channel: "direct",
            },
            {
              id: "held-2",
              kind: "interaction",
              record: "person_ada_example",
              locator: "chat:held-2",
              occurred: "2026-04-03T10:00:00Z",
              channel: "direct",
            },
          ],
        }),
      );
      expect(push1).toMatchObject({ kind: "envelope", exitCode: 0 });

      const push2 = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, {
          version: 1,
          source: "chat",
          window: {
            from: "2026-04-10T00:00:00Z",
            through: "2026-04-20T00:00:00Z",
          },
          records: ["person_ada_example"],
          items: [],
          retractions: [
            { id: "held-1", record: "person_ada_example" },
            { id: "never-held-1", record: "person_ada_example" },
          ],
        }),
      );
      expect(push2).toMatchObject({ kind: "envelope", exitCode: 0 });

      const summary = await runSummaryObject(stateHome, wiki);
      expect(summary["storeEpoch"]).toBe(0);
      expect(summary["counts"]).toEqual({
        items: 2,
        itemRevisions: 2,
        retractions: 2,
        pushReceipts: 2,
      });

      const plainRun = runFixtureProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stderr).toBe("");
      expect(plainRun.stdout).toContain("Store epoch: 0");
      expect(plainRun.stdout).toContain("2 retractions");
      const utcInstant = (value: unknown): string =>
        typeof value === "string" && value.endsWith("Z")
          ? `${value.slice(0, -1)} UTC`
          : String(value);
      expectPlainCovers(summary, plainRun.stdout, {
        omit: ["storeExists", "latestPush.kind"],
        allowPlainLines: [
          /^Item store /,
          "Waiting records: none",
          "Orphaned records: none",
          "Parties: none",
        ],
        format: {
          "latestPush.arrivedAt": utcInstant,
          "coverage[].coveredTo": utcInstant,
        },
        context: "item-store summary with retractions plain",
      });
    },
    testTimeoutForCommands(3),
  );

  test(
    "family check orphan check counts retracted held items, excludes never-held retractions, and names ingestion-batch push --erase in repair",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada-example.md": personNote(
            "person_ada_example",
            "Ada Example",
          ),
          "wiki/people/grace-example.md": personNote(
            "person_grace_example",
            "Grace Example",
          ),
        },
      });
      const push1 = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, {
          version: 1,
          source: "chat",
          window: {
            from: "2026-04-01T00:00:00Z",
            through: "2026-04-10T00:00:00Z",
          },
          records: ["person_ada_example", "person_grace_example"],
          items: [
            {
              id: "ada-retracted-held",
              kind: "interaction",
              record: "person_ada_example",
              locator: "chat:ada-retracted-held",
              occurred: "2026-04-02T10:00:00Z",
              channel: "direct",
            },
          ],
          retractions: [
            { id: "grace-never-held", record: "person_grace_example" },
          ],
        }),
      );
      expect(push1).toMatchObject({ kind: "envelope", exitCode: 0 });

      const push2 = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, {
          version: 1,
          source: "chat",
          window: {
            from: "2026-04-10T00:00:00Z",
            through: "2026-04-20T00:00:00Z",
          },
          records: ["person_ada_example"],
          items: [],
          retractions: [
            { id: "ada-retracted-held", record: "person_ada_example" },
          ],
        }),
      );
      expect(push2).toMatchObject({ kind: "envelope", exitCode: 0 });

      rmSync(join(wiki, "wiki/people/ada-example.md"));
      rmSync(join(wiki, "wiki/people/grace-example.md"));

      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
      });
      const check = await cli.inProcess(["family", "check", "--wiki", wiki]);
      expect(check.kind).toBe("envelope");
      if (check.kind !== "envelope") return;
      expect(check.exitCode, check.envelope.message).toBe(0);
      const findings = readFamilyCheckFindings(check.envelope.result.data);
      const orphanFindings = findings.filter(
        (finding) => finding.kind === "orphaned-items",
      );
      expect(orphanFindings).toHaveLength(1);
      expect(orphanFindings[0]?.detail).toContain("person_ada_example");
      expect(orphanFindings[0]?.detail).toContain("1 orphaned item");
      expect(orphanFindings[0]?.detail).toContain(
        "ingestion-batch push --wiki <root> --erase",
      );
      expect(
        orphanFindings.some((finding) =>
          finding.detail.includes("person_grace_example"),
        ),
      ).toBe(false);
    },
    testTimeoutForCommands(3),
  );
});
