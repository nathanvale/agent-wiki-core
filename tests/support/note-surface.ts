import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type {
  MemoryNoteSurface,
  MemoryNoteSurfaceSeed,
  NoteSurfaceConformanceFixture,
  NoteSurfaceConformanceSubject,
} from "agent-wiki-core/note-surface-kit";
import type {
  NoteSurface,
  PrepareInput,
  PreparedPublication,
  PublishRun,
  ReadOptions,
  RecordId,
  SectionHeading,
} from "agent-wiki-core/notes";

export function forwardSurface(
  surface: MemoryNoteSurface,
  overrides: Partial<NoteSurface>,
): NoteSurface {
  return {
    get profile() {
      return surface.profile;
    },
    list: overrides.list ?? ((options?: ReadOptions) => surface.list(options)),
    read:
      overrides.read ??
      ((recordId: RecordId, section: SectionHeading, options?: ReadOptions) =>
        surface.read(recordId, section, options)),
    prepare:
      overrides.prepare ?? ((input: PrepareInput) => surface.prepare(input)),
    preflight:
      overrides.preflight ??
      ((prepared: PreparedPublication, signal?: AbortSignal) =>
        surface.preflight(prepared, signal)),
    publish:
      overrides.publish ??
      ((prepared: PreparedPublication, run: PublishRun) =>
        surface.publish(prepared, run)),
    landed:
      overrides.landed ?? ((savedName: string) => surface.landed(savedName)),
    removeSavedFile:
      overrides.removeSavedFile ??
      ((savedName: string) => surface.removeSavedFile(savedName)),
    savedNameFor:
      overrides.savedNameFor ??
      ((prepared: PreparedPublication, operationId: string) =>
        surface.savedNameFor?.(prepared, operationId) ?? null),
  };
}

export function baseMemorySurfaceSeed(
  overrides: Partial<MemoryNoteSurfaceSeed> = {},
): MemoryNoteSurfaceSeed {
  return {
    adapterKeys: true,
    records: [
      {
        recordId: "rec-jordan",
        family: "people",
        title: "Jordan Avery",
        headerFields: {
          family: "people",
          status: "active",
        },
        sections: {
          Relationship: [
            {
              plain:
                "### 2027-01 January · Winter coffee\n\nMet near the park.\n",
              appearance: {
                kind: "callout",
                callout: "approved",
                titleNote: null,
                folded: true,
                hasClosingLine: false,
              },
              nativeBytes: "native-january-block-bytes",
            },
            {
              plain: "### 2027-02 February\nShort call about the move.",
              appearance: {
                kind: "callout",
                callout: "command",
                titleNote: "2027-02-14",
                folded: false,
                hasClosingLine: false,
              },
              nativeBytes: "native-february-block-bytes",
            },
          ],
          "My notes": "### Scratchpad\nPersonal note.",
        },
      },
      {
        recordId: "rec-sam",
        family: "people",
        title: "Sam Rivera",
        sections: {
          Relationship: "### 2027-01 January\nCaught up briefly.",
        },
      },
    ],
    ...overrides,
  };
}

function fixtureFrom(
  surface: MemoryNoteSurface,
  wrappedSurface: NoteSurface = surface,
): NoteSurfaceConformanceFixture {
  return {
    surface: wrappedSurface,
    recordId: "rec-jordan",
    section: "Relationship",
    expectedRecords: [
      { recordId: "rec-jordan", family: "people" },
      { recordId: "rec-sam", family: "people" },
    ],
    editExternally(recordId, section) {
      surface.addBlock(recordId, section, {
        plain: "### Hand note\nEdited by hand after read.",
      });
    },
    nativeBytesOf(recordId, section, key) {
      return surface.nativeBytesOf(recordId, section, key);
    },
    faultPoints: surface.faultPoints(),
    armFaultPoint(faultPoint) {
      surface.failNextPublishAt(faultPoint);
    },
  };
}

export function conformanceSubjectFor(
  seedOverrides: Partial<MemoryNoteSurfaceSeed> = {},
  wrapSurface?: (surface: MemoryNoteSurface) => NoteSurface,
  wrapFixture?: (
    fixture: NoteSurfaceConformanceFixture,
    surface: MemoryNoteSurface,
  ) => NoteSurfaceConformanceFixture,
): NoteSurfaceConformanceSubject {
  return {
    create() {
      const surface = memoryNoteSurface(baseMemorySurfaceSeed(seedOverrides));
      const baseFixture = fixtureFrom(
        surface,
        wrapSurface === undefined ? surface : wrapSurface(surface),
      );
      return wrapFixture === undefined
        ? baseFixture
        : wrapFixture(baseFixture, surface);
    },
  };
}
