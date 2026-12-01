import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type {
  MemoryNoteSurface,
  MemoryNoteSurfaceSeed,
  NoteSurfaceConformanceFixture,
  NoteSurfaceConformanceSubject,
} from "agent-wiki-core/note-surface-kit";
import type { NoteSurface } from "agent-wiki-core/notes";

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
): NoteSurfaceConformanceSubject {
  return {
    create() {
      const surface = memoryNoteSurface(baseMemorySurfaceSeed(seedOverrides));
      return fixtureFrom(
        surface,
        wrapSurface === undefined ? surface : wrapSurface(surface),
      );
    },
  };
}
