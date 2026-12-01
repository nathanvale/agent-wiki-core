import { describe, expect, test } from "bun:test";
import { publishSection, readSection } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { storeSelectionIn } from "./support/ingestion-wiki.ts";
import {
  approvedBlock,
  commandBlock,
  createPendingClassificationHarness,
  draftBlock,
  pendingTestRecordId,
  pendingTestSection,
} from "./support/pending-classification-harness.ts";
import type { PublicationProfile } from "./support/pending-classification-harness.ts";
import { currentUtcDay } from "./support/seal-check.ts";

const profiles: readonly PublicationProfile[] = [
  "atomic-file",
  "recoverable-steps",
];

function expectCommittedKind(
  result: Awaited<
    ReturnType<ReturnType<typeof createPendingClassificationHarness>["write"]>
  >,
  expected: "written" | "unchanged" | "unconfirmed",
): void {
  expect(result.kind === "committed" && result.outcome.kind === expected).toBe(
    true,
  );
}

describe("spec X pending classification principles (round 3 reproduced cases)", () => {
  for (const publication of profiles) {
    test(`[${publication}] P1: 69788c8 row for verbatim draft-to-approved landed is not dropped as never-started`, async () => {
      const today = currentUtcDay();
      const harness = createPendingClassificationHarness(publication);
      const key = "2027-03 March";
      const body = "Same verbatim chapter text.";
      const approved = approvedBlock(key, body);

      expectCommittedKind(
        await harness.write({
          commandIdentity: "fixture-wiki.chapter.draft",
          operationId: "op-p1-seed",
          puts: [draftBlock(key, body)],
          fields: { [key]: "counted=1" },
        }),
        "written",
      );

      harness.surface.failNextPublishAt("after-write");
      expectCommittedKind(
        await harness.write({
          commandIdentity: "fixture-wiki.chapter.approve",
          operationId: "op-p1-approve",
          puts: [approved],
          fields: { [key]: "counted=1" },
        }),
        "unconfirmed",
      );
      harness.recordApprovedInputs([approved]);
      expect(harness.convertPendingRowTo69788c8()).toBe(true);

      const read = await readSection(
        harness.cli.sectionAccessFor(harness.wiki),
        pendingTestRecordId,
        pendingTestSection,
      );
      expect(read.kind).toBe("read");
      if (read.kind === "read") {
        expect(read.section.pending?.state).toBe("landed");
      }
      await harness.assertInvariants();

      expectCommittedKind(
        await harness.write({
          commandIdentity: "fixture-wiki.other.write",
          operationId: "op-p1-other",
          puts: [commandBlock("2027-05 May", "Other block.", today)],
          fields: { "2027-05 May": "counted=1" },
        }),
        "written",
      );
      await harness.assertInvariants();
    });

    test(`[${publication}] P3: non-approved updated block deleted by person after stopped write is not locked with Rescue`, async () => {
      const today = currentUtcDay();
      const harness = createPendingClassificationHarness(publication);
      const key = "2027-03 March";
      const seedApproved = approvedBlock(key, "Approved version 1.");
      expectCommittedKind(
        await harness.write({
          commandIdentity: "fixture-wiki.chapter.approve",
          operationId: "op-p3-seed",
          puts: [seedApproved],
          fields: { [key]: "counted=1" },
        }),
        "written",
      );
      harness.recordApprovedInputs([seedApproved]);

      harness.surface.failNextPublishAt("after-write");
      const updated = commandBlock(key, "Command replacement.", today);
      expectCommittedKind(
        await harness.write({
          commandIdentity: "fixture-wiki.fixture-block.put",
          operationId: "op-p3-update",
          puts: [updated],
          fields: { [key]: "counted=2" },
        }),
        "unconfirmed",
      );

      harness.surface.deleteBlock(pendingTestRecordId, pendingTestSection, key);
      const findings = await harness.assertInvariants();
      expect(
        findings.some((finding) => finding.detail.includes("Rescue")),
      ).toBe(false);

      const rerun = await harness.write({
        commandIdentity: "fixture-wiki.fixture-block.put",
        operationId: "op-p3-rerun",
        puts: [updated],
        fields: { [key]: "counted=2" },
      });
      expect(rerun.kind).toBe("committed");
      await harness.assertInvariants();

      const store = readItemStore(storeSelectionIn(harness.stateHome));
      expect(store.kind).toBe("ok");
      if (store.kind === "ok") {
        expect(store.value.pendingPublications).toEqual([]);
        const entry = store.value.blockEntries.find(
          (item) => item.blockKey === key,
        );
        expect(entry?.state).toBe("left-note");
        expect(entry?.plainText).toBe(seedApproved.plain);
      }
    });

    test(`[${publication}] P4: draft K with sibling D, approve K stops after write, person deletes K, rerun [keep D, put K] resumes and restores K`, async () => {
      const today = currentUtcDay();
      const harness = createPendingClassificationHarness(publication);
      const keyK = "2027-02 February";
      const keyD = "2027-03 March";
      const approvedK = approvedBlock(keyK, "Approved chapter K.");

      expectCommittedKind(
        await harness.write({
          commandIdentity: "fixture-wiki.chapter.seed",
          operationId: "op-p4-seed",
          puts: [
            draftBlock(keyK, "Draft chapter K."),
            commandBlock(keyD, "Sibling D.", today),
          ],
          fields: { [keyK]: "counted=1", [keyD]: "counted=1" },
        }),
        "written",
      );

      harness.surface.failNextPublishAt("after-write");
      expectCommittedKind(
        await harness.write({
          commandIdentity: "fixture-wiki.chapter.approve",
          operationId: "op-p4-approve-1",
          puts: [approvedK],
          fields: { [keyK]: "counted=2" },
          putOrder: "in-place",
        }),
        "unconfirmed",
      );
      harness.recordApprovedInputs([approvedK]);

      harness.surface.deleteBlock(
        pendingTestRecordId,
        pendingTestSection,
        keyK,
      );
      await harness.assertInvariants();

      expectCommittedKind(
        await harness.write({
          commandIdentity: "fixture-wiki.chapter.approve",
          operationId: "op-p4-approve-2",
          puts: [approvedK],
          fields: { [keyK]: "counted=2" },
          putOrder: "in-place",
        }),
        "written",
      );
      const after = await harness.surface.read(
        pendingTestRecordId,
        pendingTestSection,
      );
      expect(after.kind).toBe("read");
      if (after.kind === "read") {
        expect(after.note.blocks.some((block) => block.key === keyK)).toBe(
          true,
        );
      }
      expect(await harness.assertInvariants()).toEqual([]);
    });

    test(`[${publication}] P5: new put retitled after after-write reports seal-broken and preserves adapter key`, async () => {
      const today = currentUtcDay();
      const harness = createPendingClassificationHarness(publication);
      const oldKey = "2027-02 February";
      const newKey = "2027-03 March";
      expectCommittedKind(
        await harness.write({
          commandIdentity: "fixture-wiki.chapter.seed",
          operationId: "op-p5-seed",
          puts: [commandBlock(oldKey, "Block A to fold.", today)],
          fields: { [oldKey]: "counted=1" },
        }),
        "written",
      );

      harness.surface.failNextPublishAt("after-write");
      const newApproved = approvedBlock(newKey, "New approved B.");
      expectCommittedKind(
        await harness.write({
          commandIdentity: "fixture-wiki.chapter.approve",
          operationId: "op-p5-new-put",
          puts: [newApproved],
          removeKeys: [oldKey],
          fields: { [newKey]: "counted=1" },
        }),
        "unconfirmed",
      );
      harness.recordApprovedInputs([newApproved]);

      const readBeforeRetitle = await harness.surface.read(
        pendingTestRecordId,
        pendingTestSection,
      );
      expect(readBeforeRetitle.kind).toBe("read");
      if (readBeforeRetitle.kind !== "read") return;
      const newAdapterKey =
        readBeforeRetitle.note.blocks.find((block) => block.key === newKey)
          ?.adapterKey ?? null;
      expect(newAdapterKey).not.toBeNull();

      harness.surface.editBlock(
        pendingTestRecordId,
        pendingTestSection,
        newKey,
        { plain: "### 2027-03 Retitled\nPerson retitled new put." },
      );

      const findings = await harness.assertInvariants({
        expectHandEditReported: true,
      });
      expect(
        findings.some(
          (finding) =>
            finding.kind === "seal-broken" &&
            finding.detail.includes("2027-03 Retitled"),
        ),
      ).toBe(true);
      expect(
        findings.some((finding) => finding.kind === "pending-publication"),
      ).toBe(false);

      expectCommittedKind(
        await harness.write({
          commandIdentity: "fixture-wiki.other.write",
          operationId: "op-p5-other",
          puts: [commandBlock("2027-05 May", "Other block.", today)],
          fields: { "2027-05 May": "counted=1" },
        }),
        "written",
      );

      const store = readItemStore(storeSelectionIn(harness.stateHome));
      expect(store.kind).toBe("ok");
      if (store.kind === "ok") {
        const entry = store.value.blockEntries.find(
          (item) => item.blockKey === newKey,
        );
        expect(entry?.adapterKey).toBe(newAdapterKey);
      }
      await harness.assertInvariants({ expectHandEditReported: true });
    });

    test(`[${publication}] P6: two writers reading before either commits, first stopping at before-write, second does not replace first pending row`, async () => {
      const today = currentUtcDay();
      const harness = createPendingClassificationHarness(publication);
      const access = harness.cli.sectionAccessFor(harness.wiki);
      const read1 = await readSection(
        access,
        pendingTestRecordId,
        pendingTestSection,
      );
      const read2 = await readSection(
        access,
        pendingTestRecordId,
        pendingTestSection,
      );
      expect(read1.kind === "read" && read2.kind === "read").toBe(true);
      if (read1.kind !== "read" || read2.kind !== "read") return;

      const pub1 = publishSection(access, {
        base: read1.section,
        edit: [
          {
            kind: "put",
            block: approvedBlock("2027-03 March", "Writer 1 approved."),
          },
        ],
        headerFields: [],
        fields: { "2027-03 March": "counted=1" },
        privacy: "normal",
        commandIdentity: "fixture-wiki.writer.one",
      });
      const pub2 = publishSection(access, {
        base: read2.section,
        edit: [
          {
            kind: "put",
            block: commandBlock("2027-04 April", "Writer 2 command.", today),
          },
        ],
        headerFields: [],
        fields: { "2027-04 April": "counted=1" },
        privacy: "normal",
        commandIdentity: "fixture-wiki.writer.two",
      });
      expect(pub1.kind === "ready" && pub2.kind === "ready").toBe(true);
      if (pub1.kind !== "ready" || pub2.kind !== "ready") return;

      const pre1 = await pub1.publication.preflight();
      const pre2 = await pub2.publication.preflight();
      expect(pre1.kind === "ok" && pre2.kind === "ok").toBe(true);

      harness.surface.failNextPublishAt("before-write");
      const commit1 = await pub1.publication.commit({
        operationId: "op-p6-w1",
      });
      expect(commit1.kind).toBe("unconfirmed");

      const commit2 = await pub2.publication.commit({
        operationId: "op-p6-w2",
      });
      expect(commit2.kind).toBe("unconfirmed");

      const store = readItemStore(storeSelectionIn(harness.stateHome));
      expect(store.kind).toBe("ok");
      if (store.kind === "ok") {
        expect(store.value.pendingPublications).toHaveLength(1);
        expect(store.value.pendingPublications[0]?.commandIdentity).toBe(
          "fixture-wiki.writer.one",
        );
      }
      const liveAfter = await harness.surface.read(
        pendingTestRecordId,
        pendingTestSection,
      );
      expect(liveAfter.kind).toBe("read");
      if (liveAfter.kind === "read") {
        expect(liveAfter.note.blocks).toEqual([]);
      }
    });
  }

  test("[recoverable-steps] P2: fold stopped at after-block-0 then person edits left-out block still on note is not classed landed or settled to left-note", async () => {
    const today = currentUtcDay();
    const harness = createPendingClassificationHarness("recoverable-steps");
    const keyA = "2027-02 February";
    const keyB = "2027-03 March";
    const keyC = "2027-04 April";
    const approvedA = approvedBlock(keyA, "Approved A to fold.");
    expectCommittedKind(
      await harness.write({
        commandIdentity: "fixture-wiki.chapter.seed",
        operationId: "op-p2-seed",
        puts: [
          approvedA,
          commandBlock(keyB, "Command B v1.", today),
          commandBlock(keyC, "Kept C.", today),
        ],
        fields: {
          [keyA]: "counted=1",
          [keyB]: "counted=1",
          [keyC]: "counted=1",
        },
      }),
      "written",
    );
    harness.recordApprovedInputs([approvedA]);

    harness.surface.failNextPublishAt("after-block-0");
    expectCommittedKind(
      await harness.write({
        commandIdentity: "fixture-wiki.chapter.fold",
        operationId: "op-p2-fold",
        puts: [commandBlock(keyB, "Command B v2.", today)],
        removeKeys: [keyA],
        fields: { [keyB]: "counted=2" },
        putOrder: "in-place",
      }),
      "unconfirmed",
    );

    harness.surface.editBlock(pendingTestRecordId, pendingTestSection, keyA, {
      plain: `### ${keyA}\nPerson edited left-out A while still live.`,
    });

    const read = await readSection(
      harness.cli.sectionAccessFor(harness.wiki),
      pendingTestRecordId,
      pendingTestSection,
    );
    expect(read.kind).toBe("read");
    if (read.kind === "read") {
      expect(read.section.pending?.state).toBe("part-written");
    }
    await harness.assertInvariants({ expectHandEditReported: true });

    const other = await harness.write({
      commandIdentity: "fixture-wiki.other.write",
      operationId: "op-p2-other",
      puts: [commandBlock("2027-05 May", "Other write blocked.", today)],
    });
    expect(
      other.kind === "refused" && other.fault.kind === "pending-publication",
    ).toBe(true);
    await harness.assertInvariants({ expectHandEditReported: true });
  });

  test("[recoverable-steps] P7: headerFields with two writes to one name settles last-write-wins", async () => {
    const today = currentUtcDay();
    const harness = createPendingClassificationHarness("recoverable-steps");
    const blockB = commandBlock("2027-03 March", "Block with header.", today);
    const duplicateHeaders = [
      { name: "status", value: "seed" },
      { name: "status", value: "active" },
    ] as const;

    harness.surface.failNextPublishAt("after-write");
    expectCommittedKind(
      await harness.write({
        commandIdentity: "fixture-wiki.fixture-block.put",
        operationId: "op-p7-1",
        puts: [blockB],
        fields: { "2027-03 March": "counted=1" },
        headerFields: duplicateHeaders,
      }),
      "unconfirmed",
    );

    const read = await readSection(
      harness.cli.sectionAccessFor(harness.wiki),
      pendingTestRecordId,
      pendingTestSection,
    );
    expect(read.kind).toBe("read");
    if (read.kind === "read") {
      expect(read.section.pending?.state).toBe("landed");
    }

    expectCommittedKind(
      await harness.write({
        commandIdentity: "fixture-wiki.fixture-block.put",
        operationId: "op-p7-2",
        puts: [blockB],
        fields: { "2027-03 March": "counted=1" },
        headerFields: duplicateHeaders,
      }),
      "unchanged",
    );
    expect(await harness.assertInvariants()).toEqual([]);
  });
});
