import { describe, expect, test } from "bun:test";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import { publicationProfiles } from "./support/pending-classification-harness.ts";
import {
  generateBoundedSequenceCases,
  runGeneratedSequenceCase,
} from "./support/pending-classification-sequences.ts";
import { canonicalSequenceShapes } from "./support/pending-classification-shapes.ts";
import { currentUtcDay } from "./support/seal-check.ts";

describe("spec X bounded exhaustive pending classification sequences (pruned only by canonical block order and representative untouched sibling symmetry)", () => {
  const allCases = generateBoundedSequenceCases();
  const sharedWiki = ingestionWiki();

  for (const publication of publicationProfiles) {
    for (const shape of canonicalSequenceShapes) {
      const shapeCases = allCases.filter(
        (item) =>
          item.publication === publication && item.shape.id === shape.id,
      );
      test(`[${publication}] ${shape.id} (${String(shapeCases.length)} generated cases)`, async () => {
        const today = currentUtcDay();
        const failures: string[] = [];
        let executed = 0;
        let skipped = 0;
        for (const sequenceCase of shapeCases) {
          try {
            const ran = await runGeneratedSequenceCase(
              sequenceCase,
              today,
              sharedWiki,
            );
            if (ran) {
              executed += 1;
            } else {
              skipped += 1;
            }
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error);
            failures.push(`${sequenceCase.id}: ${message}`);
          }
        }
        expect(executed + skipped).toBe(shapeCases.length);
        expect(executed).toBeGreaterThanOrEqual(
          Math.floor(shapeCases.length / 2),
        );
        if (failures.length > 0) {
          throw new Error(
            `${String(failures.length)} of ${String(executed)} executed cases failed:\n${failures.slice(0, 10).join("\n")}`,
          );
        }
      });
    }
  }
});
