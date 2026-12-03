import type {
  NoteRead,
  PreparedPublication,
  PublishOutcome,
} from "../note-surface/rules.ts";
import { readOrNull } from "./conformance-core.ts";
import type {
  NoteSurfaceConformanceCheck,
  NoteSurfaceConformanceFinding,
  NoteSurfaceConformanceFixture,
  NoteSurfaceConformanceSubject,
} from "./conformance-core.ts";

const probeKey = "2027-06 June";

type PreparedProbe =
  | {
      readonly ok: true;
      readonly fixture: NoteSurfaceConformanceFixture;
      readonly prepared: PreparedPublication;
    }
  | { readonly ok: false; readonly finding: NoteSurfaceConformanceFinding };

async function preparedProbe(
  subject: NoteSurfaceConformanceSubject,
  check: NoteSurfaceConformanceCheck,
): Promise<PreparedProbe> {
  const fixture = await subject.create();
  const base = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  if (base === null) {
    return { ok: false, finding: { check, detail: "Initial read refused." } };
  }
  const prepared = fixture.surface.prepare({
    base,
    edit: [
      ...base.blocks.map((block) => ({ kind: "keep" as const, block })),
      {
        kind: "put",
        block: {
          key: probeKey,
          plain: `### ${probeKey}\nProbe write.`,
          appearance: { kind: "command", writtenOn: "2027-06-01" },
        },
      },
    ],
    headerFields: [],
    privacy: "normal",
    intentKey: `conformance-${check}`,
    commandIdentity: "conformance.write",
  });
  if (prepared.kind !== "ok") {
    return {
      ok: false,
      finding: {
        check,
        detail: `prepare refused valid edit: ${prepared.fault.kind}.`,
      },
    };
  }
  const preflight = await fixture.surface.preflight(prepared.prepared);
  if (preflight.kind !== "ok") {
    return {
      ok: false,
      finding: { check, detail: `preflight refused: ${preflight.fault.kind}.` },
    };
  }
  return { ok: true, fixture, prepared: prepared.prepared };
}

function holdsProbe(note: NoteRead | null): boolean {
  return note?.blocks.some((block) => block.key === probeKey) === true;
}

async function checkPublishConflict(
  subject: NoteSurfaceConformanceSubject,
): Promise<NoteSurfaceConformanceFinding | null> {
  const check = "publish-second-compare";
  const probe = await preparedProbe(subject, check);
  if (!probe.ok) return probe.finding;
  const { fixture } = probe;
  if (fixture.surface.profile.publication !== "atomic-file") return null;
  await fixture.editExternally(fixture.recordId, fixture.section);
  const savedNames: string[] = [];
  const published = await fixture.surface.publish(probe.prepared, {
    operationId: "op-second-compare",
    commandIdentity: "conformance.write",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: (savedName) => {
      savedNames.push(savedName);
      return Promise.resolve();
    },
  });
  if (published.kind !== "unconfirmed") {
    return {
      check,
      detail: `A note changed after preflight was published as ${published.kind}; publish must compare the note again before its write lands and end unconfirmed.`,
    };
  }
  const after = await readOrNull(
    fixture.surface,
    fixture.recordId,
    fixture.section,
  );
  const landed = await Promise.all(
    savedNames.map((name) => fixture.surface.landed(name)),
  );
  if (holdsProbe(after) || landed.includes(true)) {
    return {
      check,
      detail:
        "publish ended unconfirmed after the second compare but its write reached the note or its saved name reads as landed.",
    };
  }
  return null;
}

type NamedWrite = {
  readonly published: PublishOutcome;
  readonly savedNames: readonly string[];
  readonly landedWhenNamed: readonly boolean[];
};

async function publishWatchingNames(
  fixture: NoteSurfaceConformanceFixture,
  prepared: PreparedPublication,
): Promise<NamedWrite> {
  const savedNames: string[] = [];
  const landedWhenNamed: boolean[] = [];
  const published = await fixture.surface.publish(prepared, {
    operationId: "op-saved-name",
    commandIdentity: "conformance.write",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: async (savedName) => {
      savedNames.push(savedName);
      landedWhenNamed.push(
        holdsProbe(
          await readOrNull(fixture.surface, fixture.recordId, fixture.section),
        ),
      );
    },
  });
  return { published, savedNames, landedWhenNamed };
}

async function checkSavedNameFirst(
  subject: NoteSurfaceConformanceSubject,
): Promise<NoteSurfaceConformanceFinding | null> {
  const check = "saved-name-before-landing";
  const probe = await preparedProbe(subject, check);
  if (!probe.ok) return probe.finding;
  if (probe.fixture.surface.profile.publication !== "atomic-file") return null;
  const write = await publishWatchingNames(probe.fixture, probe.prepared);
  if (write.published.kind !== "written") {
    return { check, detail: `publish returned ${write.published.kind}.` };
  }
  const savedName = write.savedNames[0];
  if (write.savedNames.length !== 1 || savedName === undefined) {
    return {
      check,
      detail: `An atomic-file write saved ${String(write.savedNames.length)} names; it must save exactly one through checkpoint.`,
    };
  }
  if (write.landedWhenNamed[0] === true) {
    return {
      check,
      detail:
        "The write had already reached the note when its name was saved; save the name before the write can land.",
    };
  }
  if (!(await probe.fixture.surface.landed(savedName))) {
    return {
      check,
      detail: `A written publish's saved name "${savedName}" does not read as landed.`,
    };
  }
  return null;
}

export const publishChecks: readonly ((
  subject: NoteSurfaceConformanceSubject,
) => Promise<NoteSurfaceConformanceFinding | null>)[] = [
  checkPublishConflict,
  checkSavedNameFirst,
];
