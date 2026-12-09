import {
  type LogRowArchetype,
  type ReferenceOptionalLogKind,
  type ReferenceRequiredLogKind,
  logKindEntry,
  parseLogKind,
} from "../../weekly-log/rules.ts";
import type { ArchetypeTable } from "../table/rules.ts";
import type { ArchetypeKindName } from "../table/text/rules.ts";

export type ResolvedLogKind =
  | {
      readonly ok: true;
      readonly kind: {
        readonly kind: "core";
        readonly name: ReferenceRequiredLogKind;
      };
      readonly requiresRefs: true;
      readonly ownerKind: boolean;
    }
  | {
      readonly ok: true;
      readonly kind: {
        readonly kind: "core";
        readonly name: ReferenceOptionalLogKind;
      };
      readonly requiresRefs: false;
      readonly ownerKind: boolean;
    }
  | {
      readonly ok: true;
      readonly kind: {
        readonly kind: "archetype";
        readonly name: ArchetypeKindName;
      };
      readonly requiresRefs: false;
      readonly ownerKind: false;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "unknown-kind"
        | "archetype-kind-requires-archetype"
        | "unknown-archetype"
        | "kind-not-defined-by-archetype";
    };

function isDeclaredArchetypeKind(
  rawKind: string,
  table: ArchetypeTable | null,
): boolean {
  if (table === null) return false;
  for (const entry of table.archetypes.values()) {
    if (entry.kinds.some((item) => item.name === rawKind)) {
      return true;
    }
  }
  return false;
}

export function resolveLogKind(input: {
  readonly rawKind: string;
  readonly archetype: LogRowArchetype;
  readonly table: ArchetypeTable | null;
}): ResolvedLogKind {
  if (input.archetype.kind === "core") {
    const core = parseLogKind(input.rawKind);
    if (core !== null) {
      const entry = logKindEntry(core);
      if (entry.requiresRefs) {
        return {
          ok: true,
          kind: { kind: "core", name: entry.kind },
          requiresRefs: true,
          ownerKind: entry.ownerKind,
        };
      }
      return {
        ok: true,
        kind: { kind: "core", name: entry.kind },
        requiresRefs: false,
        ownerKind: entry.ownerKind,
      };
    }
    return isDeclaredArchetypeKind(input.rawKind, input.table)
      ? { ok: false, reason: "archetype-kind-requires-archetype" }
      : { ok: false, reason: "unknown-kind" };
  }
  const entry = input.table?.archetypes.get(input.archetype.name);
  if (entry === undefined) {
    return { ok: false, reason: "unknown-archetype" };
  }
  const declared = entry.kinds.find((item) => item.name === input.rawKind);
  if (declared !== undefined) {
    return {
      ok: true,
      kind: { kind: "archetype", name: declared.name },
      requiresRefs: false,
      ownerKind: false,
    };
  }
  return { ok: false, reason: "kind-not-defined-by-archetype" };
}
