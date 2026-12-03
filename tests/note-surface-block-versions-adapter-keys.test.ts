import { describe, expect, test } from "bun:test";
import { readSection } from "agent-wiki-core/notes";
import type { MemoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import {
  currentUtcDay,
  putFixtureBlock,
  readFamilyCheckFindings,
  surfaceForSinglePerson,
} from "./support/seal-check.ts";

type Appearance = "command" | "approved";

type PathStep =
  | {
      readonly kind: "put";
      readonly key: string;
      readonly plain: string;
      readonly appearance: Appearance;
      readonly fields: string;
      readonly omit?: readonly string[];
      readonly refusedKey?: string;
    }
  | {
      readonly kind: "retitle";
      readonly fromKey: string;
      readonly toKey: string;
      readonly plain: string;
    }
  | {
      readonly kind: "swap";
      readonly firstKey: string;
      readonly secondKey: string;
      readonly firstNewPlain: string;
      readonly secondNewPlain: string;
    }
  | { readonly kind: "add-hand"; readonly key: string; readonly plain: string }
  | { readonly kind: "delete"; readonly key: string };

type InvariantScenario = {
  readonly label: string;
  readonly steps: readonly PathStep[];
  readonly finalFindingKinds: readonly string[];
  readonly finalLeftNoteKeys: readonly string[];
};

const recordId = "person_ada_example";
const sectionHeading = "Fixture blocks";
const march = "2027-03 March";
const april = "2027-04 April";
const may = "2027-05 May";

const putStep = (
  key: string,
  plain: string,
  appearance: Appearance,
  fields: string,
  omit?: readonly string[],
): PathStep => ({
  kind: "put",
  key,
  plain,
  appearance,
  fields,
  ...(omit === undefined ? {} : { omit }),
});

const refusedPutStep = (refusedKey: string, step: PathStep): PathStep =>
  step.kind === "put" ? { ...step, refusedKey } : step;

const retitleStep = (
  fromKey: string,
  toKey: string,
  plain: string,
): PathStep => ({ kind: "retitle", fromKey, toKey, plain });

function path1Scenario(appearance: Appearance): InvariantScenario {
  return {
    label: `path 1 (${appearance}): retitle plus hand block, then leaving out the hand block is refused and the retitled entry stays`,
    steps: [
      putStep(march, `### ${march}\nOriginal March.`, appearance, "counted=1"),
      retitleStep(march, april, `### ${april}\nOriginal March.`),
      { kind: "add-hand", key: march, plain: `### ${march}\nHand March.` },
      refusedPutStep(
        march,
        putStep(may, `### ${may}\nNew May.`, "command", "counted=2", [march]),
      ),
    ],
    finalFindingKinds: ["seal-broken"],
    finalLeftNoteKeys: [],
  };
}

function path2Scenario(appearance: Appearance): InvariantScenario {
  return {
    label: `path 2 (${appearance}): swap headings by hand, then putting and leaving out the swapped April are refused`,
    steps: [
      putStep(march, `### ${march}\nOriginal March.`, appearance, "counted=1"),
      putStep(april, `### ${april}\nOriginal April.`, appearance, "counted=2"),
      {
        kind: "swap",
        firstKey: march,
        secondKey: april,
        firstNewPlain: `### ${april}\nOriginal March.`,
        secondNewPlain: `### ${march}\nOriginal April.`,
      },
      refusedPutStep(
        april,
        putStep(april, `### ${april}\nUpdated April.`, appearance, "counted=3"),
      ),
      { kind: "delete", key: march },
      refusedPutStep(
        april,
        putStep(may, `### ${may}\nNew May.`, "command", "counted=4", [april]),
      ),
    ],
    finalFindingKinds: ["seal-broken", "seal-missing"],
    finalLeftNoteKeys: [],
  };
}

function path3Scenario(appearance: Appearance): InvariantScenario {
  return {
    label: `path 3 (${appearance}): retitle April to duplicate key March, then a put of March is refused`,
    steps: [
      putStep(march, `### ${march}\nOriginal March.`, "command", "counted=1"),
      putStep(april, `### ${april}\nOriginal April.`, appearance, "counted=2"),
      retitleStep(april, march, `### ${march}\nRetitled April.`),
      refusedPutStep(
        march,
        putStep(march, `### ${march}\nUpdated March.`, "command", "counted=3"),
      ),
    ],
    finalFindingKinds: ["seal-broken", "duplicate-block"],
    finalLeftNoteKeys: [],
  };
}

function round1Scenario(
  step3Appearance: Appearance,
  step4Action: "put" | "omit",
): InvariantScenario {
  const step3Plain =
    step3Appearance === "approved"
      ? `### ${march} · Second chapter\nApproved text v2.`
      : `### ${march}\nCommand block v2.`;
  const step4 =
    step4Action === "put"
      ? putStep(april, `### ${april}\nUpdated April.`, "command", "counted=3")
      : putStep(may, `### ${may}\nNew May.`, "command", "counted=3", [april]);
  return {
    label: `round 1 (${step3Appearance}, ${step4Action}): an approved block retitled by hand is kept; a put of its old key and a write to the retitled block are refused`,
    steps: [
      putStep(
        march,
        `### ${march} · Original chapter\nApproved text v1.`,
        "approved",
        "counted=1",
      ),
      retitleStep(march, april, `### ${april}\nRetitled by hand.`),
      refusedPutStep(
        march,
        putStep(march, step3Plain, step3Appearance, "counted=2"),
      ),
      refusedPutStep(april, step4),
    ],
    finalFindingKinds: ["seal-broken"],
    finalLeftNoteKeys: [],
  };
}

const pr173Scenario: InvariantScenario = {
  label:
    "PR 173: an approved block deleted by hand keeps its text and a put of its key is refused",
  steps: [
    putStep(
      march,
      `### ${march} · Original chapter\nApproved text preserved.`,
      "approved",
      "counted=1",
    ),
    { kind: "delete", key: march },
    refusedPutStep(
      march,
      putStep(
        march,
        `### ${march}\nRecreated command.`,
        "command",
        "counted=2",
      ),
    ),
  ],
  finalFindingKinds: ["seal-missing"],
  finalLeftNoteKeys: [],
};

const scenarios: readonly InvariantScenario[] = [
  path1Scenario("command"),
  path1Scenario("approved"),
  path2Scenario("command"),
  path2Scenario("approved"),
  path3Scenario("command"),
  path3Scenario("approved"),
  round1Scenario("command", "put"),
  round1Scenario("approved", "put"),
  round1Scenario("command", "omit"),
  round1Scenario("approved", "omit"),
  pr173Scenario,
];

function pendingApprovedTextsFrom(
  pendingPublications: readonly { readonly targetBlocksJson: string }[],
): readonly string[] {
  const texts: string[] = [];
  for (const row of pendingPublications) {
    const parsed: unknown = JSON.parse(row.targetBlocksJson);
    if (!Array.isArray(parsed)) continue;
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue;
      const plainText: unknown = Reflect.get(item, "plainText");
      if (typeof plainText === "string") {
        texts.push(plainText);
      }
    }
  }
  return texts;
}

async function syncActiveAdapterKeysAfterPut(
  surface: MemoryNoteSurface,
  key: string,
  activeAdapterKeyByEntryKey: Map<string, string>,
): Promise<void> {
  const readAfter = await surface.read(recordId, sectionHeading);
  expect(readAfter.kind).toBe("read");
  if (readAfter.kind !== "read") return;
  const putBlock = readAfter.note.blocks.find((block) => block.key === key);
  expect(putBlock?.adapterKey).not.toBeNull();
  if (putBlock?.adapterKey !== null && putBlock?.adapterKey !== undefined) {
    for (const [entryKey, adapterKey] of [
      ...activeAdapterKeyByEntryKey.entries(),
    ]) {
      if (adapterKey === putBlock.adapterKey && entryKey !== key) {
        activeAdapterKeyByEntryKey.delete(entryKey);
      }
    }
    activeAdapterKeyByEntryKey.set(key, putBlock.adapterKey);
  }
  const liveAdapterKeys = new Set(
    readAfter.note.blocks.flatMap((block) =>
      block.adapterKey === null ? [] : [block.adapterKey],
    ),
  );
  for (const [entryKey, adapterKey] of [
    ...activeAdapterKeyByEntryKey.entries(),
  ]) {
    if (!liveAdapterKeys.has(adapterKey)) {
      activeAdapterKeyByEntryKey.delete(entryKey);
    }
  }
}

async function applyStep(
  step: PathStep,
  surface: MemoryNoteSurface,
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  today: string,
  activeAdapterKeyByEntryKey: Map<string, string>,
  seenApprovedTexts: Set<string>,
): Promise<void> {
  if (step.kind === "put") {
    await putFixtureBlock(cli, wiki, {
      key: step.key,
      plain: step.plain,
      appearance: step.appearance,
      ...(step.appearance === "command" ? { writtenOn: today } : {}),
      fields: step.fields,
      ...(step.omit === undefined ? {} : { omit: step.omit }),
      ...(step.refusedKey === undefined ? {} : { refusedKey: step.refusedKey }),
    });
    if (step.refusedKey !== undefined) return;
    if (step.appearance === "approved") {
      seenApprovedTexts.add(step.plain);
    }
    await syncActiveAdapterKeysAfterPut(
      surface,
      step.key,
      activeAdapterKeyByEntryKey,
    );
    return;
  }
  if (step.kind === "retitle") {
    surface.editBlock(recordId, sectionHeading, step.fromKey, {
      key: step.toKey,
      plain: step.plain,
    });
    return;
  }
  if (step.kind === "swap") {
    const tempKey = "__swap_temp__";
    surface.editBlock(recordId, sectionHeading, step.firstKey, {
      key: tempKey,
      plain: step.firstNewPlain,
    });
    surface.editBlock(recordId, sectionHeading, step.secondKey, {
      key: step.firstKey,
      plain: step.secondNewPlain,
    });
    surface.editBlock(recordId, sectionHeading, tempKey, {
      key: step.secondKey,
      plain: step.firstNewPlain,
    });
    return;
  }
  if (step.kind === "add-hand") {
    surface.addBlock(recordId, sectionHeading, {
      key: step.key,
      plain: step.plain,
    });
    return;
  }
  surface.deleteBlock(recordId, sectionHeading, step.key);
}

async function assertStoreInvariants(
  surface: MemoryNoteSurface,
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  stateHome: string,
  activeAdapterKeyByEntryKey: ReadonlyMap<string, string>,
  seenApprovedTexts: ReadonlySet<string>,
): Promise<void> {
  const store = readItemStore(storeSelectionIn(stateHome));
  expect(store.kind).toBe("ok");
  if (store.kind !== "ok") return;

  const assignedAdapterKeys = store.value.blockEntries.flatMap((entry) =>
    entry.adapterKey === null ? [] : [entry.adapterKey],
  );
  expect(new Set(assignedAdapterKeys).size).toBe(assignedAdapterKeys.length);

  const storedTexts = new Set([
    ...store.value.blockEntries.flatMap((entry) =>
      entry.plainText === null ? [] : [entry.plainText],
    ),
    ...pendingApprovedTextsFrom(store.value.pendingPublications),
  ]);
  for (const approvedText of seenApprovedTexts) {
    expect(storedTexts.has(approvedText)).toBe(true);
  }

  const sectionRead = await readSection(
    cli.sectionAccessFor(wiki),
    recordId,
    sectionHeading,
  );
  expect(sectionRead.kind).toBe("read");
  if (sectionRead.kind !== "read") return;

  const liveByAdapterKey = new Map(
    sectionRead.section.note.blocks
      .filter((block) => block.adapterKey !== null)
      .map((block) => [block.adapterKey, block] as const),
  );
  const liveCommandEntryKeys = new Set<string>();
  for (const [entryKey, adapterKey] of activeAdapterKeyByEntryKey.entries()) {
    const liveBlock = liveByAdapterKey.get(adapterKey);
    if (liveBlock === undefined) continue;
    liveCommandEntryKeys.add(entryKey);
    expect(sectionRead.section.entries.get(liveBlock.key)).toBeDefined();
    const latestRow = store.value.blockEntries
      .filter((entry) => entry.blockKey === entryKey)
      .toSorted((left, right) => right.version - left.version)[0];
    expect(latestRow?.state).toBe("in-note");
    expect(latestRow?.adapterKey).toBe(adapterKey);
  }

  for (const left of sectionRead.section.leftNote) {
    expect(liveCommandEntryKeys.has(left.key)).toBe(false);
  }

  const seenLiveKeys = new Set<string>();
  const liveCommandAdapterKeys = new Set(activeAdapterKeyByEntryKey.values());
  for (const block of sectionRead.section.note.blocks) {
    const isFirstWithKey = !seenLiveKeys.has(block.key);
    seenLiveKeys.add(block.key);
    if (
      !isFirstWithKey ||
      block.plain === null ||
      block.adapterKey === null ||
      !liveCommandAdapterKeys.has(block.adapterKey)
    ) {
      continue;
    }
    const originalPlain = block.plain;
    surface.editBlock(recordId, sectionHeading, block.key, {
      key: block.key,
      plain: `${originalPlain}!`,
    });
    const probeCheck = await cli.inProcess(["family", "check", "--wiki", wiki]);
    surface.editBlock(recordId, sectionHeading, block.key, {
      key: block.key,
      plain: originalPlain,
    });
    expect(probeCheck.kind).toBe("envelope");
    if (probeCheck.kind !== "envelope") return;
    const probeFindings = readFamilyCheckFindings(
      probeCheck.envelope.result.data,
    );
    expect(
      probeFindings.some(
        (finding) => finding.check === "seal" && finding.kind === "seal-broken",
      ),
    ).toBe(true);
  }
}

describe("spec X check 6: handle-resolved commit invariants", () => {
  test.each(scenarios)("$label", async (scenario) => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: [sectionHeading],
    });
    const today = currentUtcDay();
    const activeAdapterKeyByEntryKey = new Map<string, string>();
    const seenApprovedTexts = new Set<string>();

    for (const step of scenario.steps) {
      await applyStep(
        step,
        surface,
        cli,
        wiki,
        today,
        activeAdapterKeyByEntryKey,
        seenApprovedTexts,
      );
      await assertStoreInvariants(
        surface,
        cli,
        wiki,
        stateHome,
        activeAdapterKeyByEntryKey,
        seenApprovedTexts,
      );
    }

    const finalRead = await readSection(
      cli.sectionAccessFor(wiki),
      recordId,
      sectionHeading,
    );
    expect(finalRead.kind).toBe("read");
    if (finalRead.kind !== "read") return;
    expect(finalRead.section.leftNote.map((entry) => entry.key)).toEqual([
      ...scenario.finalLeftNoteKeys,
    ]);

    const finalCheck = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(finalCheck.kind).toBe("envelope");
    if (finalCheck.kind !== "envelope") return;
    expect(finalCheck.exitCode).toBe(0);
    expect(
      readFamilyCheckFindings(finalCheck.envelope.result.data).map(
        (finding) => finding.kind,
      ),
    ).toEqual([...scenario.finalFindingKinds]);
  });
});
