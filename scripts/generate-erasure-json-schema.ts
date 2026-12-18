import { resolve } from "node:path";
import { z } from "zod";
import {
  erasureJsonSchemaFile,
  erasureRequestSchema,
  erasureSchemaId,
} from "../src/ingestion/erasure/rules.ts";
import { refusalDocsUrl, runEntry } from "./refusal-entry.ts";
import { writeFormattedJson } from "./write-formatted-json.ts";

export function generatedErasureJsonSchema(): Record<string, unknown> {
  const { $schema, ...rest } = z.toJSONSchema(erasureRequestSchema, {
    target: "draft-2020-12",
    io: "input",
  });
  return {
    ...($schema === undefined ? {} : { $schema }),
    $id: erasureSchemaId,
    ...rest,
  };
}

if (import.meta.main)
  await runEntry(
    {
      check: "generate-erasure-json-schema",
      repair: "run bun run regenerate again from the repository root.",
      docs: refusalDocsUrl({ page: "entry-refusal" }),
    },
    () => {
      writeFormattedJson(
        resolve(import.meta.dir, ".."),
        erasureJsonSchemaFile,
        generatedErasureJsonSchema(),
      );
      return 0;
    },
  );
