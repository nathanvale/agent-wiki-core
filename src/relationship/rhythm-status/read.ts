import type { StateReportRead } from "../../ingestion/state-report/rules.ts";
import type { CalendarRead } from "../../shared/calendar/rules.ts";
import { resolveOptionalItemStore } from "../../shared/item-store/blocks.ts";
import { inspectItemStoreErasure } from "../../shared/item-store/erasure-inspect.ts";
import type { StoreRefusalReason } from "../../shared/item-store/rules.ts";
import type { LocalDay } from "../../shared/local-day/rules.ts";
import {
  type RhythmProblem,
  type RhythmRecordLists,
  type RhythmStatusData,
  type StoreGated,
  problemLineOf,
  rhythmStatusDataOf,
  stateReportProblemsOf,
  storeProblemOf,
  storeRefusalKindOf,
} from "./rules.ts";

export type RhythmRecordsAnswer =
  | {
      readonly kind: "read";
      readonly value: RhythmRecordLists;
      readonly recordFaults: readonly string[];
    }
  | {
      readonly kind: "store-refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    }
  | { readonly kind: "refused"; readonly message: string };

export type RhythmRun = { readonly now: Date; readonly today: LocalDay };

type RhythmStatusRead =
  | { readonly kind: "read"; readonly data: RhythmStatusData }
  | { readonly kind: "refused"; readonly message: string };

type StoreConditionRead = {
  readonly gate: "open" | "closed";
  readonly storeId: string | null;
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
}): StoreConditionRead {
  const resolved = resolveOptionalItemStore(input);
  switch (resolved.kind) {
    case "none":
      return { gate: "open", storeId: null, problems: [] };
    case "refused":
      return {
        gate: "closed",
        storeId: null,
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
    case "clean":
      return { gate: "open", storeId, problems: [] };
    case "pending-erasure":
      return {
        gate: "closed",
        storeId,
        problems: [
          storeProblemOf(
            "pending-erasure",
            `ingestion-batch push --resume-erase ${inspection.requestId}`,
          ),
        ],
      };
    case "problem":
      return {
        gate: "closed",
        storeId,
        problems: [storeProblemOf(inspection.condition, inspection.message)],
      };
    default: {
      const unhandled: never = inspection;
      return unhandled;
    }
  }
}

function recordListsOf(answer: RhythmRecordsAnswer): {
  readonly lists: StoreGated<RhythmRecordLists>;
  readonly problems: readonly RhythmProblem[];
  readonly storeNamed: boolean;
} {
  switch (answer.kind) {
    case "read":
      return {
        lists: { kind: "read", value: answer.value },
        storeNamed: false,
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
        problems: [
          storeProblemOf(storeRefusalKindOf(answer.reason), answer.message),
        ],
      };
    case "refused":
      return {
        lists: { kind: "unreadable" },
        storeNamed: false,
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

export async function readRhythmStatus(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly calendar: { read(): CalendarRead };
  readonly readStateReport: () => Promise<StateReportRead>;
  readonly readRecords: (run: RhythmRun) => Promise<RhythmRecordsAnswer>;
}): Promise<RhythmStatusRead> {
  const clock = input.calendar.read();
  if (!clock.ok) return { kind: "refused", message: clock.message };
  const run: RhythmRun = { now: clock.instant, today: clock.day };
  const condition = readStoreCondition(input);
  const stateReport = await input.readStateReport();
  if (condition.gate === "closed") {
    return {
      kind: "read",
      data: rhythmStatusDataOf({ kind: "unreadable" }, [
        ...condition.problems,
        ...stateReportProblemsOf(
          stateReport,
          condition.problems.length > 0 ? condition.storeId : null,
        ),
      ]),
    };
  }
  const records = recordListsOf(await input.readRecords(run));
  return {
    kind: "read",
    data: rhythmStatusDataOf(records.lists, [
      ...records.problems,
      ...stateReportProblemsOf(
        stateReport,
        records.storeNamed ? condition.storeId : null,
      ),
    ]),
  };
}
