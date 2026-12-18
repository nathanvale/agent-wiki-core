import { resolve } from "node:path";
import { z } from "zod";
import { batchV1Schema } from "../src/ingestion/batch/rules.ts";
import { refusalDocsUrl, runEntry } from "./refusal-entry.ts";
import { writeFormattedJson } from "./write-formatted-json.ts";

export const batchJsonSchemaFile = "examples/ingestion/batch-v1.schema.json";

export function generatedBatchJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(batchV1Schema, { target: "draft-2020-12" });
}

if (import.meta.main)
  await runEntry(
    {
      check: "generate-batch-json-schema",
      repair: "run bun run regenerate again from the repository root.",
      docs: refusalDocsUrl({ page: "entry-refusal" }),
    },
    () => {
      writeFormattedJson(
        resolve(import.meta.dir, ".."),
        batchJsonSchemaFile,
        generatedBatchJsonSchema(),
      );
      return 0;
    },
  );
