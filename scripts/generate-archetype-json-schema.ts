import { resolve } from "node:path";
import { z } from "zod";
import { archetypeTableShape } from "../src/relationship/archetypes/table/rules.ts";
import { refusalDocsUrl, runEntry } from "./refusal-entry.ts";
import { writeFormattedJson } from "./write-formatted-json.ts";

export const archetypeJsonSchemaFile =
  "examples/archetypes/archetype-table.schema.json";

function closeRecordNodes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => closeRecordNodes(item));
  if (typeof value !== "object" || value === null) return value;
  const entries: [string, unknown][] = Object.entries(value).map(
    ([key, child]) => [key, closeRecordNodes(child)],
  );
  const node: Record<string, unknown> = Object.fromEntries(entries);
  const propNames: unknown = node["propertyNames"];
  const additional: unknown = node["additionalProperties"];
  if (
    node["type"] === "object" &&
    typeof propNames === "object" &&
    propNames !== null &&
    !Array.isArray(propNames) &&
    typeof additional === "object" &&
    additional !== null
  ) {
    const pattern: unknown = Reflect.get(propNames, "pattern");
    if (typeof pattern === "string") {
      const rest: Record<string, unknown> = Object.fromEntries(
        entries.filter(
          ([key]) => key !== "propertyNames" && key !== "additionalProperties",
        ),
      );
      return {
        ...rest,
        patternProperties: { [pattern]: additional },
        additionalProperties: false,
      };
    }
  }
  return node;
}

export function generatedArchetypeJsonSchema(): Record<string, unknown> {
  const raw = z.toJSONSchema(archetypeTableShape, {
    target: "draft-2020-12",
  });
  const closed = closeRecordNodes(raw);
  if (typeof closed !== "object" || closed === null || Array.isArray(closed)) {
    throw new Error("Generated archetype JSON Schema must be an object.");
  }
  return Object.fromEntries(Object.entries(closed));
}

if (import.meta.main)
  await runEntry(
    {
      check: "generate-archetype-json-schema",
      repair: "run bun run regenerate again from the repository root.",
      docs: refusalDocsUrl({ page: "entry-refusal" }),
    },
    () => {
      writeFormattedJson(
        resolve(import.meta.dir, ".."),
        archetypeJsonSchemaFile,
        generatedArchetypeJsonSchema(),
      );
      return 0;
    },
  );
