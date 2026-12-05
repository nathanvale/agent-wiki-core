import {
  ingestionStringShapes,
  isCountNameWord,
} from "../../ingestion/rules.ts";
import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import { isValidTimeZone } from "../../shared/local-day/rules.ts";

type DeclaredSourceMap = ReadonlyMap<
  string,
  IngestionDeclarations["sources"][string]
>;

export type RelationshipSettings = {
  readonly sectionHeading: string;
  readonly labelWords: readonly string[];
  readonly toneWords: readonly string[];
  readonly writtenSources: readonly string[];
  readonly emptyHeadings: readonly string[];
  readonly timeZone?: string;
  readonly reflectionSource?: string;
  readonly chapterLength?: "monthly" | "quarterly";
  readonly clock?: () => Date;
};

const sourceNamePattern = new RegExp(ingestionStringShapes.name);

function stringArrayFault(
  value: unknown,
  field: string,
  entryKind: string,
): string | null {
  if (!Array.isArray(value)) return `${field} must be a list of strings`;
  for (const entry of value) {
    if (typeof entry !== "string") return `${field} must hold strings only`;
    if (entry.trim() === "") return `a ${field} ${entryKind} entry is blank`;
  }
  return null;
}

function sectionHeadingFault(sectionHeading: unknown): string | null {
  if (typeof sectionHeading !== "string") {
    return "sectionHeading must be a string";
  }
  if (sectionHeading.trim() === "") return "sectionHeading is blank";
  if (sectionHeading.trim() !== sectionHeading) {
    return "sectionHeading must not carry surrounding whitespace";
  }
  return null;
}

function writtenSourcesFault(
  writtenSources: unknown,
  declaredSources: DeclaredSourceMap | undefined,
): string | null {
  const listFault = stringArrayFault(
    writtenSources,
    "writtenSources",
    "source",
  );
  if (listFault !== null || !Array.isArray(writtenSources)) return listFault;
  for (const source of writtenSources) {
    if (typeof source !== "string" || !sourceNamePattern.test(source)) {
      return "a writtenSources entry is outside the name shape";
    }
    if (declaredSources === undefined) continue;
    const declaration = declaredSources.get(source);
    if (declaration === undefined) {
      return `writtenSources entry "${source}" is not declared in ingestion.sources`;
    }
    if (declaration.countName === undefined && !isCountNameWord(source)) {
      return `writtenSources entry "${source}" has no countName and is not one to three lower-case words`;
    }
  }
  return null;
}

function timeZoneFault(
  timeZone: unknown,
  declaredSources: DeclaredSourceMap | undefined,
): string | null {
  if (timeZone === undefined) {
    return declaredSources === undefined
      ? null
      : "timeZone is required when both ingestion and relationship are enabled";
  }
  if (typeof timeZone !== "string") return "timeZone must be a string";
  return isValidTimeZone(timeZone)
    ? null
    : `timeZone "${timeZone}" is not UTC or a valid Intl name with "/"`;
}

function reflectionSourceFault(
  reflectionSource: unknown,
  declaredSources: DeclaredSourceMap | undefined,
): string | null {
  if (reflectionSource === undefined) {
    return declaredSources === undefined
      ? null
      : "reflectionSource is required when both ingestion and relationship are enabled";
  }
  if (
    typeof reflectionSource !== "string" ||
    !sourceNamePattern.test(reflectionSource)
  ) {
    return "reflectionSource is outside the name shape";
  }
  if (declaredSources !== undefined && !declaredSources.has(reflectionSource)) {
    return `reflectionSource "${reflectionSource}" is not declared in ingestion.sources`;
  }
  return null;
}

function chapterLengthFault(chapterLength: unknown): string | null {
  if (chapterLength === undefined) return null;
  if (typeof chapterLength !== "string") {
    return 'chapterLength must be "monthly" or "quarterly"';
  }
  return chapterLength === "monthly" || chapterLength === "quarterly"
    ? null
    : `chapterLength "${chapterLength}" must be "monthly" or "quarterly"`;
}

function clockFault(clock: unknown): string | null {
  return clock === undefined || typeof clock === "function"
    ? null
    : "clock must be a function returning a Date";
}

function settingsFault(
  settings: unknown,
  declaredSources: DeclaredSourceMap | undefined,
): string | null {
  if (
    typeof settings !== "object" ||
    settings === null ||
    Array.isArray(settings)
  ) {
    return "relationship settings must be an object";
  }
  const fields = new Map<string, unknown>(Object.entries(settings));
  return (
    sectionHeadingFault(fields.get("sectionHeading")) ??
    stringArrayFault(fields.get("emptyHeadings"), "emptyHeadings", "heading") ??
    stringArrayFault(fields.get("labelWords"), "labelWords", "word") ??
    stringArrayFault(fields.get("toneWords"), "toneWords", "word") ??
    writtenSourcesFault(fields.get("writtenSources"), declaredSources) ??
    timeZoneFault(fields.get("timeZone"), declaredSources) ??
    reflectionSourceFault(fields.get("reflectionSource"), declaredSources) ??
    chapterLengthFault(fields.get("chapterLength")) ??
    clockFault(fields.get("clock"))
  );
}

export function assertRelationshipSettings(
  settings: RelationshipSettings,
  declaredSources?: IngestionDeclarations["sources"],
): void {
  const fault = settingsFault(
    settings,
    declaredSources === undefined
      ? undefined
      : new Map(Object.entries(declaredSources)),
  );
  if (fault !== null) {
    throw new Error(
      `Invalid relationship settings: ${fault}. Repair: give non-blank heading names, word entries, written and reflection source names declared in ingestion.sources (declare a countName for any written source whose name is not one to three lower-case words), a valid timeZone ("UTC" or an Intl name with "/"), chapterLength ("monthly" or "quarterly"), and an optional clock function.`,
    );
  }
}
