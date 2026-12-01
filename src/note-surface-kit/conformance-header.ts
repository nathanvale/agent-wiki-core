import { headerFieldsEqual } from "../note-contract/header-values/rules.ts";
import type {
  HeaderFieldWrite,
  NoteRead,
  SectionEditEntry,
} from "../note-surface/rules.ts";
import { readOrNull } from "./conformance-core.ts";
import type {
  NoteSurfaceConformanceFinding,
  NoteSurfaceConformanceFixture,
  NoteSurfaceConformanceSubject,
} from "./conformance-core.ts";

function keepAllBlocks(base: NoteRead): readonly SectionEditEntry[] {
  return base.blocks.map((block) => ({ kind: "keep", block }));
}

function copyIndependentValue(value: unknown): unknown {
  return Array.isArray(value) ? value.slice() : value;
}

export function expectedHeaderAfterWrites(
  baseHeaderFields: Readonly<Record<string, unknown>>,
  writes: readonly HeaderFieldWrite[],
  expectedOrder?: readonly string[],
): Record<string, unknown> {
  const orderedMap = new Map<string, unknown>(
    Object.entries(baseHeaderFields).map(([key, value]) => [
      key,
      copyIndependentValue(value),
    ]),
  );
  for (const write of writes) {
    if (write.value === null) {
      orderedMap.delete(write.name);
    } else {
      orderedMap.set(write.name, copyIndependentValue(write.value));
    }
  }
  if (expectedOrder === undefined) {
    return Object.fromEntries(orderedMap);
  }
  const reordered = new Map<string, unknown>();
  for (const key of expectedOrder) {
    if (orderedMap.has(key)) {
      reordered.set(key, orderedMap.get(key));
    }
  }
  return Object.fromEntries(reordered);
}

type HeaderStepSpec = {
  readonly fixture: NoteSurfaceConformanceFixture;
  readonly base: NoteRead;
  readonly writes: readonly HeaderFieldWrite[];
  readonly intentKey: string;
  readonly operationId: string;
  readonly commandIdentity: string;
  readonly expectedOrder?: readonly string[];
};

async function publishHeaderStep(
  step: HeaderStepSpec,
): Promise<
  | { readonly ok: true; readonly after: NoteRead }
  | { readonly ok: false; readonly finding: NoteSurfaceConformanceFinding }
> {
  const { surface } = step.fixture;
  const prepared = surface.prepare({
    base: step.base,
    edit: keepAllBlocks(step.base),
    headerFields: step.writes,
    privacy: "normal",
    intentKey: step.intentKey,
    commandIdentity: step.commandIdentity,
  });
  if (prepared.kind !== "ok") {
    return {
      ok: false,
      finding: {
        check: "header-fields-read-back",
        detail: `prepare refused valid header edit: ${prepared.fault.kind}.`,
      },
    };
  }
  const preflight = await surface.preflight(prepared.prepared);
  if (preflight.kind !== "ok") {
    return {
      ok: false,
      finding: {
        check: "header-fields-read-back",
        detail: `preflight refused unchanged header edit: ${preflight.fault.kind}.`,
      },
    };
  }
  const published = await surface.publish(prepared.prepared, {
    operationId: step.operationId,
    commandIdentity: step.commandIdentity,
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  if (published.kind !== "written") {
    return {
      ok: false,
      finding: {
        check: "header-fields-read-back",
        detail: `publish returned ${published.kind} instead of written.`,
      },
    };
  }
  const expected = expectedHeaderAfterWrites(
    step.base.context.headerFields,
    step.writes,
    step.expectedOrder,
  );
  if (!headerFieldsEqual(published.after.context.headerFields, expected)) {
    return {
      ok: false,
      finding: {
        check: "header-fields-read-back",
        detail:
          "publish after-read headerFields did not match written values and key order.",
      },
    };
  }
  const reread = await readOrNull(
    surface,
    step.fixture.recordId,
    step.fixture.section,
  );
  if (
    reread === null ||
    !headerFieldsEqual(reread.context.headerFields, expected)
  ) {
    return {
      ok: false,
      finding: {
        check: "header-fields-read-back",
        detail:
          "fresh read headerFields did not match written values and key order.",
      },
    };
  }
  return { ok: true, after: reread };
}

export async function checkHeaderFieldsReadBack(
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
      check: "header-fields-read-back",
      detail: "Initial read refused before testing header-fields read-back.",
    };
  }
  if (fixture.headerFieldCheck !== undefined) {
    const step = await publishHeaderStep({
      fixture,
      base,
      writes: fixture.headerFieldCheck.writes,
      intentKey: "conformance-header-custom",
      operationId: "op-header-custom",
      commandIdentity:
        fixture.headerFieldCheck.commandIdentity ?? "conformance.write",
      ...(fixture.headerFieldCheck.expectedOrder === undefined
        ? {}
        : { expectedOrder: fixture.headerFieldCheck.expectedOrder }),
    });
    return step.ok ? null : step.finding;
  }

  const firstStep = await publishHeaderStep({
    fixture,
    base,
    writes: [
      { name: "conformance_note", value: "first" },
      { name: "conformance_optional", value: "remove-me" },
    ],
    intentKey: "conformance-header-add",
    operationId: "op-header-add",
    commandIdentity: "conformance.write",
  });
  if (!firstStep.ok) return firstStep.finding;

  const secondStep = await publishHeaderStep({
    fixture,
    base: firstStep.after,
    writes: [
      { name: "conformance_note", value: "updated" },
      { name: "conformance_optional", value: null },
    ],
    intentKey: "conformance-header-update",
    operationId: "op-header-update",
    commandIdentity: "conformance.write",
  });
  return secondStep.ok ? null : secondStep.finding;
}
