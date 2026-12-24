import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { RelationshipSettings } from "agent-wiki-core/commands";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import type { ObservedFinding } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { noteFileArgs } from "./support/note-create.ts";
import { readNoteFileFindings } from "./support/note-file-plain-text.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { fixedTestDay, readFamilyCheckFindings } from "./support/seal-check.ts";

type RelationshipMode =
  | "none"
  | "default"
  | "context-heading"
  | "normal-ceiling";
type RelationshipTypeName = "mentor" | "confidant";

const fixedClock = (): Date => new Date(`${fixedTestDay}T12:00:00Z`);
const wrappedLinkReference = "x0123456789abcdef01234567";

const archetypeTableText = JSON.stringify({
  formatVersion: 1,
  archetypes: {
    "high-layer": {
      version: 1,
      about: "High privacy relationship layer.",
      privacyLevel: "high",
      sections: [],
      kinds: [],
      questions: [],
    },
    "strictest-layer": {
      version: 1,
      about: "Strictest privacy relationship layer.",
      privacyLevel: "strictest",
      sections: [],
      kinds: [],
      questions: [],
    },
  },
  relationshipDefaults: {
    mentor: ["high-layer"],
    confidant: ["strictest-layer"],
  },
});

function unfiledPersonNote(input: {
  readonly title: string;
  readonly summary: string;
  readonly relationshipType?: RelationshipTypeName;
  readonly contextLine: string;
}): string {
  const headerLines = [
    "---",
    `title: "${input.title}"`,
    `summary: "${input.summary}"`,
    "tags: [example-wiki]",
    ...(input.relationshipType === undefined
      ? []
      : [`relationship_types: [${input.relationshipType}]`]),
    "---",
  ];
  return [
    ...headerLines,
    "",
    `# ${input.title}`,
    "",
    "## Context",
    "",
    input.contextLine,
    "",
    "## Evidence",
    "",
    "- Garden workshop log from June 2026.",
    "",
  ].join("\n");
}

function noteFileCli(relationship?: RelationshipSettings) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: newStateHome() },
    ingestion: true,
    familyClock: fixedClock,
    ...(relationship === undefined ? {} : { relationship }),
  });
}

function relationshipForMode(
  mode: RelationshipMode,
): RelationshipSettings | undefined {
  switch (mode) {
    case "none":
      return undefined;
    case "default":
      return defaultCombinedRelationshipSettings;
    case "context-heading":
      return {
        ...defaultCombinedRelationshipSettings,
        sectionHeading: "Context",
      };
    case "normal-ceiling":
      return {
        ...defaultCombinedRelationshipSettings,
        highestLevel: "normal",
      };
    default: {
      const unhandled: never = mode;
      return unhandled;
    }
  }
}

async function fileAndCompareWithFamilyCheck(input: {
  readonly wiki: string;
  readonly cli: ReturnType<typeof noteFileCli>;
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly label: string;
}): Promise<readonly ObservedFinding[]> {
  const filed = await input.cli.inProcess(
    noteFileArgs(input.wiki, input.sourcePath, "person"),
  );
  expect(filed.kind, input.label).toBe("envelope");
  if (filed.kind !== "envelope") return [];
  expect(filed.exitCode, `${input.label}: ${filed.envelope.message}`).toBe(0);
  expect(filed.envelope.result.causeCode, input.label).toBe(
    "SUCCESS_COMPLETED",
  );
  expect(existsSync(join(input.wiki, input.targetPath)), input.label).toBe(
    true,
  );
  expect(existsSync(join(input.wiki, input.sourcePath)), input.label).toBe(
    false,
  );

  const filedFindings = readNoteFileFindings(filed.envelope.result.data);
  const familyCheck = await input.cli.inProcess([
    "family",
    "check",
    "--wiki",
    input.wiki,
  ]);
  expect(familyCheck.kind, input.label).toBe("envelope");
  if (familyCheck.kind !== "envelope") return filedFindings;
  const expectedForPath = readFamilyCheckFindings(
    familyCheck.envelope.result.data,
  ).filter((finding) => finding.path === input.targetPath);

  expect(filedFindings, input.label).toEqual(expectedForPath);
  return filedFindings;
}

type InputCombinationCase = {
  readonly hasArchetypeTable: boolean;
  readonly relationshipMode: RelationshipMode;
  readonly relationshipType: RelationshipTypeName;
};

function generatedInputCases(): readonly InputCombinationCase[] {
  const tableOptions: readonly boolean[] = [false, true];
  const relationshipModes: readonly RelationshipMode[] = [
    "none",
    "default",
    "context-heading",
    "normal-ceiling",
  ];
  const relationshipTypes: readonly RelationshipTypeName[] = [
    "mentor",
    "confidant",
  ];
  return tableOptions.flatMap((hasArchetypeTable) =>
    relationshipModes.flatMap((relationshipMode) =>
      relationshipTypes.map((relationshipType) => ({
        hasArchetypeTable,
        relationshipMode,
        relationshipType,
      })),
    ),
  );
}

function expectedKindsForCase(entry: InputCombinationCase): readonly string[] {
  const levelExceeded =
    entry.hasArchetypeTable &&
    (entry.relationshipType === "confidant" ||
      entry.relationshipMode === "normal-ceiling");
  const linkOutsideRelationshipSection =
    entry.relationshipMode === "default" ||
    entry.relationshipMode === "normal-ceiling";
  return [
    ...(levelExceeded ? ["level-above-wiki"] : []),
    ...(linkOutsideRelationshipSection ? ["shape-link-wrapped"] : []),
  ];
}

describe("note file relationship and archetype findings parity with family check", () => {
  test("archetype table: files a note whose archetype default exceeds the default ceiling and matches family check, with a positive control without archetypes.json", async () => {
    const noteText = unfiledPersonNote({
      title: "Clara Reed",
      summary: "Clara coordinates tool lending for the west plot.",
      relationshipType: "confidant",
      contextLine: "Neighbour who keeps spare keys for the greenhouse.",
    });
    const sourcePath = "wiki/inbox/clara-reed.md";
    const targetPath = "wiki/people/clara-reed.md";

    const wikiWithTable = familyWikiFixture({
      table: relationshipPersonTable,
      notes: { [sourcePath]: noteText },
      extraFiles: { "archetypes.json": archetypeTableText },
    });
    const findingsWithTable = await fileAndCompareWithFamilyCheck({
      wiki: wikiWithTable,
      cli: noteFileCli(),
      sourcePath,
      targetPath,
      label: "with archetype table",
    });

    expect(findingsWithTable).toHaveLength(1);
    expect(findingsWithTable[0]?.path).toBe(targetPath);
    expect(findingsWithTable[0]?.check).toBe("archetype");
    expect(findingsWithTable[0]?.kind).toBe("level-above-wiki");
    expect(findingsWithTable[0]?.detail).toContain(
      'Composed privacy level "strictest" exceeds wiki highest level "high".',
    );

    const wikiWithoutTable = familyWikiFixture({
      table: relationshipPersonTable,
      notes: { [sourcePath]: noteText },
    });
    const findingsWithoutTable = await fileAndCompareWithFamilyCheck({
      wiki: wikiWithoutTable,
      cli: noteFileCli(),
      sourcePath,
      targetPath,
      label: "without archetype table",
    });

    expect(findingsWithoutTable).toEqual([]);
  });

  test("relationship section heading: files a note with a wrapped link reference outside the relationship section and matches family check, with controls for a non-default configured heading and absent relationship settings", async () => {
    const noteText = unfiledPersonNote({
      title: "Owen Marsh",
      summary: "Owen repairs rain barrels for the south terrace.",
      contextLine: `See [[${wrappedLinkReference}]] for the shared pump plan.`,
    });
    const sourcePath = "wiki/inbox/owen-marsh.md";
    const targetPath = "wiki/people/owen-marsh.md";

    const wikiWithHeading = familyWikiFixture({
      table: relationshipPersonTable,
      notes: { [sourcePath]: noteText },
    });
    const findingsWithHeading = await fileAndCompareWithFamilyCheck({
      wiki: wikiWithHeading,
      cli: noteFileCli(defaultCombinedRelationshipSettings),
      sourcePath,
      targetPath,
      label: "with relationship section heading",
    });

    expect(findingsWithHeading).toHaveLength(1);
    expect(findingsWithHeading[0]?.path).toBe(targetPath);
    expect(findingsWithHeading[0]?.check).toBe("relationship");
    expect(findingsWithHeading[0]?.kind).toBe("shape-link-wrapped");
    expect(findingsWithHeading[0]?.detail).toContain(
      "A link reference must not be wrapped",
    );

    const wikiWithConfiguredHeading = familyWikiFixture({
      table: relationshipPersonTable,
      notes: { [sourcePath]: noteText },
    });
    const findingsWithConfiguredHeading = await fileAndCompareWithFamilyCheck({
      wiki: wikiWithConfiguredHeading,
      cli: noteFileCli({
        ...defaultCombinedRelationshipSettings,
        sectionHeading: "Context",
      }),
      sourcePath,
      targetPath,
      label: "with configured relationship section heading",
    });

    expect(findingsWithConfiguredHeading).toEqual([]);

    const wikiWithoutHeading = familyWikiFixture({
      table: relationshipPersonTable,
      notes: { [sourcePath]: noteText },
    });
    const findingsWithoutHeading = await fileAndCompareWithFamilyCheck({
      wiki: wikiWithoutHeading,
      cli: noteFileCli(),
      sourcePath,
      targetPath,
      label: "without relationship section heading",
    });

    expect(findingsWithoutHeading).toEqual([]);
  });

  test("wiki highest level: files a note whose archetype level exceeds a lowered highestLevel and matches family check, with a positive control at the default ceiling", async () => {
    const noteText = unfiledPersonNote({
      title: "Nora Shaw",
      summary: "Nora teaches winter pruning at the orchard.",
      relationshipType: "mentor",
      contextLine: "Mentor who leads the seasonal grafting workshop.",
    });
    const sourcePath = "wiki/inbox/nora-shaw.md";
    const targetPath = "wiki/people/nora-shaw.md";

    const wikiWithLoweredCeiling = familyWikiFixture({
      table: relationshipPersonTable,
      notes: { [sourcePath]: noteText },
      extraFiles: { "archetypes.json": archetypeTableText },
    });
    const findingsWithLoweredCeiling = await fileAndCompareWithFamilyCheck({
      wiki: wikiWithLoweredCeiling,
      cli: noteFileCli({
        ...defaultCombinedRelationshipSettings,
        highestLevel: "normal",
      }),
      sourcePath,
      targetPath,
      label: "with lowered wiki highest level",
    });

    expect(findingsWithLoweredCeiling).toHaveLength(1);
    expect(findingsWithLoweredCeiling[0]?.path).toBe(targetPath);
    expect(findingsWithLoweredCeiling[0]?.check).toBe("archetype");
    expect(findingsWithLoweredCeiling[0]?.kind).toBe("level-above-wiki");
    expect(findingsWithLoweredCeiling[0]?.detail).toContain(
      'Composed privacy level "high" exceeds wiki highest level "normal".',
    );

    const wikiWithDefaultCeiling = familyWikiFixture({
      table: relationshipPersonTable,
      notes: { [sourcePath]: noteText },
      extraFiles: { "archetypes.json": archetypeTableText },
    });
    const findingsWithDefaultCeiling = await fileAndCompareWithFamilyCheck({
      wiki: wikiWithDefaultCeiling,
      cli: noteFileCli(defaultCombinedRelationshipSettings),
      sourcePath,
      targetPath,
      label: "with default wiki highest level",
    });

    expect(findingsWithDefaultCeiling).toEqual([]);
  });

  test("generated class of archetype table, relationship section heading, and wiki highest level combinations matches family check in exact order", async () => {
    for (const entry of generatedInputCases()) {
      const label = `table=${String(entry.hasArchetypeTable)} relationship=${entry.relationshipMode} type=${entry.relationshipType}`;
      const sourcePath = "wiki/inbox/tomas-voss.md";
      const targetPath = "wiki/people/tomas-voss.md";
      const noteText = unfiledPersonNote({
        title: "Tomas Voss",
        summary: "Tomas maintains the seed library catalogue.",
        relationshipType: entry.relationshipType,
        contextLine: `Draft note referencing [[${wrappedLinkReference}]].`,
      });
      const wiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: { [sourcePath]: noteText },
        ...(entry.hasArchetypeTable
          ? { extraFiles: { "archetypes.json": archetypeTableText } }
          : {}),
      });
      const findings = await fileAndCompareWithFamilyCheck({
        wiki,
        cli: noteFileCli(relationshipForMode(entry.relationshipMode)),
        sourcePath,
        targetPath,
        label,
      });

      expect(
        findings.map((finding) => finding.kind),
        label,
      ).toEqual([...expectedKindsForCase(entry)]);
    }
  });
});
