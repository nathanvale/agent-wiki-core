import {
  ingestionStringShapes,
  isCountNameWord,
} from "../../ingestion/rules.ts";
import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type { PrivacyLevel, RecordId } from "../../note-surface/rules.ts";
import { clockFault } from "../../shared/clock/rules.ts";
import type { LocalDay } from "../../shared/local-day/rules.ts";
import { briefHeadingsFault } from "../brief-headings/rules.ts";
import {
  type LinkGuard,
  linkGuardFault,
  linkGuardTimeoutMsFault,
} from "../link-guard/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

type DeclaredSourceMap = ReadonlyMap<
  string,
  IngestionDeclarations["sources"][string]
>;

type DeclaredKindMap = ReadonlyMap<
  string,
  IngestionDeclarations["kinds"][string]
>;

export type RelationshipSettings = {
  readonly sectionHeading: string;
  readonly labelWords: readonly string[];
  readonly toneWords: readonly string[];
  readonly healthWords?: readonly string[];
  readonly ordinaryWords?: readonly string[];
  readonly writtenSources: readonly string[];
  readonly emptyHeadings: readonly string[];
  readonly briefHeadings?: Readonly<Record<string, string>>;
  readonly timeZone?: string;
  readonly reflectionSource?: string;
  readonly reflectionKind?: string;
  readonly chapterLength?: "monthly" | "quarterly";
  readonly highestLevel?: PrivacyLevel;
  readonly linkGuard?: LinkGuard;
  readonly linkGuardTimeoutMs?: number;
  readonly clock?: () => Date;
  readonly birthdays?: (
    recordId: RecordId,
    from: LocalDay,
    to: LocalDay,
    options: { readonly signal: AbortSignal },
  ) => Promise<
    readonly {
      readonly date: string;
      readonly contactSource: string;
    }[]
  >;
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

function optionalStringArrayFault(
  value: unknown,
  field: string,
  entryKind: string,
): string | null {
  return value === undefined ? null : stringArrayFault(value, field, entryKind);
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

type DeclaredIngestion = {
  readonly sources: DeclaredSourceMap;
  readonly kinds: DeclaredKindMap;
  readonly ownWordsSource: string | undefined;
};

function reflectionSourceFault(
  reflectionSource: unknown,
  ingestion: DeclaredIngestion | undefined,
): string | null {
  if (reflectionSource === undefined) {
    return ingestion === undefined
      ? null
      : "reflectionSource is required when both ingestion and relationship are enabled";
  }
  if (
    typeof reflectionSource !== "string" ||
    !sourceNamePattern.test(reflectionSource)
  ) {
    return "reflectionSource is outside the name shape";
  }
  if (ingestion !== undefined && !ingestion.sources.has(reflectionSource)) {
    return `reflectionSource "${reflectionSource}" is not declared in ingestion.sources`;
  }
  if (
    ingestion !== undefined &&
    ingestion.ownWordsSource !== reflectionSource
  ) {
    return ingestion.ownWordsSource === undefined
      ? `ingestion.ownWordsSource is missing while relationship.reflectionSource is "${reflectionSource}"`
      : `ingestion.ownWordsSource "${ingestion.ownWordsSource}" does not match relationship.reflectionSource "${reflectionSource}"`;
  }
  return null;
}

function reflectionKindFault(
  reflectionKind: unknown,
  ingestion: DeclaredIngestion | undefined,
): string | null {
  if (reflectionKind === undefined) {
    return ingestion === undefined
      ? null
      : "reflectionKind is required when both ingestion and relationship are enabled";
  }
  if (
    typeof reflectionKind !== "string" ||
    !sourceNamePattern.test(reflectionKind)
  ) {
    return "reflectionKind is outside the name shape";
  }
  if (ingestion !== undefined) {
    const kind = ingestion.kinds.get(reflectionKind);
    if (kind === undefined) {
      return `reflectionKind "${reflectionKind}" is not declared in ingestion.kinds`;
    }
    if (kind.text === false) {
      return `reflectionKind "${reflectionKind}" disallows text in ingestion.kinds`;
    }
    if (kind.consent === "required") {
      return `reflectionKind "${reflectionKind}" requires item consent in ingestion.kinds`;
    }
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

function highestLevelFault(highestLevel: unknown): string | null {
  if (highestLevel === undefined) return null;
  if (typeof highestLevel !== "string") {
    return 'highestLevel must be "normal", "high" or "strictest"';
  }
  return highestLevel === "normal" ||
    highestLevel === "high" ||
    highestLevel === "strictest"
    ? null
    : `highestLevel "${highestLevel}" must be "normal", "high" or "strictest"`;
}

function birthdaysFault(birthdays: unknown): string | null {
  if (birthdays === undefined) return null;
  return typeof birthdays === "function"
    ? null
    : "birthdays must be a function";
}

type SettingsFault = {
  readonly fault: string;
  readonly repair: string;
};

const defaultSettingsRepair =
  'give non-blank heading names, word entries, written and reflection source names declared in ingestion.sources (with ingestion.ownWordsSource matching relationship.reflectionSource, and a countName for any written source whose name is not one to three lower-case words), chapterLength ("monthly" or "quarterly"), highestLevel ("normal", "high" or "strictest"), optional linkGuard function and linkGuardTimeoutMs integer, optional clock function, and an optional birthdays function.';

const briefHeadingsRepair =
  "map each family key (non-blank, single-line, unpadded) in relationship.briefHeadings to a single-line, non-blank, unpadded heading string that does not collide with reserved built-in relationship block headings (or chapter/volume headings).";

const reflectionKindRepair =
  "select or declare a text-enabled item kind that does not require item consent in ingestion.kinds (lower-case name with maxCharacters), and set relationship.reflectionKind to it.";

function optionalSettingsFault(
  fields: ReadonlyMap<string, unknown>,
  ingestion: DeclaredIngestion | undefined,
): string | null {
  return (
    stringArrayFault(fields.get("labelWords"), "labelWords", "word") ??
    stringArrayFault(fields.get("toneWords"), "toneWords", "word") ??
    optionalStringArrayFault(
      fields.get("healthWords"),
      "healthWords",
      "word",
    ) ??
    optionalStringArrayFault(
      fields.get("ordinaryWords"),
      "ordinaryWords",
      "word",
    ) ??
    writtenSourcesFault(fields.get("writtenSources"), ingestion?.sources) ??
    reflectionSourceFault(fields.get("reflectionSource"), ingestion) ??
    chapterLengthFault(fields.get("chapterLength")) ??
    highestLevelFault(fields.get("highestLevel")) ??
    linkGuardFault(fields.get("linkGuard")) ??
    linkGuardTimeoutMsFault(fields.get("linkGuardTimeoutMs")) ??
    clockFault(fields.get("clock")) ??
    birthdaysFault(fields.get("birthdays"))
  );
}

function settingsFault(
  settings: unknown,
  ingestion: DeclaredIngestion | undefined,
): SettingsFault | null {
  if (
    typeof settings !== "object" ||
    settings === null ||
    Array.isArray(settings)
  ) {
    return {
      fault: "relationship settings must be an object",
      repair: defaultSettingsRepair,
    };
  }
  const fields = new Map<string, unknown>(Object.entries(settings));
  const headingFault =
    sectionHeadingFault(fields.get("sectionHeading")) ??
    stringArrayFault(fields.get("emptyHeadings"), "emptyHeadings", "heading");
  if (headingFault !== null) {
    return { fault: headingFault, repair: defaultSettingsRepair };
  }
  const briefFault = briefHeadingsFault({
    briefHeadings: fields.get("briefHeadings"),
  });
  if (briefFault !== null) {
    return { fault: briefFault, repair: briefHeadingsRepair };
  }
  const otherFault = optionalSettingsFault(fields, ingestion);
  if (otherFault !== null) {
    return { fault: otherFault, repair: defaultSettingsRepair };
  }
  const kindFault = reflectionKindFault(
    fields.get("reflectionKind"),
    ingestion,
  );
  return kindFault === null
    ? null
    : { fault: kindFault, repair: reflectionKindRepair };
}

export function assertRelationshipSettings(
  settings: RelationshipSettings,
  ingestion?: IngestionDeclarations,
): void {
  const result = settingsFault(
    settings,
    ingestion === undefined
      ? undefined
      : {
          sources: new Map(Object.entries(ingestion.sources)),
          kinds: new Map(Object.entries(ingestion.kinds)),
          ownWordsSource: ingestion.ownWordsSource,
        },
  );
  if (result !== null) {
    throw new Error(
      refusalLine({
        problem: `Invalid relationship settings: ${result.fault}.`,
        repair: `${result.repair}`,
      }),
    );
  }
}
