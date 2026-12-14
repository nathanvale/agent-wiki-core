import { z } from "zod";
import { textOrder } from "../../../shared/text/rules.ts";
import { ingestionLimits } from "../../rules.ts";

const knownBatchFindingKinds = [
  "version",
  "shape",
  "unknown-key",
  "undeclared-source",
  "undeclared-kind",
  "undeclared-channel",
  "undeclared-family",
  "text-not-allowed",
  "text-not-own-words",
  "text-too-long",
  "too-many-items",
  "window-order",
  "record-not-listed",
  "locator-prefix",
  "locator-scheme",
  "outside-window",
  "duplicate-id",
  "duplicate-record",
  "duplicate-party",
  "item-subject",
  "no-subject",
  "party-not-listed",
  "contact-value",
  "instant",
  "refers-to-order",
  "retraction-subject",
  "consent-missing",
  "undated-party",
] as const;

export type BatchFindingKind = (typeof knownBatchFindingKinds)[number];

type LaterBatchFindingKind = string & Record<never, never>;

export type BatchFinding = {
  readonly position: string;
  readonly kind: BatchFindingKind | LaterBatchFindingKind;
  readonly id?: string;
};

export type Path = readonly (string | number)[];

export type BatchFindingEntry = {
  readonly path: Path;
  readonly kind: BatchFindingKind;
};

export const parserOnlyKind = "parserOnlyKind";

type Issue = z.core.$ZodIssue;

const knownKindSchema = z.enum(knownBatchFindingKinds);

function isInstantPath(path: Path): boolean {
  const [first, second, third, fourth] = path;
  if (path.length === 2 && first === "window")
    return second === "from" || second === "through";
  if (path.length === 3 && first === "items")
    return third === "occurred" || third === "createdAt";
  if (path.length === 4 && first === "items") {
    if (third === "due") return fourth === "at" || fourth === "day";
    if (third === "completion") return fourth === "at";
  }
  return false;
}

function structuralKind(issue: Issue, path: Path): BatchFindingKind {
  const [first] = path;
  const last = path.at(-1);
  if (issue.code === "unrecognized_keys") return "unknown-key";
  if (first === "version") return "version";
  if (isInstantPath(path)) return "instant";
  if (
    issue.code === "too_big" &&
    path.length === 1 &&
    (last === "items" || last === "retractions")
  )
    return "too-many-items";
  if (issue.code === "too_big" && last === "text") return "text-too-long";
  return "shape";
}

function pathOf(issue: Issue): Path {
  return issue.path.map((step) =>
    typeof step === "number" ? step : String(step),
  );
}

export function batchFindingEntryFrom(zodFinding: Issue): BatchFindingEntry {
  const path = pathOf(zodFinding);
  if (zodFinding.code !== "custom")
    return { path, kind: structuralKind(zodFinding, path) };
  const kind = knownKindSchema.safeParse(zodFinding.params?.[parserOnlyKind]);
  return { path, kind: kind.success ? kind.data : "shape" };
}

function entryIndexOf(path: Path): {
  readonly section: "items" | "retractions";
  readonly index: number;
} | null {
  const [first, second] = path;
  if (
    (first === "items" || first === "retractions") &&
    typeof second === "number"
  ) {
    return { section: first, index: second };
  }
  return null;
}

function samePlace(left: BatchFindingEntry, right: BatchFindingEntry): boolean {
  return left.path.join(".") === right.path.join(".");
}

export function fieldsOf(value: unknown): ReadonlyMap<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? new Map(Object.entries(value))
    : new Map();
}

export function listOf(value: unknown): readonly unknown[] | null {
  return Array.isArray(value) ? value : null;
}

export function selectBatchFindings(
  found: readonly BatchFindingEntry[],
  raw: unknown,
): BatchFindingEntry[] {
  const batch = fieldsOf(raw);
  const items = listOf(batch.get("items")) ?? [];
  const retractions = listOf(batch.get("retractions")) ?? [];
  const examineItems = items.length <= ingestionLimits.items;
  const examineRetractions =
    items.length + retractions.length <= ingestionLimits.items;
  const refusedText = found.filter(
    (each) =>
      each.kind === "text-not-allowed" || each.kind === "text-not-own-words",
  );
  return found.filter((each) => {
    const entry = entryIndexOf(each.path);
    if (entry?.section === "items" && !examineItems) return false;
    if (entry?.section === "retractions" && !examineRetractions) return false;
    return !(
      each.kind === "text-too-long" &&
      refusedText.some((refused) => samePlace(refused, each))
    );
  });
}

export function orderFindingPaths(left: Path, right: Path): number {
  for (let step = 0; step < Math.min(left.length, right.length); step += 1) {
    const a = left[step] ?? "";
    const b = right[step] ?? "";
    if (a === b) continue;
    if (typeof a === "number" && typeof b === "number") return a - b;
    return textOrder(String(a), String(b));
  }
  return left.length - right.length;
}

export function findingOf(
  found: BatchFindingEntry,
  raw: unknown,
  cleanEntryId: (
    raw: unknown,
    section: "items" | "retractions",
    index: number,
  ) => string | null,
): BatchFinding {
  const entry = entryIndexOf(found.path);
  const id =
    entry === null ? null : cleanEntryId(raw, entry.section, entry.index);
  return {
    position: found.path.length === 0 ? "$" : found.path.join("."),
    kind: found.kind,
    ...(id === null ? {} : { id }),
  };
}
