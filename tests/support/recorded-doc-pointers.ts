import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export const recordedDocPointersFile = "tests/recorded-doc-pointers.json";

const recordedScopeSchema = z.enum(["names-in-code", "agent-doc-pointers"]);

const recordedEntrySchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  targets: z.array(z.string().min(1)).min(1),
  scopes: z.array(recordedScopeSchema).min(1),
  reason: z.string().min(1),
});

const recordedFileSchema = z.object({
  entries: z.array(recordedEntrySchema),
});

type RecordedDocPointerScope = z.infer<typeof recordedScopeSchema>;

export type RecordedDocPointerEntry = z.infer<typeof recordedEntrySchema>;

export type DocPointerFailure = {
  readonly file: string;
  readonly line: number;
  readonly target: string;
  readonly message: string;
};

function findingKey(file: string, line: number, target: string): string {
  return `${file}:${String(line)}:${target}`;
}

function targetsForScope(
  entry: RecordedDocPointerEntry,
  scope: RecordedDocPointerScope,
): readonly string[] {
  if (scope === "agent-doc-pointers") {
    return entry.targets.filter(
      (target) => target.includes("/") || target.includes("#"),
    );
  }
  return entry.targets;
}

function recordedKeySet(
  entries: readonly RecordedDocPointerEntry[],
  scope: RecordedDocPointerScope,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const entry of entries) {
    for (const target of targetsForScope(entry, scope)) {
      keys.add(findingKey(entry.file, entry.line, target));
    }
  }
  return keys;
}

function staleRecordedProblems(
  entries: readonly RecordedDocPointerEntry[],
  findingKeys: ReadonlySet<string>,
  scope: RecordedDocPointerScope,
): readonly string[] {
  const problems: string[] = [];
  for (const entry of entries) {
    for (const target of targetsForScope(entry, scope)) {
      if (!findingKeys.has(findingKey(entry.file, entry.line, target))) {
        problems.push(
          `${entry.file}:${String(entry.line)} recorded miss ${target} no longer matches in ${scope} (removed, repaired or moved). Repair: update or delete ${target} in ${recordedDocPointersFile}.`,
        );
      }
    }
  }
  return problems;
}

export function readRecordedDocPointers(
  repoRoot: string,
  scope: RecordedDocPointerScope,
): readonly RecordedDocPointerEntry[] {
  const raw = readFileSync(join(repoRoot, recordedDocPointersFile), "utf8");
  const parsed = recordedFileSchema.parse(JSON.parse(raw));
  return parsed.entries.filter((entry) => entry.scopes.includes(scope));
}

export function reconcileRecordedDocPointers(options: {
  readonly scope: RecordedDocPointerScope;
  readonly findings: readonly DocPointerFailure[];
  readonly recorded: readonly RecordedDocPointerEntry[];
}): readonly string[] {
  const recordedKeys = recordedKeySet(options.recorded, options.scope);
  const findingKeys = new Set(
    options.findings.map((finding) =>
      findingKey(finding.file, finding.line, finding.target),
    ),
  );
  const unrecorded = options.findings
    .filter(
      (finding) =>
        !recordedKeys.has(
          findingKey(finding.file, finding.line, finding.target),
        ),
    )
    .map((finding) => finding.message);
  return [
    ...unrecorded,
    ...staleRecordedProblems(options.recorded, findingKeys, options.scope),
  ];
}
