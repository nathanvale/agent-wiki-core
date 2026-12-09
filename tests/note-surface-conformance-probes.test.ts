import { describe, expect, test } from "bun:test";
import { noteSurfaceConformance } from "agent-wiki-core/note-surface-kit";
import type {
  NoteSurfaceConformanceCheck,
  NoteSurfaceConformanceFixture,
  NoteSurfaceConformanceSubject,
} from "agent-wiki-core/note-surface-kit";
import type {
  ObservedAppearance,
  PrepareInput,
  PrepareOutcome,
  PreparedPublication,
  PublishOutcome,
  PublishRun,
  ReadOptions,
  ReadOutcome,
  RecordId,
  RecordListEntry,
  SectionHeading,
} from "agent-wiki-core/notes";
import {
  conformanceSubjectFor,
  forwardSurface,
} from "./support/note-surface.ts";

function unfoldAppearance(appearance: ObservedAppearance): ObservedAppearance {
  if (appearance.kind !== "callout") return appearance;
  return { ...appearance, folded: false };
}

function withoutNativeBytes(
  fixture: NoteSurfaceConformanceFixture,
): NoteSurfaceConformanceFixture {
  return {
    surface: fixture.surface,
    recordId: fixture.recordId,
    section: fixture.section,
    expectedRecords: fixture.expectedRecords,
    editExternally: fixture.editExternally,
    ...(fixture.faultPoints === undefined
      ? {}
      : { faultPoints: fixture.faultPoints }),
    ...(fixture.armFaultPoint === undefined
      ? {}
      : { armFaultPoint: fixture.armFaultPoint }),
  };
}

type LyingProbeCase = {
  readonly name: string;
  readonly expectedChecks: readonly NoteSurfaceConformanceCheck[];
  readonly subject: () => NoteSurfaceConformanceSubject;
};

const lyingProbes: readonly LyingProbeCase[] = [
  {
    name: "highestLevel high surface that refuses high",
    expectedChecks: ["profile-claims"],
    subject: () =>
      conformanceSubjectFor({ profile: { highestLevel: "high" } }, (surface) =>
        forwardSurface(surface, {
          prepare(input: PrepareInput): PrepareOutcome {
            if (input.privacy === "high") {
              return {
                kind: "refused",
                fault: {
                  kind: "privacy-refused",
                  repair: "Probe refuses high despite profile claim.",
                },
              };
            }
            return surface.prepare(input);
          },
        }),
      ),
  },
  {
    name: "folding default surface that never folds approved blocks",
    expectedChecks: ["profile-claims"],
    subject: () =>
      conformanceSubjectFor({ profile: { folding: "default" } }, (surface) =>
        forwardSurface(surface, {
          async read(
            recordId: RecordId,
            section: SectionHeading,
            options?: ReadOptions,
          ): Promise<ReadOutcome> {
            const outcome = await surface.read(recordId, section, options);
            if (outcome.kind !== "read") return outcome;
            return {
              kind: "read",
              note: {
                ...outcome.note,
                blocks: outcome.note.blocks.map((block) => ({
                  ...block,
                  appearance: unfoldAppearance(block.appearance),
                })),
              },
            };
          },
          async publish(
            prepared: PreparedPublication,
            run: PublishRun,
          ): Promise<PublishOutcome> {
            const outcome = await surface.publish(prepared, run);
            if (outcome.kind !== "written") return outcome;
            return {
              kind: "written",
              after: {
                ...outcome.after,
                blocks: outcome.after.blocks.map((block) => ({
                  ...block,
                  appearance: unfoldAppearance(block.appearance),
                })),
              },
            };
          },
        }),
      ),
  },
  {
    name: "recoverable-steps surface that lists no fault points",
    expectedChecks: ["publish-resume-after-fault", "profile-claims"],
    subject: () =>
      conformanceSubjectFor(
        { profile: { publication: "recoverable-steps" } },
        undefined,
        (fixture) => ({
          ...fixture,
          faultPoints: [],
        }),
      ),
  },
  {
    name: "surface exposing neither native bytes nor adapter keys on kept block",
    expectedChecks: ["keep-preserves-native"],
    subject: () =>
      conformanceSubjectFor(
        { adapterKeys: false },
        undefined,
        withoutNativeBytes,
      ),
  },
  {
    name: "surface returning null adapterKey on first read and non-null on second",
    expectedChecks: ["adapter-key-stable"],
    subject: () =>
      conformanceSubjectFor({ adapterKeys: false }, (surface) => {
        let reads = 0;
        return forwardSurface(surface, {
          async read(
            recordId: RecordId,
            section: SectionHeading,
            options?: ReadOptions,
          ): Promise<ReadOutcome> {
            reads += 1;
            const outcome = await surface.read(recordId, section, options);
            if (outcome.kind !== "read" || reads < 2) return outcome;
            return {
              kind: "read",
              note: {
                ...outcome.note,
                blocks: outcome.note.blocks.map((block, index) => ({
                  ...block,
                  adapterKey: `late-key-${String(index)}`,
                })),
              },
            };
          },
        });
      }),
  },
  {
    name: "surface listing an unexpected extra record",
    expectedChecks: ["list-records-unique"],
    subject: () =>
      conformanceSubjectFor({}, (surface) =>
        forwardSurface(surface, {
          async *list(options?: ReadOptions): AsyncIterable<RecordListEntry> {
            for await (const entry of surface.list(options)) {
              yield entry;
            }
            yield {
              kind: "record",
              recordId: "rec-extra",
              family: "people",
              location: { label: "people/rec-extra.md", href: null },
            };
          },
        }),
      ),
  },
  {
    name: "fixture with empty expectedRecords",
    expectedChecks: ["list-records-unique"],
    subject: () =>
      conformanceSubjectFor({}, undefined, (fixture) => ({
        ...fixture,
        expectedRecords: [],
      })),
  },
];

describe("spec X check 2: lying probe surfaces produce findings for every claimed check", () => {
  test("unmodified in-memory surface produces zero findings", async () => {
    const findings = await noteSurfaceConformance(conformanceSubjectFor());
    expect(findings).toEqual([]);
  });

  test("highestLevel strictest surface passes noteSurfaceConformance with zero findings", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectFor({ profile: { highestLevel: "strictest" } }),
    );
    expect(findings).toEqual([]);
  });

  test("highestLevel normal surface passes conformance and still requires refusing high", async () => {
    const cleanFindings = await noteSurfaceConformance(
      conformanceSubjectFor({ profile: { highestLevel: "normal" } }),
    );
    expect(cleanFindings).toEqual([]);
    const leakyFindings = await noteSurfaceConformance(
      conformanceSubjectFor(
        { profile: { highestLevel: "normal" } },
        (surface) =>
          forwardSurface(surface, {
            prepare(input: PrepareInput): PrepareOutcome {
              if (input.privacy === "high") {
                return surface.prepare({ ...input, privacy: "normal" });
              }
              return surface.prepare(input);
            },
          }),
      ),
    );
    expect(leakyFindings.map((finding) => finding.check)).toEqual([
      "prepare-privacy-refused",
    ]);
  });

  test.each(lyingProbes)(
    "$name triggers expected conformance finding",
    async ({ expectedChecks, subject }) => {
      const findings = await noteSurfaceConformance(subject());
      expect(findings.map((finding) => finding.check)).toEqual([
        ...expectedChecks,
      ]);
    },
  );
});
