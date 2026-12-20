import { describe, expect, expectTypeOf, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { readStoredItems } from "agent-wiki-core/ingestion";
import type {
  ReadStoredItemsOptions,
  ReadStoredItemsOutcome,
  StoredCoverageView,
  StoredItemCompletion,
  StoredItemConsentView,
  StoredItemDue,
  StoredItemEventTime,
  StoredItemRevisionView,
  StoredItemView,
} from "agent-wiki-core/ingestion";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  storeFolderIn,
} from "./support/ingestion-wiki.ts";

const refusedOutcomeSchema = z.strictObject({
  kind: z.literal("refused"),
  reason: z.string(),
  message: z.string(),
});

function callReadStoredItemsRuntime(raw: unknown) {
  return refusedOutcomeSchema.safeParse(
    Reflect.apply(readStoredItems, undefined, [raw]),
  );
}

function validBase(stateHome: string, wiki: string): ReadStoredItemsOptions {
  return {
    cli: "fixture-wiki",
    wikiRoot: wiki,
    environment: { XDG_STATE_HOME: stateHome },
    sources: ["chat"],
    kinds: ["interaction"],
    subject: { kind: "record", record: "person_ada_example" },
    occurred: {
      from: "2026-11-01T00:00:00Z",
      through: "2026-11-08T00:00:00Z",
      undated: "exclude",
    },
    coverage: {
      from: "2026-11-01T00:00:00Z",
      through: "2026-11-08T00:00:00Z",
    },
    eligibility: "eligible",
  };
}

describe("S5: readStoredItems filter guards, store-selection, no-store, and plain types", () => {
  test("breaks each typed filter guard alone and returns invalid-filter with Repair:", () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const base = validBase(stateHome, wiki);

    expect<unknown>(readStoredItems(base)).toEqual({
      kind: "no-store",
      storeId: firstStoreId,
      storeEpoch: 0,
    });

    const typedCases: readonly {
      readonly label: string;
      readonly input: ReadStoredItemsOptions;
    }[] = [
      {
        label: "occurred from === through",
        input: {
          ...base,
          occurred: {
            from: "2026-11-08T00:00:00Z",
            through: "2026-11-08T00:00:00Z",
          },
        },
      },
      {
        label: "occurred from > through",
        input: {
          ...base,
          occurred: {
            from: "2026-11-09T00:00:00Z",
            through: "2026-11-08T00:00:00Z",
          },
        },
      },
      {
        label: "occurred offset-equal from === through",
        input: {
          ...base,
          occurred: {
            from: "2026-11-08T02:00:00+02:00",
            through: "2026-11-08T00:00:00Z",
          },
        },
      },
      {
        label: "coverage from === through",
        input: {
          ...base,
          coverage: {
            from: "2026-11-08T00:00:00Z",
            through: "2026-11-08T00:00:00Z",
          },
        },
      },
      {
        label: "coverage from > through",
        input: {
          ...base,
          coverage: {
            from: "2026-11-09T00:00:00Z",
            through: "2026-11-08T00:00:00Z",
          },
        },
      },
      {
        label: "bad instant grammar without offset",
        input: {
          ...base,
          occurred: { from: "2026-11-01T10:00:00" },
        },
      },
      {
        label: "invalid calendar date 2026-02-30",
        input: {
          ...base,
          occurred: { from: "2026-02-30T10:00:00Z" },
        },
      },
      {
        label: "non-leap-year 2026-02-29",
        input: {
          ...base,
          coverage: { through: "2026-02-29T10:00:00Z" },
        },
      },
      {
        label: "blank cli",
        input: { ...base, cli: "   " },
      },
      {
        label: "blank wikiRoot",
        input: { ...base, wikiRoot: "" },
      },
      {
        label: "invalid source name",
        input: { ...base, sources: ["Bad_Source"] },
      },
      {
        label: "invalid kind name",
        input: { ...base, kinds: ["Bad Kind"] },
      },
      {
        label: "invalid record subject",
        input: { ...base, subject: { kind: "record", record: " leading" } },
      },
    ];

    const failures: string[] = [];
    for (const entry of typedCases) {
      const outcome = readStoredItems(entry.input);
      if (
        outcome.kind !== "refused" ||
        outcome.reason !== "invalid-filter" ||
        !outcome.message.includes("Repair:")
      ) {
        failures.push(`${entry.label}: got ${JSON.stringify(outcome)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  test("breaks each runtime shape guard alone (empty spans, empty arrays, bad party/eligibility, extra keys) and refuses invalid-filter with Repair:", () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const base = validBase(stateHome, wiki);

    const runtimeCases: readonly {
      readonly label: string;
      readonly input: unknown;
    }[] = [
      { label: "empty occurred span", input: { ...base, occurred: {} } },
      {
        label: "occurred with undated only",
        input: { ...base, occurred: { undated: "include" } },
      },
      { label: "empty coverage span", input: { ...base, coverage: {} } },
      {
        label: "non-object environment",
        input: { ...base, environment: null },
      },
      { label: "empty sources array", input: { ...base, sources: [] } },
      { label: "empty kinds array", input: { ...base, kinds: [] } },
      {
        label: "invalid party subject",
        input: { ...base, subject: { kind: "party", party: "pk1_short" } },
      },
      {
        label: "invalid eligibility",
        input: { ...base, eligibility: "retracted" },
      },
      { label: "unknown top-level key", input: { ...base, extra: true } },
      {
        label: "unknown subject key",
        input: {
          ...base,
          subject: {
            kind: "record",
            record: "person_ada_example",
            extra: "x",
          },
        },
      },
      {
        label: "unknown occurred key",
        input: {
          ...base,
          occurred: { from: "2026-11-01T00:00:00Z", extra: "x" },
        },
      },
      {
        label: "unknown coverage key",
        input: {
          ...base,
          coverage: { from: "2026-11-01T00:00:00Z", extra: "x" },
        },
      },
    ];

    const failures: string[] = [];
    for (const entry of runtimeCases) {
      const parsed = callReadStoredItemsRuntime(entry.input);
      if (
        !parsed.success ||
        parsed.data.reason !== "invalid-filter" ||
        !parsed.data.message.includes("Repair:")
      ) {
        failures.push(`${entry.label}: got ${JSON.stringify(parsed)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  test("returns no-store for missing store ID (storeId: null) and for configured store ID with missing DB file (preserving epoch floor)", () => {
    const stateHome = newStateHome();
    const wikiWithoutStoreId = ingestionWiki({ storeId: null });
    expect<unknown>(
      readStoredItems({
        cli: "fixture-wiki",
        wikiRoot: wikiWithoutStoreId,
        environment: { XDG_STATE_HOME: stateHome },
      }),
    ).toEqual({
      kind: "no-store",
      storeId: null,
      storeEpoch: 0,
    });

    const wikiWithStoreId = ingestionWiki();
    expect<unknown>(
      readStoredItems({
        cli: "fixture-wiki",
        wikiRoot: wikiWithStoreId,
        environment: { XDG_STATE_HOME: stateHome },
      }),
    ).toEqual({
      kind: "no-store",
      storeId: firstStoreId,
      storeEpoch: 0,
    });

    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    writeFileSync(
      join(storeFolderIn(stateHome), `${firstStoreId}.epoch-floor`),
      "2\n",
    );
    expect<unknown>(
      readStoredItems({
        cli: "fixture-wiki",
        wikiRoot: wikiWithStoreId,
        environment: { XDG_STATE_HOME: stateHome },
      }),
    ).toEqual({
      kind: "no-store",
      storeId: firstStoreId,
      storeEpoch: 2,
    });
  });

  test("refuses store-selection failures with Repair: for corrupt item-store-id.json, missing state env, and state folder inside wiki root", () => {
    const stateHome = newStateHome();
    const badIdentityWiki = ingestionWiki({ rawIdentity: "{not-json" });
    const badIdentity = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: badIdentityWiki,
      environment: { XDG_STATE_HOME: stateHome },
    });
    expect(badIdentity.kind).toBe("refused");
    if (badIdentity.kind === "refused") {
      expect(badIdentity.reason).toBe("store-selection");
      expect(badIdentity.message).toContain("Repair:");
    }

    const goodWiki = ingestionWiki();
    const noEnv = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: goodWiki,
      environment: {},
    });
    expect(noEnv.kind).toBe("refused");
    if (noEnv.kind === "refused") {
      expect(noEnv.reason).toBe("store-selection");
      expect(noEnv.message).toContain("Repair:");
    }

    const insideWiki = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: goodWiki,
      environment: { XDG_STATE_HOME: join(goodWiki, "nested-state") },
    });
    expect(insideWiki.kind).toBe("refused");
    if (insideWiki.kind === "refused") {
      expect(insideWiki.reason).toBe("store-selection");
      expect(insideWiki.message).toContain("Repair:");
    }
  });

  test("exported view and outcome types stay plain strings without leaking internal brands", () => {
    expectTypeOf<StoredItemEventTime>().toEqualTypeOf<
      | { readonly kind: "dated"; readonly occurred: string }
      | { readonly kind: "undated" }
    >();
    expectTypeOf<StoredItemDue>().toEqualTypeOf<
      | { readonly kind: "day"; readonly day: string }
      | { readonly kind: "instant"; readonly at: string }
    >();
    expectTypeOf<StoredItemCompletion>().toEqualTypeOf<
      | { readonly kind: "open" }
      | { readonly kind: "completed"; readonly at: string | null }
    >();
    expectTypeOf<StoredItemConsentView>().toEqualTypeOf<
      | {
          readonly kind: "recorded";
          readonly from: "all-participants";
          readonly recorded: string;
          readonly reference: string | null;
        }
      | { readonly kind: "none" }
    >();
    expectTypeOf<
      StoredItemRevisionView["fingerprint"]
    >().toEqualTypeOf<string>();
    expectTypeOf<StoredItemView["fingerprint"]>().toEqualTypeOf<string>();
    expectTypeOf<StoredItemRevisionView["refersTo"]>().toEqualTypeOf<{
      readonly from: string;
      readonly through: string;
    } | null>();
    expectTypeOf<
      Extract<ReadStoredItemsOutcome, { readonly kind: "no-store" }>
    >().toEqualTypeOf<{
      readonly kind: "no-store";
      readonly storeId: string | null;
      readonly storeEpoch: number;
    }>();
    expectTypeOf<
      Extract<ReadStoredItemsOutcome, { readonly kind: "items" }>
    >().toEqualTypeOf<{
      readonly kind: "items";
      readonly storeId: string;
      readonly storeEpoch: number;
      readonly readThrough: number;
      readonly items: readonly StoredItemView[];
      readonly coverage: readonly StoredCoverageView[];
    }>();
    const noStoreFake: ReadStoredItemsOutcome = {
      kind: "no-store",
      storeId: null,
      storeEpoch: 0,
    };
    const itemsFake: ReadStoredItemsOutcome = {
      kind: "items",
      storeId: firstStoreId,
      storeEpoch: 0,
      readThrough: 0,
      items: [],
      coverage: [],
    };
    expectTypeOf(noStoreFake).toExtend<ReadStoredItemsOutcome>();
    expectTypeOf(itemsFake).toExtend<ReadStoredItemsOutcome>();
    expectTypeOf<
      Extract<ReadStoredItemsOutcome, { readonly kind: "refused" }>
    >().toEqualTypeOf<{
      readonly kind: "refused";
      readonly reason:
        | "busy"
        | "not-writable"
        | "interrupted-write"
        | "newer-format"
        | "identity"
        | "corrupt"
        | "below-floor"
        | "erasure-pending"
        | "store-error"
        | "invalid-filter"
        | "store-selection";
      readonly message: string;
    }>();
  });
});
