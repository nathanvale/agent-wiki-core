import { describe, expect, test } from "bun:test";
import { evidenceShowPlainLines } from "../src/relationship/evidence-show/plain/rules.ts";
import { seedEvidenceShowWiki } from "./support/evidence-show.ts";

describe("spec M ticket 4: plain output provenance and log refs parity", () => {
  test("prints all held provenance fields and log row refs in plain output", () => {
    const plain = evidenceShowPlainLines({
      result: {
        data: {
          kind: "whole-note",
          record: "person_ada",
          draftLevel: "normal",
          blocks: [
            {
              kind: "recorded",
              recorded: true,
              heading: "2026-04 April · Quiet planning walk",
              seal: "sha256:abc123",
              writtenDay: "2026-05-01",
              sealMatches: true,
              draft: false,
              provenance: {
                window: {
                  firstLocalDate: "2026-04-01",
                  lastLocalDate: "2026-04-30",
                  timeZone: "Europe/Lisbon",
                },
                skipped: {
                  firstLocalDate: "2026-03-15",
                  lastLocalDate: "2026-03-31",
                },
                counted: [
                  { count: 2, name: "texts" },
                  { count: 1, name: "reflection" },
                ],
                writtenEpisodes: 2,
                otherEpisodes: 1,
                reflections: 1,
                rememberedLater: 3,
                logRows: {
                  kind: "through",
                  inWindowCount: 2,
                  throughId: "L4",
                },
                archetypeVersions: [{ name: "close-friend", version: 2 }],
                coverageGaps: ["mail 2026-04-05 to 2026-04-08"],
                readThrough: 4,
                evidenceBasis:
                  "v2:sha256:0000000000000000000000000000000000000000000000000000000000000000",
                approved: {
                  date: "2026-05-01",
                  attribution: "Ada",
                },
                revised: "2026-05-02",
                replaces: "2026-04",
                links: 2,
                read: "2026-05-01",
                foldedChapters: ["2025-07", "2025-10"],
              },
              claims: [
                {
                  position: 1,
                  line: "- Observed: Log row with refs.",
                  entries: [
                    {
                      kind: "log",
                      raw: "log L4",
                      withheld: false,
                      row: {
                        id: "L4",
                        date: "2026-04-20",
                        kind: "fact-revised",
                        level: "normal",
                        what: "Updated walk schedule.",
                        evidence: ["chat:ada-april"],
                        refs: ["L1", "L2"],
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
      },
    }).join("\n");

    expect(plain).toContain(
      "Status: recorded (approved, seal ok, written 2026-05-01)",
    );
    expect(plain).toContain("Skipped: 2026-03-15 to 2026-03-31");
    expect(plain).toContain("Counted: 2 texts, 1 reflection");
    expect(plain).toContain("Remembered later: 3");
    expect(plain).toContain("Log rows: 2 through L4");
    expect(plain).toContain("Archetype versions: close-friend@2");
    expect(plain).toContain("Coverage gaps: mail 2026-04-05 to 2026-04-08");
    expect(plain).toContain("Links: 2");
    expect(plain).toContain("Read: 2026-05-01");
    expect(plain).toContain("Folded chapters: 2025-07, 2025-10");
    expect(plain).toContain("Refs: L1, L2");
  });

  test("omits approved label on non-chapter recorded blocks and prints empty counted, empty gaps, and empty log rows", async () => {
    const syntheticPlain = evidenceShowPlainLines({
      result: {
        data: {
          kind: "whole-note",
          record: "person_ada",
          draftLevel: "normal",
          blocks: [
            {
              kind: "recorded",
              recorded: true,
              heading: "The story so far",
              seal: "sha256:brief1",
              writtenDay: "2026-05-01",
              sealMatches: true,
              draft: false,
              provenance: {
                counted: [],
                coverageGaps: [],
                logRows: { kind: "empty" },
                read: "2026-05-01",
              },
              claims: [],
            },
          ],
        },
      },
    }).join("\n");

    expect(syntheticPlain).toContain(
      "Status: recorded (seal ok, written 2026-05-01)",
    );
    expect(syntheticPlain).not.toContain("approved");
    expect(syntheticPlain).toContain("Counted: none");
    expect(syntheticPlain).toContain("Coverage gaps: none");
    expect(syntheticPlain).toContain("Log rows: 0");
    expect(syntheticPlain).toContain("Read: 2026-05-01");

    const { wiki, cli } = await seedEvidenceShowWiki();
    const run = await cli.inProcess([
      "evidence",
      "show",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    const realPlain = evidenceShowPlainLines(run.envelope).join("\n");
    const briefSection = realPlain.split("### 2026-05 May")[0] ?? "";
    expect(briefSection).toContain("### The story so far");
    expect(briefSection).not.toContain("(approved,");
    expect(briefSection).toContain("Read: 2026-05-01");
    expect(realPlain).toContain("Counted: 1 reflection, 1 text");
    expect(realPlain).toContain("Coverage gaps: none");
    expect(realPlain).toContain("Links: 1");
  });
});
