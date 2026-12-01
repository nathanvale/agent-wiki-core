import { describe, expect, test } from "bun:test";
import type { PreparedPublication, PublishRun } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { forwardSurface } from "./support/note-surface.ts";
import {
  currentUtcDay,
  putFixtureBlock,
  readFamilyCheckFindings,
  surfaceForSinglePerson,
} from "./support/seal-check.ts";
import { runSectionWrite } from "./support/section-write.ts";

function createSinglePersonFixture() {
  const stateHome = newStateHome();
  const wiki = ingestionWiki();
  const surface = surfaceForSinglePerson(true);
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    noteSurface: () => surface,
    commandOwnedSections: ["Fixture blocks"],
  });
  return { stateHome, wiki, surface, cli };
}

function putArgs(
  wiki: string,
  key: string,
  plain: string,
  writtenOn: string,
  fields: string,
): string[] {
  return [
    "fixture-block",
    "put",
    "--wiki",
    wiki,
    "--record",
    "person_ada_example",
    "--key",
    key,
    "--plain",
    plain,
    "--written-on",
    writtenOn,
    "--fields",
    fields,
  ];
}

describe("spec X check 8: interrupted writes, settlement and concurrent lock", () => {
  test("stopped after pending row and before surface write: same input finishes written; another input drops row and writes its own", async () => {
    const today = currentUtcDay();
    const same = createSinglePersonFixture();
    const argsA = putArgs(
      same.wiki,
      "2027-03 March",
      "### 2027-03 March\nFirst draft body.",
      today,
      "counted=1",
    );
    same.surface.failNextPublishAt("before-write");
    const stoppedSame = await same.cli.inProcess(argsA);
    expect(stoppedSame.kind === "envelope" && stoppedSame.exitCode === 3).toBe(
      true,
    );
    if (stoppedSame.kind === "envelope") {
      expect(stoppedSame.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_UNCONFIRMED",
      );
    }
    const storeMid = readItemStore(storeSelectionIn(same.stateHome));
    expect(storeMid.kind).toBe("ok");
    if (storeMid.kind !== "ok") return;
    expect(storeMid.value.pendingPublications).toHaveLength(1);
    expect(storeMid.value.blockEntries).toHaveLength(0);

    const retrySame = await same.cli.inProcess(argsA);
    expect(retrySame.kind === "envelope" && retrySame.exitCode === 0).toBe(
      true,
    );
    if (retrySame.kind === "envelope") {
      const data = readObject(
        retrySame.envelope.result.data,
        "retry same data",
        (record) => record,
      );
      expect(data["outcome"]).toBe("written");
    }
    const storeAfterSame = readItemStore(storeSelectionIn(same.stateHome));
    expect(storeAfterSame.kind).toBe("ok");
    if (storeAfterSame.kind !== "ok") return;
    expect(storeAfterSame.value.pendingPublications).toEqual([]);
    expect(
      storeAfterSame.value.blockEntries.map((entry) => entry.blockKey),
    ).toEqual(["2027-03 March"]);

    const other = createSinglePersonFixture();
    other.surface.failNextPublishAt("before-write");
    const stoppedOther = await other.cli.inProcess(
      putArgs(
        other.wiki,
        "2027-03 March",
        "### 2027-03 March\nNever landed.",
        today,
        "counted=1",
      ),
    );
    expect(
      stoppedOther.kind === "envelope" && stoppedOther.exitCode === 3,
    ).toBe(true);

    const otherRun = await other.cli.inProcess(
      putArgs(
        other.wiki,
        "2027-04 April",
        "### 2027-04 April\nSecond input replaces dropped row.",
        today,
        "counted=2",
      ),
    );
    expect(otherRun.kind === "envelope" && otherRun.exitCode === 0).toBe(true);
    if (otherRun.kind === "envelope") {
      const data = readObject(
        otherRun.envelope.result.data,
        "other input data",
        (record) => record,
      );
      expect(data["outcome"]).toBe("written");
    }
    const storeAfterOther = readItemStore(storeSelectionIn(other.stateHome));
    expect(storeAfterOther.kind).toBe("ok");
    if (storeAfterOther.kind !== "ok") return;
    expect(storeAfterOther.value.pendingPublications).toEqual([]);
    expect(
      storeAfterOther.value.blockEntries.map((entry) => entry.blockKey),
    ).toEqual(["2027-04 April"]);
  });

  test("fields-only write stopped after pending row: same input ends written; another input drops row and writes its own", async () => {
    const today = currentUtcDay();
    const plain = "### 2027-03 March\nUnchanged plain form.";

    const same = createSinglePersonFixture();
    await putFixtureBlock(same.cli, same.wiki, {
      key: "2027-03 March",
      plain,
      writtenOn: today,
      fields: "counted=1",
    });
    const fieldsArgs = putArgs(
      same.wiki,
      "2027-03 March",
      plain,
      today,
      "counted=2",
    );
    same.surface.failNextPublishAt("before-write");
    const stoppedFields = await same.cli.inProcess(fieldsArgs);
    expect(
      stoppedFields.kind === "envelope" && stoppedFields.exitCode === 3,
    ).toBe(true);

    const retryFields = await same.cli.inProcess(fieldsArgs);
    expect(retryFields.kind === "envelope" && retryFields.exitCode === 0).toBe(
      true,
    );
    if (retryFields.kind === "envelope") {
      const data = readObject(
        retryFields.envelope.result.data,
        "fields retry data",
        (record) => record,
      );
      expect(data["outcome"]).toBe("written");
    }
    const storeAfterSame = readItemStore(storeSelectionIn(same.stateHome));
    expect(storeAfterSame.kind).toBe("ok");
    if (storeAfterSame.kind !== "ok") return;
    expect(storeAfterSame.value.pendingPublications).toEqual([]);
    expect(storeAfterSame.value.blockEntries).toHaveLength(1);
    expect(storeAfterSame.value.blockEntries[0]?.fields).toBe("counted=2");

    const other = createSinglePersonFixture();
    await putFixtureBlock(other.cli, other.wiki, {
      key: "2027-03 March",
      plain,
      writtenOn: today,
      fields: "counted=1",
    });
    other.surface.failNextPublishAt("before-write");
    await other.cli.inProcess(
      putArgs(other.wiki, "2027-03 March", plain, today, "counted=2"),
    );
    const otherFieldsRun = await other.cli.inProcess(
      putArgs(other.wiki, "2027-03 March", plain, today, "counted=3"),
    );
    expect(
      otherFieldsRun.kind === "envelope" && otherFieldsRun.exitCode === 0,
    ).toBe(true);
    const storeAfterOther = readItemStore(storeSelectionIn(other.stateHome));
    expect(storeAfterOther.kind).toBe("ok");
    if (storeAfterOther.kind !== "ok") return;
    expect(storeAfterOther.value.pendingPublications).toEqual([]);
    expect(storeAfterOther.value.blockEntries).toHaveLength(1);
    expect(storeAfterOther.value.blockEntries[0]?.fields).toBe("counted=3");
  });

  test("stopped after surface write and before entries commit: family check has no finding, same input replies unchanged, another input settles then writes, and a hand edit with a deciding sibling reads seal-broken", async () => {
    const today = currentUtcDay();
    const same = createSinglePersonFixture();
    const argsFirst = putArgs(
      same.wiki,
      "2027-03 March",
      "### 2027-03 March\nLanded on surface.",
      today,
      "counted=1",
    );
    same.surface.failNextPublishAt("after-write");
    const stoppedAfterWrite = await same.cli.inProcess(argsFirst);
    expect(
      stoppedAfterWrite.kind === "envelope" &&
        stoppedAfterWrite.exitCode === 3 &&
        stoppedAfterWrite.envelope.result.causeCode ===
          "DOMAIN_INGESTION_UNCONFIRMED",
    ).toBe(true);

    const checkWhilePending = await same.cli.inProcess([
      "family",
      "check",
      "--wiki",
      same.wiki,
    ]);
    expect(
      checkWhilePending.kind === "envelope" && checkWhilePending.exitCode === 0,
    ).toBe(true);
    if (checkWhilePending.kind === "envelope") {
      expect(
        readFamilyCheckFindings(checkWhilePending.envelope.result.data),
      ).toEqual([]);
    }

    const sameAgain = await same.cli.inProcess(argsFirst);
    expect(sameAgain.kind === "envelope" && sameAgain.exitCode === 0).toBe(
      true,
    );
    if (sameAgain.kind === "envelope") {
      const data = readObject(
        sameAgain.envelope.result.data,
        "same again after landed data",
        (record) => record,
      );
      expect(data["outcome"]).toBe("unchanged");
    }
    const storeSettledSame = readItemStore(storeSelectionIn(same.stateHome));
    expect(storeSettledSame.kind).toBe("ok");
    if (storeSettledSame.kind !== "ok") return;
    expect(storeSettledSame.value.pendingPublications).toEqual([]);
    expect(
      storeSettledSame.value.blockEntries.map((entry) => entry.blockKey),
    ).toEqual(["2027-03 March"]);

    const other = createSinglePersonFixture();
    other.surface.failNextPublishAt("after-write");
    await other.cli.inProcess(
      putArgs(
        other.wiki,
        "2027-03 March",
        "### 2027-03 March\nFirst landed block.",
        today,
        "counted=1",
      ),
    );
    const nextInput = await other.cli.inProcess(
      putArgs(
        other.wiki,
        "2027-04 April",
        "### 2027-04 April\nSecond block after settling first.",
        today,
        "counted=2",
      ),
    );
    expect(nextInput.kind === "envelope" && nextInput.exitCode === 0).toBe(
      true,
    );
    const storeSettledOther = readItemStore(storeSelectionIn(other.stateHome));
    expect(storeSettledOther.kind).toBe("ok");
    if (storeSettledOther.kind !== "ok") return;
    expect(storeSettledOther.value.pendingPublications).toEqual([]);
    expect(
      storeSettledOther.value.blockEntries.map((entry) => entry.blockKey),
    ).toEqual(["2027-03 March", "2027-04 April"]);

    const hand = createSinglePersonFixture();
    hand.surface.failNextPublishAt("after-write");
    const stoppedTwoBlocks = await runSectionWrite(hand.cli, hand.wiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-two-block-landed",
      puts: [
        {
          key: "2027-03 March",
          plain: "### 2027-03 March\nBlock one landed.",
          appearance: { kind: "command", writtenOn: today },
        },
        {
          key: "2027-04 April",
          plain: "### 2027-04 April\nBlock two landed.",
          appearance: { kind: "command", writtenOn: today },
        },
      ],
      fields: { "2027-03 March": "counted=1", "2027-04 April": "counted=2" },
    });
    expect(
      stoppedTwoBlocks.kind === "committed" &&
        stoppedTwoBlocks.outcome.kind === "unconfirmed",
    ).toBe(true);

    hand.surface.editBlock(
      "person_ada_example",
      "Fixture blocks",
      "2027-03 March",
      {
        plain: "### 2027-03 March\nHand-edited after landed stop.",
      },
    );
    const handCheck = await hand.cli.inProcess([
      "family",
      "check",
      "--wiki",
      hand.wiki,
    ]);
    expect(handCheck.kind === "envelope" && handCheck.exitCode === 0).toBe(
      true,
    );
    if (handCheck.kind === "envelope") {
      const findings = readFamilyCheckFindings(handCheck.envelope.result.data);
      expect(findings).toHaveLength(1);
      expect(findings[0]?.check).toBe("seal");
      expect(findings[0]?.kind).toBe("seal-broken");
      expect(findings[0]?.detail).toContain("2027-03 March");
    }

    const keepOnly = createSinglePersonFixture();
    keepOnly.surface.failNextPublishAt("after-write");
    await keepOnly.cli.inProcess(
      putArgs(
        keepOnly.wiki,
        "2027-03 March",
        "### 2027-03 March\nLanded before all-keep settle.",
        today,
        "counted=1",
      ),
    );
    const keepSettled = await runSectionWrite(keepOnly.cli, keepOnly.wiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-all-keep-settle",
      puts: [],
    });
    expect(
      keepSettled.kind === "committed" &&
        keepSettled.outcome.kind === "unchanged",
    ).toBe(true);
    const storeKeep = readItemStore(storeSelectionIn(keepOnly.stateHome));
    expect(storeKeep.kind).toBe("ok");
    if (storeKeep.kind === "ok") {
      expect(storeKeep.value.pendingPublications).toEqual([]);
      expect(
        storeKeep.value.blockEntries.map((entry) => entry.blockKey),
      ).toEqual(["2027-03 March"]);
    }
  });

  test("two runs at once end with one written and one refused as held", async () => {
    const today = currentUtcDay();
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const innerSurface = surfaceForSinglePerson(true);

    const started = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    let gatedFirstPublish = false;

    const gatedSurface = forwardSurface(innerSurface, {
      async publish(prepared: PreparedPublication, run: PublishRun) {
        if (!gatedFirstPublish) {
          gatedFirstPublish = true;
          started.resolve();
          await released.promise;
        }
        return innerSurface.publish(prepared, run);
      },
    });

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => gatedSurface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const firstPromise = cli.inProcess(
      putArgs(
        wiki,
        "2027-03 March",
        "### 2027-03 March\nFirst concurrent write.",
        today,
        "counted=1",
      ),
    );
    await started.promise;

    const secondResult = await cli.inProcess(
      putArgs(
        wiki,
        "2027-04 April",
        "### 2027-04 April\nSecond concurrent write.",
        today,
        "counted=2",
      ),
    );
    released.resolve();
    const firstResult = await firstPromise;

    expect(firstResult.kind === "envelope" && firstResult.exitCode === 0).toBe(
      true,
    );
    if (firstResult.kind === "envelope") {
      const data = readObject(
        firstResult.envelope.result.data,
        "first concurrent data",
        (record) => record,
      );
      expect(data["outcome"]).toBe("written");
    }
    expect(
      secondResult.kind === "envelope" && secondResult.exitCode === 3,
    ).toBe(true);
    if (secondResult.kind === "envelope") {
      expect(secondResult.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_HELD",
      );
    }
  });
});
