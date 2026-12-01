import { describe, expect, test } from "bun:test";
import type { BlockReplacement } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { storeSelectionIn } from "./support/ingestion-wiki.ts";
import {
  approvedBlock,
  commandBlock,
  createPendingClassificationHarness,
  pendingTestRecordId,
  pendingTestSection,
  stepFaultFor,
} from "./support/pending-classification-harness.ts";
import type {
  PendingClassificationHarness,
  PublicationProfile,
} from "./support/pending-classification-harness.ts";
import { currentUtcDay, independentSha256Seal } from "./support/seal-check.ts";

type ClassificationSequenceRow = {
  readonly name: string;
  readonly run: (
    harness: PendingClassificationHarness,
    today: string,
  ) => Promise<void>;
};

async function seedAndStopV1ToV2(
  harness: PendingClassificationHarness,
  today: string,
  opPrefix: string,
): Promise<BlockReplacement> {
  const blockA = commandBlock("2027-02 February", "Command block A.", today);
  const blockBv1 = approvedBlock("2027-03 March", "Approved B version 1.");
  const blockBv2 = approvedBlock("2027-03 March", "Approved B version 2.");
  const seed = await harness.write({
    commandIdentity: "fixture-wiki.chapter.approve",
    operationId: `${opPrefix}-seed`,
    puts: [blockA, blockBv1],
    fields: { "2027-02 February": "counted=1", "2027-03 March": "counted=1" },
  });
  expect(seed.kind === "committed" && seed.outcome.kind === "written").toBe(
    true,
  );
  await harness.recordSurfaceApproved();
  await harness.assertInvariants();

  harness.surface.failNextPublishAt(stepFaultFor(harness.publication));
  const stopped = await harness.write({
    commandIdentity: "fixture-wiki.chapter.revise",
    operationId: `${opPrefix}-revise-1`,
    puts: [blockBv2],
    removeKeys: ["2027-02 February"],
    fields: { "2027-03 March": "counted=2" },
  });
  expect(
    stopped.kind === "committed" && stopped.outcome.kind === "unconfirmed",
  ).toBe(true);
  await harness.recordSurfaceApproved();
  await harness.assertInvariants();
  return blockBv2;
}

const classificationSequences: readonly ClassificationSequenceRow[] = [
  {
    name: "row 1a: approved B and command C stopped after first step then person edits B",
    async run(harness, today) {
      const blockB = approvedBlock("2027-03 March", "Approved chapter B.");
      const blockC = commandBlock("2027-04 April", "Command block C.", today);
      harness.surface.failNextPublishAt(stepFaultFor(harness.publication));
      const stopped = await harness.write({
        commandIdentity: "fixture-wiki.chapter.approve",
        operationId: "op-r1a-1",
        puts: [blockB, blockC],
        fields: { "2027-03 March": "counted=1", "2027-04 April": "counted=1" },
      });
      expect(
        stopped.kind === "committed" && stopped.outcome.kind === "unconfirmed",
      ).toBe(true);
      await harness.recordSurfaceApproved();
      await harness.assertInvariants();

      harness.surface.editBlock(
        pendingTestRecordId,
        pendingTestSection,
        "2027-03 March",
        { plain: "### 2027-03 March\nPerson edited B after first step." },
      );
      const findings = await harness.assertInvariants({
        expectHandEditReported: true,
      });
      const expectedKind =
        harness.publication === "recoverable-steps"
          ? "pending-publication"
          : "seal-broken";
      expect(findings.some((finding) => finding.kind === expectedKind)).toBe(
        true,
      );

      const other = await harness.write({
        commandIdentity: "fixture-wiki.other.write",
        operationId: "op-r1a-other",
        puts: [commandBlock("2027-05 May", "Unrelated command block.", today)],
      });
      if (harness.publication === "recoverable-steps") {
        expect(
          other.kind === "refused" &&
            other.fault.kind === "pending-publication",
        ).toBe(true);
      } else {
        expect(
          other.kind === "committed" && other.outcome.kind === "written",
        ).toBe(true);
      }
      await harness.assertInvariants({ expectHandEditReported: true });
    },
  },
  {
    name: "row 1b-delete: approved B v1 to v2 and leave out A stopped after first step then person deletes B",
    async run(harness, today) {
      const blockBv2 = await seedAndStopV1ToV2(harness, today, "op-r1bd");
      harness.surface.deleteBlock(
        pendingTestRecordId,
        pendingTestSection,
        "2027-03 March",
      );
      const findingsAfterDelete = await harness.assertInvariants();
      expect(
        findingsAfterDelete.some(
          (finding) =>
            finding.check === "surface" &&
            finding.kind === "pending-publication",
        ),
      ).toBe(true);

      const other = await harness.write({
        commandIdentity: "fixture-wiki.other.write",
        operationId: "op-r1bd-other",
        puts: [commandBlock("2027-05 May", "Other write blocked.", today)],
      });
      expect(
        other.kind === "refused" && other.fault.kind === "pending-publication",
      ).toBe(true);
      await harness.assertInvariants();

      const resumed = await harness.write({
        commandIdentity: "fixture-wiki.chapter.revise",
        operationId: "op-r1bd-revise-2",
        puts: [blockBv2],
        removeKeys: ["2027-02 February"],
        fields: { "2027-03 March": "counted=2" },
      });
      expect(
        resumed.kind === "committed" && resumed.outcome.kind === "written",
      ).toBe(true);
      await harness.recordSurfaceApproved();
      expect(await harness.assertInvariants()).toEqual([]);
    },
  },
  {
    name: "row 1b-retitle: approved B v1 to v2 and leave out A stopped after first step then person retitles B",
    async run(harness, today) {
      const blockBv2 = await seedAndStopV1ToV2(harness, today, "op-r1br");
      harness.surface.editBlock(
        pendingTestRecordId,
        pendingTestSection,
        "2027-03 March",
        { plain: "### 2027-03 Retitled\nPerson retitled approved B." },
      );
      const findings = await harness.assertInvariants({
        expectHandEditReported: true,
      });
      expect(
        findings.some(
          (finding) =>
            finding.check === "surface" &&
            finding.kind === "pending-publication",
        ),
      ).toBe(true);

      const other = await harness.write({
        commandIdentity: "fixture-wiki.other.write",
        operationId: "op-r1br-other",
        puts: [commandBlock("2027-05 May", "Other write blocked.", today)],
      });
      expect(
        other.kind === "refused" && other.fault.kind === "pending-publication",
      ).toBe(true);

      const same = await harness.write({
        commandIdentity: "fixture-wiki.chapter.revise",
        operationId: "op-r1br-same",
        puts: [blockBv2],
        removeKeys: ["2027-02 February"],
        fields: { "2027-03 March": "counted=2" },
      });
      expect(
        same.kind === "refused" && same.fault.kind === "pending-publication",
      ).toBe(true);
      await harness.assertInvariants({ expectHandEditReported: true });
    },
  },
  {
    name: "row 2: chapter draft lands then chapter approve stops after write then person deletes block",
    async run(harness, today) {
      const key = "2027-03 March";
      const approved = approvedBlock(key, "Approved chapter text.");
      const draft = await harness.write({
        commandIdentity: "fixture-wiki.chapter.draft",
        operationId: "op-r2-draft",
        puts: [
          {
            key,
            plain: "### 2027-03 March\nDraft chapter text.",
            appearance: { kind: "draft" },
          },
        ],
        fields: { [key]: "counted=1" },
      });
      expect(
        draft.kind === "committed" && draft.outcome.kind === "written",
      ).toBe(true);
      await harness.assertInvariants();

      harness.surface.failNextPublishAt("after-write");
      const stopped = await harness.write({
        commandIdentity: "fixture-wiki.chapter.approve",
        operationId: "op-r2-approve-1",
        puts: [approved],
        fields: { [key]: "counted=1;approved=yes" },
      });
      expect(
        stopped.kind === "committed" && stopped.outcome.kind === "unconfirmed",
      ).toBe(true);
      await harness.recordSurfaceApproved();
      await harness.assertInvariants();

      harness.surface.deleteBlock(pendingTestRecordId, pendingTestSection, key);
      const findingsAfterDelete = await harness.assertInvariants();
      const pendingFinding = findingsAfterDelete.find(
        (finding) =>
          finding.check === "surface" && finding.kind === "pending-publication",
      );
      expect(pendingFinding).toBeDefined();
      expect(pendingFinding?.detail).not.toContain("Rescue");

      const other = await harness.write({
        commandIdentity: "fixture-wiki.other.write",
        operationId: "op-r2-other",
        puts: [
          commandBlock("2027-05 May", "Blocked by missing approved.", today),
        ],
      });
      expect(
        other.kind === "refused" && other.fault.kind === "pending-publication",
      ).toBe(true);

      const resumed = await harness.write({
        commandIdentity: "fixture-wiki.chapter.approve",
        operationId: "op-r2-approve-2",
        puts: [approved],
        fields: { [key]: "counted=1;approved=yes" },
      });
      expect(
        resumed.kind === "committed" && resumed.outcome.kind === "written",
      ).toBe(true);
      await harness.recordSurfaceApproved();
      const restored = await harness.surface.read(
        pendingTestRecordId,
        pendingTestSection,
      );
      expect(restored.kind).toBe("read");
      if (restored.kind === "read") {
        expect(restored.note.blocks.map((block) => block.plain)).toEqual([
          approved.plain,
        ]);
      }
      expect(await harness.assertInvariants()).toEqual([]);
    },
  },
  {
    name: "row 3a: pre-PR 69788c8 row keeping untouched approved block settles without hand-edit refusal",
    async run(harness, today) {
      const blockA = approvedBlock("2027-02 February", "Untouched approved A.");
      const blockB = commandBlock("2027-03 March", "Command block B.", today);
      const seed = await harness.write({
        commandIdentity: "fixture-wiki.chapter.approve",
        operationId: "op-r3a-seed",
        puts: [blockA],
        fields: { "2027-02 February": "counted=1" },
      });
      expect(seed.kind === "committed" && seed.outcome.kind === "written").toBe(
        true,
      );
      await harness.recordSurfaceApproved();

      harness.surface.failNextPublishAt("after-write");
      await harness.write({
        commandIdentity: "fixture-wiki.fixture-block.put",
        operationId: "op-r3a-put-1",
        puts: [blockB],
        fields: { "2027-03 March": "counted=1" },
      });

      const sealA = independentSha256Seal(blockA.plain);
      const sealB = independentSha256Seal(blockB.plain);
      harness.replacePendingRowJson(
        `[{"key":"2027-02 February","seal":"${sealA}","titleNote":null}]`,
        `[{"kind":"keep","key":"2027-02 February","seal":"${sealA}","titleNote":null},{"kind":"put","key":"2027-03 March","seal":"${sealB}","titleNote":"${today}","fields":"counted=1","appearance":{"kind":"command","writtenOn":"${today}"},"plainText":null}]`,
      );
      expect(await harness.assertInvariants()).toEqual([]);

      const sameRetry = await harness.write({
        commandIdentity: "fixture-wiki.fixture-block.put",
        operationId: "op-r3a-put-2",
        puts: [blockB],
        fields: { "2027-03 March": "counted=1" },
      });
      expect(
        sameRetry.kind === "committed" &&
          sameRetry.outcome.kind === "unchanged",
      ).toBe(true);
      expect(await harness.assertInvariants()).toEqual([]);
    },
  },
  {
    name: "row 3b: pre-PR 69788c8 row leaving out approved block never settles live block to left-note",
    async run(harness, today) {
      const blockA = approvedBlock("2027-02 February", "Approved A to fold.");
      const blockB = commandBlock("2027-03 March", "Command block B.", today);
      const seed = await harness.write({
        commandIdentity: "fixture-wiki.chapter.approve",
        operationId: "op-r3b-seed",
        puts: [blockA],
        fields: { "2027-02 February": "counted=1" },
      });
      expect(seed.kind === "committed" && seed.outcome.kind === "written").toBe(
        true,
      );
      await harness.recordSurfaceApproved();

      harness.surface.failNextPublishAt(stepFaultFor(harness.publication));
      await harness.write({
        commandIdentity: "fixture-wiki.chapter.fold",
        operationId: "op-r3b-fold-1",
        puts: [blockB],
        removeKeys: ["2027-02 February"],
        fields: { "2027-03 March": "counted=1" },
      });

      const sealA = independentSha256Seal(blockA.plain);
      const sealB = independentSha256Seal(blockB.plain);
      harness.replacePendingRowJson(
        `[{"key":"2027-02 February","seal":"${sealA}","titleNote":null}]`,
        `[{"kind":"put","key":"2027-03 March","seal":"${sealB}","titleNote":"${today}","fields":"counted=1","appearance":{"kind":"command","writtenOn":"${today}"},"plainText":null}]`,
      );

      const midFindings = await harness.assertInvariants();
      if (harness.publication === "recoverable-steps") {
        expect(
          midFindings.some(
            (finding) =>
              finding.check === "surface" &&
              finding.kind === "pending-publication",
          ),
        ).toBe(true);
        const other = await harness.write({
          commandIdentity: "fixture-wiki.other.write",
          operationId: "op-r3b-other",
          puts: [
            commandBlock("2027-05 May", "Blocked while A is live.", today),
          ],
        });
        expect(
          other.kind === "refused" &&
            other.fault.kind === "pending-publication",
        ).toBe(true);
        await harness.assertInvariants();
      } else {
        expect(midFindings).toEqual([]);
      }

      const resumed = await harness.write({
        commandIdentity: "fixture-wiki.chapter.fold",
        operationId: "op-r3b-fold-2",
        puts: [blockB],
        removeKeys: ["2027-02 February"],
        fields: { "2027-03 March": "counted=1" },
      });
      expect(
        resumed.kind === "committed" &&
          resumed.outcome.kind ===
            (harness.publication === "recoverable-steps"
              ? "written"
              : "unchanged"),
      ).toBe(true);
      expect(await harness.assertInvariants()).toEqual([]);
    },
  },
  {
    name: "row 4: update existing B and leave out A stopped after write then person retitles B preserves adapter key",
    async run(harness, today) {
      await harness.write({
        commandIdentity: "fixture-wiki.fixture-block.put",
        operationId: "op-r4-seed",
        puts: [
          commandBlock("2027-02 February", "Block A original.", today),
          commandBlock("2027-03 March", "Block B original.", today),
        ],
        fields: {
          "2027-02 February": "counted=1",
          "2027-03 March": "counted=1",
        },
      });
      const readSeed = await harness.surface.read(
        pendingTestRecordId,
        pendingTestSection,
      );
      expect(readSeed.kind).toBe("read");
      if (readSeed.kind !== "read") return;
      const adapterKeyB =
        readSeed.note.blocks.find((block) => block.key === "2027-03 March")
          ?.adapterKey ?? null;
      expect(adapterKeyB).not.toBeNull();

      harness.surface.failNextPublishAt("after-write");
      await harness.write({
        commandIdentity: "fixture-wiki.fixture-block.put",
        operationId: "op-r4-update",
        puts: [commandBlock("2027-03 March", "Block B updated.", today)],
        removeKeys: ["2027-02 February"],
        fields: { "2027-03 March": "counted=2" },
      });
      await harness.assertInvariants();

      harness.surface.editBlock(
        pendingTestRecordId,
        pendingTestSection,
        "2027-03 March",
        { plain: "### 2027-03 Retitled\nPerson retitled block B." },
      );
      const midFindings = await harness.assertInvariants({
        expectHandEditReported: true,
      });
      expect(
        midFindings.some(
          (finding) =>
            finding.kind === "seal-broken" &&
            finding.detail.includes("2027-03 Retitled"),
        ),
      ).toBe(true);
      expect(
        midFindings.some((finding) => finding.kind === "seal-missing"),
      ).toBe(false);

      const other = await harness.write({
        commandIdentity: "fixture-wiki.other.write",
        operationId: "op-r4-other",
        puts: [commandBlock("2027-05 May", "Other command block.", today)],
        fields: { "2027-05 May": "counted=1" },
      });
      expect(
        other.kind === "committed" && other.outcome.kind === "written",
      ).toBe(true);

      const store = readItemStore(storeSelectionIn(harness.stateHome));
      expect(store.kind).toBe("ok");
      if (store.kind === "ok") {
        const entryB = store.value.blockEntries.find(
          (entry) => entry.blockKey === "2027-03 March",
        );
        expect(entryB?.adapterKey).toBe(adapterKeyB);
      }

      const finalFindings = await harness.assertInvariants({
        expectHandEditReported: true,
      });
      expect(
        finalFindings.some(
          (finding) =>
            finding.kind === "seal-broken" &&
            finding.detail.includes("2027-03 Retitled"),
        ),
      ).toBe(true);
      expect(
        finalFindings.some((finding) => finding.kind === "seal-missing"),
      ).toBe(false);
    },
  },
];

const profiles: readonly PublicationProfile[] = [
  "atomic-file",
  "recoverable-steps",
];

describe("spec X pending classification table", () => {
  for (const publication of profiles) {
    for (const row of classificationSequences) {
      test(`[${publication}] ${row.name}`, async () => {
        const today = currentUtcDay();
        const harness = createPendingClassificationHarness(publication);
        await row.run(harness, today);
      });
    }
  }
});
