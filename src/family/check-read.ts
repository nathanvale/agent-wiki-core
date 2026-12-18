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
import type { StoreRefusalInfo } from "../shared/item-store/store-refusals.ts";
import { readRecords } from "../shared/markdown-files.ts";
import { surfaceProfileFor } from "../shared/surface-profile.ts";
import type { FamilyFindingsRead, FamilyStoreUse } from "./check-read/rules.ts";
import { orphanCheckFindings } from "./orphan-check.ts";
import { checkRecords } from "./rules.ts";
import type { FamilyCheckOptions, Finding } from "./rules.ts";
import {
  surfaceCheckFindings,
  surfaceRecordsCheckFindings,
} from "./surface-check.ts";
import type { SurfaceCheckOptions } from "./surface-check.ts";
import { weeklyLogCheckFindings } from "./weekly-log-check.ts";
import { refusalLine } from "../shared/refusal-line.ts";

export type FamilyCheckCommandOptions = FamilyCheckOptions &
  SurfaceCheckOptions;

type FamilyTable = Extract<
  ReturnType<typeof readFamilyTable>,
  { readonly ok: true }
>["table"];

export type FamilyCheckRun =
  | {
      readonly kind: "checked";
      readonly findings: readonly Finding[];
      readonly notes:
        | {
            readonly kind: "files";
            readonly count: number;
            readonly noteNameNotApplicable: number;
          }
        | {
            readonly kind: "remote";
            readonly count: number;
            readonly surfaceName: string;
          };
      readonly hasRelationshipSectionSeal: boolean;
    }
  | {
      readonly kind: "refused";
      readonly message: string;
      readonly storeRefusal?: StoreRefusalInfo;
    };

type StoreFindings = {
  readonly orphanFindings: readonly Finding[];
  readonly weeklyLogFindings: readonly Finding[];
  readonly options: FamilyCheckCommandOptions;
};

type RecordsInput = {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly table: FamilyTable;
  readonly archetypeTable: ArchetypeTableRead;
  readonly briefHeadingFindings: readonly Finding[];
  readonly store: StoreFindings | null;
};

type FamilyCheckRefusal = Extract<FamilyCheckRun, { readonly kind: "refused" }>;

function refusalOf(outcome: {
  readonly message: string;
  readonly storeRefusal?: StoreRefusalInfo;
}): FamilyCheckRefusal {
  return outcome.storeRefusal === undefined
    ? { kind: "refused", message: outcome.message }
    : {
        kind: "refused",
        message: outcome.message,
        storeRefusal: outcome.storeRefusal,
      };
}

async function fileRecordsRun(
  input: RecordsInput,
  options: FamilyCheckCommandOptions,
): Promise<FamilyCheckRun> {
  const records = readRecords(input.wikiRoot);
  const recordFindings = checkRecords(
    records,
    input.table,
    {
      ...options,
      highestLevel: wikiHighestLevelOf(options.relationship),
      ...(options.relationship === undefined
        ? {}
        : { relationshipSectionHeading: options.relationship.sectionHeading }),
    },
    input.archetypeTable,
  );
  const notes = {
    kind: "files" as const,
    count: records.length,
    noteNameNotApplicable: noteNameNotApplicableCount(records, input.table),
  };
  if (input.store === null) {
    return {
      kind: "checked",
      findings: [...input.briefHeadingFindings, ...recordFindings],
      notes,
      hasRelationshipSectionSeal: false,
    };
  }
  const surfaceOutcome = await surfaceCheckFindings(
    input.cli,
    input.wikiRoot,
    input.table,
    options,
    input.archetypeTable,
  );
  if (surfaceOutcome.kind === "refused") return refusalOf(surfaceOutcome);
  return {
    kind: "checked",
    findings: [
      ...input.briefHeadingFindings,
      ...recordFindings,
      ...surfaceOutcome.findings,
      ...input.store.orphanFindings,
      ...input.store.weeklyLogFindings,
    ],
    notes,
    hasRelationshipSectionSeal: surfaceOutcome.hasRelationshipSectionSeal,
  };
}

async function surfaceRecordsRun(
  input: RecordsInput & { readonly surfaceName: string },
  options: FamilyCheckCommandOptions,
): Promise<FamilyCheckRun> {
  const tableFindings: Finding[] =
    input.archetypeTable.kind === "invalid"
      ? input.archetypeTable.findings.map((finding) => ({
          ...finding,
          check: "archetype" as const,
        }))
      : [];
  if (input.store === null) {
    return {
      kind: "checked",
      findings: [...input.briefHeadingFindings, ...tableFindings],
      notes: { kind: "remote", count: 0, surfaceName: input.surfaceName },
      hasRelationshipSectionSeal: false,
    };
  }
  const surfaceOutcome = await surfaceRecordsCheckFindings(
    input.cli,
    input.wikiRoot,
    input.table,
    input.archetypeTable,
    options,
  );
  if (surfaceOutcome.kind === "refused") return refusalOf(surfaceOutcome);
  return {
    kind: "checked",
    findings: [
      ...input.briefHeadingFindings,
      ...tableFindings,
      ...surfaceOutcome.findings,
      ...input.store.orphanFindings,
      ...input.store.weeklyLogFindings,
    ],
    notes: {
      kind: "remote",
      count: surfaceOutcome.notes,
      surfaceName: input.surfaceName,
    },
    hasRelationshipSectionSeal: surfaceOutcome.hasRelationshipSectionSeal,
  };
}

async function storeFindingsFor(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly table: FamilyTable;
  readonly archetypeTable: ArchetypeTableRead;
  readonly options: FamilyCheckCommandOptions;
}): Promise<
  { readonly kind: "read"; readonly store: StoreFindings } | FamilyCheckRefusal
> {
  const { cli, wikiRoot, table, archetypeTable, options } = input;
  const orphanOutcome = await orphanCheckFindings(
    cli,
    wikiRoot,
    table,
    options,
  );
  if (orphanOutcome.kind === "refused") return refusalOf(orphanOutcome);
  const weeklyLogOutcome = await weeklyLogCheckFindings(
    wikiRoot,
    table,
    { ...options, cli },
    archetypeTable,
  );
  if (weeklyLogOutcome.kind === "refused") {
    return { kind: "refused", message: weeklyLogOutcome.message };
  }
  return {
    kind: "read",
    store: {
      orphanFindings: orphanOutcome.findings,
      weeklyLogFindings: weeklyLogOutcome.findings,
      options: {
        ...options,
        logRowRecords: weeklyLogOutcome.logRowRecords,
        weeklyLogRows: weeklyLogOutcome.rows,
        weeklyLogReadState: weeklyLogOutcome.readState,
      },
    },
  };
}

export async function runFamilyCheck(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly options: FamilyCheckCommandOptions;
  readonly storeUse: FamilyStoreUse;
}): Promise<FamilyCheckRun> {
  const { cli, wikiRoot, options } = input;
  const loaded = readFamilyTable(wikiRoot);
  if (!loaded.ok) {
    return {
      kind: "refused",
      message: refusalLine({
        problem: `${loaded.path}: ${loaded.detail}`,
        repair: `Fix the JSON in ${loaded.path}, then run family check again.`,
      }),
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
  const read =
    input.storeUse === "open"
      ? await storeFindingsFor({
          cli,
          wikiRoot,
          table: loaded.table,
          archetypeTable,
          options,
        })
      : null;
  if (read !== null && read.kind === "refused") return read;
  const recordsInput: RecordsInput = {
    cli,
    wikiRoot,
    table: loaded.table,
    archetypeTable,
    briefHeadingFindings,
    store: read === null ? null : read.store,
  };
  const checkOptions = read === null ? options : read.store.options;
  const profile = surfaceProfileFor(options.noteSurface, wikiRoot);
  switch (profile.notes) {
    case "files":
      return fileRecordsRun(recordsInput, checkOptions);
    case "remote":
      return surfaceRecordsRun(
        { ...recordsInput, surfaceName: profile.surface },
        checkOptions,
      );
    default: {
      const unhandled: never = profile.notes;
      return unhandled;
    }
  }
}

export async function readFamilyFindings(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly options: FamilyCheckCommandOptions;
  readonly storeUse: FamilyStoreUse;
}): Promise<FamilyFindingsRead> {
  const run = await runFamilyCheck(input);
  switch (run.kind) {
    case "checked":
      return { kind: "findings", findings: run.findings };
    case "refused":
      return run.storeRefusal === undefined
        ? { kind: "refused", message: run.message }
        : {
            kind: "store-refused",
            reason: run.storeRefusal.reason,
            message: run.storeRefusal.message,
          };
    default: {
      const unhandled: never = run;
      return unhandled;
    }
  }
}
