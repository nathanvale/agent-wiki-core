import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { wikiCoreCauses } from "agent-wiki-core/commands";
import {
  epochFloorPathIn,
  eraseArguments,
  expectZeroRecordLeak,
  firstErasureRequestId,
  resumeEraseArguments,
  secondErasureRequestId,
  unknownErasureRequestId,
} from "./support/ingestion-erasure.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  pushArguments,
  runFixtureInProcess,
  storePathIn,
} from "./support/ingestion-wiki.ts";

describe("spec G ticket 3: erasure refusals and missing mode", () => {
  test("wikiCoreCauses declares the three new Spec G causes with exact metadata", () => {
    const causes: Record<string, unknown> = wikiCoreCauses;
    expect(causes["DOMAIN_INGESTION_ERASURE_PENDING"]).toMatchObject({
      outcome: "refused",
      transactionState: "unchanged",
      failureClass: "domain",
      exitCode: 3,
      retryable: false,
      guidance: "next",
      carriesData: true,
    });
    expect(causes["DOMAIN_INGESTION_ERASURE_REFUSED"]).toMatchObject({
      outcome: "refused",
      transactionState: "unchanged",
      failureClass: "domain",
      exitCode: 3,
      retryable: false,
      guidance: "next",
      carriesData: true,
    });
    expect(causes["DOMAIN_INGESTION_STORE_BELOW_FLOOR"]).toMatchObject({
      outcome: "refused",
      transactionState: "unchanged",
      failureClass: "domain",
      exitCode: 3,
      retryable: false,
      guidance: "next",
    });
    const belowFloor = causes["DOMAIN_INGESTION_STORE_BELOW_FLOOR"];
    expect(
      typeof belowFloor === "object" &&
        belowFloor !== null &&
        Object.hasOwn(belowFloor, "carriesData"),
    ).toBe(false);
  });

  test("running ingestion-batch push with none of --batch, --erase, or --resume-erase refuses with DOMAIN_PRECONDITION_UNMET naming all three", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const outcome = await runFixtureInProcess(stateHome, [
      "ingestion-batch",
      "push",
      "--wiki",
      wiki,
    ]);
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") return;
    expect(outcome.exitCode).toBe(3);
    expect(outcome.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(outcome.envelope.message).toContain("--batch");
    expect(outcome.envelope.message).toContain("--erase");
    expect(outcome.envelope.message).toContain("--resume-erase");
  });

  test("invalid --erase request files refuse with DOMAIN_INGESTION_ERASURE_REFUSED and never echo the record ID", async () => {
    const stateHome = newStateHome();
    const seededRecord = "person_valid_seeded";
    const wiki = ingestionWiki({
      notes: { "wiki/people/valid-seeded.md": personNote(seededRecord) },
    });
    const seed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, {
        version: 1,
        source: "reflection",
        window: {
          from: "2026-04-01T00:00:00Z",
          through: "2026-04-10T00:00:00Z",
        },
        records: [seededRecord],
        items: [
          {
            id: "seed-refusal-1",
            kind: "own-words",
            record: seededRecord,
            locator: "reflection:seed-refusal-1",
            occurred: "2026-04-02T10:00:00Z",
            text: "Seeded.",
          },
        ],
      }),
    );
    expect(seed.kind === "envelope" && seed.exitCode === 0).toBe(true);

    const secretRecord = "person_secret_never_echo";
    const invalidRequests: readonly {
      readonly label: string;
      readonly payload: unknown;
      readonly secret?: string;
    }[] = [
      { label: "malformed JSON", payload: "{not-json" },
      {
        label: "wrong version",
        payload: {
          version: 2,
          requestId: firstErasureRequestId,
          record: secretRecord,
        },
        secret: secretRecord,
      },
      {
        label: "unknown key",
        payload: {
          version: 1,
          requestId: firstErasureRequestId,
          record: secretRecord,
          extra: true,
        },
        secret: secretRecord,
      },
      {
        label: "non-v4 UUID",
        payload: {
          version: 1,
          requestId: "not-a-uuid",
          record: secretRecord,
        },
        secret: secretRecord,
      },
      {
        label: "contact value in record",
        payload: {
          version: 1,
          requestId: firstErasureRequestId,
          record: "person_ada@example.com",
        },
        secret: "ada@example.com",
      },
      {
        label: "missing record field",
        payload: { version: 1, requestId: firstErasureRequestId },
      },
    ];

    for (const entry of invalidRequests) {
      const outcome = await runFixtureInProcess(
        stateHome,
        eraseArguments(wiki, entry.payload),
      );
      expect(outcome.kind).toBe("envelope");
      if (outcome.kind !== "envelope") return;
      expect(outcome.exitCode).toBe(3);
      expect(outcome.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_ERASURE_REFUSED",
      );
      if (entry.secret !== undefined) {
        expectZeroRecordLeak(outcome.envelope, entry.secret);
      }
    }
  });

  test("missing DB file refuses --erase with DOMAIN_INGESTION_ERASURE_REFUSED and creates zero files", async () => {
    const stateHome = newStateHome();
    const record = "person_missing_db_target";
    const wiki = ingestionWiki({
      notes: { "wiki/people/missing-db.md": personNote(record) },
    });

    const outcome = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record,
      }),
    );
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") return;
    expect(outcome.exitCode).toBe(3);
    expect(outcome.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_REFUSED",
    );
    expectZeroRecordLeak(outcome.envelope, record);
    expect(existsSync(storePathIn(stateHome, firstStoreId))).toBe(false);
    expect(existsSync(epochFloorPathIn(stateHome, firstStoreId))).toBe(false);
  });

  test("record with zero 7-table history and reused --erase requestId refuse with DOMAIN_INGESTION_ERASURE_REFUSED without echoing recordId", async () => {
    const stateHome = newStateHome();
    const seededRecord = "person_has_history";
    const emptyRecord = "person_zero_history_secret";
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/has-history.md": personNote(seededRecord),
        "wiki/people/zero-history.md": personNote(emptyRecord),
      },
    });

    const seed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, {
        version: 1,
        source: "reflection",
        window: {
          from: "2026-04-01T00:00:00Z",
          through: "2026-04-10T00:00:00Z",
        },
        records: [seededRecord],
        items: [
          {
            id: "history-1",
            kind: "own-words",
            record: seededRecord,
            locator: "reflection:history-1",
            occurred: "2026-04-02T10:00:00Z",
            text: "Has history.",
          },
        ],
      }),
    );
    expect(seed.kind === "envelope" && seed.exitCode === 0).toBe(true);

    const noHistory = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: emptyRecord,
      }),
    );
    expect(noHistory.kind).toBe("envelope");
    if (noHistory.kind !== "envelope") return;
    expect(noHistory.exitCode).toBe(3);
    expect(noHistory.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_REFUSED",
    );
    expectZeroRecordLeak(noHistory.envelope, emptyRecord);

    const firstErase = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: secondErasureRequestId,
        record: seededRecord,
      }),
    );
    expect(firstErase.kind === "envelope" && firstErase.exitCode === 0).toBe(
      true,
    );

    const reused = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: secondErasureRequestId,
        record: emptyRecord,
      }),
    );
    expect(reused.kind).toBe("envelope");
    if (reused.kind !== "envelope") return;
    expect(reused.exitCode).toBe(3);
    expect(reused.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_REFUSED",
    );
    expectZeroRecordLeak(reused.envelope, emptyRecord);

    const unknownResume = await runFixtureInProcess(
      stateHome,
      resumeEraseArguments(wiki, unknownErasureRequestId),
    );
    expect(unknownResume.kind).toBe("envelope");
    if (unknownResume.kind !== "envelope") return;
    expect(unknownResume.exitCode).toBe(3);
    expect(unknownResume.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_REFUSED",
    );
  });
});
