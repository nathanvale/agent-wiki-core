import { resolve } from "node:path";
import { z } from "zod";
import {
  noteEditFileShape,
  noteEditJsonSchemaFile,
  noteEditSchemaId,
} from "../src/note/edit/parse/rules.ts";
import { refusalDocsUrl, runEntry } from "./refusal-entry.ts";
import { writeFormattedJson } from "./write-formatted-json.ts";

export function generatedNoteEditJsonSchema(): Record<string, unknown> {
  const { $schema, ...rest } = z.toJSONSchema(noteEditFileShape, {
    target: "draft-2020-12",
    io: "input",
  });
  return {
    ...($schema === undefined ? {} : { $schema }),
    $id: noteEditSchemaId,
    ...rest,
  };
}

if (import.meta.main)
  await runEntry(
    {
      check: "generate-note-edit-json-schema",
      repair: "run bun run regenerate again from the repository root.",
      docs: refusalDocsUrl({ page: "entry-refusal" }),
    },
    () => {
      writeFormattedJson(
        resolve(import.meta.dir, ".."),
        noteEditJsonSchemaFile,
        generatedNoteEditJsonSchema(),
      );
      return 0;
    },
  );
