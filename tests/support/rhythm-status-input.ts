import type { FamilyFindingsRead } from "../../src/family/check-read/rules.ts";
import type { RhythmRecordsAnswer } from "../../src/relationship/rhythm-status/read.ts";
import {
  parseLocalDay,
  parseLogWeek,
} from "../../src/shared/local-day/rules.ts";
import { firstStoreId, ingestionWiki, newStateHome } from "./ingestion-wiki.ts";

const runDay = parseLocalDay("2026-05-15");
const runInstant = new Date("2026-05-15T12:00:00Z");
export const emptyRecordLists = {
  today: [],
  rebuiltToday: 0,
  outOfDate: [],
  uncited: [],
  checkIn: { week: logWeekOf("2026-W19"), done: true },
  chapters: [],
  needsOwner: {
    suggestions: 0,
    dueNextTimeNotes: 0,
    staleFacts: 0,
    reconfirmations: 0,
    proposedReopens: 0,
  },
  pendingSuggestions: [],
};
export const readLists: RhythmRecordsAnswer = {
  kind: "read",
  value: emptyRecordLists,
  recordFaults: [],
  noteTitles: new Map(),
};
export const emptyStatusLists = {
  today: [],
  briefs: { rebuiltToday: 0, outOfDate: [] },
  uncited: [],
  checkIn: { week: logWeekOf("2026-W19"), done: true },
  chapters: [],
  needsOwner: {
    suggestions: 0,
    dueNextTimeNotes: 0,
    staleFacts: 0,
    reconfirmations: 0,
    proposedReopens: 0,
  },
  pendingSuggestions: [],
};

function logWeekOf(text: string) {
  const week = parseLogWeek(text);
  if (week === null) throw new Error(`Expected a log week: ${text}`);
  return week;
}

const busyStoreCondition = {
  storeId: firstStoreId,
  store: `${firstStoreId}.sqlite`,
  condition: "busy" as const,
  message: "The item store is busy.",
  repair: "wait for the running write to finish.",
};

export function statusInput(overrides: {
  readonly readRecords?: () => Promise<RhythmRecordsAnswer>;
  readonly readFamilyFindings?: () => Promise<FamilyFindingsRead>;
  readonly stateRefused?: boolean;
  readonly selectedStore?: boolean;
}) {
  if (runDay === null) throw new Error("Expected a local day.");
  return {
    cli: "fixture-wiki",
    wikiRoot: ingestionWiki({
      storeId: overrides.selectedStore === true ? firstStoreId : null,
    }),
    environment: { XDG_STATE_HOME: newStateHome() },
    calendar: {
      read: () => ({ ok: true as const, instant: runInstant, day: runDay }),
    },
    readStateReport: () =>
      Promise.resolve(
        overrides.stateRefused === true
          ? {
              kind: "refused" as const,
              message: "The state folder cannot be read.",
            }
          : {
              kind: "read" as const,
              unfinished: [],
              pendingErasures: [],
              storeConditions:
                overrides.selectedStore === true ? [busyStoreCondition] : [],
            },
      ),
    readRecords: overrides.readRecords ?? (() => Promise.resolve(readLists)),
    readFamilyFindings:
      overrides.readFamilyFindings ??
      (() => Promise.resolve({ kind: "findings" as const, findings: [] })),
  };
}
