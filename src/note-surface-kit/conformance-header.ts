import {
  applyOrderedHeaderWrites,
  headerFieldsEqual,
} from "../note-contract/header-values/rules.ts";
import type {
  HeaderFieldWrite,
  NoteRead,
  NoteSurface,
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

function applyExpectedWrites(
  baseHeaderFields: Readonly<Record<string, unknown>>,
  writes: readonly HeaderFieldWrite[],
  expectedOrder?: readonly string[],
): Record<string, unknown> {
  const updated = applyOrderedHeaderWrites(baseHeaderFields, writes, null);
  if (expectedOrder === undefined) return updated;
  const result: Record<string, unknown> = {};
  for (const key of expectedOrder) {
    if (!Object.hasOwn(updated, key)) continue;
    Object.defineProperty(result, key, {
      value: updated[key],
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return result;
}

async function publishHeaderStep(
  surface: NoteSurface,
  fixture: NoteSurfaceConformanceFixture,
  base: NoteRead,
  writes: readonly HeaderFieldWrite[],
  intentKey: string,
  operationId: string,
  commandIdentity: string,
  expectedOrder?: readonly string[],
): Promise<
  | { readonly ok: true; readonly after: NoteRead }
  | { readonly ok: false; readonly finding: NoteSurfaceConformanceFinding }
> {
  const prepared = surface.prepare({
    base,
    edit: keepAllBlocks(base),
    headerFields: writes,
    privacy: "normal",
    intentKey,
    commandIdentity,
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
    operationId,
    commandIdentity,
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
  const expected = applyExpectedWrites(
    base.context.headerFields,
    writes,
    expectedOrder,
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
  const reread = await readOrNull(surface, fixture.recordId, fixture.section);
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
    const step = await publishHeaderStep(
      fixture.surface,
      fixture,
      base,
      fixture.headerFieldCheck.writes,
      "conformance-header-custom",
      "op-header-custom",
      fixture.headerFieldCheck.commandIdentity ?? "conformance.write",
      fixture.headerFieldCheck.expectedOrder,
    );
    return step.ok ? null : step.finding;
  }

  const firstStep = await publishHeaderStep(
    fixture.surface,
    fixture,
    base,
    [
      { name: "conformance_note", value: "first" },
      { name: "conformance_optional", value: "remove-me" },
    ],
    "conformance-header-add",
    "op-header-add",
    "conformance.write",
  );
  if (!firstStep.ok) return firstStep.finding;

  const secondStep = await publishHeaderStep(
    fixture.surface,
    fixture,
    firstStep.after,
    [
      { name: "conformance_note", value: "updated" },
      { name: "conformance_optional", value: null },
    ],
    "conformance-header-update",
    "op-header-update",
    "conformance.write",
  );
  return secondStep.ok ? null : secondStep.finding;
}
