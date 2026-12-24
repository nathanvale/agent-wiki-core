import { placementOf, type FamilyTable } from "../../family-table/rules.ts";
import { fileNameOf, type Note } from "../../shared/rules.ts";

export type ReplacedByFindingReason =
  | "missing"
  | "multiple"
  | "self"
  | "missing-created"
  | "earlier";

type ReplacedByFinding = {
  readonly path: string;
  readonly kind: "replaced-by-unresolved";
  readonly reason: ReplacedByFindingReason;
  readonly detail: string;
};

function recordMissingCreated(
  note: Pick<Note, "path" | "created">,
  table: FamilyTable,
  missingPaths: Set<string>,
): void {
  if (!table.createdRequired && note.created === null) {
    missingPaths.add(note.path);
  }
}

function unresolvedReplacedBy(
  path: string,
  reason: ReplacedByFindingReason,
  detail: string,
): ReplacedByFinding {
  return { path, kind: "replaced-by-unresolved", reason, detail };
}

export function replacedByFindingFor(
  source: Pick<Note, "path" | "created" | "replacedBy">,
  matches: readonly Pick<Note, "path" | "created">[],
  table: FamilyTable,
  missingCreatedPaths: Set<string>,
): ReplacedByFinding | null {
  const targetName = source.replacedBy ?? "";
  if (matches.length === 0) {
    recordMissingCreated(source, table, missingCreatedPaths);
    return unresolvedReplacedBy(
      source.path,
      "missing",
      `replaced_by target "${targetName}" does not match any filed note.`,
    );
  }
  if (matches.length > 1) {
    recordMissingCreated(source, table, missingCreatedPaths);
    return unresolvedReplacedBy(
      source.path,
      "multiple",
      `replaced_by target "${targetName}" matches multiple filed notes.`,
    );
  }
  const target = matches[0];
  if (target === undefined || target.path === source.path) {
    recordMissingCreated(source, table, missingCreatedPaths);
    return unresolvedReplacedBy(
      source.path,
      "self",
      `replaced_by target "${targetName}" cannot point to the note itself.`,
    );
  }
  if (source.created === null || target.created === null) {
    recordMissingCreated(source, table, missingCreatedPaths);
    recordMissingCreated(target, table, missingCreatedPaths);
    return unresolvedReplacedBy(
      source.path,
      "missing-created",
      `replaced_by target "${targetName}" cannot be ordered without created dates on both notes.`,
    );
  }
  if (target.created < source.created) {
    return unresolvedReplacedBy(
      source.path,
      "earlier",
      `replaced_by target "${targetName}" (${target.created}) is earlier than this note (${source.created}).`,
    );
  }
  return null;
}

export function replacedByFinding(input: {
  readonly source: Pick<Note, "path" | "family" | "created" | "replacedBy">;
  readonly records: readonly Note[];
  readonly table: FamilyTable;
}): ReplacedByFinding | null {
  if (input.source.replacedBy === null) return null;
  const targetKey = input.source.replacedBy.toLowerCase();
  const matches: Pick<Note, "path" | "created">[] = input.records.filter(
    (note) =>
      note.path !== input.source.path &&
      placementOf(note, input.table).kind !== "unfiled" &&
      fileNameOf(note.path).toLowerCase() === targetKey,
  );
  if (
    placementOf(input.source, input.table).kind !== "unfiled" &&
    fileNameOf(input.source.path).toLowerCase() === targetKey
  ) {
    matches.push(input.source);
  }
  return replacedByFindingFor(input.source, matches, input.table, new Set());
}
