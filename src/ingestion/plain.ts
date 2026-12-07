import type { PushReplyData } from "../shared/item-store/push.ts";
import type { StoreEpoch } from "./batch/rules.ts";
import type { ErasureRequestId } from "./erasure/rules.ts";
import type { PushFinding } from "./prepare.ts";

const maxRefusalMessageCharacters = 1800;

function singleLine(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim();
}

function refusalLine(causeWords: string, repair: string): string {
  const cleanCause = singleLine(causeWords);
  const cleanRepair = singleLine(repair);
  const suffix = ` Repair: ${cleanRepair}`;
  const full = `${cleanCause}${suffix}`;
  if (full.length <= maxRefusalMessageCharacters) return full;
  const budget = Math.max(0, maxRefusalMessageCharacters - suffix.length - 3);
  return `${cleanCause.slice(0, budget).trimEnd()}...${suffix}`;
}

export function ensureRefusalLine(
  message: string,
  fallbackRepair: string,
): string {
  const clean = singleLine(message);
  const repairIndex = clean.lastIndexOf("Repair:");
  if (repairIndex >= 0) {
    const causeWords = clean.slice(0, repairIndex).trimEnd();
    const repair = clean.slice(repairIndex + "Repair:".length).trim();
    return refusalLine(causeWords, repair);
  }
  return refusalLine(clean, fallbackRepair);
}

type PushStateRefusalCause =
  | "DOMAIN_INGESTION_HELD"
  | "DOMAIN_INGESTION_UNRESOLVED"
  | "DOMAIN_INGESTION_UNAVAILABLE";

const pushStateRefusalCopy: Readonly<
  Record<
    PushStateRefusalCause,
    { readonly cause: string; readonly repair: string }
  >
> = {
  DOMAIN_INGESTION_HELD: {
    cause: "Another push to this item store is already running.",
    repair:
      "wait for the running push to finish, or run state report to inspect it.",
  },
  DOMAIN_INGESTION_UNRESOLVED: {
    cause:
      "An earlier push to this item store never finished and could not be healed.",
    repair:
      "run state report to inspect the earlier unfinished push before retrying.",
  },
  DOMAIN_INGESTION_UNAVAILABLE: {
    cause: "The tool's state folder cannot accept a change.",
    repair:
      "check permissions and layout of the tool's state folder, then retry.",
  },
};

export function pushStateRefusalMessage(cause: PushStateRefusalCause): string {
  const copy = pushStateRefusalCopy[cause];
  return refusalLine(copy.cause, copy.repair);
}

export function pushStoppedRefusalMessage(): string {
  return refusalLine(
    "The push stopped before writing to the item store.",
    "check permissions and layout of the tool's state folder, then retry.",
  );
}

export function pushUnconfirmedRefusalMessage(): string {
  return refusalLine(
    "The push started and its receipt could not be read back.",
    "run state report to inspect the unfinished push, then push the same batch again: an identical re-send is harmless and heals the earlier push.",
  );
}

export function erasureUnconfirmedRefusalText(
  requestId: ErasureRequestId,
): string {
  return refusalLine(
    "The erasure started and its completion could not be read back.",
    `run state report to inspect the unfinished erasure, then run ingestion-batch push --resume-erase ${requestId} to finish it.`,
  );
}

export function erasurePrePrepareRefusalText(
  storeMessage: string,
  mode: "erase" | "resume-erase",
): string {
  const normalized = ensureRefusalLine(
    storeMessage,
    mode === "erase"
      ? "correct the item store problem named above and retry the original --erase command."
      : "correct the item store problem named above and retry the --resume-erase command.",
  );
  if (mode !== "erase" || normalized.includes("--erase")) {
    return normalized;
  }
  return `${normalized} Retry the original --erase command once resolved.`;
}

export function epochStaleRefusalText(storeEpoch: StoreEpoch): string {
  return refusalLine(
    `The batch's storeEpoch does not match the item store's current store epoch (${String(storeEpoch)}) because the store was changed by an erasure.`,
    `the connector must re-export from the source at store epoch ${String(storeEpoch)} before pushing again.`,
  );
}

export function stateReportRefusalMessage(reason: string): string {
  const cause =
    reason === "corrupt"
      ? "The tool's state folder is corrupt."
      : reason === "unreadable"
        ? "The tool's state folder cannot be read."
        : "The tool's state folder cannot be used.";
  return refusalLine(
    cause,
    "check permissions and files in the tool's state folder, then run state report again.",
  );
}

function fieldOf(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return undefined;
  return Object.entries(value).find(([entryKey]) => entryKey === key)?.[1];
}

function stringField(value: unknown, key: string): string | null {
  const field = fieldOf(value, key);
  return typeof field === "string" ? field : null;
}

function stringArray(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): boolean => typeof entry === "string")
    .map(String);
}

function formatGaps(rawGaps: unknown): string {
  if (!Array.isArray(rawGaps) || rawGaps.length === 0)
    return "no coverage gaps";
  const formatted = rawGaps
    .map((gap) => {
      const from = stringField(gap, "from");
      const through = stringField(gap, "through");
      return from !== null && through !== null ? `${from} to ${through}` : null;
    })
    .filter((entry) => entry !== null);
  return formatted.length === 0
    ? "no coverage gaps"
    : `coverage gaps: ${formatted.join(", ")}`;
}

export function pushSuccessMessage(
  reply: PushReplyData,
  coverageAdded: number,
): string {
  if (
    reply.added === 0 &&
    reply.revised === 0 &&
    reply.retracted === 0 &&
    coverageAdded === 0
  ) {
    if (reply.unchanged > 0)
      return `Nothing new: all ${String(reply.unchanged)} item${reply.unchanged === 1 ? " was" : "s were"} already stored.`;
    return "Nothing new: the batch was already stored.";
  }
  const retractionPart =
    reply.retracted > 0 ? `, ${String(reply.retracted)} retracted` : "";
  return `Stored the batch: ${String(reply.added)} added, ${String(reply.revised)} revised, ${String(reply.unchanged)} unchanged${retractionPart}.`;
}

export function batchRefusedMessage(findings: readonly PushFinding[]): string {
  const parts = findings.map((finding) =>
    finding.id === undefined
      ? `${finding.position} (${finding.kind})`
      : `${finding.position} (${finding.kind}, id ${finding.id})`,
  );
  const prefix = `The batch was refused with ${String(findings.length)} finding${findings.length === 1 ? "" : "s"}: `;
  const repair =
    "Repair: fix every finding by position and kind, then push the whole batch again.";
  const full = `${prefix}${parts.join("; ")}. ${repair}`;
  if (full.length <= maxRefusalMessageCharacters) return full;
  const included: string[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (part === undefined) continue;
    const candidate = [...included, part];
    const remaining = parts.length - candidate.length;
    const tail =
      remaining > 0
        ? `; and ${String(remaining)} more (use --json for all). ${repair}`
        : `. ${repair}`;
    if (
      `${prefix}${candidate.join("; ")}${tail}`.length >
      maxRefusalMessageCharacters
    )
      break;
    included.push(part);
  }
  const omitted = parts.length - included.length;
  if (included.length === 0)
    return `${prefix}and ${String(omitted)} more (use --json for all). ${repair}`;
  return `${prefix}${included.join("; ")}; and ${String(omitted)} more (use --json for all). ${repair}`;
}

function coveragePlainLines(
  entries: unknown,
  subjectField: "record" | "party",
): readonly string[] {
  if (!Array.isArray(entries)) return [];
  const lines: string[] = [];
  for (const entry of entries) {
    const label = stringField(entry, subjectField);
    if (label === null) continue;
    const coveredTo = stringField(entry, "coveredTo") ?? "none";
    const gaps = formatGaps(fieldOf(entry, "coverageGaps"));
    lines.push(`  ${label}: covered to ${coveredTo} (${gaps})`);
  }
  return lines;
}

function erasurePlainLines(data: unknown): readonly string[] {
  const phases = stringArray(fieldOf(data, "phasesCompleted"));
  const steps = stringArray(fieldOf(data, "remainingOwnerSteps"));
  if (phases.length === 0 && steps.length === 0) return [];
  const lines: string[] = [];
  if (phases.length > 0) {
    lines.push(`Phases completed: ${phases.join(", ")}.`);
  }
  const noteCounts = fieldOf(data, "noteCounts");
  const chapters = fieldOf(noteCounts, "chapters");
  const claims = fieldOf(noteCounts, "claims");
  if (typeof chapters === "number" && typeof claims === "number") {
    lines.push(
      `Note left untouched: ${String(chapters)} chapter${chapters === 1 ? "" : "s"}, ${String(claims)} claim${claims === 1 ? "" : "s"}.`,
    );
  }
  if (steps.length > 0) {
    lines.push("Remaining owner steps:");
    for (const step of steps) {
      lines.push(`  - ${step}`);
    }
  }
  return lines;
}

export function pushPlainLines(envelope: {
  readonly result: {
    readonly data: unknown;
    readonly superseded?: readonly string[];
  };
}): readonly string[] {
  const lines: string[] = [];
  const superseded = stringArray(envelope.result.superseded);
  if (superseded.length > 0)
    lines.push(
      `Closed earlier unfinished push${superseded.length === 1 ? "" : "es"}: ${superseded.join(", ")}.`,
    );
  const erasureLines = erasurePlainLines(envelope.result.data);
  if (erasureLines.length > 0) {
    return [...lines, ...erasureLines];
  }
  const nowFiled = stringArray(fieldOf(envelope.result.data, "nowFiled"));
  if (nowFiled.length > 0) lines.push(`Now filed: ${nowFiled.join(", ")}.`);
  lines.push(
    ...coveragePlainLines(fieldOf(envelope.result.data, "records"), "record"),
    ...coveragePlainLines(fieldOf(envelope.result.data, "parties"), "party"),
  );
  return lines;
}

type UnfinishedCommandKind = "push" | "chapter-apply" | "note" | "other";

export function stateCommandKind(
  commandIdentity: string,
): UnfinishedCommandKind {
  if (commandIdentity.endsWith(".ingestion-batch.push")) return "push";
  if (commandIdentity.endsWith(".chapter.apply")) return "chapter-apply";
  if (
    commandIdentity.endsWith(".note.create") ||
    commandIdentity.endsWith(".note.file")
  ) {
    return "note";
  }
  return "other";
}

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
    case "chapter-apply":
      return resourceOrFallbackLabel(kind, path, "unknown wiki");
    case "note":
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

export function stateReportPlainLines(envelope: {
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
    lines.push(
      "Next step: push the same batch again to heal each unfinished push.",
    );
  }
  for (const step of resumeStepsById.values()) {
    lines.push(step);
  }
  if (nonErasureCategories.has("chapter-apply")) {
    lines.push(
      "Next step: run the same chapter apply command again with the same draft, or rerun chapter apply --repair.",
    );
  }
  if (nonErasureCategories.has("note")) {
    lines.push(
      "Next step: check each listed note on disk by hand; rerunning the same note create supersedes it when the bytes match, and rerunning the same note file supersedes it when the bytes match and the unfiled copy is still present; otherwise it stays blocked until a qualified close exists.",
    );
  }
  if (nonErasureCategories.has("other")) {
    lines.push(
      "Next step: inspect each listed resource by hand before retrying.",
    );
  }
  return lines;
}
