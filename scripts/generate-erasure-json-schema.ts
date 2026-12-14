import { resolve } from "node:path";
import { z } from "zod";
import {
  erasureJsonSchemaFile,
  erasureRequestSchema,
  erasureSchemaId,
} from "../src/ingestion/erasure/rules.ts";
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

if (import.meta.main) {
  writeFormattedJson(
    resolve(import.meta.dir, ".."),
    erasureJsonSchemaFile,
    generatedErasureJsonSchema(),
  );
}
