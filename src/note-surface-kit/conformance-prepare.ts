import {
  nativeBlockHandle,
  privacyLevelExceeds,
} from "../note-surface/rules.ts";
import type {
  NoteRead,
  NoteSurface,
  PrivacyLevel,
} from "../note-surface/rules.ts";
import {
  blockSummariesEqual,
  readOrNull,
  summarizeBlocks,
} from "./conformance-core.ts";
import type {
  NoteSurfaceConformanceFinding,
  NoteSurfaceConformanceSubject,
} from "./conformance-core.ts";

const allPrivacyLevels: readonly PrivacyLevel[] = [
  "normal",
  "high",
  "strictest",
];

export async function checkPreparePrivacyRefused(
  subject: NoteSurfaceConformanceSubject,
): Promise<NoteSurfaceConformanceFinding | null> {
  const fixture = await subject.create();
  const base = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  if (base === null) {
    return {
      check: "prepare-privacy-refused",
      detail: "Initial read refused before testing privacy refusal.",
    };
  }
  const beforeSummary = summarizeBlocks(base.blocks);
  const levelsToRefuse = allPrivacyLevels.filter((level) =>
    privacyLevelExceeds(level, fixture.surface.profile.highestLevel),
  );
  if (levelsToRefuse.length === 0) return null;
  for (const privacy of levelsToRefuse) {
    const outcome = fixture.surface.prepare({
      base,
      edit: [
        {
          kind: "put",
          block: {
            key: "2027-06 June",
            plain: "### 2027-06 June\nShould be refused.",
            appearance: { kind: "draft" },
          },
        },
      ],
      headerFields: [],
      privacy,
      intentKey: `conformance-privacy-${privacy}`,
      commandIdentity: "conformance.write",
    });
    if (
      outcome.kind !== "refused" ||
      outcome.fault.kind !== "privacy-refused" ||
      outcome.fault.repair.trim() === ""
    ) {
      return {
        check: "prepare-privacy-refused",
        detail: `prepare did not refuse privacy "${privacy}" with privacy-refused.`,
      };
    }
  }
  const after = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  if (
    after === null ||
    !blockSummariesEqual(summarizeBlocks(after.blocks), beforeSummary)
  ) {
    return {
      check: "prepare-privacy-refused",
      detail: "Refused prepare mutated section state.",
    };
  }
  return null;
}

function checkKeepHandleKeyMismatch(
  surface: NoteSurface,
  base: NoteRead,
): NoteSurfaceConformanceFinding | null {
  const kept = base.blocks[0];
  if (kept === undefined) {
    return {
      check: "prepare-invalid-edit",
      detail:
        "Fixture section needs at least one block to test keep-key binding.",
    };
  }
  const forgedKey = `${kept.key}-forged`;
  const mismatchedOutcome = surface.prepare({
    base,
    edit: [{ kind: "keep", block: { ...kept, key: forgedKey } }],
    headerFields: [],
    privacy: "normal",
    intentKey: "conformance-keep-mismatched-key",
    commandIdentity: "conformance.write",
  });
  if (
    mismatchedOutcome.kind !== "refused" ||
    mismatchedOutcome.fault.kind !== "invalid-edit"
  ) {
    return {
      check: "prepare-invalid-edit",
      detail:
        "prepare did not refuse a keep entry whose key differs from its bound handle with invalid-edit.",
    };
  }
  const duplicateHandleOutcome = surface.prepare({
    base,
    edit: [
      { kind: "keep", block: kept },
      { kind: "keep", block: { ...kept, key: forgedKey } },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey: "conformance-keep-duplicate-handle",
    commandIdentity: "conformance.write",
  });
  if (
    duplicateHandleOutcome.kind !== "refused" ||
    duplicateHandleOutcome.fault.kind !== "invalid-edit"
  ) {
    return {
      check: "prepare-invalid-edit",
      detail:
        "prepare did not refuse two keep entries sharing one handle with different keys with invalid-edit.",
    };
  }
  return null;
}

export async function checkPrepareInvalidEdit(
  subject: NoteSurfaceConformanceSubject,
): Promise<NoteSurfaceConformanceFinding | null> {
  const fixture = await subject.create();
  const base = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  if (base === null) {
    return {
      check: "prepare-invalid-edit",
      detail: "Initial read refused before testing invalid edit refusal.",
    };
  }
  const beforeSummary = summarizeBlocks(base.blocks);
  const duplicateOutcome = fixture.surface.prepare({
    base,
    edit: [
      {
        kind: "put",
        block: {
          key: "2027-06 June",
          plain: "### 2027-06 June \u00b7 First\nOne.",
          appearance: { kind: "draft" },
        },
      },
      {
        kind: "put",
        block: {
          key: "2027-06 June",
          plain: "### 2027-06 June \u00b7 Second\nTwo.",
          appearance: { kind: "draft" },
        },
      },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey: "conformance-duplicate-key",
    commandIdentity: "conformance.write",
  });
  if (
    duplicateOutcome.kind !== "refused" ||
    duplicateOutcome.fault.kind !== "invalid-edit"
  ) {
    return {
      check: "prepare-invalid-edit",
      detail: "prepare did not refuse a duplicate block key with invalid-edit.",
    };
  }

  const foreignHandleOutcome = fixture.surface.prepare({
    base,
    edit: [
      {
        kind: "keep",
        block: {
          key: "2027-06 June",
          plain: "### 2027-06 June\nForeign handle.",
          sealedText: "### 2027-06 June\nForeign handle.",
          appearance: { kind: "plain" },
          handle: nativeBlockHandle(),
          adapterKey: null,
        },
      },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey: "conformance-foreign-handle",
    commandIdentity: "conformance.write",
  });
  if (
    foreignHandleOutcome.kind !== "refused" ||
    foreignHandleOutcome.fault.kind !== "invalid-edit"
  ) {
    return {
      check: "prepare-invalid-edit",
      detail:
        "prepare did not refuse a keep handle not from base with invalid-edit.",
    };
  }

  const keepKeyFinding = checkKeepHandleKeyMismatch(fixture.surface, base);
  if (keepKeyFinding !== null) return keepKeyFinding;

  const after = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  if (
    after === null ||
    !blockSummariesEqual(summarizeBlocks(after.blocks), beforeSummary)
  ) {
    return {
      check: "prepare-invalid-edit",
      detail: "Refused invalid-edit prepare mutated section state.",
    };
  }
  return null;
}
