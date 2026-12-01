import { cloneHeaderFields } from "../note-contract/header-values/rules.ts";
import { planHeaderFieldWrites } from "../note-contract/header-write/rules.ts";
import type {
  BlockKey,
  NativeBlockHandle,
  NoteRead,
  PreflightOutcome,
  PrepareInput,
  PreparedPublication,
  RecordId,
  SectionEditEntry,
  SectionHeading,
  SurfaceFault,
  SurfaceRevision,
} from "../note-surface/rules.ts";
import { readArchetypeExtras, readFamilyTable } from "./family-table.ts";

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

export type PlanSurfaceHeaderWritesInput = {
  readonly wikiRoot: string | undefined;
  readonly familyName?: string;
  readonly unsupportedKeys?: ReadonlySet<string>;
  readonly input: PrepareInput;
};

export function planSurfaceHeaderWrites(
  options: PlanSurfaceHeaderWritesInput,
):
  | { readonly ok: true; readonly headerFields: Record<string, unknown> }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  const { wikiRoot, familyName, unsupportedKeys, input } = options;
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
  const loadedExtras =
    wikiRoot === undefined ? null : readArchetypeExtras(wikiRoot);
  if (loadedExtras !== null && !loadedExtras.ok) {
    return {
      ok: false,
      fault: {
        kind: "unavailable",
        repair: `Fix ${loadedExtras.path}: ${loadedExtras.detail}`,
      },
    };
  }
  const headerPlan = planHeaderFieldWrites({
    notePath: input.base.location.label,
    recordId: input.base.recordId,
    ...(familyName === undefined ? {} : { familyName }),
    baseHeaderFields: input.base.context.headerFields,
    writes: input.headerFields,
    commandIdentity: input.commandIdentity,
    table: loadedTable === null ? null : loadedTable.table,
    archetypeExtras: loadedExtras === null ? null : loadedExtras.table,
    ...(unsupportedKeys === undefined ? {} : { unsupportedKeys }),
  });
  if (!headerPlan.ok) {
    return {
      ok: false,
      fault: {
        kind: "invalid-edit",
        repair: headerPlan.refusal.repair,
      },
    };
  }
  return { ok: true, headerFields: headerPlan.headerFields };
}
