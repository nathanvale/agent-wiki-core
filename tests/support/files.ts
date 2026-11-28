import { readdirSync } from "node:fs";
import { join } from "node:path";

export function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function walkFiles(
  baseFolder: string,
  relativePrefix: string,
  results: string[],
): void {
  const folder =
    relativePrefix === "" ? baseFolder : join(baseFolder, relativePrefix);
  const entries = readdirSync(folder, { withFileTypes: true }).sort(
    (left, right) => compareCodeUnits(left.name, right.name),
  );
  for (const entry of entries) {
    const child =
      relativePrefix === "" ? entry.name : `${relativePrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      walkFiles(baseFolder, child, results);
    } else if (entry.isFile()) {
      results.push(child);
    }
  }
}

export function collectFilesRecursively(
  baseFolder: string,
  relativePrefix = "",
): string[] {
  const results: string[] = [];
  walkFiles(baseFolder, relativePrefix, results);
  return results;
}
