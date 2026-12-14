import { describe, expect, test } from "bun:test";
import { noteSurfaceConformance } from "agent-wiki-core/note-surface-kit";
import type { NoteSurfaceConformanceCheck } from "agent-wiki-core/note-surface-kit";
import { preparedPublication } from "agent-wiki-core/notes";
import type {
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

describe("spec X check 2: broken copies produce one finding per kit check", () => {
  test("broken copy produces one finding for publish-read-back", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectFor({}, (surface) => {
        let sawFault = false;
        const origArm = surface.failNextPublishAt.bind(surface);
        surface.failNextPublishAt = (point: string) => {
          sawFault = true;
          origArm(point);
        };
        return forwardSurface(surface, {
          async publish(
            prepared: PreparedPublication,
            run: PublishRun,
          ): Promise<PublishOutcome> {
            const outcome = await surface.publish(prepared, run);
            if (
              !sawFault &&
              outcome.kind === "written" &&
              outcome.after.blocks.length >= 2 &&
              outcome.after.blocks[0]?.key !== "2027-01 January"
            ) {
              surface.editBlock(
                prepared.recordId,
                prepared.section,
                outcome.after.blocks[0]?.key ?? "",
                {
                  plain: `${outcome.after.blocks[0]?.plain ?? ""}\ncorrupted`,
                },
              );
              const reread = await surface.read(
                prepared.recordId,
                prepared.section,
              );
              if (reread.kind === "read") {
                return { kind: "written", after: reread.note };
              }
            }
            return outcome;
          },
        });
      }),
    );
    expect(findings.map((finding) => finding.check)).toEqual([
      "publish-read-back" satisfies NoteSurfaceConformanceCheck,
    ]);
  });

  test("broken copy produces one finding for keep-preserves-native", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectFor({}, (surface) =>
        forwardSurface(surface, {
          async publish(
            prepared: PreparedPublication,
            run: PublishRun,
          ): Promise<PublishOutcome> {
            const outcome = await surface.publish(prepared, run);
            if (
              outcome.kind === "written" &&
              outcome.after.blocks.some(
                (block) => block.key === "2027-01 January",
              )
            ) {
              surface.editBlock(
                prepared.recordId,
                prepared.section,
                "2027-01 January",
                {
                  nativeBytes: "tampered-native-bytes",
                },
              );
            }
            return outcome;
          },
        }),
      ),
    );
    expect(findings.map((finding) => finding.check)).toEqual([
      "keep-preserves-native" satisfies NoteSurfaceConformanceCheck,
    ]);
  });

  test("broken copy produces one finding for prepare-privacy-refused", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectFor({}, (surface) =>
        forwardSurface(surface, {
          prepare(input: PrepareInput): PrepareOutcome {
            if (input.privacy === "strictest") {
              return {
                kind: "ok",
                prepared: preparedPublication({
                  recordId: input.base.recordId,
                  section: input.base.section,
                  intentKey: input.intentKey,
                  changed: true,
                  targetSealedTexts: [],
                }),
              };
            }
            return surface.prepare(input);
          },
        }),
      ),
    );
    expect(findings.map((finding) => finding.check)).toEqual([
      "prepare-privacy-refused" satisfies NoteSurfaceConformanceCheck,
    ]);
  });

  test("broken copy produces one finding for prepare-invalid-edit", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectFor({}, (surface) =>
        forwardSurface(surface, {
          prepare(input: PrepareInput): PrepareOutcome {
            const outcome = surface.prepare(input);
            if (
              outcome.kind === "refused" &&
              outcome.fault.kind === "invalid-edit"
            ) {
              return {
                kind: "ok",
                prepared: preparedPublication({
                  recordId: input.base.recordId,
                  section: input.base.section,
                  intentKey: input.intentKey,
                  changed: true,
                  targetSealedTexts: [],
                }),
              };
            }
            return outcome;
          },
        }),
      ),
    );
    expect(findings.map((finding) => finding.check)).toEqual([
      "prepare-invalid-edit" satisfies NoteSurfaceConformanceCheck,
    ]);
  });

  test("broken copy produces one finding for preflight-conflict", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectFor({}, (surface) =>
        forwardSurface(surface, {
          preflight: () => Promise.resolve({ kind: "ok" }),
        }),
      ),
    );
    expect(findings.map((finding) => finding.check)).toEqual([
      "preflight-conflict" satisfies NoteSurfaceConformanceCheck,
    ]);
  });

  test("broken copy produces one finding for publish-resume-after-fault", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectFor({}, (surface) => {
        let sawFault = false;
        return forwardSurface(surface, {
          async publish(
            prepared: PreparedPublication,
            run: PublishRun,
          ): Promise<PublishOutcome> {
            if (sawFault) {
              return { kind: "unconfirmed", repair: "Stuck on resume." };
            }
            const outcome = await surface.publish(prepared, run);
            if (outcome.kind === "unconfirmed") {
              sawFault = true;
            }
            return outcome;
          },
        });
      }),
    );
    expect(findings.map((finding) => finding.check)).toEqual([
      "publish-resume-after-fault" satisfies NoteSurfaceConformanceCheck,
    ]);
  });

  test("broken copy produces one finding for list-records-unique", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectFor({}, (surface) =>
        forwardSurface(surface, {
          async *list(options?: ReadOptions): AsyncIterable<RecordListEntry> {
            for await (const entry of surface.list(options)) {
              yield entry;
              if (entry.kind === "record") {
                yield entry;
              }
            }
          },
        }),
      ),
    );
    expect(findings.map((finding) => finding.check)).toEqual([
      "list-records-unique" satisfies NoteSurfaceConformanceCheck,
    ]);
  });

  test("broken copy produces one finding for adapter-key-stable", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectFor({}, (surface) => {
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
                  adapterKey:
                    block.adapterKey === null
                      ? null
                      : `${block.adapterKey}-read-${String(reads)}-${String(index)}`,
                })),
              },
            };
          },
        });
      }),
    );
    expect(findings.map((finding) => finding.check)).toEqual([
      "adapter-key-stable" satisfies NoteSurfaceConformanceCheck,
    ]);
  });

  test("broken copy produces one finding for profile-claims", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectFor({}, (surface) => {
        let faultArmed = false;
        let injectedMixture = false;
        const origArm = surface.failNextPublishAt.bind(surface);
        surface.failNextPublishAt = (point: string) => {
          faultArmed = point === "after-write";
          origArm(point);
        };
        return forwardSurface(surface, {
          async publish(
            prepared: PreparedPublication,
            run: PublishRun,
          ): Promise<PublishOutcome> {
            if (injectedMixture) {
              surface.deleteBlock(
                prepared.recordId,
                prepared.section,
                "Partial mixture block",
              );
              injectedMixture = false;
            }
            const shouldMix = faultArmed;
            faultArmed = false;
            const outcome = await surface.publish(prepared, run);
            if (shouldMix && outcome.kind === "unconfirmed") {
              surface.addBlock(prepared.recordId, prepared.section, {
                plain: "### Partial mixture block\nHalf-written state.",
              });
              injectedMixture = true;
            }
            return outcome;
          },
        });
      }),
    );
    expect(findings.map((finding) => finding.check)).toEqual([
      "profile-claims" satisfies NoteSurfaceConformanceCheck,
    ]);
  });

  test("broken copy produces one finding for header-fields-read-back", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectFor({}, (surface) =>
        forwardSurface(surface, {
          async publish(
            prepared: PreparedPublication,
            run: PublishRun,
          ): Promise<PublishOutcome> {
            const outcome = await surface.publish(prepared, run);
            if (
              outcome.kind === "written" &&
              prepared.intentKey.startsWith("conformance-header-")
            ) {
              surface.editHeaderField(
                prepared.recordId,
                "conformance_note",
                "corrupted-header-value",
              );
              const reread = await surface.read(
                prepared.recordId,
                prepared.section,
              );
              if (reread.kind === "read") {
                return { kind: "written", after: reread.note };
              }
            }
            return outcome;
          },
        }),
      ),
    );
    expect(findings.map((finding) => finding.check)).toEqual([
      "header-fields-read-back" satisfies NoteSurfaceConformanceCheck,
    ]);
  });

  test("broken copy that coerces number scalar 5 to string produces one finding for header-fields-read-back", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectFor(
        {},
        (surface) =>
          forwardSurface(surface, {
            async publish(
              prepared: PreparedPublication,
              run: PublishRun,
            ): Promise<PublishOutcome> {
              const outcome = await surface.publish(prepared, run);
              if (
                outcome.kind === "written" &&
                prepared.intentKey === "conformance-header-scalars"
              ) {
                surface.editHeaderField(
                  prepared.recordId,
                  "conformance_limit",
                  "5",
                );
                const reread = await surface.read(
                  prepared.recordId,
                  prepared.section,
                );
                if (reread.kind === "read") {
                  return { kind: "written", after: reread.note };
                }
              }
              return outcome;
            },
          }),
        (fixture) => ({ ...fixture, checkBooleanAndNumberScalars: true }),
      ),
    );
    expect(findings.map((finding) => finding.check)).toEqual([
      "header-fields-read-back" satisfies NoteSurfaceConformanceCheck,
    ]);
  });

  test("broken copy that coerces boolean scalar true to string produces one finding for header-fields-read-back", async () => {
    const findings = await noteSurfaceConformance(
      conformanceSubjectFor(
        {},
        (surface) =>
          forwardSurface(surface, {
            async publish(
              prepared: PreparedPublication,
              run: PublishRun,
            ): Promise<PublishOutcome> {
              const outcome = await surface.publish(prepared, run);
              if (
                outcome.kind === "written" &&
                prepared.intentKey === "conformance-header-scalars"
              ) {
                surface.editHeaderField(
                  prepared.recordId,
                  "conformance_flag",
                  "true",
                );
                const reread = await surface.read(
                  prepared.recordId,
                  prepared.section,
                );
                if (reread.kind === "read") {
                  return { kind: "written", after: reread.note };
                }
              }
              return outcome;
            },
          }),
        (fixture) => ({ ...fixture, checkBooleanAndNumberScalars: true }),
      ),
    );
    expect(findings.map((finding) => finding.check)).toEqual([
      "header-fields-read-back" satisfies NoteSurfaceConformanceCheck,
    ]);
  });
});
