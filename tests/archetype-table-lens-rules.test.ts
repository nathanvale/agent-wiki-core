import { describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import type { FamilyCheckFinding } from "./support/seal-check.ts";

const defaultWording = "Use the lens of <BOOK> by <AUTHOR>.";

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
    about: "Test archetype.",
    privacyLevel: "normal",
    sections: [],
    kinds: [],
    questions: ["What changed?"],
    ...overrides,
  };
}

function tableJson(archetypes: Record<string, unknown>): string {
  return JSON.stringify({
    formatVersion: 1,
    lensWording: defaultWording,
    archetypes,
  });
}

async function runArchetypeFamilyCheck(
  rawJson: string,
): Promise<readonly FamilyCheckFinding[]> {
  const wiki = familyWikiFixture({ table: testFamilyTable, notes: {} });
  try {
    writeFileSync(join(wiki, "archetypes.json"), rawJson, "utf8");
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

describe("spec L2 ticket 4: archetype table lens delimiter and conflict rules", () => {
  test.each([":", "|", ";", "/"])(
    "refuses lens.book containing %j with lens-book in parseArchetypeTable and family check",
    async (delimiter) => {
      const raw = tableJson({
        alpha: baseArchetype({
          lens: {
            book: `Lantern${delimiter}Notes`,
            author: "Bramwell Fenwick",
          },
        }),
      });
      const parsed = parseArchetypeTable({ rawText: raw });
      expect(parsed.kind).toBe("invalid");
      if (parsed.kind !== "invalid") throw new Error("Expected invalid table");
      expect(parsed.findings).toHaveLength(1);
      expect(parsed.findings[0].kind).toBe("lens-book");
      expect(parsed.findings[0].detail).toContain("Repair:");

      const checkFindings = await runArchetypeFamilyCheck(raw);
      expect(checkFindings).toHaveLength(1);
      expect(checkFindings[0]?.kind).toBe("lens-book");
      expect(checkFindings[0]?.detail).toContain("Repair:");
    },
  );

  test.each(["Book A ", " Book A"])(
    "refuses lens.book %j with leading or trailing whitespace as lens-book in parseArchetypeTable and family check",
    async (book) => {
      const raw = tableJson({
        alpha: baseArchetype({
          lens: {
            book,
            author: "Bramwell Fenwick",
          },
        }),
      });
      const parsed = parseArchetypeTable({ rawText: raw });
      expect(parsed.kind).toBe("invalid");
      if (parsed.kind !== "invalid") throw new Error("Expected invalid table");
      expect(parsed.findings).toHaveLength(1);
      expect(parsed.findings[0].kind).toBe("lens-book");
      expect(parsed.findings[0].detail).toContain("Repair:");

      const checkFindings = await runArchetypeFamilyCheck(raw);
      expect(checkFindings).toHaveLength(1);
      expect(checkFindings[0]?.kind).toBe("lens-book");
      expect(checkFindings[0]?.detail).toContain("Repair:");
    },
  );

  test("emits lens-conflict alone when two archetypes share lens.book with different author", async () => {
    const raw = tableJson({
      alpha: baseArchetype({
        lens: { book: "Shared Title", author: "Author One" },
      }),
      beta: baseArchetype({
        lens: { book: "Shared Title", author: "Author Two" },
      }),
    });
    const parsed = parseArchetypeTable({ rawText: raw });
    expect(parsed.kind).toBe("invalid");
    if (parsed.kind !== "invalid") throw new Error("Expected invalid table");
    expect(parsed.findings).toHaveLength(1);
    expect(parsed.findings[0].kind).toBe("lens-conflict");
    expect(parsed.findings[0].detail).toContain("Shared Title");
    expect(parsed.findings[0].detail).toContain("Repair:");

    const checkFindings = await runArchetypeFamilyCheck(raw);
    expect(checkFindings).toHaveLength(1);
    expect(checkFindings[0]?.kind).toBe("lens-conflict");
  });

  test("emits lens-conflict alone when two archetypes share lens.book with different grounding", async () => {
    const differentGroundingRaw = tableJson({
      alpha: baseArchetype({
        lens: {
          book: "Shared Title",
          author: "Author One",
          grounding: "first grounding",
        },
      }),
      beta: baseArchetype({
        lens: {
          book: "Shared Title",
          author: "Author One",
          grounding: "second grounding",
        },
      }),
    });
    const parsedDiff = parseArchetypeTable({ rawText: differentGroundingRaw });
    expect(parsedDiff.kind).toBe("invalid");
    if (parsedDiff.kind === "invalid") {
      expect(parsedDiff.findings).toHaveLength(1);
      expect(parsedDiff.findings[0].kind).toBe("lens-conflict");
    }

    const oneOmittedRaw = tableJson({
      alpha: baseArchetype({
        lens: {
          book: "Shared Title",
          author: "Author One",
          grounding: "present grounding",
        },
      }),
      beta: baseArchetype({
        lens: {
          book: "Shared Title",
          author: "Author One",
        },
      }),
    });
    const parsedOmitted = parseArchetypeTable({ rawText: oneOmittedRaw });
    expect(parsedOmitted.kind).toBe("invalid");
    if (parsedOmitted.kind === "invalid") {
      expect(parsedOmitted.findings).toHaveLength(1);
      expect(parsedOmitted.findings[0].kind).toBe("lens-conflict");
    }

    const checkFindings = await runArchetypeFamilyCheck(oneOmittedRaw);
    expect(checkFindings).toHaveLength(1);
    expect(checkFindings[0]?.kind).toBe("lens-conflict");
  });

  test("identical duplicate lenses across archetypes pass cleanly with or without grounding", async () => {
    const withGroundingRaw = tableJson({
      alpha: baseArchetype({
        lens: {
          book: "Shared Title",
          author: "Author One",
          grounding: "same grounding",
        },
      }),
      beta: baseArchetype({
        lens: {
          book: "Shared Title",
          author: "Author One",
          grounding: "same grounding",
        },
      }),
    });
    expect(parseArchetypeTable({ rawText: withGroundingRaw }).kind).toBe(
      "valid",
    );
    expect(await runArchetypeFamilyCheck(withGroundingRaw)).toEqual([]);

    const withoutGroundingRaw = tableJson({
      alpha: baseArchetype({
        lens: { book: "Plain Title", author: "Author Two" },
      }),
      beta: baseArchetype({
        lens: { book: "Plain Title", author: "Author Two" },
      }),
    });
    expect(parseArchetypeTable({ rawText: withoutGroundingRaw }).kind).toBe(
      "valid",
    );
    expect(await runArchetypeFamilyCheck(withoutGroundingRaw)).toEqual([]);
  });
});
