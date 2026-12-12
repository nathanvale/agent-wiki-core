import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  fieldAt,
  appliedBriefWiki,
  briefRefreshRecords,
  comingUpEditedPlainLine,
  handEditBrief,
  handEditComingUp,
  removeBriefNextLine,
  handEditedPlainLine,
  markedBlockText,
  runBriefRefreshInProcess,
} from "./support/brief-refresh.ts";
import {
  readSqlReceipts,
  storePathIn,
  storedIn,
} from "./support/ingestion-wiki.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import {
  seedPendingErasure,
  storeFingerprint,
} from "./support/reflection-add.ts";

function weeklyLogText(wiki: string): string {
  const folder = join(wiki, "weekly-log");
  if (!existsSync(folder)) return "no weekly-log folder";
  return readdirSync(folder)
    .filter((name) => name.endsWith(".tsv"))
    .toSorted()
    .map((name) => readFileSync(join(folder, name), "utf8"))
    .join("");
}

async function rescuedWiki() {
  const fixture = await appliedBriefWiki();
  const applied = readFileSync(fixture.notePath, "utf8");
  handEditBrief(fixture.notePath);
  const outcome = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
    "--record",
    "person_ada",
    "--rescue",
  ]);
  expect(
    outcome.exitCode,
    `${outcome.envelope.result.causeCode}: ${outcome.envelope.message}`,
  ).toBe(0);
  return { fixture, applied, outcome };
}

describe("brief refresh --rescue", () => {
  test("keeps the added line as a reflection and an owner-note row, then rebuilds the brief", async () => {
    const { fixture, applied, outcome } = await rescuedWiki();
    const records = briefRefreshRecords(outcome.envelope.result.data)[
      "records"
    ];
    const locator = fieldAt(records, [0, "kept", 0, "locator"]);
    expect(String(locator)).toMatch(/^reflection:/);
    expect(records).toEqual([
      {
        status: "rescued",
        record: "person_ada",
        headingsWritten: ["The story so far"],
        kept: [
          {
            heading: "The story so far",
            locator,
            keptLines: [handEditedPlainLine],
          },
        ],
      },
    ]);
    const rebuilt = readFileSync(fixture.notePath, "utf8");
    expect(markedBlockText(rebuilt, "The story so far")).toBe(
      markedBlockText(applied, "The story so far"),
    );
    const reflections = storedIn(fixture.stateHome).items.filter(
      (item) => item.source === "reflection",
    );
    expect(reflections.map((item) => item.text)).toEqual([handEditedPlainLine]);
    const log = weeklyLogText(fixture.wiki);
    expect(log).toContain(
      "owner-note\tKept from a hand edit to The story so far.",
    );
    expect(log).toContain(reflections[0]?.locator ?? "missing locator");
    const familyCheck = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(
      familyCheck.kind === "envelope"
        ? readFamilyCheckFindings(familyCheck.envelope.result.data)
        : null,
    ).toEqual([]);
  });

  test("the weekly check-in lists the rescued reflection under captured", async () => {
    const { fixture, outcome } = await rescuedWiki();
    const rescuedLocator = fieldAt(
      briefRefreshRecords(outcome.envelope.result.data)["records"],
      [0, "kept", 0, "locator"],
    );
    const checkIn = await fixture.cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      fixture.wiki,
      "--check-in",
    ]);
    expect(checkIn.kind).toBe("envelope");
    if (checkIn.kind !== "envelope") return;
    expect(checkIn.exitCode, checkIn.envelope.message).toBe(0);
    const captured = fieldAt(checkIn.envelope.result.data, [
      "seen",
      0,
      "captured",
    ]);
    expect(fieldAt(checkIn.envelope.result.data, ["seen", 0, "record"])).toBe(
      "person_ada",
    );
    expect(captured).toEqual([
      {
        localDay: fieldAt(captured, [0, "localDay"]),
        source: "reflection",
        kind: "own-words",
        locator: rescuedLocator,
        text: handEditedPlainLine,
      },
    ]);
  });

  test("the receipt carries the rescue operation id joined to the capture id", async () => {
    const { fixture } = await rescuedWiki();
    const reflection = storedIn(fixture.stateHome).items.find(
      (item) => item.source === "reflection",
    );
    const receipts = readSqlReceipts(storePathIn(fixture.stateHome));
    const rescueReceipts = receipts.filter((receipt) =>
      receipt.operation_id.includes(":rescue:"),
    );
    expect(rescueReceipts).toHaveLength(1);
    expect(rescueReceipts[0]?.operation_id).toBe(
      `${reflection?.operationId.split(":rescue:")[0] ?? ""}:rescue:${reflection?.id ?? ""}`,
    );
  });

  test("a second rescue run is unchanged and writes nothing new", async () => {
    const { fixture } = await rescuedWiki();
    const noteBytes = readFileSync(fixture.notePath);
    const logBefore = weeklyLogText(fixture.wiki);
    const again = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
      "--rescue",
    ]);
    expect(again.exitCode, again.envelope.message).toBe(0);
    expect(briefRefreshRecords(again.envelope.result.data)["records"]).toEqual([
      { status: "unchanged", record: "person_ada" },
    ]);
    expect(readFileSync(fixture.notePath)).toEqual(noteBytes);
    expect(weeklyLogText(fixture.wiki)).toBe(logBefore);
  });

  test("rescuing both generated blocks stores two reflections under two receipts", async () => {
    const fixture = await appliedBriefWiki();
    handEditBrief(fixture.notePath);
    handEditComingUp(fixture.notePath);
    const outcome = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
      "--rescue",
    ]);
    expect(
      outcome.exitCode,
      `${outcome.envelope.result.causeCode}: ${outcome.envelope.message}`,
    ).toBe(0);
    const reflections = storedIn(fixture.stateHome).items.filter(
      (item) => item.source === "reflection",
    );
    expect(reflections.map((item) => item.text).toSorted()).toEqual(
      [handEditedPlainLine, comingUpEditedPlainLine].toSorted(),
    );
    const receipts = readSqlReceipts(storePathIn(fixture.stateHome)).filter(
      (receipt) => receipt.operation_id.includes(":rescue:"),
    );
    expect(receipts).toHaveLength(2);
    const log = weeklyLogText(fixture.wiki);
    expect(log).toContain("Kept from a hand edit to The story so far.");
    expect(log).toContain("Kept from a hand edit to Coming up.");
  });

  test("a removed line only rebuilds the block and captures nothing", async () => {
    const fixture = await appliedBriefWiki();
    const applied = readFileSync(fixture.notePath, "utf8");
    removeBriefNextLine(fixture.notePath);
    const outcome = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
      "--rescue",
    ]);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(
      briefRefreshRecords(outcome.envelope.result.data)["records"],
    ).toEqual([
      {
        status: "written",
        record: "person_ada",
        headingsWritten: ["The story so far"],
      },
    ]);
    expect(readFileSync(fixture.notePath, "utf8")).toBe(applied);
    expect(
      storedIn(fixture.stateHome).items.filter(
        (item) => item.source === "reflection",
      ),
    ).toEqual([]);
  });

  test("kept text over the reflection limit is refused and nothing changes", async () => {
    const fixture = await appliedBriefWiki();
    handEditBrief(fixture.notePath, `> - ${"x".repeat(2001)}`);
    const noteBytes = readFileSync(fixture.notePath);
    const storePath = storePathIn(fixture.stateHome);
    const storeBefore = storeFingerprint(storePath);
    const logBefore = weeklyLogText(fixture.wiki);
    const outcome = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
      "--rescue",
    ]);
    expect(outcome.exitCode, outcome.envelope.message).not.toBe(0);
    expect(outcome.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_REFUSED");
    expect(outcome.envelope.message).toContain("My notes");
    expect(readFileSync(fixture.notePath)).toEqual(noteBytes);
    expect(storeFingerprint(storePath)).toBe(storeBefore);
    expect(weeklyLogText(fixture.wiki)).toBe(logBefore);
  });

  test("rescuing the same hand edit after its reflection was retracted is refused before the write and changes nothing", async () => {
    const { fixture } = await rescuedWiki();
    const reflectionId = storedIn(fixture.stateHome).items.find(
      (item) => item.source === "reflection",
    )?.id;
    if (reflectionId === undefined) throw new Error("Expected a reflection.");
    await pushBatchInProcess(fixture.cli, fixture.wiki, {
      version: 1,
      source: "reflection",
      window: { from: "2026-05-15T00:00:00Z", through: "2026-05-16T00:00:00Z" },
      records: ["person_ada"],
      items: [],
      retractions: [{ id: reflectionId, record: "person_ada" }],
    });
    handEditBrief(fixture.notePath);
    const noteBytes = readFileSync(fixture.notePath);
    const storePath = storePathIn(fixture.stateHome);
    const storeBefore = storeFingerprint(storePath);
    const logBefore = weeklyLogText(fixture.wiki);
    const outcome = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
      "--rescue",
    ]);
    expect(outcome.exitCode, outcome.envelope.message).not.toBe(0);
    expect(outcome.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_REFUSED");
    expect(outcome.envelope.message).toMatch(/retracted.*Repair:/s);
    expect(readFileSync(fixture.notePath)).toEqual(noteBytes);
    expect(storeFingerprint(storePath)).toBe(storeBefore);
    expect(weeklyLogText(fixture.wiki)).toBe(logBefore);
  });

  test("a store at its highest arrival refuses the rescue before the write and changes nothing", async () => {
    const fixture = await appliedBriefWiki();
    handEditBrief(fixture.notePath);
    const storePath = storePathIn(fixture.stateHome);
    const database = new Database(storePath, { readwrite: true });
    try {
      database
        .query("UPDATE meta SET value = ? WHERE key = 'highest_arrival'")
        .run(String(Number.MAX_SAFE_INTEGER));
    } finally {
      database.close();
    }
    const noteBytes = readFileSync(fixture.notePath);
    const storeBefore = storeFingerprint(storePath);
    const logBefore = weeklyLogText(fixture.wiki);
    const outcome = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
      "--rescue",
    ]);
    expect(outcome.exitCode, outcome.envelope.message).not.toBe(0);
    expect(outcome.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_REFUSED");
    expect(outcome.envelope.message).toMatch(/highest_arrival.*Repair:/s);
    expect(readFileSync(fixture.notePath)).toEqual(noteBytes);
    expect(storeFingerprint(storePath)).toBe(storeBefore);
    expect(weeklyLogText(fixture.wiki)).toBe(logBefore);
  });

  test("a pending store erasure refuses the rescue at the plan read and changes nothing", async () => {
    const fixture = await appliedBriefWiki();
    handEditBrief(fixture.notePath);
    const noteBytes = readFileSync(fixture.notePath);
    const storePath = storePathIn(fixture.stateHome);
    seedPendingErasure(storePath);
    const storeBefore = storeFingerprint(storePath);
    const logBefore = weeklyLogText(fixture.wiki);
    const outcome = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
      "--rescue",
    ]);
    expect(outcome.exitCode, outcome.envelope.message).not.toBe(0);
    expect(outcome.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_PENDING",
    );
    expect(readFileSync(fixture.notePath)).toEqual(noteBytes);
    expect(storeFingerprint(storePath)).toBe(storeBefore);
    expect(weeklyLogText(fixture.wiki)).toBe(logBefore);
  });
});
