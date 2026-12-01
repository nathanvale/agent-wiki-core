import type { NoteRead, ObservedBlock } from "../note-surface/rules.ts";
import {
  blockSummariesEqual,
  readOrNull,
  summarizeBlocks,
} from "./conformance-core.ts";
import type {
  BlockSummary,
  NoteSurfaceConformanceCheck,
  NoteSurfaceConformanceFinding,
  NoteSurfaceConformanceFixture,
  NoteSurfaceConformanceSubject,
} from "./conformance-core.ts";

export async function openFaultFixture(
  subject: NoteSurfaceConformanceSubject,
  check: NoteSurfaceConformanceCheck,
  faultPoint: string,
): Promise<
  | {
      readonly ok: true;
      readonly fixture: NoteSurfaceConformanceFixture;
      readonly base: NoteRead;
      readonly armFaultPoint: (faultPoint: string) => void;
    }
  | {
      readonly ok: false;
      readonly finding: NoteSurfaceConformanceFinding;
    }
> {
  const fixture = await subject.create();
  const base = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  if (base === null || fixture.armFaultPoint === undefined) {
    return {
      ok: false,
      finding: {
        check,
        detail: `Could not initialize fixture for fault point "${faultPoint}".`,
      },
    };
  }
  return {
    ok: true,
    fixture,
    base,
    armFaultPoint: fixture.armFaultPoint,
  };
}

function isFoldedCallout(block: ObservedBlock | undefined): boolean {
  return (
    block !== undefined &&
    block.appearance.kind === "callout" &&
    block.appearance.folded
  );
}

async function checkProfileHighestLevel(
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
      check: "profile-claims",
      detail: "Initial read refused before checking profile highestLevel.",
    };
  }
  const highestLevel = fixture.surface.profile.highestLevel;
  const prepared = fixture.surface.prepare({
    base,
    edit: [
      {
        kind: "put",
        block: {
          key: "2027-12 December",
          plain: "### 2027-12 December\nHighest-level probe.",
          appearance: { kind: "draft" },
        },
      },
    ],
    headerFields: [],
    privacy: highestLevel,
    intentKey: `conformance-profile-highest-${highestLevel}`,
    commandIdentity: "conformance.write",
  });
  if (prepared.kind !== "ok") {
    return {
      check: "profile-claims",
      detail: `Surface claiming highestLevel "${highestLevel}" refused prepare at "${highestLevel}" with ${prepared.fault.kind}.`,
    };
  }
  return null;
}

async function checkProfileDefaultFolding(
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
      check: "profile-claims",
      detail: "Initial read refused before checking default folding.",
    };
  }
  const key = "2027-12 December";
  const prepared = fixture.surface.prepare({
    base,
    edit: [
      {
        kind: "put",
        block: {
          key,
          plain: "### 2027-12 December\nApproved folded block.",
          appearance: { kind: "approved", folded: true },
        },
      },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey: "conformance-profile-folding",
    commandIdentity: "conformance.write",
  });
  if (prepared.kind !== "ok") {
    return {
      check: "profile-claims",
      detail: `prepare refused approved block for folding check: ${prepared.fault.kind}.`,
    };
  }
  const published = await fixture.surface.publish(prepared.prepared, {
    operationId: "op-profile-folding",
    commandIdentity: "conformance.write",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  if (published.kind !== "written") {
    return {
      check: "profile-claims",
      detail: `publish returned ${published.kind} while checking default folding.`,
    };
  }
  const afterBlock = published.after.blocks.find((block) => block.key === key);
  if (!isFoldedCallout(afterBlock)) {
    return {
      check: "profile-claims",
      detail:
        'Surface claiming folding "default" did not return an approved block as folded.',
    };
  }
  const reread = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  const rereadBlock = reread?.blocks.find((block) => block.key === key);
  if (reread === null || !isFoldedCallout(rereadBlock)) {
    return {
      check: "profile-claims",
      detail:
        'Surface claiming folding "default" did not read back an approved block as folded.',
    };
  }
  return null;
}

async function checkAtomicFaultPoint(
  subject: NoteSurfaceConformanceSubject,
  faultPoint: string,
  target: readonly BlockSummary[],
): Promise<NoteSurfaceConformanceFinding | null> {
  const opened = await openFaultFixture(subject, "profile-claims", faultPoint);
  if (!opened.ok) return opened.finding;
  const { fixture, base, armFaultPoint } = opened;
  const baseSummary = summarizeBlocks(base.blocks);
  const prepared = fixture.surface.prepare({
    base,
    edit: [
      {
        kind: "put",
        block: {
          key: "2027-10 October",
          plain: "### 2027-10 October\nAtomic block one.",
          appearance: { kind: "command", writtenOn: "2027-10-01" },
        },
      },
      {
        kind: "put",
        block: {
          key: "2027-11 November",
          plain: "### 2027-11 November\nAtomic block two.",
          appearance: { kind: "command", writtenOn: "2027-11-01" },
        },
      },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey: `conformance-atomic-${faultPoint}`,
    commandIdentity: "conformance.write",
  });
  if (prepared.kind !== "ok") {
    return {
      check: "profile-claims",
      detail: `prepare refused atomic check edit at "${faultPoint}".`,
    };
  }
  armFaultPoint(faultPoint);
  await fixture.surface.publish(prepared.prepared, {
    operationId: `op-atomic-${faultPoint}`,
    commandIdentity: "conformance.write",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  const observed = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  if (observed === null) {
    return {
      check: "profile-claims",
      detail: `Read failed after interrupted atomic publish at "${faultPoint}".`,
    };
  }
  const observedSummary = summarizeBlocks(observed.blocks);
  const matchesBase = blockSummariesEqual(observedSummary, baseSummary);
  const matchesTarget = blockSummariesEqual(observedSummary, target);
  if (!matchesBase && !matchesTarget) {
    return {
      check: "profile-claims",
      detail: `atomic-file surface showed a partial mixture at fault point "${faultPoint}".`,
    };
  }
  return null;
}

export async function checkProfileClaims(
  subject: NoteSurfaceConformanceSubject,
): Promise<NoteSurfaceConformanceFinding | null> {
  const probe = await subject.create();
  const profile = probe.surface.profile;
  if (profile.surface.trim() === "") {
    return {
      check: "profile-claims",
      detail: "Surface profile name must be non-empty.",
    };
  }
  const highestLevelFinding = await checkProfileHighestLevel(subject);
  if (highestLevelFinding !== null) return highestLevelFinding;

  if (profile.folding === "default") {
    const foldingFinding = await checkProfileDefaultFolding(subject);
    if (foldingFinding !== null) return foldingFinding;
  }

  const faultPoints = probe.faultPoints ?? [];
  if (faultPoints.length === 0 || probe.armFaultPoint === undefined) {
    return {
      check: "profile-claims",
      detail: `Subject with publication "${profile.publication}" listed no usable faultPoints, so its publication claim could not be exercised.`,
    };
  }
  if (profile.publication !== "atomic-file") return null;

  const target: readonly BlockSummary[] = [
    {
      key: "2027-10 October",
      plain: "### 2027-10 October\nAtomic block one.",
    },
    {
      key: "2027-11 November",
      plain: "### 2027-11 November\nAtomic block two.",
    },
  ];
  for (const faultPoint of faultPoints) {
    const finding = await checkAtomicFaultPoint(subject, faultPoint, target);
    if (finding !== null) return finding;
  }
  return null;
}
