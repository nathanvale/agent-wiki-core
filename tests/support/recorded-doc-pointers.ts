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

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function findingKey(file: string, line: number, target: string): string {
  return `${file}:${String(line)}:${target}`;
}

function recordedKeySet(
  entries: readonly RecordedDocPointerEntry[],
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const entry of entries) {
    for (const target of entry.targets) {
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
    for (const target of entry.targets) {
      if (!findingKeys.has(findingKey(entry.file, entry.line, target))) {
        problems.push(
          `${entry.file}:${String(entry.line)} recorded miss ${target} no longer matches in ${scope} (removed, repaired or moved). Repair: update or delete ${target} in ${recordedDocPointersFile}.`,
        );
      }
    }
  }
  return problems;
}

function readRawRecordedText(repoRoot: string): string {
  try {
    return readFileSync(join(repoRoot, recordedDocPointersFile), "utf8");
  } catch (error) {
    throw new Error(
      `${recordedDocPointersFile} could not be read (${errorMessageOf(error)}). Repair: restore valid JSON with an "entries" array in ${recordedDocPointersFile}.`,
      { cause: error },
    );
  }
}

function parseRawRecordedJson(raw: string): unknown {
  try {
    const value: unknown = JSON.parse(raw);
    return value;
  } catch (error) {
    throw new Error(
      `${recordedDocPointersFile} is not valid JSON (${errorMessageOf(error)}). Repair: fix the JSON syntax in ${recordedDocPointersFile}.`,
      { cause: error },
    );
  }
}

export function readRecordedDocPointers(
  repoRoot: string,
  scope: RecordedDocPointerScope,
): readonly RecordedDocPointerEntry[] {
  const raw = readRawRecordedText(repoRoot);
  const parsed = recordedFileSchema.safeParse(parseRawRecordedJson(raw));
  if (!parsed.success) {
    const summary = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
      .join("; ");
    throw new Error(
      `${recordedDocPointersFile} does not match the recorded doc pointers schema (${summary}). Repair: fix the entry fields (file, line, targets, scopes, reason) in ${recordedDocPointersFile}.`,
    );
  }
  return parsed.data.entries.filter((entry) => entry.scopes.includes(scope));
}

export function reconcileRecordedDocPointers(options: {
  readonly scope: RecordedDocPointerScope;
  readonly findings: readonly DocPointerFailure[];
  readonly recorded: readonly RecordedDocPointerEntry[];
}): readonly string[] {
  const recordedKeys = recordedKeySet(options.recorded);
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
