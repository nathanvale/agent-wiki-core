import { describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import type { FamilyCheckFinding } from "./support/seal-check.ts";

const aboutSentinel = "CONFIDENTIAL_ABOUT_SENTINEL_742";
const meansSentinel = "CONFIDENTIAL_MEANS_SENTINEL_853";

const testFamilyTable = {
  baseTag: "example-wiki",
  discoveryTags: ["people"],
  tagLimit: 2,
  summaryMaxLength: 200,
  unfiledFolder: "wiki/inbox/",
  familyFreeFolders: ["wiki/inbox/"],
  noteNames: "any",
  families: [
    {
      family: "person",
      folder: "wiki/people/",
      familyFields: [
        { name: "relationship_types", valueType: "list", required: false },
        { name: "next_time", valueType: "text", required: false },
        { name: "custom_family_slot", valueType: "text", required: false },
      ],
      headings: [
        { name: "Context", hint: "Say who this person is.", optional: false },
      ],
    },
  ],
};

function baseArchetype(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    about: aboutSentinel,
    privacyLevel: "normal",
    sections: [],
    kinds: [],
    questions: ["What changed?"],
    ...overrides,
  };
}

function baseTable(overrides: Record<string, unknown> = {}) {
  return {
    formatVersion: 1,
    archetypes: {
      alpha: baseArchetype(),
    },
    ...overrides,
  };
}

async function runArchetypeCheck(
  rawArchetypesJson: string,
): Promise<readonly FamilyCheckFinding[]> {
  const wiki = familyWikiFixture({
    table: testFamilyTable,
    notes: {},
  });
  try {
    writeFileSync(join(wiki, "archetypes.json"), rawArchetypesJson, "utf8");
    const cli = fixtureWiki({ environment: {} });
    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") throw new Error("Expected envelope");
    expect(run.exitCode, run.envelope.message).toBe(0);
    return readFamilyCheckFindings(run.envelope.result.data).filter(
      (finding) => finding.check === "archetype",
    );
  } finally {
    rmSync(wiki, { recursive: true, force: true });
  }
}

function expectSingleTableFinding(
  findings: readonly FamilyCheckFinding[],
  expectedKind: string,
): void {
  expect(findings.length).toBeGreaterThanOrEqual(1);
  expect(
    findings.some(
      (finding) =>
        finding.check === "archetype" &&
        finding.path === "archetypes.json" &&
        finding.kind === expectedKind,
    ),
  ).toBe(true);
  for (const finding of findings) {
    expect(finding.detail).not.toContain(aboutSentinel);
    expect(finding.detail).not.toContain(meansSentinel);
  }
}

describe("spec L ticket 1: table-level family check guards (each broken alone)", () => {
  test("reports unknown-key, bad name shape, version 0, invalid privacyLevel, and duplicate-archetype", async () => {
    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            archetypes: {
              alpha: baseArchetype({ forbiddenStepKey: "skip-audit" }),
            },
          }),
        ),
      ),
      "unknown-key",
    );

    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            archetypes: { Bad_Name: baseArchetype() },
          }),
        ),
      ),
      "shape",
    );

    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            archetypes: { alpha: baseArchetype({ version: 0 }) },
          }),
        ),
      ),
      "shape",
    );

    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            archetypes: { alpha: baseArchetype({ privacyLevel: "secret" }) },
          }),
        ),
      ),
      "shape",
    );

    const duplicateRaw = `{"formatVersion":1,"archetypes":{"alpha":${JSON.stringify(baseArchetype())},"alpha":${JSON.stringify(baseArchetype())}}}`;
    expectSingleTableFinding(
      await runArchetypeCheck(duplicateRaw),
      "duplicate-archetype",
    );
  });

  test("reports kind-conflict for conflicting means and core-kind shadow, and passes matching means", async () => {
    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            archetypes: {
              alpha: baseArchetype({
                kinds: [{ name: "shared-kind", means: meansSentinel }],
              }),
              beta: baseArchetype({
                kinds: [{ name: "shared-kind", means: "Different meaning." }],
              }),
            },
          }),
        ),
      ),
      "kind-conflict",
    );

    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            archetypes: {
              alpha: baseArchetype({
                kinds: [{ name: "plan", means: meansSentinel }],
              }),
            },
          }),
        ),
      ),
      "kind-conflict",
    );

    const matchingFindings = await runArchetypeCheck(
      JSON.stringify(
        baseTable({
          archetypes: {
            alpha: baseArchetype({
              kinds: [{ name: "shared-kind", means: meansSentinel }],
            }),
            beta: baseArchetype({
              kinds: [{ name: "shared-kind", means: meansSentinel }],
            }),
          },
        }),
      ),
    );
    expect(matchingFindings).toEqual([]);
  });

  test("reports section-conflict and section-title-conflict including built-in Coming up", async () => {
    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            archetypes: {
              alpha: baseArchetype({
                sections: [
                  { id: "shared-box", title: "Box A", columns: ["Col"] },
                ],
              }),
              beta: baseArchetype({
                sections: [
                  { id: "shared-box", title: "Box B", columns: ["Col"] },
                ],
              }),
            },
          }),
        ),
      ),
      "section-conflict",
    );

    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            archetypes: {
              alpha: baseArchetype({
                sections: [
                  { id: "shared-box", title: "Box A", columns: ["One"] },
                ],
              }),
              beta: baseArchetype({
                sections: [
                  { id: "shared-box", title: "Box A", columns: ["Two"] },
                ],
              }),
            },
          }),
        ),
      ),
      "section-conflict",
    );

    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            archetypes: {
              alpha: baseArchetype({
                sections: [{ id: "box-one", title: "Rituals", columns: ["A"] }],
              }),
              beta: baseArchetype({
                sections: [{ id: "box-two", title: "Rituals", columns: ["A"] }],
              }),
            },
          }),
        ),
      ),
      "section-title-conflict",
    );

    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            archetypes: {
              alpha: baseArchetype({
                sections: [
                  { id: "upcoming", title: "Coming up", columns: ["A"] },
                ],
              }),
            },
          }),
        ),
      ),
      "section-title-conflict",
    );
  });

  test("reports field-conflict for conflicting means, valueType, writer, and values lists", async () => {
    const baseField = {
      name: "shared_slot",
      means: meansSentinel,
      valueType: "text",
      required: false,
      writer: "owner",
      values: ["low", "high"],
    };
    const mutations: readonly Record<string, unknown>[] = [
      { ...baseField, means: "Another meaning." },
      { ...baseField, valueType: "list" },
      { ...baseField, writer: "nightly" },
      { ...baseField, values: ["low", "medium"] },
    ];
    for (const mutated of mutations) {
      expectSingleTableFinding(
        await runArchetypeCheck(
          JSON.stringify(
            baseTable({
              archetypes: {
                alpha: baseArchetype({ fields: [baseField] }),
                beta: baseArchetype({ fields: [mutated] }),
              },
            }),
          ),
        ),
        "field-conflict",
      );
    }
  });

  test("reports field-conflict for reserved base, contact, editor, and family field names", async () => {
    const reservedNames = [
      "summary",
      "next_time",
      "relationship_types",
      "contact_sources",
      "tags",
      "type",
      "custom_family_slot",
    ];
    for (const name of reservedNames) {
      expectSingleTableFinding(
        await runArchetypeCheck(
          JSON.stringify(
            baseTable({
              archetypes: {
                alpha: baseArchetype({
                  fields: [
                    {
                      name,
                      means: meansSentinel,
                      valueType: "text",
                      required: false,
                      writer: "owner",
                    },
                  ],
                }),
              },
            }),
          ),
        ),
        "field-conflict",
      );
    }
  });

  test("reports field-contact-fact for birthday and cue-reserved for Next and Open loop", async () => {
    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            archetypes: {
              alpha: baseArchetype({
                fields: [
                  {
                    name: "birthday",
                    means: meansSentinel,
                    valueType: "date",
                    required: false,
                    writer: "owner",
                  },
                ],
              }),
            },
          }),
        ),
      ),
      "field-contact-fact",
    );

    for (const label of ["Next", "Open loop"]) {
      expectSingleTableFinding(
        await runArchetypeCheck(
          JSON.stringify(
            baseTable({
              archetypes: {
                alpha: baseArchetype({
                  cues: [{ label, kinds: ["favour"] }],
                }),
              },
            }),
          ),
        ),
        "cue-reserved",
      );
    }
  });

  test("reports lens-wording and default-unknown for each broken condition alone", async () => {
    const withLens = baseArchetype({
      lens: { book: "Fictional Book", author: "Fictional Author" },
    });
    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(baseTable({ archetypes: { alpha: withLens } })),
      ),
      "lens-wording",
    );
    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            lensWording: "Use the lens of <BOOK>.",
            archetypes: { alpha: withLens },
          }),
        ),
      ),
      "lens-wording",
    );
    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            lensWording: "Use <BOOK> and <BOOK> by <AUTHOR>.",
            archetypes: { alpha: withLens },
          }),
        ),
      ),
      "lens-wording",
    );

    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            relationshipDefaults: { friend: ["missing-arch"] },
          }),
        ),
      ),
      "default-unknown",
    );
    expectSingleTableFinding(
      await runArchetypeCheck(
        JSON.stringify(
          baseTable({
            relationshipDefaults: { friend: ["old-arch"] },
            archetypes: {
              alpha: baseArchetype(),
              "old-arch": baseArchetype({ retired: true }),
            },
          }),
        ),
      ),
      "default-unknown",
    );
  });
});
