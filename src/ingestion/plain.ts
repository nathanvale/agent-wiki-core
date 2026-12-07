import type { PushReplyData } from "../shared/item-store/push.ts";
import type { StoreEpoch } from "./batch/rules.ts";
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
  const nowFiled = stringArray(fieldOf(envelope.result.data, "nowFiled"));
  if (nowFiled.length > 0) lines.push(`Now filed: ${nowFiled.join(", ")}.`);
  lines.push(
    ...coveragePlainLines(fieldOf(envelope.result.data, "records"), "record"),
    ...coveragePlainLines(fieldOf(envelope.result.data, "parties"), "party"),
  );
  return lines;
}

type UnfinishedLine = {
  readonly category: "store" | "note" | "other";
  readonly line: string;
};

function formatUnfinishedEntry(entry: unknown): UnfinishedLine | null {
  const operationId = stringField(entry, "operationId");
  if (operationId === null) return null;
  const store = stringField(entry, "store");
  if (store !== null) {
    return { category: "store", line: `  ${operationId}: store ${store}` };
  }
  const resource = fieldOf(entry, "resource");
  const kind = stringField(resource, "kind");
  const path = stringField(resource, "path");
  if (kind !== null && path !== null) {
    return {
      category: kind === "note" ? "note" : "other",
      line: `  ${operationId}: ${kind} ${path}`,
    };
  }
  return { category: "other", line: `  ${operationId}: unknown resource` };
}

export function stateReportPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const unfinished = fieldOf(envelope.result.data, "unfinished");
  if (!Array.isArray(unfinished) || unfinished.length === 0) return [];
  const formatted = unfinished.flatMap((entry) => {
    const item = formatUnfinishedEntry(entry);
    return item === null ? [] : [item];
  });
  const lines = formatted.map((item) => item.line);
  const categories = new Set(formatted.map((item) => item.category));
  if (categories.has("store")) {
    lines.push(
      "Next step: push the same batch again to heal each unfinished push.",
    );
  }
  if (categories.has("note")) {
    lines.push(
      "Next step: check each listed note on disk by hand; rerunning the same note create supersedes it when the bytes match, and rerunning the same note file supersedes it when the bytes match and the unfiled copy is still present; otherwise it stays blocked until a qualified close exists.",
    );
  }
  if (categories.has("other")) {
    lines.push(
      "Next step: inspect each listed resource by hand before retrying.",
    );
  }
  return lines;
}
