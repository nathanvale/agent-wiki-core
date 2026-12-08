import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { batchContract, checkBatch } from "agent-wiki-core/ingestion";
import { batchJsonSchemaFile } from "../scripts/generate-batch-json-schema.ts";
import { itemFingerprint } from "../src/shared/item-store/fingerprints.ts";
import { oracleItemFingerprint } from "./support/chapter-plan.ts";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
  positionsAndKinds,
} from "./support/ingestion.ts";
import { parseJsonRecord } from "./support/json.ts";
import {
  ingestionWiki,
  newStateHome,
  pushArguments,
  runFixtureInProcess,
} from "./support/ingestion-wiki.ts";
import { root } from "./support/wiki.ts";

const partyA =
  "pk1_a873f72d1f1a3d55acf3e43245f212956e431f95e01bc9a48598af6472ed68f2";
const partyB =
  "pk1_f45ae0047c6e9360c91cdc6319c56484d43497684fa115446a9217741a94c7b2";

const committedSchema = parseJsonRecord(
  readFileSync(join(root, batchJsonSchemaFile), "utf8"),
  batchJsonSchemaFile,
);
const schemaAccepts = new Ajv2020({ strict: true }).compile(committedSchema);

function partyItem(
  id: string,
  party: string,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    kind: "interaction",
    party,
    locator: `chat:${id}`,
    occurred: "2026-11-02T09:00:00+11:00",
    channel: "direct",
    ...extra,
  };
}

describe("spec H check 2: batch contract addition 2, party keys, schema loosenings and fingerprints", () => {
  test("batchContract addition is 4 and schema $id carries addition-4", () => {
    expect(batchContract).toEqual({ version: 1, addition: 4 });
    expect(committedSchema["$id"]).toBe(
      "urn:agent-wiki-core:ingestion-batch:version-1:addition-4",
    );
  });

  test("valid party-only batch with empty records passes both checkBatch and JSON Schema", () => {
    const batch = {
      version: 1,
      source: "chat",
      window: {
        from: "2026-11-01T00:00:00+11:00",
        through: "2026-11-08T00:00:00+11:00",
      },
      records: [],
      parties: [partyA],
      items: [partyItem("party-msg-1", partyA)],
    };
    expect(schemaAccepts(batch)).toBe(true);
    const checked = checkBatch(batch, exampleDeclarationsOracle);
    expect(checked.ok).toBe(true);
  });

  test("item with both record and party, or neither, gives item-subject at items.N with no value echoed", () => {
    const withBoth = {
      ...chatBatch([{ ...chatItem("both-1"), party: partyA }]),
      parties: [partyA],
    };
    const bothResult = checkBatch(withBoth, exampleDeclarationsOracle);
    expect(bothResult.ok).toBe(false);
    if (!bothResult.ok) {
      expect(positionsAndKinds(bothResult.findings)).toEqual([
        "items.0 item-subject",
      ]);
      expect(JSON.stringify(bothResult)).not.toContain(partyA);
    }

    const withNeither = chatBatch([
      {
        id: "neither-1",
        kind: "interaction",
        locator: "chat:neither-1",
        occurred: "2026-11-02T09:00:00+11:00",
        channel: "direct",
      },
    ]);
    expect(schemaAccepts(withNeither)).toBe(true);
    const neitherResult = checkBatch(withNeither, exampleDeclarationsOracle);
    expect(neitherResult.ok).toBe(false);
    if (!neitherResult.ok) {
      expect(positionsAndKinds(neitherResult.findings)).toEqual([
        "items.0 item-subject",
      ]);
    }
  });

  test("empty records with no parties gives no-subject at records and passes JSON Schema", () => {
    const batch = chatBatch([], { records: [] });
    expect(schemaAccepts(batch)).toBe(true);
    const checked = checkBatch(batch, exampleDeclarationsOracle);
    expect(checked.ok).toBe(false);
    if (!checked.ok) {
      expect(positionsAndKinds(checked.findings)).toEqual([
        "records no-subject",
      ]);
    }
  });

  test("unlisted party, repeated party and malformed key give expected findings with no value echoed", () => {
    const unlisted = {
      ...chatBatch([partyItem("msg-1", partyB)], { records: [] }),
      parties: [partyA],
    };
    const unlistedResult = checkBatch(unlisted, exampleDeclarationsOracle);
    expect(unlistedResult.ok).toBe(false);
    if (!unlistedResult.ok) {
      expect(positionsAndKinds(unlistedResult.findings)).toEqual([
        "items.0.party party-not-listed",
      ]);
      expect(JSON.stringify(unlistedResult)).not.toContain(partyB);
    }

    const duplicate = {
      ...chatBatch([], { records: [] }),
      parties: [partyA, partyA],
    };
    const dupResult = checkBatch(duplicate, exampleDeclarationsOracle);
    expect(dupResult.ok).toBe(false);
    if (!dupResult.ok) {
      expect(positionsAndKinds(dupResult.findings)).toEqual([
        "parties.1 duplicate-party",
      ]);
      expect(JSON.stringify(dupResult)).not.toContain(partyA);
    }

    const badKey = "pk1_not-valid-hex";
    const malformed = {
      ...chatBatch([], { records: [] }),
      parties: [badKey],
    };
    const malformedResult = checkBatch(malformed, exampleDeclarationsOracle);
    expect(malformedResult.ok).toBe(false);
    if (!malformedResult.ok) {
      expect(positionsAndKinds(malformedResult.findings)).toEqual([
        "parties.0 shape",
      ]);
      expect(JSON.stringify(malformedResult)).not.toContain(badKey);
    }
  });

  test("two items differing only in party have different fingerprints and re-send reports revised", async () => {
    const itemA = partyItem("fp-msg-1", partyA);
    const itemB = partyItem("fp-msg-1", partyB);
    const oracleA = oracleItemFingerprint({
      kind: "interaction",
      party: partyA,
      locator: "chat:fp-msg-1",
      occurred: "2026-11-01T22:00:00.000Z",
      channel: "direct",
    });
    const oracleB = oracleItemFingerprint({
      kind: "interaction",
      party: partyB,
      locator: "chat:fp-msg-1",
      occurred: "2026-11-01T22:00:00.000Z",
      channel: "direct",
    });
    expect(oracleA).not.toBe(oracleB);
    expect(itemFingerprint(itemA)).toBe(oracleA);
    expect(itemFingerprint(itemB)).toBe(oracleB);

    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const batchA = {
      version: 1,
      source: "chat",
      window: {
        from: "2026-11-01T00:00:00+11:00",
        through: "2026-11-08T00:00:00+11:00",
      },
      records: [],
      parties: [partyA],
      items: [itemA],
    };
    const batchB = {
      ...batchA,
      parties: [partyB],
      items: [itemB],
    };
    const first = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, batchA),
      { ingestionClock: () => new Date("2026-06-15T10:00:00Z") },
    );
    expect(first.kind === "envelope" && first.exitCode === 0).toBe(true);

    const second = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, batchB),
      { ingestionClock: () => new Date("2026-06-15T10:05:00Z") },
    );
    expect(second.kind === "envelope" && second.exitCode === 0).toBe(true);
    if (second.kind === "envelope") {
      expect(second.envelope.result.data).toMatchObject({
        added: 0,
        revised: 1,
        unchanged: 0,
      });
    }
  });
});
