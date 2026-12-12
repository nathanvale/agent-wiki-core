import { resolve } from "node:path";
import { readRecord, readStringArray } from "./json.ts";

const tomlScalarKinds: ReadonlySet<string> = new Set([
  "string",
  "number",
  "boolean",
]);

function tomlValue(value: unknown, where: string): string {
  const items: readonly unknown[] = Array.isArray(value) ? value : [value];
  if (items.every((item) => tomlScalarKinds.has(typeof item))) {
    return JSON.stringify(value);
  }
  throw new Error(
    `bunfig.toml ${where} is not a string, number, boolean or list of those, so the nested bun test config cannot copy it. Repair: teach coverageFreeBunTestConfigText in tests/support/bun-test-config.ts to write ${where}, then run tests/process-helpers.test.ts again.`,
  );
}

function keyLine(
  key: string,
  value: unknown,
  where: string,
  rootFolder: string,
): string {
  const kept =
    key === "preload"
      ? readStringArray(value, `bunfig.toml ${where}`).map((path) =>
          resolve(rootFolder, path),
        )
      : value;
  return `${key} = ${tomlValue(kept, where)}`;
}

function tableLines(
  name: string,
  table: Record<string, unknown>,
  rootFolder: string,
): readonly string[] {
  const lines = [`[${name}]`];
  if (name === "test") lines.push("coverage = false");
  for (const [key, value] of Object.entries(table)) {
    if (name === "test" && key.startsWith("coverage")) continue;
    lines.push(keyLine(key, value, `[${name}].${key}`, rootFolder));
  }
  return lines;
}

export function coverageFreeBunTestConfigText(
  bunfigText: string,
  rootFolder: string,
): string {
  const config = readRecord(Bun.TOML.parse(bunfigText), "bunfig.toml");
  const topLevel: string[] = [];
  const tables: string[][] = [];
  for (const [key, value] of Object.entries(config)) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      topLevel.push(keyLine(key, value, key, rootFolder));
      continue;
    }
    tables.push([
      ...tableLines(key, readRecord(value, `bunfig.toml [${key}]`), rootFolder),
    ]);
  }
  if (!Object.hasOwn(config, "test"))
    tables.push(["[test]", "coverage = false"]);
  return `${[topLevel, ...tables]
    .filter((lines) => lines.length > 0)
    .map((lines) => lines.join("\n"))
    .join("\n\n")}\n`;
}
