import type { PushReplyData } from "../shared/item-store/push.ts";
import {
  refusalLine as buildRefusalLine,
  repairLine,
  splitRepair,
} from "../shared/refusal-line.ts";
import {
  formatBoundedFindingsRefusal,
  singleLine,
} from "../shared/text/rules.ts";
import type { StoreEpoch } from "./batch/rules.ts";
import type { ErasureRequestId } from "./erasure/rules.ts";
import type { PushFinding } from "./prepare.ts";

const maxRefusalMessageCharacters = 1800;

function refusalLine(causeWords: string, repair: string): string {
  const cleanCause = singleLine(causeWords);
  const cleanRepair = singleLine(repair);
  const suffix = ` ${repairLine(cleanRepair)}`;
  const full = buildRefusalLine({ problem: cleanCause, repair: cleanRepair });
  if (full.length <= maxRefusalMessageCharacters) return full;
  const budget = Math.max(0, maxRefusalMessageCharacters - suffix.length - 3);
  return buildRefusalLine({
    problem: `${cleanCause.slice(0, budget).trimEnd()}...`,
    repair: cleanRepair,
  });
}

export function ensureRefusalLine(
  message: string,
  fallbackRepair: string,
): string {
  const clean = singleLine(message);
  const split = splitRepair(clean);
  if (split !== null) {
    return refusalLine(split.problem, split.repair);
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
    `run state report to inspect the unfinished erasure, then run ingestion-batch push --wiki <root> --resume-erase ${requestId} to finish it.`,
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

export function fieldOf(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return undefined;
  return Object.entries(value).find(([entryKey]) => entryKey === key)?.[1];
}

export function stringField(value: unknown, key: string): string | null {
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
  const suffix = buildRefusalLine({
    problem: ".",
    repair:
      "fix every finding by position and kind, then push the whole batch again.",
  });
  return formatBoundedFindingsRefusal({
    prefix,
    parts,
    maxCharacters: maxRefusalMessageCharacters,
    fullSuffix: suffix,
    truncatedSuffix: suffix,
  });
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
  const logRows = fieldOf(data, "logRows");
  if (typeof logRows === "number") {
    lines.push(
      `Weekly log left untouched: ${String(logRows)} log row${logRows === 1 ? "" : "s"}.`,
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
