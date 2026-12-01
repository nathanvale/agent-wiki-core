import { headerFieldsEqual } from "../note-contract/header-values/rules.ts";
import type {
  NoteRead,
  PreparedPublication,
  SectionEditEntry,
} from "../note-surface/rules.ts";
import {
  blockSummariesEqual,
  readOrNull,
  summarizeBlocks,
} from "./conformance-core.ts";
import type {
  NoteSurfaceConformanceFinding,
  NoteSurfaceConformanceFixture,
  NoteSurfaceConformanceSubject,
} from "./conformance-core.ts";

async function prepareAndPreflight(
  fixture: NoteSurfaceConformanceFixture,
  edit: readonly SectionEditEntry[],
  intentKey: string,
  label: string,
): Promise<
  | { readonly ok: true; readonly prepared: PreparedPublication }
  | { readonly ok: false; readonly finding: NoteSurfaceConformanceFinding }
> {
  const base = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  if (base === null) {
    return {
      ok: false,
      finding: {
        check: "publish-compare-before-write",
        detail: `Initial read refused before testing ${label}.`,
      },
    };
  }
  const prepared = fixture.surface.prepare({
    base,
    edit,
    headerFields: [],
    privacy: "normal",
    intentKey,
    commandIdentity: "conformance.write",
  });
  if (prepared.kind !== "ok") {
    return {
      ok: false,
      finding: {
        check: "publish-compare-before-write",
        detail: `prepare refused valid ${label} edit: ${prepared.fault.kind}.`,
      },
    };
  }
  const preflight = await fixture.surface.preflight(prepared.prepared);
  if (preflight.kind !== "ok") {
    return {
      ok: false,
      finding: {
        check: "publish-compare-before-write",
        detail: `preflight refused unchanged ${label} edit: ${preflight.fault.kind}.`,
      },
    };
  }
  return { ok: true, prepared: prepared.prepared };
}

async function applyExternalEditAndRead(
  fixture: NoteSurfaceConformanceFixture,
  label: string,
): Promise<
  | { readonly ok: true; readonly note: NoteRead }
  | { readonly ok: false; readonly finding: NoteSurfaceConformanceFinding }
> {
  await fixture.editExternally(fixture.recordId, fixture.section);
  const afterExternal = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  if (afterExternal === null) {
    return {
      ok: false,
      finding: {
        check: "publish-compare-before-write",
        detail: `Read refused after external edit before ${label}.`,
      },
    };
  }
  return { ok: true, note: afterExternal };
}

async function verifyUnconfirmedPreservesExternalEdit(
  fixture: NoteSurfaceConformanceFixture,
  published: Awaited<
    ReturnType<NoteSurfaceConformanceFixture["surface"]["publish"]>
  >,
  afterExternal: NoteRead,
  contextLabel: string,
): Promise<NoteSurfaceConformanceFinding | null> {
  if (published.kind !== "unconfirmed") {
    return {
      check: "publish-compare-before-write",
      detail: `publish ${contextLabel} returned ${published.kind} instead of unconfirmed after an edit made after preflight.`,
    };
  }
  if (published.repair.trim() === "") {
    return {
      check: "publish-compare-before-write",
      detail: `publish ${contextLabel} returned unconfirmed with an empty repair message.`,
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
      summarizeBlocks(afterExternal.blocks),
    ) ||
    !headerFieldsEqual(
      afterPublish.context.headerFields,
      afterExternal.context.headerFields,
    )
  ) {
    return {
      check: "publish-compare-before-write",
      detail: `publish ${contextLabel} overwrote an external edit made after preflight.`,
    };
  }
  return null;
}

async function checkCompareFreshPublish(
  subject: NoteSurfaceConformanceSubject,
): Promise<NoteSurfaceConformanceFinding | null> {
  const fixture = await subject.create();
  const ready = await prepareAndPreflight(
    fixture,
    [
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
    "conformance-compare-before-write",
    "publish compare-before-write",
  );
  if (!ready.ok) return ready.finding;

  const edited = await applyExternalEditAndRead(fixture, "publish");
  if (!edited.ok) return edited.finding;

  const published = await fixture.surface.publish(ready.prepared, {
    operationId: "op-compare-before-write",
    commandIdentity: "conformance.write",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  return verifyUnconfirmedPreservesExternalEdit(
    fixture,
    published,
    edited.note,
    "before first write",
  );
}

async function checkCompareResumedPublish(
  subject: NoteSurfaceConformanceSubject,
): Promise<NoteSurfaceConformanceFinding | null> {
  const fixture = await subject.create();
  const faultPoint = fixture.faultPoints?.find(
    (point) => point !== "before-write",
  );
  if (faultPoint === undefined || fixture.armFaultPoint === undefined) {
    return null;
  }
  const ready = await prepareAndPreflight(
    fixture,
    [
      {
        kind: "put",
        block: {
          key: "2027-07 July",
          plain: "### 2027-07 July\nFirst resumed compare block.",
          appearance: { kind: "command", writtenOn: "2027-07-01" },
        },
      },
      {
        kind: "put",
        block: {
          key: "2027-08 August",
          plain: "### 2027-08 August\nSecond resumed compare block.",
          appearance: { kind: "command", writtenOn: "2027-08-01" },
        },
      },
    ],
    "conformance-compare-before-write-resume",
    "resumed publish compare-before-write",
  );
  if (!ready.ok) return ready.finding;

  let savedStepState: string | null = null;
  fixture.armFaultPoint(faultPoint);
  const first = await fixture.surface.publish(ready.prepared, {
    operationId: "op-compare-resume-1",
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
      check: "publish-compare-before-write",
      detail: `Armed fault point "${faultPoint}" returned ${first.kind} instead of unconfirmed.`,
    };
  }
  const edited = await applyExternalEditAndRead(fixture, "resumed publish");
  if (!edited.ok) return edited.finding;

  const resumed = await fixture.surface.publish(ready.prepared, {
    operationId: "op-compare-resume-2",
    commandIdentity: "conformance.write",
    signal: new AbortController().signal,
    resume: savedStepState,
    checkpoint: () => Promise.resolve(),
  });
  return verifyUnconfirmedPreservesExternalEdit(
    fixture,
    resumed,
    edited.note,
    "on resume",
  );
}

export async function checkPublishCompareBeforeWrite(
  subject: NoteSurfaceConformanceSubject,
): Promise<NoteSurfaceConformanceFinding | null> {
  const freshFinding = await checkCompareFreshPublish(subject);
  if (freshFinding !== null) return freshFinding;
  return checkCompareResumedPublish(subject);
}
