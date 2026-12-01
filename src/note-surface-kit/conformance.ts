import type { NoteRead, RecordId } from "../note-surface/rules.ts";
import {
  blockSummariesEqual,
  checkKeepPreservesNative,
  checkPrepareInvalidEdit,
  checkPreparePrivacyRefused,
  checkPublishReadBack,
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

async function openFaultFixture(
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

async function checkPreflightConflict(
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
      check: "preflight-conflict",
      detail: "Initial read refused before testing preflight conflict.",
    };
  }
  const prepared = fixture.surface.prepare({
    base,
    edit: [
      {
        kind: "put",
        block: {
          key: "2027-07 July",
          plain: "### 2027-07 July\nPending write.",
          appearance: { kind: "command", writtenOn: "2027-07-01" },
        },
      },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey: "conformance-conflict",
    commandIdentity: "conformance.write",
  });
  if (prepared.kind !== "ok") {
    return {
      check: "preflight-conflict",
      detail: `prepare refused valid edit: ${prepared.fault.kind}.`,
    };
  }
  await fixture.editExternally(fixture.recordId, fixture.section);
  const preflight = await fixture.surface.preflight(prepared.prepared);
  if (preflight.kind !== "refused" || preflight.fault.kind !== "conflict") {
    return {
      check: "preflight-conflict",
      detail: "preflight did not report conflict after external edit.",
    };
  }
  return null;
}

async function checkSingleFaultPointResume(
  subject: NoteSurfaceConformanceSubject,
  faultPoint: string,
  target: readonly BlockSummary[],
): Promise<NoteSurfaceConformanceFinding | null> {
  const opened = await openFaultFixture(
    subject,
    "publish-resume-after-fault",
    faultPoint,
  );
  if (!opened.ok) return opened.finding;
  const { fixture, base, armFaultPoint } = opened;
  const prepared = fixture.surface.prepare({
    base,
    edit: [
      {
        kind: "put",
        block: {
          key: "2027-08 August",
          plain: "### 2027-08 August\nFirst resumed block.",
          appearance: { kind: "command", writtenOn: "2027-08-01" },
        },
      },
      {
        kind: "put",
        block: {
          key: "2027-09 September",
          plain: "### 2027-09 September\nSecond resumed block.",
          appearance: { kind: "command", writtenOn: "2027-09-01" },
        },
      },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey: `conformance-resume-${faultPoint}`,
    commandIdentity: "conformance.write",
  });
  if (prepared.kind !== "ok") {
    return {
      check: "publish-resume-after-fault",
      detail: `prepare refused edit for fault point "${faultPoint}".`,
    };
  }
  let savedStepState: string | null = null;
  armFaultPoint(faultPoint);
  const first = await fixture.surface.publish(prepared.prepared, {
    operationId: `op-fault-${faultPoint}-1`,
    commandIdentity: "conformance.write",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: (stepState) => {
      savedStepState = stepState;
      return Promise.resolve();
    },
  });
  if (first.kind !== "unconfirmed") {
    return {
      check: "publish-resume-after-fault",
      detail: `Armed fault point "${faultPoint}" returned ${first.kind} instead of unconfirmed.`,
    };
  }
  const resumed = await fixture.surface.publish(prepared.prepared, {
    operationId: `op-fault-${faultPoint}-2`,
    commandIdentity: "conformance.write",
    signal: new AbortController().signal,
    resume: savedStepState,
    checkpoint: (stepState) => {
      savedStepState = stepState;
      return Promise.resolve();
    },
  });
  if (resumed.kind !== "written") {
    return {
      check: "publish-resume-after-fault",
      detail: `Resumed publish after "${faultPoint}" returned ${resumed.kind} instead of written.`,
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
      check: "publish-resume-after-fault",
      detail: `Section after resuming "${faultPoint}" did not match written target.`,
    };
  }
  return null;
}

async function checkPublishResumeAfterFault(
  subject: NoteSurfaceConformanceSubject,
): Promise<NoteSurfaceConformanceFinding | null> {
  const probe = await subject.create();
  const faultPoints = probe.faultPoints ?? [];
  if (faultPoints.length === 0) return null;
  if (probe.armFaultPoint === undefined) {
    return {
      check: "publish-resume-after-fault",
      detail: "Subject lists faultPoints without armFaultPoint.",
    };
  }

  const target: readonly BlockSummary[] = [
    {
      key: "2027-08 August",
      plain: "### 2027-08 August\nFirst resumed block.",
    },
    {
      key: "2027-09 September",
      plain: "### 2027-09 September\nSecond resumed block.",
    },
  ];

  for (const faultPoint of faultPoints) {
    const finding = await checkSingleFaultPointResume(
      subject,
      faultPoint,
      target,
    );
    if (finding !== null) return finding;
  }
  return null;
}

async function checkListRecordsUnique(
  subject: NoteSurfaceConformanceSubject,
): Promise<NoteSurfaceConformanceFinding | null> {
  const fixture = await subject.create();
  const seen = new Map<RecordId, string>();
  for await (const entry of fixture.surface.list()) {
    if (entry.kind !== "record") continue;
    if (entry.family.trim() === "") {
      return {
        check: "list-records-unique",
        detail: `Record "${entry.recordId}" was listed with an empty family.`,
      };
    }
    if (seen.has(entry.recordId)) {
      return {
        check: "list-records-unique",
        detail: `Record "${entry.recordId}" was listed more than once.`,
      };
    }
    seen.set(entry.recordId, entry.family);
  }
  for (const expected of fixture.expectedRecords) {
    const actualFamily = seen.get(expected.recordId);
    if (actualFamily !== expected.family) {
      return {
        check: "list-records-unique",
        detail: `Expected record "${expected.recordId}" with family "${expected.family}", got "${actualFamily ?? "missing"}".`,
      };
    }
  }
  return null;
}

async function checkAdapterKeyStable(
  subject: NoteSurfaceConformanceSubject,
): Promise<NoteSurfaceConformanceFinding | null> {
  const fixture = await subject.create();
  const first = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  const second = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  if (first === null || second === null) {
    return {
      check: "adapter-key-stable",
      detail: "Read refused while checking adapterKey stability.",
    };
  }
  if (first.blocks.length !== second.blocks.length) {
    return {
      check: "adapter-key-stable",
      detail: "Two back-to-back reads returned different block counts.",
    };
  }
  for (let index = 0; index < first.blocks.length; index += 1) {
    const firstBlock = first.blocks[index];
    const secondBlock = second.blocks[index];
    if (
      firstBlock !== undefined &&
      firstBlock.adapterKey !== null &&
      firstBlock.adapterKey !== secondBlock?.adapterKey
    ) {
      return {
        check: "adapter-key-stable",
        detail: `Block "${firstBlock.key}" changed adapterKey between two reads.`,
      };
    }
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

async function checkProfileClaims(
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
  if (profile.publication !== "atomic-file") return null;
  const faultPoints = probe.faultPoints ?? [];
  if (faultPoints.length === 0 || probe.armFaultPoint === undefined) {
    return null;
  }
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

export async function noteSurfaceConformance(
  subject: NoteSurfaceConformanceSubject,
): Promise<readonly NoteSurfaceConformanceFinding[]> {
  const checks: readonly ((
    subject: NoteSurfaceConformanceSubject,
  ) => Promise<NoteSurfaceConformanceFinding | null>)[] = [
    checkPublishReadBack,
    checkKeepPreservesNative,
    checkPreparePrivacyRefused,
    checkPrepareInvalidEdit,
    checkPreflightConflict,
    checkPublishResumeAfterFault,
    checkListRecordsUnique,
    checkAdapterKeyStable,
    checkProfileClaims,
  ];
  const findings: NoteSurfaceConformanceFinding[] = [];
  for (const runCheck of checks) {
    const finding = await runCheck(subject);
    if (finding !== null) {
      findings.push(finding);
    }
  }
  return findings;
}
