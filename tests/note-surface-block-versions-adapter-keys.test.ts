import { describe, expect, test } from "bun:test";
import { readSection } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import {
  currentUtcDay,
  independentSha256Seal,
  putFixtureBlock,
  readFamilyCheckFindings,
  surfaceForSinglePerson,
} from "./support/seal-check.ts";

describe("spec X check 6: adapter key exclusivity across block versions", () => {
  test.each([
    {
      label: "step 3 command, step 4 put retitled key",
      step3Appearance: "command" as const,
      step4Action: "put" as const,
    },
    {
      label: "step 3 approved, step 4 put retitled key",
      step3Appearance: "approved" as const,
      step4Action: "put" as const,
    },
    {
      label: "step 3 command, step 4 leave out retitled key",
      step3Appearance: "command" as const,
      step4Action: "omit" as const,
    },
    {
      label: "step 3 approved, step 4 leave out retitled key",
      step3Appearance: "approved" as const,
      step4Action: "omit" as const,
    },
  ])(
    "stale adapter key on an earlier approved version never displaces a live block ($label)",
    async ({ step3Appearance, step4Action }) => {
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

      const approvedV1 =
        "### 2027-03 March · Original chapter\nApproved text from version one.";
      await putFixtureBlock(cli, wiki, {
        key: "2027-03 March",
        plain: approvedV1,
        appearance: "approved",
        fields: "counted=1",
      });

      surface.editBlock(
        "person_ada_example",
        "Fixture blocks",
        "2027-03 March",
        {
          key: "2027-04 April",
          plain: "### 2027-04 April\nRetitled by hand.",
        },
      );

      const marchV2Plain =
        step3Appearance === "approved"
          ? "### 2027-03 March · Second chapter\nApproved text from version two."
          : "### 2027-03 March\nCommand block version two.";
      await putFixtureBlock(cli, wiki, {
        key: "2027-03 March",
        plain: marchV2Plain,
        appearance: step3Appearance,
        ...(step3Appearance === "command" ? { writtenOn: today } : {}),
        fields: "counted=2",
      });

      if (step4Action === "put") {
        await putFixtureBlock(cli, wiki, {
          key: "2027-04 April",
          plain: "### 2027-04 April\nUpdated April block.",
          appearance: "command",
          writtenOn: today,
          fields: "counted=3",
        });
      } else {
        await putFixtureBlock(cli, wiki, {
          key: "2027-05 May",
          plain: "### 2027-05 May\nNew May block.",
          appearance: "command",
          writtenOn: today,
          fields: "counted=3",
          omit: ["2027-04 April"],
        });
      }

      const store = readItemStore(storeSelectionIn(stateHome));
      expect(store.kind).toBe("ok");
      if (store.kind !== "ok") return;

      const assignedAdapterKeys = store.value.blockEntries
        .map((entry) => entry.adapterKey)
        .filter((key) => key !== null);
      expect(new Set(assignedAdapterKeys).size).toBe(
        assignedAdapterKeys.length,
      );

      const surfaceRead = await surface.read(
        "person_ada_example",
        "Fixture blocks",
      );
      expect(surfaceRead.kind).toBe("read");
      if (surfaceRead.kind !== "read") return;
      const liveMarchBlock = surfaceRead.note.blocks.find(
        (block) => block.key === "2027-03 March",
      );
      expect(liveMarchBlock?.adapterKey).not.toBeNull();

      const marchEntries = store.value.blockEntries.filter(
        (entry) => entry.blockKey === "2027-03 March",
      );
      expect(marchEntries).toHaveLength(2);
      expect(marchEntries[0]).toMatchObject({
        blockKey: "2027-03 March",
        version: 1,
        adapterKey: null,
        plainText: approvedV1,
      });
      expect(marchEntries[1]).toMatchObject({
        blockKey: "2027-03 March",
        version: 2,
        seal: independentSha256Seal(marchV2Plain),
        state: "in-note",
        adapterKey: liveMarchBlock?.adapterKey ?? null,
        plainText: step3Appearance === "approved" ? marchV2Plain : null,
      });

      const read = await readSection(
        cli.sectionAccessFor(wiki),
        "person_ada_example",
        "Fixture blocks",
      );
      expect(read.kind).toBe("read");
      if (read.kind !== "read") return;
      expect(read.section.entries.get("2027-03 March")).toMatchObject({
        seal: independentSha256Seal(marchV2Plain),
        fields: "counted=2",
        version: 2,
      });
      const liveKeys = new Set(read.section.note.blocks.map((b) => b.key));
      expect(
        read.section.leftNote.filter((item) => liveKeys.has(item.key)),
      ).toEqual([]);

      const cleanCheck = await cli.inProcess([
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(cleanCheck.kind).toBe("envelope");
      if (cleanCheck.kind !== "envelope") return;
      expect(cleanCheck.exitCode).toBe(0);
      expect(readFamilyCheckFindings(cleanCheck.envelope.result.data)).toEqual(
        [],
      );

      surface.editBlock(
        "person_ada_example",
        "Fixture blocks",
        "2027-03 March",
        {
          plain: `${marchV2Plain}\nTampered by hand.`,
        },
      );
      const tamperedCheck = await cli.inProcess([
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(tamperedCheck.kind).toBe("envelope");
      if (tamperedCheck.kind !== "envelope") return;
      expect(tamperedCheck.exitCode).toBe(0);
      const findings = readFamilyCheckFindings(
        tamperedCheck.envelope.result.data,
      );
      expect(findings).toHaveLength(1);
      expect(findings[0]?.check).toBe("seal");
      expect(findings[0]?.kind).toBe("seal-broken");
    },
  );
});
