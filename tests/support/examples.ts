import { readFileSync } from "node:fs";
import { join } from "node:path";
import { familyTableFrom } from "../../src/family-table/rules.ts";
import type { Family } from "../../src/family-table/rules.ts";
import { parseJson } from "./json.ts";
import { root } from "./wiki.ts";

export function readCoreExamples(): readonly Family[] {
  const filePath = join(root, "examples/families.json");
  const parsed = parseJson(
    readFileSync(filePath, "utf8"),
    "examples/families.json",
  );
  const loaded = familyTableFrom(parsed);
  if (!loaded.ok) {
    throw new Error(`Invalid examples/families.json: ${loaded.detail}`);
  }
  return loaded.table.families;
}
