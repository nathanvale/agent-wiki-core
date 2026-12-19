import type { FamilyTable } from "../../family-table/rules.ts";
import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type { RecordId } from "../../note-surface/rules.ts";
import type { DeclaredCalendar } from "../../shared/calendar/rules.ts";
import type { ItemStoreSelection } from "../../shared/item-store/identity.ts";
import { scheduledSourcesOf } from "../../shared/item-store/late-item.ts";
import {
  type PeopleListRow,
  readPeopleList,
} from "../../shared/item-store/people-list.ts";
import { readReopenRequestsForRecord } from "../../shared/item-store/reopen-requests.ts";
import type { ReopenRequest } from "../../shared/item-store/reopen-requests/rules.ts";
import {
  type StoreRefusalAnswer,
  type StoreRefusalInfo,
  storeReadRefusalAnswer,
} from "../../shared/item-store/store-refusals.ts";
import {
  type PlanWeeklyLog,
  type WeeklyLogReadOutcome,
  readWeeklyLog,
  readWeeklyLogForPlan,
} from "../../shared/weekly-log.ts";
import {
  type ArchetypeTable,
  archetypeTableStateOf,
} from "../archetypes/table/rules.ts";
import { briefHeadingContextFor } from "../brief-headings/rules.ts";
import {
  type LoadedPlanStore,
  readItemStoreForPlan,
  readPlanTables,
} from "../plan-store.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";
import type { SuiteFolder } from "../../shared/state-folders.ts";

type PlanInputsRequest = {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly sources: IngestionDeclarations["sources"];
  readonly relationship: RelationshipSettings;
  readonly calendar: Pick<DeclaredCalendar, "timeZone" | "read">;
  readonly weeklyLogMode?: "require-valid" | "return-problem";
  readonly readOnly?: boolean;
};

export type PlanInputs = {
  readonly reflectionSource: string;
  readonly now: Date;
  readonly timeZone: string;
  readonly store: LoadedPlanStore;
  readonly peopleListRows: readonly PeopleListRow[];
  readonly familyTable: FamilyTable | null;
  readonly archetypeTable: ArchetypeTable | null;
};

export type PlanInputsRefusal =
  | { readonly kind: "precondition"; readonly message: string }
  | {
      readonly kind: "weekly-log-problem";
      readonly weeklyLog: Extract<
        WeeklyLogReadOutcome,
        { readonly kind: "unreadable" | "invalid" }
      >;
    }
  | StoreRefusalAnswer;

type PlanInputFailure = {
  readonly ok: false;
  readonly outcome: PlanInputsRefusal;
  readonly storeRefusal?: StoreRefusalInfo;
};

function preconditionFailure(message: string): PlanInputFailure {
  return { ok: false, outcome: { kind: "precondition", message } };
}

export function mapStoreRefusal(
  storeRefusal: StoreRefusalInfo | undefined,
  fallbackMessage: string,
): Extract<
  PlanInputsRefusal,
  { readonly kind: "precondition" | "erasure-pending" | "below-floor" }
> {
  if (storeRefusal !== undefined) {
    const mapped = storeReadRefusalAnswer(storeRefusal);
    if (mapped.kind === "erasure-pending" || mapped.kind === "below-floor") {
      return mapped;
    }
  }
  return { kind: "precondition", message: fallbackMessage };
}

export function readPlanInputs(
  request: PlanInputsRequest,
): { readonly ok: true; readonly value: PlanInputs } | PlanInputFailure {
  const reflectionSource = request.relationship.reflectionSource;
  if (reflectionSource === undefined) {
    return preconditionFailure(
      refusalLine({
        problem: "Relationship reflectionSource is missing.",
        repair: "set relationship.reflectionSource and run the command again.",
      }),
    );
  }
  const clockOutcome = request.calendar.read();
  if (!clockOutcome.ok) return preconditionFailure(clockOutcome.message);
  const storeOutcome = readItemStoreForPlan({
    cli: request.cli,
    environment: request.environment,
    ...(request.suite === undefined ? {} : { suite: request.suite }),
    wikiRoot: request.wikiRoot,
    scheduledSources: scheduledSourcesOf(request.sources),
    ...(request.readOnly === undefined ? {} : { readOnly: request.readOnly }),
  });
  if (!storeOutcome.ok) {
    return {
      ok: false,
      outcome: mapStoreRefusal(storeOutcome.storeRefusal, storeOutcome.message),
      ...(storeOutcome.storeRefusal === undefined
        ? {}
        : { storeRefusal: storeOutcome.storeRefusal }),
    };
  }
  const peopleListOutcome = readPeopleList(request.wikiRoot);
  if (!peopleListOutcome.ok) {
    return preconditionFailure(peopleListOutcome.message);
  }
  const { reservedHeadings } = briefHeadingContextFor({
    briefHeadings: request.relationship.briefHeadings,
  });
  const tables = readPlanTables(request.wikiRoot, { reservedHeadings });
  if (!tables.ok) return preconditionFailure(tables.message);
  return {
    ok: true,
    value: {
      reflectionSource,
      now: clockOutcome.instant,
      timeZone: request.calendar.timeZone,
      store: storeOutcome,
      peopleListRows: peopleListOutcome.rows,
      familyTable: tables.familyTable,
      archetypeTable: tables.archetypeTable,
    },
  };
}

export function readWeeklyLogForContext(
  request: Pick<PlanInputsRequest, "wikiRoot" | "weeklyLogMode">,
  archetypeTable: ArchetypeTable | null,
): { readonly ok: true; readonly weeklyLog: PlanWeeklyLog } | PlanInputFailure {
  if (request.weeklyLogMode === "return-problem") {
    const rawLog = readWeeklyLog(request.wikiRoot, {
      archetypeTable: archetypeTableStateOf(archetypeTable),
    });
    if (rawLog.kind === "unreadable" || rawLog.kind === "invalid") {
      return {
        ok: false,
        outcome: { kind: "weekly-log-problem", weeklyLog: rawLog },
      };
    }
    return { ok: true, weeklyLog: rawLog };
  }
  const weeklyLogOutcome = readWeeklyLogForPlan(request.wikiRoot, {
    archetypeTable,
  });
  return weeklyLogOutcome.ok
    ? { ok: true, weeklyLog: weeklyLogOutcome.weeklyLog }
    : preconditionFailure(weeklyLogOutcome.message);
}

export function readReopenRequestsForPlan(input: {
  readonly selection: ItemStoreSelection;
  readonly recordId: RecordId;
}):
  | { readonly ok: true; readonly reopenRequests: readonly ReopenRequest[] }
  | PlanInputFailure {
  const outcome = readReopenRequestsForRecord({
    selection: input.selection,
    recordId: input.recordId,
  });
  switch (outcome.kind) {
    case "missing":
      return { ok: true, reopenRequests: [] };
    case "ok":
      return { ok: true, reopenRequests: outcome.value };
    case "refused":
      return {
        ok: false,
        outcome: mapStoreRefusal(outcome, outcome.message),
        storeRefusal: outcome,
      };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}
