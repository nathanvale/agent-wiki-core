import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const kernelDiagnosticsFolder = join(
  "my-agent-dojo",
  "fixture-wiki",
  "diagnostics",
);

function isKernelDiagnostics(folder: string, path: string): boolean {
  return relative(folder, path) === kernelDiagnosticsFolder;
}

function entriesUnder(
  folder: string,
  path: string,
): readonly (readonly [string, string])[] {
  const entries = readdirSync(path, { withFileTypes: true }).toSorted(
    (left, right) => (left.name < right.name ? -1 : 1),
  );
  return entries.flatMap((entry) => {
    const child = join(path, entry.name);
    const key = `${folder}:${relative(folder, child)}`;
    if (isKernelDiagnostics(folder, child)) return [];
    if (!entry.isDirectory()) {
      return [
        [
          key,
          createHash("sha256").update(readFileSync(child)).digest("hex"),
        ] as const,
      ];
    }
    const inside = entriesUnder(folder, child);
    const onlyDiagnostics =
      inside.length === 0 && readdirSync(child).length > 0;
    return onlyDiagnostics ? [] : [[`${key}/`, "folder"] as const, ...inside];
  });
}

function folderBytes(folder: string): readonly (readonly [string, string])[] {
  return existsSync(folder) ? entriesUnder(folder, folder) : [];
}

export function bytesOfFolders(
  folders: readonly string[],
): readonly (readonly [string, string])[] {
  return folders.flatMap((folder) => folderBytes(folder));
}
