import { describe, expect, test } from "bun:test";
import type { BlockReplacement, HeaderFieldWrite } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import {
  currentUtcDay,
  readFamilyCheckFindings,
  surfaceForSinglePerson,
} from "./support/seal-check.ts";
import { runSectionWrite } from "./support/section-write.ts";

describe("spec X amendment B3", () => {
  test("spec X amendment B3: recoverable-steps header step is not lost on crash; no-header contrast reads landed; atomic-file header edit gives no finding", async () => {
    const today = currentUtcDay();
    const blockPut: BlockReplacement = {
      key: "2027-03 March",
      plain: "### 2027-03 March\nWritten before header step.",
      appearance: { kind: "command", writtenOn: today },
    };
    const headerWrite: readonly HeaderFieldWrite[] = [
      { name: "status", value: "updated" },
    ];

    const stateHomeA = newStateHome();
    const wikiA = ingestionWiki();
    const surfaceA = surfaceForSinglePerson(true, {
      publication: "recoverable-steps",
    });
    const cliA = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHomeA },
      ingestion: true,
      noteSurface: () => surfaceA,
      commandOwnedSections: ["Fixture blocks"],
    });
    surfaceA.failNextPublishAt("after-block-0");
    const stoppedA = await runSectionWrite(cliA, wikiA, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-b3-a-1",
      puts: [blockPut],
      fields: { "2027-03 March": "counted=1" },
      headerFields: headerWrite,
    });
    expect(
      stoppedA.kind === "committed" && stoppedA.outcome.kind === "unconfirmed",
    ).toBe(true);

    const resumedA = await runSectionWrite(cliA, wikiA, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-b3-a-2",
      puts: [blockPut],
      fields: { "2027-03 March": "counted=1" },
      headerFields: headerWrite,
    });
    expect(
      resumedA.kind === "committed" && resumedA.outcome.kind === "written",
    ).toBe(true);
    const readA = await surfaceA.read("person_ada_example", "Fixture blocks");
    expect(readA.kind).toBe("read");
    if (readA.kind === "read") {
      expect(readA.note.context.headerFields["status"]).toBe("updated");
    }
    const storeA = readItemStore(storeSelectionIn(stateHomeA));
    expect(storeA.kind).toBe("ok");
    if (storeA.kind === "ok") {
      expect(storeA.value.pendingPublications).toEqual([]);
    }

    const stateHomeB = newStateHome();
    const wikiB = ingestionWiki();
    const surfaceB = surfaceForSinglePerson(true, {
      publication: "recoverable-steps",
    });
    const cliB = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHomeB },
      ingestion: true,
      noteSurface: () => surfaceB,
      commandOwnedSections: ["Fixture blocks"],
    });
    surfaceB.failNextPublishAt("after-block-0");
    await runSectionWrite(cliB, wikiB, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-b3-b-1",
      puts: [blockPut],
      fields: { "2027-03 March": "counted=1" },
      headerFields: headerWrite,
    });

    const otherB = await runSectionWrite(cliB, wikiB, {
      commandIdentity: "fixture-wiki.other.write",
      operationId: "op-b3-b-2",
      puts: [
        {
          key: "2027-04 April",
          plain: "### 2027-04 April\nOther command write.",
          appearance: { kind: "command", writtenOn: today },
        },
      ],
    });
    expect(otherB.kind).toBe("refused");
    if (otherB.kind === "refused") {
      expect(otherB.fault.kind).toBe("pending-publication");
      expect(otherB.fault.repair).toContain("fixture-block put");
    }
    const storeB = readItemStore(storeSelectionIn(stateHomeB));
    expect(storeB.kind).toBe("ok");
    if (storeB.kind === "ok") {
      expect(storeB.value.pendingPublications).toHaveLength(1);
      expect(storeB.value.pendingPublications[0]?.targetBlocksJson).toContain(
        "updated",
      );
    }

    const stateHomeContrast = newStateHome();
    const wikiContrast = ingestionWiki();
    const surfaceContrast = surfaceForSinglePerson(true, {
      publication: "recoverable-steps",
    });
    const cliContrast = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHomeContrast },
      ingestion: true,
      noteSurface: () => surfaceContrast,
      commandOwnedSections: ["Fixture blocks"],
    });
    surfaceContrast.failNextPublishAt("after-block-0");
    await runSectionWrite(cliContrast, wikiContrast, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-b3-contrast-1",
      puts: [blockPut],
      fields: { "2027-03 March": "counted=1" },
      headerFields: [],
    });
    const otherContrast = await runSectionWrite(cliContrast, wikiContrast, {
      commandIdentity: "fixture-wiki.other.write",
      operationId: "op-b3-contrast-2",
      puts: [
        {
          key: "2027-04 April",
          plain: "### 2027-04 April\nOther write after no-header landed row.",
          appearance: { kind: "command", writtenOn: today },
        },
      ],
    });
    expect(
      otherContrast.kind === "committed" &&
        otherContrast.outcome.kind === "written",
    ).toBe(true);

    const stateHomeAtomic = newStateHome();
    const wikiAtomic = ingestionWiki();
    const surfaceAtomic = surfaceForSinglePerson(true, {
      publication: "atomic-file",
    });
    const cliAtomic = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHomeAtomic },
      ingestion: true,
      noteSurface: () => surfaceAtomic,
      commandOwnedSections: ["Fixture blocks"],
    });
    surfaceAtomic.failNextPublishAt("after-write");
    await runSectionWrite(cliAtomic, wikiAtomic, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-b3-atomic-1",
      puts: [blockPut],
      fields: { "2027-03 March": "counted=1" },
      headerFields: headerWrite,
    });
    surfaceAtomic.editHeaderField("person_ada_example", "status", "person-set");
    const checkAtomic = await cliAtomic.inProcess([
      "family",
      "check",
      "--wiki",
      wikiAtomic,
    ]);
    expect(checkAtomic.kind === "envelope" && checkAtomic.exitCode === 0).toBe(
      true,
    );
    if (checkAtomic.kind === "envelope") {
      expect(readFamilyCheckFindings(checkAtomic.envelope.result.data)).toEqual(
        [],
      );
    }
  });
});
