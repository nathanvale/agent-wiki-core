import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkBatch } from "agent-wiki-core/ingestion";
import { obsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { readRecordMarks } from "../src/shared/item-store/read.ts";
import {
  filedRecords,
  resolveFiledRecord,
} from "../src/shared/record-resolution.ts";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
  fictionalEmail,
} from "./support/ingestion.ts";
import {
  ingestionWiki,
  newStateHome,
  noteOfFamily,
  parseProcessEnvelope,
  personNote,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  storeExists,
  storedIn,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { expectPlainCovers } from "./support/output-checks.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

async function unfinishedCountIn(stateHome: string): Promise<number> {
  const report = await runFixtureInProcess(stateHome, ["state", "report"]);
  expect(report.kind).toBe("envelope");
  if (report.kind !== "envelope") return -1;
  const data = report.envelope.result.data;
  if (typeof data !== "object" || data === null) return -1;
  const unfinished: unknown = Reflect.get(data, "unfinished");
  return Array.isArray(unfinished) ? unfinished.length : -1;
}

describe("spec F check 1: push evidence for unfiled records and empty items", () => {
  test(
    "all-unfiled batch passes checkBatch and stores items, coverage and unfiled marks in process and as a real process",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({ notes: {} });
      const batch = chatBatch(
        [
          chatItem("m-unfiled-1", { record: "person_waiting_ada" }),
          chatItem("m-unfiled-2", { record: "research_waiting_topic" }),
        ],
        {
          records: ["person_waiting_ada", "research_waiting_topic"],
          unfiled: [
            { record: "person_waiting_ada", family: "person" },
            { record: "research_waiting_topic", family: "research" },
          ],
        },
      );

      expect(checkBatch(batch, exampleDeclarationsOracle).ok).toBe(true);

      const real = runFixtureProcess(stateHome, [
        ...pushArguments(wiki, batch),
        "--json",
      ]);
      expect(real.exitCode).toBe(0);
      const envelope = parseProcessEnvelope(real);
      expect(envelope["result"]).toMatchObject({
        causeCode: "SUCCESS_COMPLETED",
        data: {
          added: 2,
          revised: 0,
          unchanged: 0,
          accepts: { version: 1, addition: 1 },
        },
      });

      const stored = storedIn(stateHome);
      expect(stored.items.map((item) => [item.id, item.record])).toEqual([
        ["m-unfiled-1", "person_waiting_ada"],
        ["m-unfiled-2", "research_waiting_topic"],
      ]);
      expect(stored.coverage.map((claim) => claim.record)).toEqual([
        "person_waiting_ada",
        "research_waiting_topic",
      ]);
      expect(stored.recordMarks).toEqual({
        person_waiting_ada: "unfiled",
        research_waiting_topic: "unfiled",
      });

      const marks = readRecordMarks(storeSelectionIn(stateHome));
      expect(marks).toEqual({
        kind: "marks",
        marks: [
          { record: "person_waiting_ada", mark: "unfiled", itemCount: 1 },
          { record: "research_waiting_topic", mark: "unfiled", itemCount: 1 },
        ],
      });
      expect(await unfinishedCountIn(stateHome)).toBe(0);
    },
    testTimeoutForCommands(2),
  );

  test("an unfiled batch with empty items records coverage and writes unfiled marks", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({ notes: {} });
    const emptyUnfiled = {
      version: 1,
      source: "mail",
      window: {
        from: "2026-11-01T00:00:00+11:00",
        through: "2026-11-08T00:00:00+11:00",
      },
      records: ["research_waiting_empty"],
      unfiled: [{ record: "research_waiting_empty", family: "research" }],
      items: [],
    };

    expect(checkBatch(emptyUnfiled, exampleDeclarationsOracle).ok).toBe(true);

    const ran = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, emptyUnfiled),
    );
    expect(ran.kind === "envelope" && ran.exitCode === 0).toBe(true);

    const stored = storedIn(stateHome);
    expect(stored.items).toEqual([]);
    expect(stored.coverage).toHaveLength(1);
    expect(stored.coverage[0]?.record).toBe("research_waiting_empty");
    expect(stored.recordMarks).toEqual({
      research_waiting_empty: "unfiled",
    });
  });
});

describe("spec F check 2: push refusals, nowFiled and mark monotonicity", () => {
  test("checkBatch refusals on unfiled carry the same findings in push and leave no store or unfinished case", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({ notes: {} });

    const cases: readonly (readonly [
      string,
      unknown,
      readonly { readonly position: string; readonly kind: string }[],
    ])[] = [
      [
        "undeclared family",
        chatBatch([], {
          records: ["person_waiting_a"],
          unfiled: [{ record: "person_waiting_a", family: "project" }],
        }),
        [{ position: "unfiled.0.family", kind: "undeclared-family" }],
      ],
      [
        "unlisted record",
        chatBatch([], {
          records: ["person_waiting_a"],
          unfiled: [{ record: "person_other", family: "person" }],
        }),
        [{ position: "unfiled.0.record", kind: "record-not-listed" }],
      ],
      [
        "duplicate annotation",
        chatBatch([], {
          records: ["person_waiting_a"],
          unfiled: [
            { record: "person_waiting_a", family: "person" },
            { record: "person_waiting_a", family: "person" },
          ],
        }),
        [{ position: "unfiled.1.record", kind: "duplicate-record" }],
      ],
      [
        "contact value",
        chatBatch([], {
          records: ["person_waiting_a"],
          unfiled: [{ record: fictionalEmail, family: "person" }],
        }),
        [
          { position: "unfiled.0.record", kind: "contact-value" },
          { position: "unfiled.0.record", kind: "record-not-listed" },
        ],
      ],
    ];

    for (const [label, batch, expectedFindings] of cases) {
      const ran = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, batch),
      );
      expect([label, ran.kind]).toEqual([label, "envelope"]);
      if (ran.kind !== "envelope") continue;
      expect(ran.exitCode).toBe(3);
      expect(ran.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_BATCH_REFUSED",
      );
      expect(ran.envelope.result.data).toEqual({
        findings: [...expectedFindings],
        accepts: { version: 1, addition: 1 },
      });
      expect(storeExists(stateHome)).toBe(false);
      expect(await unfinishedCountIn(stateHome)).toBe(0);
    }
  });

  test(
    "annotated ID with one filed note is accepted, listed under nowFiled and marked filed; a later push never moves filed back to unfiled",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada.md": personNote("person_ada_example", "Ada"),
        },
      });

      const waitingBatch = chatBatch(
        [chatItem("m-ben-1", { record: "person_ben_example" })],
        {
          records: ["person_ben_example"],
          unfiled: [{ record: "person_ben_example", family: "person" }],
        },
      );
      const waitingRun = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, waitingBatch),
      );
      expect(waitingRun.kind === "envelope" && waitingRun.exitCode === 0).toBe(
        true,
      );
      expect(storedIn(stateHome).recordMarks).toEqual({
        person_ben_example: "unfiled",
      });

      writeFileSync(
        join(wiki, "wiki/people/ben.md"),
        personNote("person_ben_example", "Ben"),
      );

      const nowFiledBatch = chatBatch(
        [
          chatItem("m-ada-1", { record: "person_ada_example" }),
          chatItem("m-ben-2", { record: "person_ben_example" }),
        ],
        {
          records: ["person_ada_example", "person_ben_example"],
          unfiled: [
            { record: "person_ada_example", family: "person" },
            { record: "person_ben_example", family: "person" },
          ],
        },
      );
      const nowFiledPlain = runFixtureProcess(
        stateHome,
        pushArguments(wiki, nowFiledBatch),
      );
      expect(nowFiledPlain.exitCode).toBe(0);
      expect(nowFiledPlain.stdout).toContain(
        "Now filed: person_ada_example, person_ben_example.",
      );

      const nowFiledJson = runFixtureProcess(stateHome, [
        ...pushArguments(wiki, nowFiledBatch),
        "--json",
      ]);
      expect(nowFiledJson.exitCode).toBe(0);
      const envelope = parseProcessEnvelope(nowFiledJson);
      expect(envelope["result"]).toMatchObject({
        causeCode: "SUCCESS_COMPLETED",
        data: {
          nowFiled: ["person_ada_example", "person_ben_example"],
        },
      });
      const result = readObject(envelope["result"], "nowFiled", (r) => r);
      expectPlainCovers(result["data"], nowFiledPlain.stdout, {
        omit: ["window", "accepts", "readThrough"],
      });
      expect(storedIn(stateHome).recordMarks).toEqual({
        person_ada_example: "filed",
        person_ben_example: "filed",
      });

      rmSync(join(wiki, "wiki/people/ben.md"));
      const afterDeleteBatch = chatBatch(
        [chatItem("m-ben-3", { record: "person_ben_example" })],
        {
          records: ["person_ben_example"],
          unfiled: [{ record: "person_ben_example", family: "person" }],
        },
      );
      const afterDeleteRun = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, afterDeleteBatch),
      );
      expect(
        afterDeleteRun.kind === "envelope" && afterDeleteRun.exitCode === 0,
      ).toBe(true);
      expect(storedIn(stateHome).recordMarks).toEqual({
        person_ada_example: "filed",
        person_ben_example: "filed",
      });
    },
    testTimeoutForCommands(3),
  );

  test("annotated ID carried by two filed notes gives record-shared and unannotated unknown ID gives record-not-filed, leaving no store or unfinished case", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/dup-1.md": personNote("person_shared", "Dup 1"),
        "wiki/people/dup-2.md": personNote("person_shared", "Dup 2"),
      },
    });

    const sharedBatch = chatBatch(
      [chatItem("m-shared", { record: "person_shared" })],
      {
        records: ["person_shared"],
        unfiled: [{ record: "person_shared", family: "person" }],
      },
    );
    const sharedRes = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, sharedBatch),
    );
    expect(sharedRes.kind).toBe("envelope");
    if (sharedRes.kind === "envelope") {
      expect(sharedRes.exitCode).toBe(3);
      expect(sharedRes.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_BATCH_REFUSED",
      );
      expect(sharedRes.envelope.result.data).toEqual({
        findings: [{ position: "records.0", kind: "record-shared" }],
        accepts: { version: 1, addition: 1 },
      });
    }
    expect(storeExists(stateHome)).toBe(false);
    expect(await unfinishedCountIn(stateHome)).toBe(0);

    const unknownUnannotated = chatBatch(
      [chatItem("m-unknown", { record: "person_unknown" })],
      { records: ["person_unknown"] },
    );
    const unknownRes = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, unknownUnannotated),
    );
    expect(unknownRes.kind).toBe("envelope");
    if (unknownRes.kind === "envelope") {
      expect(unknownRes.exitCode).toBe(3);
      expect(unknownRes.envelope.result.data).toEqual({
        findings: [{ position: "records.0", kind: "record-not-filed" }],
        accepts: { version: 1, addition: 1 },
      });
    }
    expect(storeExists(stateHome)).toBe(false);
    expect(await unfinishedCountIn(stateHome)).toBe(0);
  });

  test("annotated ID whose only note is in unfiled folder or disabled family counts as unfiled and waits", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/inbox/waiting.md": personNote("person_in_inbox"),
        "wiki/projects/disabled.md": noteOfFamily(
          "project",
          "project_disabled",
          "Disabled",
        ),
      },
    });
    const batch = chatBatch(
      [
        chatItem("m-inbox", { record: "person_in_inbox" }),
        chatItem("m-disabled", { record: "project_disabled" }),
      ],
      {
        records: ["person_in_inbox", "project_disabled"],
        unfiled: [
          { record: "person_in_inbox", family: "person" },
          { record: "project_disabled", family: "research" },
        ],
      },
    );
    const ran = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, batch),
    );
    expect(ran.kind === "envelope" && ran.exitCode === 0).toBe(true);
    if (ran.kind === "envelope") {
      expect(
        Reflect.get(Object(ran.envelope.result.data), "nowFiled"),
      ).toBeUndefined();
    }
    expect(storedIn(stateHome).recordMarks).toEqual({
      person_in_inbox: "unfiled",
      project_disabled: "unfiled",
    });
  });
});

describe("spec F check 3: filing, deleting and refiling a note leaves store bytes unchanged and exposes its items", () => {
  test("after a note with an annotated record ID is filed, deleted and filed again, store read returns its items and coverage with store bytes unchanged", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({ notes: {} });
    const recordId = "research_coast_example";
    const batch = chatBatch(
      [
        chatItem("m-coast-1", { record: recordId }),
        chatItem("m-coast-2", {
          record: recordId,
          occurred: "2026-11-03T10:00:00+11:00",
        }),
      ],
      {
        records: [recordId],
        unfiled: [{ record: recordId, family: "research" }],
      },
    );

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, batch),
    );
    expect(pushed.kind === "envelope" && pushed.exitCode === 0).toBe(true);

    const storePath = storePathIn(stateHome);
    const bytesAfterPush = readFileSync(storePath);

    const notePath = join(wiki, "wiki/research/coast-example.md");
    mkdirSync(join(wiki, "wiki/research"), { recursive: true });
    writeFileSync(
      notePath,
      noteOfFamily("research", recordId, "Coast Example"),
    );

    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: exampleDeclarationsOracle.families,
    });
    const listedAfterFile = await filedRecords(surface);
    expect(listedAfterFile.ok).toBe(true);
    if (listedAfterFile.ok) {
      expect(resolveFiledRecord(listedAfterFile.filed, recordId).kind).toBe(
        "one",
      );
    }

    const storedAfterFile = storedIn(stateHome);
    expect(
      storedAfterFile.items
        .filter((item) => item.record === recordId)
        .map((item) => item.id),
    ).toEqual(["m-coast-1", "m-coast-2"]);
    expect(
      storedAfterFile.coverage.filter((claim) => claim.record === recordId),
    ).toHaveLength(1);
    expect(storedAfterFile.recordMarks[recordId]).toBe("unfiled");
    expect(readFileSync(storePath)).toEqual(bytesAfterPush);

    rmSync(notePath);
    const listedAfterDelete = await filedRecords(surface);
    expect(listedAfterDelete.ok).toBe(true);
    if (listedAfterDelete.ok) {
      expect(resolveFiledRecord(listedAfterDelete.filed, recordId).kind).toBe(
        "none",
      );
    }
    expect(readFileSync(storePath)).toEqual(bytesAfterPush);

    writeFileSync(
      notePath,
      noteOfFamily("research", recordId, "Coast Example"),
    );
    const listedAfterRefile = await filedRecords(surface);
    expect(listedAfterRefile.ok).toBe(true);
    if (listedAfterRefile.ok) {
      expect(resolveFiledRecord(listedAfterRefile.filed, recordId).kind).toBe(
        "one",
      );
    }
    const storedAfterRefile = storedIn(stateHome);
    expect(
      storedAfterRefile.items
        .filter((item) => item.record === recordId)
        .map((item) => item.id),
    ).toEqual(["m-coast-1", "m-coast-2"]);
    expect(readFileSync(storePath)).toEqual(bytesAfterPush);
  });
});
