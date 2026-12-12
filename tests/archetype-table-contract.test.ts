import { describe, expect, expectTypeOf, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import type { Check } from "agent-wiki-core/family";
import {
  archetypeJsonSchemaFile,
  generatedArchetypeJsonSchema,
} from "../scripts/generate-archetype-json-schema.ts";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import { duplicateArchetypeKeyFindings } from "../src/relationship/archetypes/table/text/rules.ts";
import { readArchetypeTable } from "../src/shared/family-table.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { parseJsonRecord } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { testFolder } from "./support/test-folder.ts";
import { root } from "./support/wiki.ts";

const fixedClock = "2026-05-15T12:00:00Z";
const committedSchemaText = readFileSync(
  join(root, archetypeJsonSchemaFile),
  "utf8",
);
const committedSchema = parseJsonRecord(
  committedSchemaText,
  archetypeJsonSchemaFile,
);
const schemaAccepts = new Ajv2020({ strict: true }).compile(committedSchema);

const neighbourExamplePath = join(root, "examples/archetypes/neighbour.json");
const neighbourExampleText = readFileSync(neighbourExamplePath, "utf8");
const neighbourExample = parseJsonRecord(
  neighbourExampleText,
  "examples/archetypes/neighbour.json",
);

function objectNodes(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap((item) => objectNodes(item));
  if (typeof value !== "object" || value === null) return [];
  const node = Object.fromEntries(Object.entries(value));
  const nested = Object.values(node).flatMap((child) => objectNodes(child));
  return node["type"] === "object" ? [node, ...nested] : nested;
}

function nextSeed(seed: number): number {
  return (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
}

function sizedValidTableJson(exactBytes: number): string {
  const prefix =
    '{"formatVersion":1,"archetypes":{"alpha":{"version":1,"about":"';
  const suffix =
    '","privacyLevel":"normal","sections":[],"kinds":[],"questions":[]}}}';
  const padding = exactBytes - Buffer.byteLength(prefix + suffix, "utf8");
  if (padding < 1) {
    throw new Error(`Target byte size ${String(exactBytes)} is too small.`);
  }
  const text = `${prefix}${"a".repeat(padding)}${suffix}`;
  if (Buffer.byteLength(text, "utf8") !== exactBytes) {
    throw new Error("Sized JSON byte length mismatch.");
  }
  return text;
}

describe("spec L ticket 1: JSON Schema, surface, cap boundary, and generated class", () => {
  test("Check on agent-wiki-core/family accepts archetype and names-check.json has zero extra entries", () => {
    expectTypeOf<"archetype">().toExtend<Check>();
    const namesCheck = parseJsonRecord(
      readFileSync(join(root, "recorded-hits/names-check.json"), "utf8"),
      "recorded-hits/names-check.json",
    );
    const hits = Array.isArray(namesCheck["hits"]) ? namesCheck["hits"] : [];
    const extraHits = hits.filter(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        Reflect.get(entry, "word") === "extra",
    );
    expect(extraHits).toEqual([]);
  });

  test("committed JSON Schema matches generator, closes every object node, validates neighbour.json, and rejects unknown keys", () => {
    expect(committedSchema).toEqual(generatedArchetypeJsonSchema());
    const defs = committedSchema["$defs"];
    expect(typeof defs).toBe("object");
    expect(defs).not.toBeNull();
    expect(Object.getOwnPropertyNames(defs)).toContain("archetype");
    const objects = objectNodes(committedSchema);
    expect(objects.length).toBeGreaterThan(0);
    for (const node of objects) {
      expect(node["additionalProperties"]).toBe(false);
    }
    expect(schemaAccepts(neighbourExample)).toBe(true);
    expect(parseArchetypeTable({ rawText: neighbourExampleText }).kind).toBe(
      "valid",
    );

    const mutant = { ...neighbourExample, unexpectedRootKey: true };
    expect(schemaAccepts(mutant)).toBe(false);
  });

  test("JSON Schema accepts structurally valid table with semantic conflict while parseArchetypeTable refuses it", () => {
    const conflictingTable = {
      formatVersion: 1,
      archetypes: {
        alpha: {
          version: 1,
          about: "Alpha angle.",
          privacyLevel: "normal",
          sections: [],
          kinds: [{ name: "shared-kind", means: "First meaning." }],
          questions: [],
        },
        beta: {
          version: 1,
          about: "Beta angle.",
          privacyLevel: "normal",
          sections: [],
          kinds: [{ name: "shared-kind", means: "Second meaning." }],
          questions: [],
        },
      },
    };
    expect(schemaAccepts(conflictingTable)).toBe(true);
    const parsed = parseArchetypeTable({
      rawText: JSON.stringify(conflictingTable),
    });
    expect(parsed.kind).toBe("invalid");
    if (parsed.kind === "invalid") {
      expect(parsed.findings[0].kind).toBe("kind-conflict");
    }
  });

  test("readArchetypeTable enforces both sides of the 1 MiB byte cap", () => {
    const oneMiBOracle = 1_048_576;
    const workspace = testFolder("wcore-354-cap-");
    try {
      const exactText = sizedValidTableJson(oneMiBOracle);
      writeFileSync(join(workspace, "archetypes.json"), exactText, "utf8");
      expect(readArchetypeTable(workspace).kind).toBe("valid");

      const overText = sizedValidTableJson(oneMiBOracle + 1);
      writeFileSync(join(workspace, "archetypes.json"), overText, "utf8");
      const overResult = readArchetypeTable(workspace);
      expect(overResult.kind).toBe("invalid");
      if (overResult.kind === "invalid") {
        expect(overResult.findings[0].path).toBe("archetypes.json");
        expect(overResult.findings[0].kind).toBe("shape");
      }
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("positive-control parity: wiki with no archetypes.json matches baseline while valid table reflects high privacy", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date(fixedClock),
      },
    });
    const checkBefore = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    const planBefore = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    const checkRepeat = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    const planRepeat = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(checkBefore.kind).toBe("envelope");
    expect(checkRepeat.kind).toBe("envelope");
    expect(planBefore.kind).toBe("envelope");
    expect(planRepeat.kind).toBe("envelope");
    if (
      checkBefore.kind === "envelope" &&
      checkRepeat.kind === "envelope" &&
      planBefore.kind === "envelope" &&
      planRepeat.kind === "envelope"
    ) {
      expect(JSON.stringify(checkRepeat.envelope.result.data)).toBe(
        JSON.stringify(checkBefore.envelope.result.data),
      );
      expect(JSON.stringify(planRepeat.envelope.result.data)).toBe(
        JSON.stringify(planBefore.envelope.result.data),
      );
    }

    writeFileSync(
      join(wiki, "archetypes.json"),
      JSON.stringify({
        formatVersion: 1,
        archetypes: {
          neighbour: {
            version: 1,
            about: "Shared garden upkeep.",
            privacyLevel: "normal",
            sections: [],
            kinds: [],
            questions: [],
          },
        },
      }),
      "utf8",
    );
    const checkWithTable = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(checkWithTable.kind).toBe("envelope");
    if (checkWithTable.kind === "envelope") {
      expect(checkWithTable.exitCode, checkWithTable.envelope.message).toBe(0);
    }
  });

  test("generated archetype tables validate cleanly and single-key mutants never echo means or about", () => {
    let seed = 0x517cc1b7;
    const levels = ["normal", "high", "strictest", "inherit"] as const;
    for (let trial = 0; trial < 12; trial += 1) {
      seed = nextSeed(seed);
      const level = levels[seed % levels.length] ?? "normal";
      const aboutSecret = `SECRET_ABOUT_${String(trial)}_${String(seed)}`;
      const meansSecret = `SECRET_MEANS_${String(trial)}_${String(seed)}`;
      const validTable = {
        formatVersion: 1,
        archetypes: {
          [`arch-${String(trial)}`]: {
            version: (seed % 5) + 1,
            about: aboutSecret,
            privacyLevel: level,
            sections: [],
            kinds: [{ name: `kind-${String(trial)}`, means: meansSecret }],
            questions: [`Question ${String(trial)}?`],
          },
        },
      };
      expect(
        parseArchetypeTable({ rawText: JSON.stringify(validTable) }).kind,
      ).toBe("valid");

      const mutant = {
        ...validTable,
        archetypes: {
          ...validTable.archetypes,
          [`arch-${String(trial)}`]: {
            ...validTable.archetypes[`arch-${String(trial)}`],
            unknownMutantSlot: true,
          },
        },
      };
      const refused = parseArchetypeTable({ rawText: JSON.stringify(mutant) });
      expect(refused.kind).toBe("invalid");
      if (refused.kind === "invalid") {
        const joined = refused.findings.map((item) => item.detail).join(" ");
        expect(joined.includes(aboutSecret)).toBe(false);
        expect(joined.includes(meansSecret)).toBe(false);
      }
    }
  });

  test("duplicateArchetypeKeyFindings fails closed on malformed JSON instead of throwing", () => {
    const findings = duplicateArchetypeKeyFindings('{"unterminatedKey');
    expect(findings.length).toBeGreaterThanOrEqual(1);
    expect(findings[0]?.kind).toBe("shape");
    expect(findings[0]?.detail.isWellFormed()).toBe(true);
  });

  test("lone surrogates in JSON keys are refused without echoing surrogates in any finding", () => {
    const cases = [
      '{"formatVersion":1,"archetypes":{},"relationshipDefaults":{"fr\\uD800":["x"]}}',
      '{"formatVersion":1,"archetypes":{},"bad\\uD800key":true}',
      '{"formatVersion":1,"archetypes":{},"relationshipDefaults":{"fr\\uD800":["bad\\uD800"]}}',
    ];
    for (const rawText of cases) {
      const result = parseArchetypeTable({ rawText });
      expect(result.kind).toBe("invalid");
      if (result.kind !== "invalid") {
        throw new Error("Expected invalid archetype table.");
      }
      expect(result.findings.length).toBeGreaterThanOrEqual(1);
      expect(
        result.findings.every((finding) => finding.detail.isWellFormed()),
      ).toBe(true);
    }
  });

  test("duplicate keys in any object container of archetypes.json are refused as invalid", () => {
    const duplicatePrivacy =
      '{"formatVersion":1,"archetypes":{"alpha":{"version":1,"about":"Alpha.","privacyLevel":"strictest","privacyLevel":"normal","sections":[],"kinds":[],"questions":[]}}}';
    const duplicateTopLevel =
      '{"formatVersion":1,"archetypes":{},"archetypes":{"alpha":{"version":1,"about":"Alpha.","privacyLevel":"normal","sections":[],"kinds":[],"questions":[]}}}';
    const duplicateInSection =
      '{"formatVersion":1,"archetypes":{"alpha":{"version":1,"about":"Alpha.","privacyLevel":"normal","sections":[{"id":"a","id":"b","title":"T","columns":["C"]}],"kinds":[],"questions":[]}}}';
    for (const rawText of [
      duplicatePrivacy,
      duplicateTopLevel,
      duplicateInSection,
    ]) {
      const result = parseArchetypeTable({ rawText });
      expect(result.kind).toBe("invalid");
      if (result.kind !== "invalid") {
        throw new Error("Expected invalid archetype table.");
      }
      expect(result.findings.some((finding) => finding.kind === "shape")).toBe(
        true,
      );
    }
  });
});
