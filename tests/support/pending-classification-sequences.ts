import { expect } from "bun:test";
import type { BlockReplacement } from "agent-wiki-core/notes";
import {
  blockWithAppearance,
  commandBlock,
  createPendingClassificationHarness,
  pendingTestRecordId,
  pendingTestSection,
} from "./pending-classification-harness.ts";
import type {
  PendingClassificationHarness,
  PublicationProfile,
} from "./pending-classification-harness.ts";
import { canonicalSequenceShapes } from "./pending-classification-shapes.ts";
import type { SequenceShape } from "./pending-classification-shapes.ts";

export type PersonAction =
  | { readonly kind: "none" }
  | { readonly kind: "edit-header" }
  | { readonly kind: "reorder" }
  | { readonly kind: "edit-text"; readonly key: string }
  | { readonly kind: "delete"; readonly key: string }
  | { readonly kind: "retitle"; readonly key: string };

export type RowFormat = "current" | "69788c8";

export type GeneratedSequenceCase = {
  readonly id: string;
  readonly publication: PublicationProfile;
  readonly shape: SequenceShape;
  readonly fault: string;
  readonly action: PersonAction;
  readonly rowFormat: RowFormat;
};

function targetLengthOf(shape: SequenceShape): number {
  const putKeys = new Set(shape.puts.map((put) => put.key));
  const removed = new Set(shape.removeKeys);
  const kept = shape.base.filter(
    (block) => !removed.has(block.key) && !putKeys.has(block.key),
  );
  return kept.length + shape.puts.length;
}

function faultsForShape(
  publication: PublicationProfile,
  shape: SequenceShape,
): readonly string[] {
  if (publication === "atomic-file") {
    return ["none", "before-write", "after-write"];
  }
  const faults = ["none", "before-write", "after-block-0"];
  if (targetLengthOf(shape) >= 2) {
    faults.push("after-block-1");
  }
  if (shape.headerFields.length > 0) {
    faults.push("after-header");
  }
  faults.push("after-write");
  return faults;
}

function representativeKeysForShape(shape: SequenceShape): readonly string[] {
  const keys: string[] = [];
  const putKeys = new Set(shape.puts.map((put) => put.key));
  const removed = new Set(shape.removeKeys);
  const firstPut = shape.puts[0]?.key;
  if (firstPut !== undefined) keys.push(firstPut);
  const firstRemoved = shape.removeKeys[0];
  if (firstRemoved !== undefined && !keys.includes(firstRemoved)) {
    keys.push(firstRemoved);
  }
  const firstKept = shape.base.find(
    (block) => !removed.has(block.key) && !putKeys.has(block.key),
  )?.key;
  if (firstKept !== undefined && !keys.includes(firstKept)) {
    keys.push(firstKept);
  }
  return keys;
}

function actionsForShape(shape: SequenceShape): readonly PersonAction[] {
  const actions: PersonAction[] = [{ kind: "none" }, { kind: "edit-header" }];
  if (shape.base.length >= 2 || targetLengthOf(shape) >= 2) {
    actions.push({ kind: "reorder" });
  }
  for (const key of representativeKeysForShape(shape)) {
    actions.push(
      { kind: "edit-text", key },
      { kind: "delete", key },
      { kind: "retitle", key },
    );
  }
  return actions;
}

function actionLabel(action: PersonAction): string {
  if (
    action.kind === "none" ||
    action.kind === "edit-header" ||
    action.kind === "reorder"
  ) {
    return action.kind;
  }
  return `${action.kind}:${action.key}`;
}

function casesForShape(
  publication: PublicationProfile,
  shape: SequenceShape,
): readonly GeneratedSequenceCase[] {
  const cases: GeneratedSequenceCase[] = [];
  const actions = actionsForShape(shape);
  for (const fault of faultsForShape(publication, shape)) {
    const formats: readonly RowFormat[] =
      fault !== "none" && shape.headerFields.length === 0
        ? ["current", "69788c8"]
        : ["current"];
    for (const rowFormat of formats) {
      for (const action of actions) {
        cases.push({
          id: `${publication}|${shape.id}|${fault}|${rowFormat}|${actionLabel(action)}`,
          publication,
          shape,
          fault,
          action,
          rowFormat,
        });
      }
    }
  }
  return cases;
}

export function generateBoundedSequenceCases(): readonly GeneratedSequenceCase[] {
  const profiles: readonly PublicationProfile[] = [
    "atomic-file",
    "recoverable-steps",
  ];
  const cases: GeneratedSequenceCase[] = [];
  for (const publication of profiles) {
    for (const shape of canonicalSequenceShapes) {
      cases.push(...casesForShape(publication, shape));
    }
  }
  return cases;
}

function targetOrderKeys(shape: SequenceShape): readonly string[] {
  const putByKey = new Map(shape.puts.map((put) => [put.key, put]));
  const removed = new Set(shape.removeKeys);
  const order: string[] = [];
  const placed = new Set<string>();
  for (const baseBlock of shape.base) {
    if (removed.has(baseBlock.key)) continue;
    const replacement = putByKey.get(baseBlock.key);
    if (replacement === undefined) {
      order.push(baseBlock.key);
    } else if (shape.putOrder === "in-place") {
      order.push(baseBlock.key);
      placed.add(baseBlock.key);
    }
  }
  for (const put of shape.puts) {
    if (!placed.has(put.key)) {
      order.push(put.key);
    }
  }
  return order;
}

function writtenApprovedPutsForFault(
  shape: SequenceShape,
  puts: readonly BlockReplacement[],
  fault: string,
): readonly BlockReplacement[] {
  if (fault === "before-write") return [];
  if (fault === "none" || fault === "after-write" || fault === "after-header") {
    return puts.filter((put) => put.appearance.kind === "approved");
  }
  const match = /^after-block-(\d+)$/.exec(fault);
  if (match === null) return [];
  const completedIndex = Number(match[1]);
  const order = targetOrderKeys(shape);
  const writtenKeys = new Set(order.slice(0, completedIndex + 1));
  return puts.filter(
    (put) => put.appearance.kind === "approved" && writtenKeys.has(put.key),
  );
}

function buildFields(
  blocks: readonly { readonly key: string }[],
  value: string,
): Record<string, string> {
  return Object.fromEntries(blocks.map((block) => [block.key, value]));
}

async function applyPersonAction(
  harness: PendingClassificationHarness,
  action: PersonAction,
): Promise<{
  readonly applied: boolean;
  readonly handEditedLiveKey: string | null;
}> {
  if (action.kind === "none") {
    return { applied: true, handEditedLiveKey: null };
  }
  if (action.kind === "edit-header") {
    harness.surface.editHeaderField(
      pendingTestRecordId,
      "status",
      "person-set",
    );
    return { applied: true, handEditedLiveKey: null };
  }
  if (action.kind === "reorder") {
    const moved = await harness.reorderFirstTwoBlocks();
    return { applied: moved, handEditedLiveKey: null };
  }
  const live = await harness.surface.read(
    pendingTestRecordId,
    pendingTestSection,
  );
  if (live.kind !== "read") {
    return { applied: false, handEditedLiveKey: null };
  }
  const exists = live.note.blocks.some((block) => block.key === action.key);
  if (!exists) {
    return { applied: false, handEditedLiveKey: null };
  }
  if (action.kind === "delete") {
    harness.surface.deleteBlock(
      pendingTestRecordId,
      pendingTestSection,
      action.key,
    );
    return { applied: true, handEditedLiveKey: null };
  }
  if (action.kind === "edit-text") {
    harness.surface.editBlock(
      pendingTestRecordId,
      pendingTestSection,
      action.key,
      { plain: `### ${action.key}\nPerson hand-edited text.` },
    );
    return { applied: true, handEditedLiveKey: action.key };
  }
  const retitledKey = `${action.key} Retitled`;
  harness.surface.editBlock(
    pendingTestRecordId,
    pendingTestSection,
    action.key,
    { plain: `### ${retitledKey}\nPerson retitled block.` },
  );
  return { applied: true, handEditedLiveKey: retitledKey };
}

async function followRescueRepair(
  harness: PendingClassificationHarness,
  sequenceCase: GeneratedSequenceCase,
  writePuts: readonly BlockReplacement[],
  writeFields: Readonly<Record<string, string>>,
  repair: string,
  handEditedLiveKey: string | null,
): Promise<void> {
  if (!repair.includes("Rescue")) {
    throw new Error(
      `P4 violation in ${sequenceCase.id}: same command refused without Rescue (${repair}).`,
    );
  }
  if (handEditedLiveKey === null) {
    throw new Error(
      `P3 violation in ${sequenceCase.id}: Rescue repair given with no hand-edited block on the note (${repair}).`,
    );
  }
  harness.surface.deleteBlock(
    pendingTestRecordId,
    pendingTestSection,
    handEditedLiveKey,
  );
  const { shape } = sequenceCase;
  const afterRescue = await harness.write({
    commandIdentity: "fixture-wiki.chapter.write",
    operationId: "op-write-3",
    puts: writePuts,
    removeKeys: shape.removeKeys,
    fields: writeFields,
    headerFields: shape.headerFields,
    putOrder: shape.putOrder,
  });
  if (
    afterRescue.kind !== "committed" ||
    (afterRescue.outcome.kind !== "written" &&
      afterRescue.outcome.kind !== "unchanged")
  ) {
    throw new Error(
      `P4 violation in ${sequenceCase.id}: follow-up after Rescue did not settle (${afterRescue.kind}).`,
    );
  }
  if (afterRescue.outcome.kind === "written") {
    harness.recordApprovedInputs(writePuts);
  }
  await harness.assertInvariants();
}

async function runSameCommandAndVerifyRepair(
  harness: PendingClassificationHarness,
  sequenceCase: GeneratedSequenceCase,
  writePuts: readonly BlockReplacement[],
  writeFields: Readonly<Record<string, string>>,
  handEditedLiveKey: string | null,
): Promise<void> {
  const { shape, action } = sequenceCase;
  const sameRun = await harness.write({
    commandIdentity: "fixture-wiki.chapter.write",
    operationId: "op-write-2",
    puts: writePuts,
    removeKeys: shape.removeKeys,
    fields: writeFields,
    headerFields: shape.headerFields,
    putOrder: shape.putOrder,
  });
  if (sameRun.kind === "refused") {
    expect(sameRun.fault.kind).toBe("pending-publication");
    await followRescueRepair(
      harness,
      sequenceCase,
      writePuts,
      writeFields,
      sameRun.fault.repair,
      handEditedLiveKey,
    );
    return;
  }
  expect(
    sameRun.outcome.kind === "written" || sameRun.outcome.kind === "unchanged",
  ).toBe(true);
  if (sameRun.outcome.kind === "written") {
    harness.recordApprovedInputs(writePuts);
  }
  const overwrittenBySameRun =
    sameRun.outcome.kind === "written" &&
    (action.kind === "edit-text" || action.kind === "retitle") &&
    shape.puts.some((put) => put.key === action.key);
  await harness.assertInvariants({
    expectHandEditReported: handEditedLiveKey !== null && !overwrittenBySameRun,
  });
}

export async function runGeneratedSequenceCase(
  sequenceCase: GeneratedSequenceCase,
  today: string,
  sharedWiki: string,
): Promise<boolean> {
  const { publication, shape, fault, action, rowFormat } = sequenceCase;
  const harness = createPendingClassificationHarness(publication, sharedWiki);
  const seedPuts = shape.base.map((block) =>
    blockWithAppearance(block.key, block.body, block.appearance, today),
  );
  const writePuts = shape.puts.map((block) =>
    blockWithAppearance(block.key, block.body, block.appearance, today),
  );
  const writeFields = buildFields(shape.puts, "counted=2");

  const seedRun = await harness.write({
    commandIdentity: "fixture-wiki.chapter.seed",
    operationId: "op-seed",
    puts: seedPuts,
    fields: buildFields(shape.base, "counted=1"),
  });
  expect(
    seedRun.kind === "committed" && seedRun.outcome.kind === "written",
  ).toBe(true);
  harness.recordApprovedInputs(seedPuts);
  await harness.assertInvariants();

  if (fault !== "none") {
    harness.surface.failNextPublishAt(fault);
  }
  const firstRun = await harness.write({
    commandIdentity: "fixture-wiki.chapter.write",
    operationId: "op-write-1",
    puts: writePuts,
    removeKeys: shape.removeKeys,
    fields: writeFields,
    headerFields: shape.headerFields,
    putOrder: shape.putOrder,
  });
  expect(firstRun.kind).toBe("committed");
  if (firstRun.kind === "committed") {
    expect(firstRun.outcome.kind).toBe(
      fault === "none" ? "written" : "unconfirmed",
    );
  }
  harness.recordApprovedInputs(
    writtenApprovedPutsForFault(shape, writePuts, fault),
  );
  if (rowFormat === "69788c8") {
    expect(harness.convertPendingRowTo69788c8()).toBe(true);
  }
  await harness.assertInvariants();

  const personResult = await applyPersonAction(harness, action);
  if (!personResult.applied) {
    return false;
  }
  await harness.assertInvariants({
    expectHandEditReported: personResult.handEditedLiveKey !== null,
  });

  await runSameCommandAndVerifyRepair(
    harness,
    sequenceCase,
    writePuts,
    writeFields,
    personResult.handEditedLiveKey,
  );

  const otherRun = await harness.write({
    commandIdentity: "fixture-wiki.other.write",
    operationId: "op-other",
    puts: [commandBlock("2027-09 September", "Other command block.", today)],
    fields: { "2027-09 September": "counted=1" },
  });
  if (otherRun.kind !== "committed" || otherRun.outcome.kind !== "written") {
    throw new Error(
      `Other command after settled write failed in ${sequenceCase.id}: ${otherRun.kind}.`,
    );
  }
  await harness.assertInvariants();
  return true;
}
