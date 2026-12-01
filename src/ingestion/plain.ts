import type { PushReplyData } from "../shared/item-store/push.ts";
import type { PushFinding } from "./prepare.ts";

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

export function pushSuccessMessage(reply: PushReplyData): string {
  if (reply.added === 0 && reply.revised === 0 && reply.unchanged > 0)
    return `Nothing new: all ${String(reply.unchanged)} item${reply.unchanged === 1 ? " was" : "s were"} already stored.`;
  return `Stored the batch: ${String(reply.added)} added, ${String(reply.revised)} revised, ${String(reply.unchanged)} unchanged.`;
}

export function batchRefusedMessage(findings: readonly PushFinding[]): string {
  const parts = findings.map((finding) =>
    finding.id === undefined
      ? `${finding.position} (${finding.kind})`
      : `${finding.position} (${finding.kind}, id ${finding.id})`,
  );
  return `The batch was refused with ${String(findings.length)} finding${findings.length === 1 ? "" : "s"}: ${parts.join("; ")}. Repair: fix every finding by position and kind, then push the whole batch again.`;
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
  const records = fieldOf(envelope.result.data, "records");
  if (!Array.isArray(records)) return lines;
  for (const entry of records) {
    const record = stringField(entry, "record");
    if (record === null) continue;
    const coveredTo = stringField(entry, "coveredTo") ?? "none";
    const gaps = formatGaps(fieldOf(entry, "coverageGaps"));
    lines.push(`  ${record}: covered to ${coveredTo} (${gaps})`);
  }
  return lines;
}

export function stateReportPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const unfinished = fieldOf(envelope.result.data, "unfinished");
  if (!Array.isArray(unfinished) || unfinished.length === 0) return [];
  const lines: string[] = [];
  for (const entry of unfinished) {
    const operationId = stringField(entry, "operationId");
    if (operationId === null) continue;
    const store = stringField(entry, "store") ?? "unknown store";
    lines.push(`  ${operationId}: store ${store}`);
  }
  lines.push(
    "Next step: push the same batch again to heal each unfinished push.",
  );
  return lines;
}
