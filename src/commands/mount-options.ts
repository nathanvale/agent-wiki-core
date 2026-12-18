import type { IngestionDeclarations } from "../ingestion/rules.ts";
import { wikiHighestLevelOf } from "../relationship/privacy/rules.ts";
import type { RelationshipSettings } from "../relationship/settings/rules.ts";
import type { CalendarSettings } from "../shared/calendar/rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

export function mountError(problem: string, repair: string): Error {
  return new Error(refusalLine({ problem, repair }));
}

export function calendarSettingsFrom(options: {
  readonly calendar?: {
    readonly timeZone?: string;
    readonly clock?: CalendarSettings["calendarClock"];
  };
  readonly family?: { readonly clock?: CalendarSettings["familyClock"] };
  readonly ingestion?: { readonly clock?: CalendarSettings["ingestionClock"] };
  readonly relationship?: {
    readonly timeZone?: string;
    readonly clock?: CalendarSettings["relationshipClock"];
  };
}): CalendarSettings {
  if (
    options.calendar !== undefined &&
    (typeof options.calendar !== "object" ||
      options.calendar === null ||
      Array.isArray(options.calendar))
  ) {
    throw mountError(
      "Invalid calendar option: calendar must be an object.",
      "pass an object with optional timeZone and clock fields as calendar, or omit it.",
    );
  }
  return {
    calendarTimeZone: options.calendar?.timeZone,
    relationshipTimeZone: options.relationship?.timeZone,
    calendarClock: options.calendar?.clock,
    familyClock: options.family?.clock,
    ingestionClock: options.ingestion?.clock,
    relationshipClock: options.relationship?.clock,
    zone:
      options.ingestion !== undefined && options.relationship !== undefined
        ? "required"
        : "optional",
  };
}

export function assertStrictestIngestionKinds(
  ingestion: IngestionDeclarations,
  relationship: RelationshipSettings | undefined,
): void {
  const hasStrictestKind = Object.values(ingestion.kinds).some(
    (kind) => kind.holds === "strictest",
  );
  if (!hasStrictestKind) return;
  if (relationship === undefined) {
    throw mountError(
      'Invalid ingestion declarations: an item kind with holds "strictest" requires a wiki that may hold strictest notes, but relationship settings are not enabled.',
      'remove holds "strictest" from this wiki\'s ingestion declarations, or enable relationship with highestLevel "strictest" on a note surface whose SurfaceProfile.highestLevel is "strictest".',
    );
  }
  const highestLevel = wikiHighestLevelOf(relationship);
  if (highestLevel !== "strictest") {
    throw mountError(
      `Invalid ingestion declarations: an item kind with holds "strictest" requires a wiki that may hold strictest notes, but wiki highest level is "${highestLevel}".`,
      'remove holds "strictest" from this wiki\'s ingestion declarations, or raise relationship.highestLevel to "strictest" on a note surface whose SurfaceProfile.highestLevel is "strictest".',
    );
  }
}
