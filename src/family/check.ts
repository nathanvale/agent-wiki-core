import { noteNameNotApplicableCount } from "../note-name/rules.ts";
import type { ArchetypeTableRead } from "../relationship/archetypes/table/rules.ts";
import {
  type BriefHeadingContext,
  briefHeadingContextFor,
  briefHeadingFamilyFindings,
} from "../relationship/brief-headings/rules.ts";
import { wikiHighestLevelOf } from "../relationship/privacy/rules.ts";
import {
  familyFieldNamesOf,
  readArchetypeTable,
  readFamilyTable,
} from "../shared/family-table.ts";
import { storeReadRefusalAnswer } from "../shared/item-store/store-refusals.ts";
import { readRecords } from "../shared/markdown-files.ts";
import { surfaceProfileFor } from "../shared/surface-profile.ts";
import {
  wikiInput,
  wikiReadCommand,
  wikiStoreReadCommand,
} from "../shared/wiki-command.ts";
import type {
  WikiReadAnswer,
  WikiStoreReadAnswer,
} from "../shared/wiki-command.ts";
import { sectionSealRuleLine } from "./section-finding-line.ts";
import { orphanCheckFindings } from "./orphan-check.ts";
import { checkRecords } from "./rules.ts";
import type { FamilyCheckOptions, Finding } from "./rules.ts";
import {
  surfaceCheckFindings,
  surfaceRecordsCheckFindings,
} from "./surface-check.ts";
import type { SurfaceCheckOptions } from "./surface-check.ts";
import { weeklyLogCheckFindings } from "./weekly-log-check.ts";

const skippedFileChecks = [
  "note-contract",
  "header-key-order",
  "heading-rule",
  "variant",
  "note-name",
  "wiki-rule",
] as const;

type FamilyCheckCommandOptions = FamilyCheckOptions & SurfaceCheckOptions;

type FileFamilyCheckInput = {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly table: Extract<
    ReturnType<typeof readFamilyTable>,
    { readonly ok: true }
  >["table"];
  readonly archetypeTable: ArchetypeTableRead;
  readonly options: FamilyCheckCommandOptions;
  readonly orphanFindings: readonly Finding[];
  readonly weeklyLogFindings: readonly Finding[];
  readonly briefHeadingFindings: readonly Finding[];
};

async function answerFileFamilyCheck(
  input: FileFamilyCheckInput,
): Promise<WikiStoreReadAnswer> {
  const {
    cli,
    wikiRoot,
    table,
    archetypeTable,
    options,
    orphanFindings,
    weeklyLogFindings,
    briefHeadingFindings,
  } = input;
  const records = readRecords(wikiRoot);
  const recordFindings = checkRecords(
    records,
    table,
    {
      ...options,
      highestLevel: wikiHighestLevelOf(options.relationship),
      ...(options.relationship === undefined
        ? {}
        : { relationshipSectionHeading: options.relationship.sectionHeading }),
    },
    archetypeTable,
  );
  const surfaceOutcome = await surfaceCheckFindings(
    cli,
    wikiRoot,
    table,
    options,
    archetypeTable,
  );
  if (surfaceOutcome.kind === "refused") {
    return surfaceOutcome.storeRefusal === undefined
      ? { kind: "refused", message: surfaceOutcome.message }
      : storeReadRefusalAnswer(surfaceOutcome.storeRefusal);
  }
  const findings = [
    ...briefHeadingFindings,
    ...recordFindings,
    ...surfaceOutcome.findings,
    ...orphanFindings,
    ...weeklyLogFindings,
  ];
  const noteNameNotApplicable = noteNameNotApplicableCount(records, table);
  const noteNoun = records.length === 1 ? "note" : "notes";
  const findingNoun = findings.length === 1 ? "finding" : "findings";
  const notApplicableSuffix =
    noteNameNotApplicable === 0
      ? ""
      : ` (note-name not applicable: ${String(noteNameNotApplicable)})`;
  return {
    message: `Checked ${String(records.length)} ${noteNoun} with ${String(findings.length)} ${findingNoun}${notApplicableSuffix}.`,
    data: {
      notes: records.length,
      findings,
      noteNameNotApplicable,
    },
  };
}

type SurfaceFamilyCheckInput = FileFamilyCheckInput & {
  readonly surfaceName: string;
};

async function answerSurfaceFamilyCheck(
  input: SurfaceFamilyCheckInput,
): Promise<WikiStoreReadAnswer> {
  const {
    cli,
    wikiRoot,
    surfaceName,
    table,
    archetypeTable,
    options,
    orphanFindings,
    weeklyLogFindings,
    briefHeadingFindings,
  } = input;
  const surfaceOutcome = await surfaceRecordsCheckFindings(
    cli,
    wikiRoot,
    table,
    archetypeTable,
    options,
  );
  if (surfaceOutcome.kind === "refused") {
    return surfaceOutcome.storeRefusal === undefined
      ? { kind: "refused", message: surfaceOutcome.message }
      : storeReadRefusalAnswer(surfaceOutcome.storeRefusal);
  }
  const tableFindings: Finding[] =
    archetypeTable.kind === "invalid"
      ? archetypeTable.findings.map((finding) => ({
          ...finding,
          check: "archetype" as const,
        }))
      : [];
  const findings = [
    ...briefHeadingFindings,
    ...tableFindings,
    ...surfaceOutcome.findings,
    ...orphanFindings,
    ...weeklyLogFindings,
  ];
  const noteNoun = surfaceOutcome.notes === 1 ? "note" : "notes";
  const findingNoun = findings.length === 1 ? "finding" : "findings";
  return {
    message: `Checked ${String(surfaceOutcome.notes)} ${noteNoun} on surface "${surfaceName}" with ${String(findings.length)} ${findingNoun}. Skipped file-only checks: ${skippedFileChecks.join(", ")}.`,
    data: {
      notes: surfaceOutcome.notes,
      findings,
      noteNameNotApplicable: 0,
      skippedChecks: skippedFileChecks,
    },
  };
}

async function answerFamilyCheck(
  cli: string,
  wikiRoot: string,
  options: FamilyCheckCommandOptions,
): Promise<WikiStoreReadAnswer> {
  const loaded = readFamilyTable(wikiRoot);
  if (!loaded.ok) {
    return {
      kind: "refused",
      message: `${loaded.path}: ${loaded.detail} Repair: Fix the JSON in ${loaded.path}, then run family check again.`,
    };
  }
  const briefHeadings = options.relationship?.briefHeadings;
  const briefContext: BriefHeadingContext = briefHeadingContextFor({
    briefHeadings,
  });
  const briefHeadingFindings: readonly Finding[] = briefHeadingFamilyFindings({
    briefHeadings,
    table: loaded.table,
  }).map((finding) => ({ ...finding, check: "relationship" as const }));
  const archetypeTable = readArchetypeTable(wikiRoot, {
    familyFieldNames: familyFieldNamesOf(loaded.table),
    reservedHeadings: briefContext.reservedHeadings,
  });
  const orphanOutcome = await orphanCheckFindings(
    cli,
    wikiRoot,
    loaded.table,
    options,
  );
  if (orphanOutcome.kind === "refused") {
    return orphanOutcome.storeRefusal === undefined
      ? { kind: "refused", message: orphanOutcome.message }
      : storeReadRefusalAnswer(orphanOutcome.storeRefusal);
  }
  const weeklyLogOutcome = await weeklyLogCheckFindings(
    wikiRoot,
    loaded.table,
    { ...options, cli },
    archetypeTable,
  );
  if (weeklyLogOutcome.kind === "refused") {
    return { kind: "refused", message: weeklyLogOutcome.message };
  }
  const checkOptions: FamilyCheckCommandOptions = {
    ...options,
    logRowRecords: weeklyLogOutcome.logRowRecords,
    weeklyLogRows: weeklyLogOutcome.rows,
    weeklyLogReadState: weeklyLogOutcome.readState,
  };
  const profile = surfaceProfileFor(options.noteSurface, wikiRoot);
  switch (profile.notes) {
    case "files":
      return answerFileFamilyCheck({
        cli,
        wikiRoot,
        table: loaded.table,
        archetypeTable,
        options: checkOptions,
        orphanFindings: orphanOutcome.findings,
        weeklyLogFindings: weeklyLogOutcome.findings,
        briefHeadingFindings,
      });
    case "remote":
      return answerSurfaceFamilyCheck({
        cli,
        wikiRoot,
        surfaceName: profile.surface,
        table: loaded.table,
        archetypeTable,
        options: checkOptions,
        orphanFindings: orphanOutcome.findings,
        weeklyLogFindings: weeklyLogOutcome.findings,
        briefHeadingFindings,
      });
    default: {
      const unhandled: never = profile.notes;
      return unhandled;
    }
  }
}

function findingField(
  fields: ReadonlyMap<string, unknown>,
  key: string,
): string | null {
  const candidate = fields.get(key);
  return typeof candidate === "string" ? candidate : null;
}

function parsePlainFinding(raw: unknown): {
  readonly line: string;
  readonly isSectionSealOrView: boolean;
} | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const fields = new Map(Object.entries(raw));
  const path = findingField(fields, "path");
  const check = findingField(fields, "check");
  const kind = findingField(fields, "kind");
  const detail = findingField(fields, "detail");
  if (path === null || check === null || kind === null || detail === null) {
    return null;
  }
  return {
    line: `  ${path} [${check}] ${kind}: ${detail}`,
    isSectionSealOrView:
      check === "view" || (check === "seal" && !path.startsWith("weekly-log/")),
  };
}

function familyCheckPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = envelope.result.data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return [];
  }
  const findings: unknown = Reflect.get(data, "findings");
  if (!Array.isArray(findings) || findings.length === 0) {
    return [];
  }
  const parsed = findings.flatMap((raw) => {
    const entry = parsePlainFinding(raw);
    return entry === null ? [] : [entry];
  });
  const lines = parsed.map((entry) => entry.line);
  if (parsed.some((entry) => entry.isSectionSealOrView)) {
    lines.push(sectionSealRuleLine);
  }
  return lines;
}

async function answerPlainFamilyCheck(
  cli: string,
  wikiRoot: string,
  options: FamilyCheckCommandOptions,
): Promise<WikiReadAnswer> {
  const answer = await answerFamilyCheck(cli, wikiRoot, options);
  if (answer.kind === "erasure-pending" || answer.kind === "below-floor") {
    return { kind: "refused", message: answer.message };
  }
  return answer;
}

export function familyCheckFor<const Cli extends string>(
  cli: Cli,
  options: FamilyCheckCommandOptions = {},
) {
  const identity: `${Cli}.family.check` = `${cli}.family.check`;
  const spec = {
    identity,
    route: ["family", "check"],
    summary:
      "Check every record in the wiki against the note contract and its family's heading rule.",
    ...(options.noteSurface === undefined
      ? {}
      : { noteSurface: options.noteSurface }),
    plain: familyCheckPlainLines,
  };
  if (options.ingestion !== undefined) {
    return wikiStoreReadCommand(spec, wikiInput, (wikiRoot) =>
      answerFamilyCheck(cli, wikiRoot, options),
    );
  }
  return wikiReadCommand(spec, wikiInput, (wikiRoot) =>
    answerPlainFamilyCheck(cli, wikiRoot, options),
  );
}
