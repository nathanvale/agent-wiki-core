import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  pushArguments,
  runFixtureInProcess,
  storePathIn,
  storedIn,
} from "./support/ingestion-wiki.ts";

const samplePartyKey = `pk1_${"c".repeat(64)}`;
const secondPartyKey = `pk1_${"d".repeat(64)}`;

function readMetaValue(storePath: string, key: string): string | null {
  const db = new Database(storePath, { readonly: true });
  try {
    return (
      db
        .query<{ value: string }, [string]>(
          "SELECT value FROM meta WHERE key = ?",
        )
        .get(key)?.value ?? null
    );
  } finally {
    db.close();
  }
}

describe("spec G check 3: no resurrection", () => {
  test("overlapping re-send of original batch leaves retracted item ineligible in readItemStore", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const original = chatBatch([chatItem("m-1")]);

    const first = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, original),
    );
    expect(first).toMatchObject({ kind: "envelope", exitCode: 0 });

    const retract = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          retractions: [{ id: "m-1", record: "person_ada_example" }],
        }),
      ),
    );
    expect(retract).toMatchObject({ kind: "envelope", exitCode: 0 });

    const overlapping = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, original),
    );
    expect(overlapping).toMatchObject({ kind: "envelope", exitCode: 0 });

    const stored = storedIn(stateHome);
    const item = stored.items.find((entry) => entry.id === "m-1");
    expect(item?.eligibility).toBe("retracted");
  });

  test("revised item re-send still leaves retracted item ineligible in readItemStore", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();

    await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([chatItem("m-rev", { channel: "direct" })]),
      ),
    );
    await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          retractions: [{ id: "m-rev", record: "person_ada_example" }],
        }),
      ),
    );
    const revised = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("m-rev", { channel: "group" })])),
    );
    expect(revised).toMatchObject({ kind: "envelope", exitCode: 0 });

    const stored = storedIn(stateHome);
    const item = stored.items.find((entry) => entry.id === "m-rev");
    expect(item?.revisionCount).toBe(2);
    expect(item?.eligibility).toBe("retracted");
  });

  test("pre-item retraction leaves later-arriving item ineligible in readItemStore", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();

    await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          retractions: [{ id: "pre-1", record: "person_ada_example" }],
        }),
      ),
    );
    const delayed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("pre-1")])),
    );
    expect(delayed).toMatchObject({ kind: "envelope", exitCode: 0 });

    const stored = storedIn(stateHome);
    const item = stored.items.find((entry) => entry.id === "pre-1");
    expect(item?.eligibility).toBe("retracted");
  });

  test("retracting a held item or previously retracted never-held ID with a different record or party is refused with DOMAIN_INGESTION_BATCH_REFUSED (retraction-subject at retractions.N) and writes nothing", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": personNote("person_ada_example", "Ada"),
        "wiki/people/ben.md": personNote("person_ben_example", "Ben"),
      },
    });
    const storePath = storePathIn(stateHome, firstStoreId);

    await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([chatItem("held-ada", { record: "person_ada_example" })], {
          records: ["person_ada_example"],
          parties: [samplePartyKey],
          retractions: [{ id: "never-held-party", party: samplePartyKey }],
        }),
      ),
    );
    const before = storedIn(stateHome);

    const wrongHeld = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch(
          [chatItem("should-not-write", { record: "person_ben_example" })],
          {
            records: ["person_ben_example"],
            retractions: [{ id: "held-ada", record: "person_ben_example" }],
          },
        ),
      ),
    );
    expect(wrongHeld.kind).toBe("envelope");
    if (wrongHeld.kind === "envelope") {
      expect(wrongHeld.exitCode, wrongHeld.envelope.message).toBe(3);
      expect(wrongHeld.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_BATCH_REFUSED",
      );
      expect(wrongHeld.envelope.result.transactionState).toBe("unchanged");
      expect(wrongHeld.envelope.result.data).toMatchObject({
        findings: [
          {
            position: "retractions.0",
            kind: "retraction-subject",
            id: "held-ada",
          },
        ],
      });
    }

    const wrongNeverHeld = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          records: ["person_ada_example"],
          parties: [secondPartyKey],
          retractions: [{ id: "never-held-party", party: secondPartyKey }],
        }),
      ),
    );
    expect(wrongNeverHeld.kind).toBe("envelope");
    if (wrongNeverHeld.kind === "envelope") {
      expect(wrongNeverHeld.exitCode, wrongNeverHeld.envelope.message).toBe(3);
      expect(wrongNeverHeld.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_BATCH_REFUSED",
      );
      expect(wrongNeverHeld.envelope.result.transactionState).toBe("unchanged");
      expect(wrongNeverHeld.envelope.result.data).toMatchObject({
        findings: [
          {
            position: "retractions.0",
            kind: "retraction-subject",
            id: "never-held-party",
          },
        ],
      });
    }

    const after = storedIn(stateHome);
    expect(after.revisions).toEqual(before.revisions);
    expect(after.receiptCount).toBe(before.receiptCount);
    expect(readMetaValue(storePath, "highest_arrival")).toBe(
      String(before.readThrough),
    );

    const report = await runFixtureInProcess(stateHome, ["state", "report"]);
    expect(report.kind).toBe("envelope");
    if (report.kind === "envelope") {
      expect(report.envelope.result.data).toMatchObject({ unfinished: [] });
    }
  });

  test("fresh item ID is eligible and negative control un-retracted item in the same batch remains eligible", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();

    await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("kept-1"), chatItem("gone-1")])),
    );
    await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([chatItem("fresh-2")], {
          retractions: [{ id: "gone-1", record: "person_ada_example" }],
        }),
      ),
    );

    const stored = storedIn(stateHome);
    const byId = new Map(
      stored.items.map((item) => [item.id, item.eligibility]),
    );
    expect(byId.get("gone-1")).toBe("retracted");
    expect(byId.get("kept-1")).toBe("eligible");
    expect(byId.get("fresh-2")).toBe("eligible");
  });

  test("retraction finality holds on undated items after overlapping re-send", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const declarations: IngestionDeclarations = {
      sources: {
        chat: { channels: ["direct"] },
        reflection: { channels: [] },
        reminders: { channels: [] },
      },
      kinds: {
        interaction: { text: false },
        followup: { text: false, undated: true },
      },
      families: ["person"],
    };
    const batch = {
      version: 1,
      source: "reminders",
      window: {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-08T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [
        {
          id: "undated-r-1",
          kind: "followup",
          record: "person_ada_example",
          locator: "reminders:undated-r-1",
          completion: { kind: "open" },
        },
      ],
    };

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: declarations.sources,
      ingestionKinds: declarations.kinds,
    });
    const first = await cli.inProcess(pushArguments(wiki, batch));
    expect(first).toMatchObject({ kind: "envelope", exitCode: 0 });

    const retracted = await cli.inProcess(
      pushArguments(wiki, {
        ...batch,
        items: [],
        retractions: [{ id: "undated-r-1", record: "person_ada_example" }],
      }),
    );
    expect(retracted).toMatchObject({ kind: "envelope", exitCode: 0 });

    const resent = await cli.inProcess(
      pushArguments(wiki, {
        ...batch,
        items: [
          {
            id: "undated-r-1",
            kind: "followup",
            record: "person_ada_example",
            locator: "reminders:undated-r-1",
            completion: { kind: "completed" },
          },
        ],
      }),
    );
    expect(resent).toMatchObject({ kind: "envelope", exitCode: 0 });

    const item = storedIn(stateHome).items.find(
      (entry) => entry.id === "undated-r-1",
    );
    expect(item?.eligibility).toBe("retracted");
    expect(item?.eventTime).toEqual({ kind: "undated" });
    expect(item?.revisionCount).toBe(2);
  });
});
