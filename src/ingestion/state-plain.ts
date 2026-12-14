import { fieldOf, stringField } from "./plain.ts";
import { stateCommandKind, unfinishedNextSteps } from "./state-report/rules.ts";
import type { UnfinishedCommandKind } from "./state-report/rules.ts";

type UnfinishedErasure = {
  readonly requestId: string;
  readonly storeId: string | null;
};

type UnfinishedLine = {
  readonly category: UnfinishedCommandKind;
  readonly line: string;
  readonly erasure: UnfinishedErasure | null;
};

function storeIdFromStoreText(store: string | null): string | null {
  if (store === null || store.length === 0) return null;
  const slashIndex = Math.max(store.lastIndexOf("/"), store.lastIndexOf("\\"));
  const file = slashIndex >= 0 ? store.slice(slashIndex + 1) : store;
  if (file.length === 0) return null;
  const suffix = ".sqlite";
  return file.endsWith(suffix) && file.length > suffix.length
    ? file.slice(0, -suffix.length)
    : file;
}

function resumeStepKey(storeId: string | null, requestId: string): string {
  return JSON.stringify([storeId, requestId]);
}

function resourceOrFallbackLabel(
  kind: string | null,
  path: string | null,
  fallback: string,
): string {
  return kind !== null && path !== null ? `${kind} ${path}` : fallback;
}

function unfinishedTargetLabel(
  category: UnfinishedCommandKind,
  store: string | null,
  kind: string | null,
  path: string | null,
): string {
  switch (category) {
    case "push":
      return store !== null ? `store ${store}` : "unknown store";
    case "reflection-add":
    case "chapter-apply":
    case "chapter-reopen":
    case "weekly-log-apply":
    case "brief-refresh":
      return resourceOrFallbackLabel(kind, path, "unknown wiki");
    case "note":
    case "note-edit":
      return resourceOrFallbackLabel(kind, path, "unknown note");
    case "other":
      return store !== null
        ? `store ${store}`
        : resourceOrFallbackLabel(kind, path, "unknown resource");
    default: {
      const unhandled: never = category;
      return unhandled;
    }
  }
}

function formatUnfinishedEntry(entry: unknown): UnfinishedLine | null {
  const operationId = stringField(entry, "operationId");
  if (operationId === null) return null;
  const commandIdentity = stringField(entry, "commandIdentity") ?? "";
  const category = stateCommandKind(commandIdentity);
  const store = stringField(entry, "store");
  const resource = fieldOf(entry, "resource");
  const target = unfinishedTargetLabel(
    category,
    store,
    stringField(resource, "kind"),
    stringField(resource, "path"),
  );
  const erasure = fieldOf(entry, "erasure");
  const erasureRequestId = stringField(erasure, "requestId");
  const erasurePhase = stringField(erasure, "phase");
  if (erasureRequestId !== null) {
    const scope = fieldOf(entry, "scope");
    const erasureStoreId =
      stringField(entry, "storeId") ??
      stringField(scope, "storeId") ??
      storeIdFromStoreText(store);
    const phaseNote = erasurePhase === null ? "" : ` (erasure ${erasurePhase})`;
    return {
      category,
      line: `  ${operationId}: ${target}${phaseNote}`,
      erasure: { requestId: erasureRequestId, storeId: erasureStoreId },
    };
  }
  return {
    category,
    line: `  ${operationId}: ${target}`,
    erasure: null,
  };
}

function appendPendingErasureLines(
  pendingErasures: unknown,
  lines: string[],
  resumeStepsById: Map<string, string>,
): void {
  if (!Array.isArray(pendingErasures)) return;
  for (const entry of pendingErasures) {
    const storeId = stringField(entry, "storeId");
    const requestId = stringField(entry, "requestId");
    if (storeId === null || requestId === null) continue;
    const phaseText = stringField(entry, "phase") ?? "pending";
    lines.push(
      `  store ${storeId}: pending erasure (${phaseText}, request ${requestId})`,
    );
    resumeStepsById.set(
      resumeStepKey(storeId, requestId),
      `Next step: run ingestion-batch push --resume-erase ${requestId} with --wiki for the wiki that owns store ${storeId}.`,
    );
  }
}

function appendStoreConditionLines(
  storeConditions: unknown,
  lines: string[],
): void {
  if (!Array.isArray(storeConditions)) return;
  for (const entry of storeConditions) {
    const storeId = stringField(entry, "storeId");
    const condition = stringField(entry, "condition");
    if (storeId === null || condition === null) continue;
    const message = stringField(entry, "message");
    lines.push(
      `  store ${storeId}: ${condition}${message === null ? "" : ` (${message})`}`,
    );
  }
}

function appendStoreScanLines(
  data: unknown,
  lines: string[],
  resumeStepsById: Map<string, string>,
): void {
  appendPendingErasureLines(
    fieldOf(data, "pendingErasures"),
    lines,
    resumeStepsById,
  );
  appendStoreConditionLines(fieldOf(data, "storeConditions"), lines);
}

const laterKinds: readonly UnfinishedCommandKind[] = [
  "chapter-apply",
  "chapter-reopen",
  "weekly-log-apply",
  "brief-refresh",
  "note",
  "note-edit",
  "other",
];

export function statePlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = envelope.result.data;
  const unfinished = fieldOf(data, "unfinished");
  const formatted = Array.isArray(unfinished)
    ? unfinished.flatMap((entry) => {
        const item = formatUnfinishedEntry(entry);
        return item === null ? [] : [item];
      })
    : [];
  const lines = formatted.map((item) => item.line);
  const resumeStepsById = new Map<string, string>();
  const nonErasureCategories = new Set<UnfinishedCommandKind>();
  for (const item of formatted) {
    if (item.erasure !== null) {
      const ownerTarget =
        item.erasure.storeId === null
          ? "that store"
          : `store ${item.erasure.storeId}`;
      resumeStepsById.set(
        resumeStepKey(item.erasure.storeId, item.erasure.requestId),
        `Next step: run ingestion-batch push --resume-erase ${item.erasure.requestId} with --wiki for the wiki that owns ${ownerTarget}.`,
      );
    } else {
      nonErasureCategories.add(item.category);
    }
  }
  appendStoreScanLines(data, lines, resumeStepsById);
  if (nonErasureCategories.has("push")) {
    lines.push(unfinishedNextSteps.push);
  }
  if (nonErasureCategories.has("reflection-add")) {
    lines.push(unfinishedNextSteps["reflection-add"]);
  }
  for (const step of resumeStepsById.values()) {
    lines.push(step);
  }
  for (const category of laterKinds) {
    if (nonErasureCategories.has(category)) {
      lines.push(unfinishedNextSteps[category]);
    }
  }
  return lines;
}
