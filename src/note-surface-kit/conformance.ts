import { headerFieldsEqual } from "../note-contract/header-values/rules.ts";
import type { RecordId } from "../note-surface/rules.ts";
import {
  blockSummariesEqual,
  checkKeepPreservesNative,
  checkPublishReadBack,
  readOrNull,
  summarizeBlocks,
} from "./conformance-core.ts";
import type {
  BlockSummary,
  NoteSurfaceConformanceFinding,
  NoteSurfaceConformanceSubject,
} from "./conformance-core.ts";
import {
  checkHeaderFieldsReadBack,
  expectedHeaderAfterWrites,
} from "./conformance-header.ts";
import {
  checkPrepareInvalidEdit,
  checkPreparePrivacyRefused,
} from "./conformance-prepare.ts";
import { checkProfileClaims, openFaultFixture } from "./conformance-profile.ts";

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

async function checkPublishCompareBeforeWrite(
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
      check: "publish-compare-before-write",
      detail:
        "Initial read refused before testing publish compare-before-write.",
    };
  }
  const prepared = fixture.surface.prepare({
    base,
    edit: [
      {
        kind: "put",
        block: {
          key: "2027-07 July",
          plain:
            "### 2027-07 July\nWrite that must not overwrite external edit.",
          appearance: { kind: "command", writtenOn: "2027-07-01" },
        },
      },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey: "conformance-compare-before-write",
    commandIdentity: "conformance.write",
  });
  if (prepared.kind !== "ok") {
    return {
      check: "publish-compare-before-write",
      detail: `prepare refused valid edit: ${prepared.fault.kind}.`,
    };
  }
  const preflight = await fixture.surface.preflight(prepared.prepared);
  if (preflight.kind !== "ok") {
    return {
      check: "publish-compare-before-write",
      detail: `preflight refused unchanged edit: ${preflight.fault.kind}.`,
    };
  }
  await fixture.editExternally(fixture.recordId, fixture.section);
  const afterExternal = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  if (afterExternal === null) {
    return {
      check: "publish-compare-before-write",
      detail: "Read refused after external edit before publish.",
    };
  }
  const expectedBlocks = summarizeBlocks(afterExternal.blocks);
  const expectedHeaders = afterExternal.context.headerFields;
  const published = await fixture.surface.publish(prepared.prepared, {
    operationId: "op-compare-before-write",
    commandIdentity: "conformance.write",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  if (published.kind !== "unconfirmed") {
    return {
      check: "publish-compare-before-write",
      detail: `publish returned ${published.kind} instead of unconfirmed after an edit made after preflight.`,
    };
  }
  if (published.repair.trim() === "") {
    return {
      check: "publish-compare-before-write",
      detail: "publish returned unconfirmed with an empty repair message.",
    };
  }
  const afterPublish = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  if (
    afterPublish === null ||
    !blockSummariesEqual(
      summarizeBlocks(afterPublish.blocks),
      expectedBlocks,
    ) ||
    !headerFieldsEqual(afterPublish.context.headerFields, expectedHeaders)
  ) {
    return {
      check: "publish-compare-before-write",
      detail: "publish overwrote an external edit made after preflight.",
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
  const resumeHeaderWrites = fixture.headerFieldCheck?.writes ?? [
    { name: "conformance_resume", value: "resumed" },
  ];
  const resumeCommandIdentity =
    fixture.headerFieldCheck?.commandIdentity ?? "conformance.write";
  const expectedHeaders = expectedHeaderAfterWrites(
    base.context.headerFields,
    resumeHeaderWrites,
    fixture.headerFieldCheck?.expectedOrder,
  );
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
    headerFields: resumeHeaderWrites,
    privacy: "normal",
    intentKey: `conformance-resume-${faultPoint}`,
    commandIdentity: resumeCommandIdentity,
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
    commandIdentity: resumeCommandIdentity,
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
    commandIdentity: resumeCommandIdentity,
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
    !blockSummariesEqual(summarizeBlocks(reread.blocks), target) ||
    !headerFieldsEqual(reread.context.headerFields, expectedHeaders)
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
  if (faultPoints.length === 0) {
    return {
      check: "publish-resume-after-fault",
      detail:
        "Subject listed no faultPoints, so publish resume after fault could not be exercised.",
    };
  }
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
  if (fixture.expectedRecords.length === 0) {
    return {
      check: "list-records-unique",
      detail:
        "Fixture expectedRecords is empty, so list-records-unique could not be exercised.",
    };
  }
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
  const expectedIds = new Set<RecordId>();
  for (const expected of fixture.expectedRecords) {
    expectedIds.add(expected.recordId);
    const actualFamily = seen.get(expected.recordId);
    if (actualFamily !== expected.family) {
      return {
        check: "list-records-unique",
        detail: `Expected record "${expected.recordId}" with family "${expected.family}", got "${actualFamily ?? "missing"}".`,
      };
    }
  }
  for (const listedId of seen.keys()) {
    if (!expectedIds.has(listedId)) {
      return {
        check: "list-records-unique",
        detail: `Unexpected extra record "${listedId}" was listed.`,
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
      secondBlock !== undefined &&
      firstBlock.adapterKey !== secondBlock.adapterKey
    ) {
      return {
        check: "adapter-key-stable",
        detail: `Block "${firstBlock.key}" changed adapterKey between two reads.`,
      };
    }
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
    checkHeaderFieldsReadBack,
    checkKeepPreservesNative,
    checkPreparePrivacyRefused,
    checkPrepareInvalidEdit,
    checkPreflightConflict,
    checkPublishCompareBeforeWrite,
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
