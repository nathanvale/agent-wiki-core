import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { currentUtcDay, surfaceForSinglePerson } from "./support/seal-check.ts";

function journalFilesIn(stateHome: string): readonly string[] {
  const stateDir = join(stateHome, "fixture-wiki", "state");
  try {
    return readdirSync(stateDir, { recursive: true })
      .map((entry) => String(entry))
      .toSorted();
  } catch {
    return [];
  }
}

describe("spec X check 7: privacy refusal and preflight conflict", () => {
  test("privacy strictest is refused with privacy-refused and leaves surface state, store rows and journal entries unchanged", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const today = currentUtcDay();
    const seedRun = await cli.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "2027-01 January",
      "--plain",
      "### 2027-01 January\nSeeded block.",
      "--written-on",
      today,
    ]);
    expect(seedRun.kind === "envelope" && seedRun.exitCode === 0).toBe(true);

    const surfaceBefore = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(surfaceBefore.kind).toBe("read");
    if (surfaceBefore.kind !== "read") return;
    const storeBefore = readItemStore(storeSelectionIn(stateHome));
    expect(storeBefore.kind).toBe("ok");
    if (storeBefore.kind !== "ok") return;
    const journalBefore = journalFilesIn(stateHome);

    const refused = await cli.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "2027-02 February",
      "--plain",
      "### 2027-02 February\nStrictest note text.",
      "--privacy",
      "strictest",
      "--written-on",
      today,
    ]);
    expect(refused.kind).toBe("envelope");
    if (refused.kind !== "envelope") return;
    expect(refused.exitCode).toBe(3);
    expect(refused.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(refused.envelope.message).toContain("privacy-refused");
    expect(refused.envelope.result.transactionState).toBe("unchanged");

    const surfaceAfter = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(surfaceAfter.kind).toBe("read");
    if (surfaceAfter.kind !== "read") return;
    expect(surfaceAfter.note.blocks.map((block) => block.plain)).toEqual(
      surfaceBefore.note.blocks.map((block) => block.plain),
    );
    const storeAfter = readItemStore(storeSelectionIn(stateHome));
    expect(storeAfter.kind).toBe("ok");
    if (storeAfter.kind !== "ok") return;
    expect(storeAfter.value.blockEntries).toEqual(
      storeBefore.value.blockEntries,
    );
    expect(storeAfter.value.pendingPublications).toEqual([]);
    expect(journalFilesIn(stateHome)).toEqual(journalBefore);
  });

  test("a note changed between read and preflight is refused as a conflict with transactionState unchanged and nothing recorded", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = memoryNoteSurface({
      adapterKeys: true,
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          location: { label: "wiki/people/ada.md", href: null },
          title: "Ada Example",
          sections: {
            "Fixture blocks": "### 2027-01 January\nOriginal block.",
          },
        },
      ],
    });
    let injectedConflict = false;
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
      stateHandle: (state) => ({
        descriptor: state.descriptor,
        report: state.report,
        history: state.history,
        transaction: (context, declaration, work) => {
          if (!injectedConflict) {
            injectedConflict = true;
            surface.editBlock(
              "person_ada_example",
              "Fixture blocks",
              "2027-01 January",
              {
                plain: "### 2027-01 January\nEdited by hand before preflight.",
              },
            );
          }
          return state.transaction(context, declaration, work);
        },
      }),
    });

    const run = await cli.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "2027-01 January",
      "--plain",
      "### 2027-01 January\nCommand replacement.",
      "--written-on",
      currentUtcDay(),
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_INGESTION_UNAVAILABLE");
    expect(run.envelope.message).toContain("conflict");
    expect(run.envelope.result.transactionState).toBe("unchanged");

    const after = await surface.read("person_ada_example", "Fixture blocks");
    expect(after.kind).toBe("read");
    if (after.kind !== "read") return;
    expect(after.note.blocks[0]?.plain).toBe(
      "### 2027-01 January\nEdited by hand before preflight.",
    );

    const store = readItemStore(storeSelectionIn(stateHome));
    expect(store.kind).toBe("missing");
  });
});
