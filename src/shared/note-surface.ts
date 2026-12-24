import { basename, dirname, isAbsolute } from "node:path";
import type { FamilyTable } from "../family-table/rules.ts";
import { cloneHeaderFields } from "../note-contract/header-values/rules.ts";
import { planHeaderFieldWrites } from "../note-contract/header-write/rules.ts";
import type {
  BlockKey,
  NativeBlockHandle,
  NoteRead,
  NoteSurfaceFactory,
  PreflightOutcome,
  PrepareInput,
  PreparedPublication,
  RecordId,
  RecordListEntry,
  SectionEditEntry,
  SectionHeading,
  SurfaceFault,
  SurfaceRevision,
} from "../note-surface/rules.ts";
import {
  familyFieldNamesOf,
  readArchetypeTable,
  readFamilyTable,
} from "./family-table.ts";
import { readRecords } from "./markdown-files.ts";
import type { Note } from "./rules.ts";
import { WikiReadRefusal, wikiReadRepairText } from "./wiki-read.ts";
import { hasRepair, refusalLine } from "./refusal-line.ts";

const temporaryNamePattern = /^\.[^/]+\.[A-Za-z0-9_-]+\.tmp$/;

export function wikiRecordsFor(wikiRoot: string): readonly Note[] {
  return readRecords(wikiRoot);
}

export function savedNameFor(
  relativePath: string,
  operationId: string,
): string {
  const safeOperation = [...Buffer.from(operationId, "utf8")]
    .map((byte) => {
      const character = String.fromCodePoint(byte);
      return /^[A-Za-z0-9-]$/.test(character)
        ? character
        : `_${byte.toString(16).padStart(2, "0")}`;
    })
    .join("");
  const folder = dirname(relativePath);
  const name = `.${basename(relativePath)}.${safeOperation}.tmp`;
  return folder === "." ? name : `${folder}/${name}`;
}

export function isSavedName(savedName: string): boolean {
  return (
    !isAbsolute(savedName) && temporaryNamePattern.test(basename(savedName))
  );
}

export function surfaceRefusalMessage(fault: SurfaceFault): string {
  if (hasRepair(fault.repair)) {
    return fault.repair;
  }
  return refusalLine({
    problem: `Note surface refused (${fault.kind}).`,
    repair: `${fault.repair}`,
  });
}

export async function listSurfaceRecords(
  noteSurface: NoteSurfaceFactory,
  wikiRoot: string,
  families: readonly string[],
): Promise<
  | { readonly kind: "ok"; readonly entries: readonly RecordListEntry[] }
  | { readonly kind: "refused"; readonly message: string }
> {
  const surface = noteSurface({ wikiRoot, families });
  const entries: RecordListEntry[] = [];
  for await (const entry of surface.list()) {
    if (entry.kind === "refused" && entry.recordId === null) {
      return { kind: "refused", message: surfaceRefusalMessage(entry.fault) };
    }
    entries.push(entry);
  }
  return { kind: "ok", entries };
}

export function readErrorSurfaceFault(
  error: unknown,
  fallback: string,
): SurfaceFault {
  if (error instanceof WikiReadRefusal) {
    return {
      kind: "unavailable",
      repair: refusalLine({
        problem: `${error.path} cannot be read (${error.reason}).`,
        repair: `${wikiReadRepairText}`,
      }),
    };
  }
  const detail = error instanceof Error ? error.message : fallback;
  const cause = detail.endsWith(".") ? detail : `${detail}.`;
  return {
    kind: "unavailable",
    repair: refusalLine({
      problem: `${cause}`,
      repair: `${wikiReadRepairText}`,
    }),
  };
}

export function familyTableOrFault(
  wikiRoot: string,
):
  | { readonly ok: true; readonly table: FamilyTable }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  let loaded: ReturnType<typeof readFamilyTable>;
  try {
    loaded = readFamilyTable(wikiRoot);
  } catch (error) {
    return {
      ok: false,
      fault: readErrorSurfaceFault(error, "Could not read family-table.json."),
    };
  }
  if (!loaded.ok) {
    return {
      ok: false,
      fault: {
        kind: "unavailable",
        repair: refusalLine({
          problem: `${loaded.path}: ${loaded.detail}`,
          repair:
            "create or fix family-table.json at the wiki root and run the command again.",
        }),
      },
    };
  }
  return { ok: true, table: loaded.table };
}

type HandleBindingRevision = {
  readonly revision: SurfaceRevision;
};

type PreparedPlanTarget = {
  readonly recordId: RecordId;
  readonly section: SectionHeading;
};

type PreflightPlanState =
  | { readonly kind: "ok" }
  | { readonly kind: "missing"; readonly repair: string }
  | { readonly kind: "unavailable"; readonly repair: string }
  | { readonly kind: "refused"; readonly fault: SurfaceFault }
  | { readonly kind: "conflict" };

export function asyncIterableFrom<Item>(
  items: readonly Item[],
): AsyncIterable<Item> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<Item> {
      let index = 0;
      return {
        next(): Promise<IteratorResult<Item>> {
          if (index >= items.length) {
            return Promise.resolve({ done: true, value: undefined });
          }
          const value = items[index];
          index += 1;
          if (value === undefined) {
            return Promise.resolve({ done: true, value: undefined });
          }
          return Promise.resolve({ done: false, value });
        },
      };
    },
  };
}

export function validateKeepHandle<Binding extends HandleBindingRevision>(
  entry: Extract<SectionEditEntry, { readonly kind: "keep" }>,
  base: Pick<NoteRead, "revision" | "section">,
  handleMap: WeakMap<NativeBlockHandle, Binding>,
  keyOf: (binding: Binding) => BlockKey,
):
  | { readonly ok: true; readonly binding: Binding; readonly key: BlockKey }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  const binding = handleMap.get(entry.block.handle);
  if (binding === undefined || binding.revision !== base.revision) {
    return {
      ok: false,
      fault: {
        kind: "invalid-edit",
        repair: `Keep entries must use handles from the base NoteRead for "${base.section}".`,
      },
    };
  }
  const bindingKey = keyOf(binding);
  if (entry.block.key !== bindingKey) {
    return {
      ok: false,
      fault: {
        kind: "invalid-edit",
        repair: `Keep entry key "${entry.block.key}" does not match its base block key "${bindingKey}" in "${base.section}".`,
      },
    };
  }
  return { ok: true, binding, key: bindingKey };
}

export function preflightPreparedPlan<Plan extends PreparedPlanTarget>(
  prepared: PreparedPublication,
  preparedMap: WeakMap<PreparedPublication, Plan>,
  signal: AbortSignal | undefined,
  checkPlan: (plan: Plan) => PreflightPlanState,
): Promise<PreflightOutcome> {
  if (signal?.aborted === true) {
    return Promise.resolve({
      kind: "refused",
      fault: {
        kind: "unavailable",
        repair: "Retry preflight without an aborted signal.",
      },
    });
  }
  const plan = preparedMap.get(prepared);
  if (plan === undefined) {
    return Promise.resolve({
      kind: "refused",
      fault: {
        kind: "invalid-edit",
        repair: "Prepare the publication on this surface before preflight.",
      },
    });
  }
  const state = checkPlan(plan);
  if (state.kind === "missing") {
    return Promise.resolve({
      kind: "refused",
      fault: {
        kind: "missing-record",
        repair: state.repair,
      },
    });
  }
  if (state.kind === "unavailable") {
    return Promise.resolve({
      kind: "refused",
      fault: {
        kind: "unavailable",
        repair: state.repair,
      },
    });
  }
  if (state.kind === "refused") {
    return Promise.resolve({
      kind: "refused",
      fault: state.fault,
    });
  }
  if (state.kind === "conflict") {
    return Promise.resolve({
      kind: "refused",
      fault: {
        kind: "conflict",
        repair: `Re-read "${plan.section}" on "${plan.recordId}" and prepare the edit again.`,
      },
    });
  }
  return Promise.resolve({ kind: "ok" });
}

export type SurfaceHeaderPlan =
  | { readonly ok: true; readonly headerFields: Record<string, unknown> }
  | { readonly ok: false; readonly fault: SurfaceFault };

export function planSurfaceHeaderWrites(
  wikiRoot: string | undefined,
  input: PrepareInput,
  options: {
    readonly familyName?: string;
    readonly unsupportedKeys?: ReadonlySet<string>;
  } = {},
): SurfaceHeaderPlan {
  if (input.headerFields.length === 0) {
    return {
      ok: true,
      headerFields: cloneHeaderFields(input.base.context.headerFields),
    };
  }
  const loadedTable = wikiRoot === undefined ? null : readFamilyTable(wikiRoot);
  if (loadedTable !== null && !loadedTable.ok) {
    return {
      ok: false,
      fault: {
        kind: "unavailable",
        repair: `Fix ${loadedTable.path}: ${loadedTable.detail}`,
      },
    };
  }
  const loadedArchetypes =
    wikiRoot === undefined
      ? null
      : readArchetypeTable(
          wikiRoot,
          loadedTable === null
            ? {}
            : { familyFieldNames: familyFieldNamesOf(loadedTable.table) },
        );
  if (loadedArchetypes !== null && loadedArchetypes.kind === "invalid") {
    return {
      ok: false,
      fault: {
        kind: "unavailable",
        repair: `Fix archetypes.json: ${loadedArchetypes.findings[0].detail}`,
      },
    };
  }
  const headerPlan = planHeaderFieldWrites({
    notePath: input.base.location.label,
    ...(options.familyName === undefined
      ? {}
      : { familyName: options.familyName }),
    baseHeaderFields: input.base.context.headerFields,
    writes: input.headerFields,
    writer: { kind: "command", commandIdentity: input.commandIdentity },
    table: loadedTable === null ? null : loadedTable.table,
    archetypeTable:
      loadedArchetypes !== null && loadedArchetypes.kind === "valid"
        ? loadedArchetypes.table
        : null,
    ...(options.unsupportedKeys === undefined
      ? {}
      : { unsupportedKeys: options.unsupportedKeys }),
  });
  if (!headerPlan.ok) {
    return {
      ok: false,
      fault: { kind: "invalid-edit", repair: headerPlan.refusal.repair },
    };
  }
  return { ok: true, headerFields: headerPlan.headerFields };
}
