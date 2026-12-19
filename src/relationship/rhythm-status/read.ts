import type {
  FamilyFindingsRead,
  FamilyStoreUse,
} from "../../family/check-read/rules.ts";
import type { StateReportRead } from "../../ingestion/state-report/rules.ts";
import type { CalendarRead } from "../../shared/calendar/rules.ts";
import { resolveOptionalItemStore } from "../../shared/item-store/blocks.ts";
import type { SuiteFolder } from "../../shared/state-folders.ts";
import { inspectItemStoreErasure } from "../../shared/item-store/erasure-inspect.ts";
import type { ItemStoreSelection } from "../../shared/item-store/identity.ts";
import type { StoreRefusalReason } from "../../shared/item-store/rules.ts";
import { readItemStoreSummary } from "../../shared/item-store/summary.ts";
import type { LocalDay } from "../../shared/local-day/rules.ts";
import { morningLineOf } from "./morning-line/rules.ts";
import {
  type LatestPushRead,
  type RhythmProblem,
  type RhythmRecordLists,
  type RhythmStatusData,
  type StoreGated,
  familyCheckProblemsOf,
  missedNightProblemsOf,
  refusalCauseOf,
  problemLineOf,
  rhythmStatusListsOf,
  rhythmStatusReplyOf,
  stateReportProblemsOf,
  storeProblemOf,
  storeRefusalKindOf,
} from "./rules.ts";

export type RhythmRecordsAnswer =
  | {
      readonly kind: "read";
      readonly value: RhythmRecordLists;
      readonly recordFaults: readonly string[];
      readonly noteTitles: ReadonlyMap<string, string>;
    }
  | {
      readonly kind: "store-refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    }
  | { readonly kind: "refused"; readonly message: string };

export type RhythmRun = { readonly now: Date; readonly today: LocalDay };

type RhythmStatusRead =
  | {
      readonly kind: "read";
      readonly message: string;
      readonly data: RhythmStatusData;
    }
  | { readonly kind: "refused"; readonly message: string };

type StoreConditionRead = {
  readonly storeUse: FamilyStoreUse;
  readonly storeId: string | null;
  readonly selection: ItemStoreSelection | null;
  readonly problems: readonly RhythmProblem[];
};

const familyCheckLine = () =>
  "The wiki's records could not be read; run family check for the finding.";

const recordFaultLine = () =>
  "A record could not be read, so the lists leave it out; run family check for the finding.";

function readStoreCondition(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
}): StoreConditionRead {
  const resolved = resolveOptionalItemStore(input);
  switch (resolved.kind) {
    case "none":
      return { storeUse: "open", storeId: null, selection: null, problems: [] };
    case "refused":
      return {
        storeUse: "closed",
        storeId: null,
        selection: null,
        problems: [storeProblemOf("unreadable", resolved.message)],
      };
    case "store":
      break;
    default: {
      const unhandled: never = resolved;
      return unhandled;
    }
  }
  const { storeId, path } = resolved.selection;
  const inspection = inspectItemStoreErasure(path, storeId);
  switch (inspection.kind) {
    case "missing":
    case "empty":
      return { storeUse: "open", storeId, selection: null, problems: [] };
    case "clean":
      return {
        storeUse: "open",
        storeId,
        selection: resolved.selection,
        problems: [],
      };
    case "pending-erasure":
      return {
        storeUse: "closed",
        storeId,
        selection: null,
        problems: [
          storeProblemOf(
            "pending-erasure",
            `ingestion-batch push --resume-erase ${inspection.requestId}`,
          ),
        ],
      };
    case "problem":
      return {
        storeUse: "closed",
        storeId,
        selection: null,
        problems: [storeProblemOf(inspection.condition, inspection.message)],
      };
    default: {
      const unhandled: never = inspection;
      return unhandled;
    }
  }
}

type RecordListsRead = {
  readonly lists: StoreGated<RhythmRecordLists>;
  readonly problems: readonly RhythmProblem[];
  readonly storeNamed: boolean;
  readonly noteTitles: ReadonlyMap<string, string>;
};

const noNoteTitles: ReadonlyMap<string, string> = new Map();

function recordListsOf(answer: RhythmRecordsAnswer): RecordListsRead {
  switch (answer.kind) {
    case "read":
      return {
        lists: { kind: "read", value: answer.value },
        storeNamed: false,
        noteTitles: answer.noteTitles,
        problems: answer.recordFaults.map((detail) => ({
          raisedBy: "family-check",
          check: "refused",
          kind: "record-refused",
          detail,
          line: problemLineOf(recordFaultLine, null),
        })),
      };
    case "store-refused":
      return {
        lists: { kind: "unreadable" },
        storeNamed: true,
        noteTitles: noNoteTitles,
        problems: [
          storeProblemOf(storeRefusalKindOf(answer.reason), answer.message),
        ],
      };
    case "refused":
      return {
        lists: { kind: "unreadable" },
        storeNamed: false,
        noteTitles: noNoteTitles,
        problems: [
          {
            raisedBy: "family-check",
            check: "refused",
            kind: "refused",
            detail: answer.message,
            line: problemLineOf(familyCheckLine, null),
          },
        ],
      };
    default: {
      const unhandled: never = answer;
      return unhandled;
    }
  }
}

function latestPushOf(
  selection: ItemStoreSelection | null,
):
  | { readonly kind: "read"; readonly latest: LatestPushRead }
  | { readonly kind: "refused"; readonly problem: RhythmProblem } {
  if (selection === null) return { kind: "read", latest: { kind: "none" } };
  const outcome = readItemStoreSummary(selection, { readOnly: true });
  switch (outcome.kind) {
    case "no-store":
      return { kind: "read", latest: { kind: "none" } };
    case "refused":
      return {
        kind: "refused",
        problem: storeProblemOf(
          storeRefusalKindOf(outcome.reason),
          outcome.message,
        ),
      };
    case "summary": {
      const latest = outcome.summary.latestPush;
      return {
        kind: "read",
        latest:
          latest === null
            ? { kind: "none" }
            : { kind: "pushed", arrivedAt: latest.arrivedAt },
      };
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

function closedRecords(): RecordListsRead {
  return {
    lists: { kind: "unreadable" },
    problems: [],
    storeNamed: false,
    noteTitles: noNoteTitles,
  };
}

function isStoreProblem(problem: RhythmProblem): boolean {
  return problem.raisedBy === "store";
}

function isFamilyRefusal(problem: RhythmProblem): boolean {
  return problem.raisedBy === "family-check" && problem.check === "refused";
}

function isStoreNamingProblem(problem: RhythmProblem): boolean {
  return isStoreProblem(problem) && problem.kind !== "no-recent-push";
}

export async function readRhythmStatus(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly calendar: { read(): CalendarRead };
  readonly readStateReport: () => Promise<StateReportRead>;
  readonly readRecords: (run: RhythmRun) => Promise<RhythmRecordsAnswer>;
  readonly readFamilyFindings: (
    storeUse: FamilyStoreUse,
  ) => Promise<FamilyFindingsRead>;
}): Promise<RhythmStatusRead> {
  const clock = input.calendar.read();
  if (!clock.ok) return { kind: "refused", message: clock.message };
  const run: RhythmRun = { now: clock.instant, today: clock.day };
  const condition = readStoreCondition(input);
  const stateReport = await input.readStateReport();
  const records =
    condition.storeUse === "open"
      ? recordListsOf(await input.readRecords(run))
      : closedRecords();
  const latest = latestPushOf(records.storeNamed ? null : condition.selection);
  const storeProblems = [
    ...condition.problems,
    ...records.problems.filter(isStoreProblem),
    ...(latest.kind === "refused"
      ? [latest.problem]
      : missedNightProblemsOf(latest.latest, run.now)),
  ];
  const familyRead = await input.readFamilyFindings(condition.storeUse);
  const familyProblems = familyCheckProblemsOf(
    familyRead,
    (path) => records.noteTitles.get(path) ?? null,
  ).filter(
    (problem) =>
      !(isStoreProblem(problem) && storeProblems.some(isStoreNamingProblem)),
  );
  const familyRefusalCauses = familyProblems
    .filter(isFamilyRefusal)
    .map((problem) => refusalCauseOf(problem.detail));
  const recordProblems = records.problems.filter(
    (problem) =>
      !isStoreProblem(problem) &&
      !familyRefusalCauses.includes(refusalCauseOf(problem.detail)),
  );
  const storeNamed = records.storeNamed || condition.problems.length > 0;
  const lists = rhythmStatusListsOf(records.lists, [
    ...storeProblems,
    ...stateReportProblemsOf(
      stateReport,
      storeNamed ? condition.storeId : null,
    ),
    ...familyProblems,
    ...recordProblems,
  ]);
  const reply = rhythmStatusReplyOf(lists, morningLineOf(lists));
  return { kind: "read", message: reply.message, data: reply.data };
}
