import type {
  BlockKey,
  HeaderFieldWrite,
  NoteRead,
  NoteSurface,
  ObservedBlock,
  PlainBlock,
  RecordId,
  SectionEditEntry,
  SectionHeading,
} from "../note-surface/rules.ts";

export type NoteSurfaceConformanceCheck =
  | "publish-read-back"
  | "header-fields-read-back"
  | "keep-preserves-native"
  | "prepare-privacy-refused"
  | "prepare-invalid-edit"
  | "preflight-conflict"
  | "publish-second-compare"
  | "saved-name-before-landing"
  | "publish-resume-after-fault"
  | "list-records-unique"
  | "adapter-key-stable"
  | "profile-claims";

export type NoteSurfaceConformanceFinding = {
  readonly check: NoteSurfaceConformanceCheck;
  readonly detail: string;
};

export type ConformanceExpectedRecord = {
  readonly recordId: RecordId;
  readonly family: string;
};

export type NoteSurfaceConformanceFixture = {
  readonly surface: NoteSurface;
  readonly recordId: RecordId;
  readonly section: SectionHeading;
  readonly expectedRecords: readonly ConformanceExpectedRecord[];
  readonly editExternally: (
    recordId: RecordId,
    section: SectionHeading,
  ) => void | Promise<void>;
  readonly nativeBytesOf?: (
    recordId: RecordId,
    section: SectionHeading,
    key: BlockKey,
  ) => string | null;
  readonly faultPoints?: readonly string[];
  readonly armFaultPoint?: (faultPoint: string) => void;
  readonly headerFieldCheck?: {
    readonly writes: readonly HeaderFieldWrite[];
    readonly expectedOrder?: readonly string[];
    readonly commandIdentity?: string;
  };
  readonly checkBooleanAndNumberScalars?: boolean;
};

export type NoteSurfaceConformanceSubject = {
  readonly create: () =>
    | NoteSurfaceConformanceFixture
    | Promise<NoteSurfaceConformanceFixture>;
};

export type BlockSummary = {
  readonly key: BlockKey;
  readonly plain: PlainBlock | null;
};

export function summarizeBlocks(
  blocks: readonly ObservedBlock[],
): readonly BlockSummary[] {
  return blocks.map((block) => ({ key: block.key, plain: block.plain }));
}

export function blockSummariesEqual(
  left: readonly BlockSummary[],
  right: readonly BlockSummary[],
): boolean {
  if (left.length !== right.length) return false;
  return left.every(
    (entry, index) =>
      entry.key === right[index]?.key && entry.plain === right[index]?.plain,
  );
}

export async function readOrNull(
  surface: NoteSurface,
  recordId: RecordId,
  section: SectionHeading,
): Promise<NoteRead | null> {
  const outcome = await surface.read(recordId, section);
  return outcome.kind === "read" ? outcome.note : null;
}

export async function checkPublishReadBack(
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
      check: "publish-read-back",
      detail: "Initial read refused before testing publish read-back.",
    };
  }
  const target: readonly BlockSummary[] = [
    {
      key: "2027-03 March",
      plain: "### 2027-03 March \u00b7 Conformance alpha\nFirst block line.",
    },
    {
      key: "2027-04 April",
      plain: "### 2027-04 April\nSecond block line.",
    },
  ];
  const edit: readonly SectionEditEntry[] = [
    {
      kind: "put",
      block: {
        key: "2027-03 March",
        plain: "### 2027-03 March \u00b7 Conformance alpha\nFirst block line.",
        appearance: { kind: "command", writtenOn: "2027-03-01" },
      },
    },
    {
      kind: "put",
      block: {
        key: "2027-04 April",
        plain: "### 2027-04 April\nSecond block line.",
        appearance: { kind: "draft" },
      },
    },
  ];
  const prepared = fixture.surface.prepare({
    base,
    edit,
    headerFields: [],
    privacy: "normal",
    intentKey: "conformance-read-back",
    commandIdentity: "conformance.write",
  });
  if (prepared.kind !== "ok") {
    return {
      check: "publish-read-back",
      detail: `prepare refused valid edit: ${prepared.fault.kind}.`,
    };
  }
  const preflight = await fixture.surface.preflight(prepared.prepared);
  if (preflight.kind !== "ok") {
    return {
      check: "publish-read-back",
      detail: `preflight refused unchanged read: ${preflight.fault.kind}.`,
    };
  }
  const published = await fixture.surface.publish(prepared.prepared, {
    operationId: "op-read-back",
    commandIdentity: "conformance.write",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  if (published.kind !== "written") {
    return {
      check: "publish-read-back",
      detail: `publish returned ${published.kind} instead of written.`,
    };
  }
  if (!blockSummariesEqual(summarizeBlocks(published.after.blocks), target)) {
    return {
      check: "publish-read-back",
      detail:
        "publish after-read did not match written blocks, keys and order.",
    };
  }
  const reread = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  if (
    reread === null ||
    !blockSummariesEqual(summarizeBlocks(reread.blocks), target)
  ) {
    return {
      check: "publish-read-back",
      detail: "fresh read did not match written blocks, keys and order.",
    };
  }
  return null;
}

export async function checkKeepPreservesNative(
  subject: NoteSurfaceConformanceSubject,
): Promise<NoteSurfaceConformanceFinding | null> {
  const fixture = await subject.create();
  const base = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  const kept = base?.blocks[0];
  if (base === null || kept === undefined) {
    return {
      check: "keep-preserves-native",
      detail: "Fixture section needs at least one block to test keep.",
    };
  }
  const nativeBefore =
    fixture.nativeBytesOf?.(fixture.recordId, fixture.section, kept.key) ??
    null;
  if (kept.adapterKey === null && nativeBefore === null) {
    return {
      check: "keep-preserves-native",
      detail:
        "Kept block exposed neither an adapterKey nor nativeBytesOf, so native preservation could not be verified.",
    };
  }
  const prepared = fixture.surface.prepare({
    base,
    edit: [
      { kind: "keep", block: kept },
      {
        kind: "put",
        block: {
          key: "2027-05 May",
          plain: "### 2027-05 May\nAdded beside kept block.",
          appearance: { kind: "command", writtenOn: "2027-05-01" },
        },
      },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey: "conformance-keep",
    commandIdentity: "conformance.write",
  });
  if (prepared.kind !== "ok") {
    return {
      check: "keep-preserves-native",
      detail: `prepare refused keep edit: ${prepared.fault.kind}.`,
    };
  }
  const published = await fixture.surface.publish(prepared.prepared, {
    operationId: "op-keep",
    commandIdentity: "conformance.write",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  if (published.kind !== "written") {
    return {
      check: "keep-preserves-native",
      detail: `publish returned ${published.kind} instead of written.`,
    };
  }
  const keptAfter = published.after.blocks[0];
  if (
    keptAfter === undefined ||
    keptAfter.key !== kept.key ||
    keptAfter.plain !== kept.plain
  ) {
    return {
      check: "keep-preserves-native",
      detail: "Kept block key or plain form changed after publish.",
    };
  }
  if (keptAfter.adapterKey !== kept.adapterKey) {
    return {
      check: "keep-preserves-native",
      detail: "Kept block adapterKey changed after publish.",
    };
  }
  if (nativeBefore !== null && fixture.nativeBytesOf !== undefined) {
    const nativeAfter = fixture.nativeBytesOf(
      fixture.recordId,
      fixture.section,
      kept.key,
    );
    if (nativeAfter !== nativeBefore) {
      return {
        check: "keep-preserves-native",
        detail: "Kept block native bytes changed after publish.",
      };
    }
  }
  return null;
}
