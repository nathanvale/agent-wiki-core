import type { FamilyFindingsRead } from "../../family/check-read/rules.ts";
import type { Check, Finding } from "../../family/rules.ts";
import {
  type StateReportRead,
  type UnfinishedCommandKind,
  stateCommandKind,
  unfinishedNextSteps,
} from "../../ingestion/state-report/rules.ts";
import type { PrivacyLevel, RecordId } from "../../note-surface/rules.ts";
import type { LocalDay, LogWeek } from "../../shared/local-day/rules.ts";
import type {
  ItemStoreProblemKind,
  StoreRefusalReason,
} from "../../shared/item-store/rules.ts";
import {
  type MorningLineAnswer,
  type NeedsOwner,
  codePointsOf,
  countOf,
  cutMark,
  cutTitle,
  morningLineFallback,
  oneLineOf,
} from "./morning-line/rules.ts";
import { refusalLine, repairMarker } from "../../shared/refusal-line.ts";

const problemLineLimit = 120;

const noteTitleFallback = "a record";

type StoreProblemKind =
  | ItemStoreProblemKind
  | "pending-erasure"
  | "no-recent-push";

type StateReportProblemKind = UnfinishedCommandKind | "state-unreadable";

export type RhythmProblem =
  | {
      readonly raisedBy: "store";
      readonly kind: StoreProblemKind;
      readonly detail: string;
      readonly line: string;
    }
  | {
      readonly raisedBy: "state-report";
      readonly kind: StateReportProblemKind;
      readonly detail: string;
      readonly line: string;
    }
  | {
      readonly raisedBy: "family-check";
      readonly check: Check | "refused";
      readonly kind: string;
      readonly detail: string;
      readonly line: string;
    }
  | {
      readonly raisedBy: "rhythm-status";
      readonly kind: "morning-line-over-limit";
      readonly detail: string;
      readonly line: string;
    };

export type StoreGated<T> =
  | { readonly kind: "read"; readonly value: T }
  | { readonly kind: "unreadable" };

type ProblemLine = (title: string | null) => string;

const storeProblemLines = {
  "below-floor": () =>
    "The item store is older than its epoch floor; restore it from a backup.",
  "newer-format": () =>
    "The item store was written by a newer version of this tool; upgrade the tool.",
  "wrong-identity": () =>
    "The item store belongs to another wiki; check the wiki's item store ID.",
  corrupt: () => "The item store is damaged; restore it from a backup.",
  unreadable: () =>
    "The item store cannot be read; check its folder and permissions.",
  "interrupted-write": () =>
    "A push stopped part way; run the same ingestion-batch push again.",
  busy: () => "The item store was busy; run rhythm status again.",
  "store-error": () =>
    "The item store could not be read; run state report for the repair.",
  "pending-erasure": () =>
    "An erasure is not finished; run ingestion-batch push --resume-erase.",
  "no-recent-push": () =>
    "No evidence pushed for over a day. Check that the nightly run ran.",
} as const satisfies Record<StoreProblemKind, ProblemLine>;

const stateReportLines = {
  push: () => "A push never finished; push the same batch again.",
  "reflection-add": () =>
    "A reflection capture never finished; the next capture closes it.",
  "chapter-apply": (title) =>
    `A chapter apply for ${title ?? "a record"} never finished; run it again.`,
  "chapter-reopen": (title) =>
    `A chapter reopen for ${title ?? "a record"} never finished; run the same command again.`,
  "weekly-log-apply": () =>
    "A weekly-log apply never finished; run it again with the same draft.",
  "brief-refresh": () =>
    "A brief refresh never finished; run the same brief refresh again.",
  note: (title) =>
    `A note write for ${title ?? "a record"} never finished; check the note by hand.`,
  "note-edit": (title) =>
    `A note edit for ${title ?? "a record"} never finished; run note edit apply again with the same --edit-file and fingerprints.`,
  other: () => "A change never finished; run state report for its next step.",
  "state-unreadable": () =>
    "The tool's state cannot be read; run state report for the repair.",
} as const satisfies Record<StateReportProblemKind, ProblemLine>;

const familyCheckLines = {
  archetype: () =>
    "The archetype table has a problem; run family check for the finding.",
  "base-fields": (title) =>
    `The note for ${title ?? "a record"} has a base field problem; run family check for the finding.`,
  "heading-rule": (title) =>
    `The note for ${title ?? "a record"} breaks its heading rule; run family check for the finding.`,
  "item-store": () =>
    "The item store holds items no note claims; run family check for the finding.",
  "note-name": (title) =>
    `The note for ${title ?? "a record"} has a name problem; run family check for the finding.`,
  relationship: (title) =>
    `The relationship section for ${title ?? "a record"} has a problem; run family check for the finding.`,
  seal: (title) =>
    `A sealed block for ${title ?? "a record"} was changed; run family check for the finding.`,
  surface: (title) =>
    `The note surface could not check ${title ?? "a record"}; run family check for the finding.`,
  variant: (title) =>
    `The note for ${title ?? "a record"} has a variant problem; run family check for the finding.`,
  view: (title) =>
    `${title === null || title === noteTitleFallback ? "A record" : title}: a generated block was edited by hand. Run brief refresh --rescue with the owner present.`,
  "weekly-log": () =>
    "The weekly log has a problem; run family check for the finding.",
  "wiki-rule": (title) =>
    `The note for ${title ?? "a record"} breaks a wiki rule; run family check for the finding.`,
  refused: () => "Family check could not run; run family check for the repair.",
} as const satisfies Record<Check | "refused", ProblemLine>;

export function problemLineOf(line: ProblemLine, title: string | null): string {
  if (title === null) return line(null);
  const clean = oneLineOf(title);
  const whole = line(clean);
  if (codePointsOf(whole) <= problemLineLimit) return whole;
  const budget =
    problemLineLimit - codePointsOf(line("")) - codePointsOf(cutMark);
  return line(cutTitle(clean, Math.max(budget, 0)));
}

export function noteTitleOf(note: {
  readonly level: PrivacyLevel;
  readonly title: string | null;
}): string {
  switch (note.level) {
    case "normal":
      return note.title === null || note.title.trim() === ""
        ? noteTitleFallback
        : note.title;
    case "high":
    case "strictest":
      return noteTitleFallback;
    default: {
      const unhandled: never = note.level;
      return unhandled;
    }
  }
}

export function storeProblemOf(
  kind: StoreProblemKind,
  detail: string,
): RhythmProblem {
  return {
    raisedBy: "store",
    kind,
    detail,
    line: problemLineOf(storeProblemLines[kind], null),
  };
}

export function storeRefusalKindOf(
  reason: StoreRefusalReason,
): StoreProblemKind {
  switch (reason) {
    case "busy":
    case "interrupted-write":
    case "newer-format":
    case "corrupt":
    case "below-floor":
    case "store-error":
      return reason;
    case "not-writable":
      return "unreadable";
    case "identity":
      return "wrong-identity";
    case "erasure-pending":
      return "pending-erasure";
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

export function stateReportProblemsOf(
  read: StateReportRead,
  skipStoreId: string | null,
): readonly RhythmProblem[] {
  switch (read.kind) {
    case "refused":
      return [
        {
          raisedBy: "state-report",
          kind: "state-unreadable",
          detail: read.message,
          line: problemLineOf(stateReportLines["state-unreadable"], null),
        },
      ];
    case "read":
      return [
        ...read.unfinished.map((entry): RhythmProblem => {
          const kind = stateCommandKind(entry.commandIdentity);
          return {
            raisedBy: "state-report",
            kind,
            detail: entry.erasure?.nextStep ?? unfinishedNextSteps[kind],
            line: problemLineOf(stateReportLines[kind], null),
          };
        }),
        ...read.pendingErasures
          .filter((entry) => entry.storeId !== skipStoreId)
          .map((entry) => storeProblemOf("pending-erasure", entry.nextStep)),
        ...read.storeConditions
          .filter((entry) => entry.storeId !== skipStoreId)
          .map((entry) => storeProblemOf(entry.condition, entry.message)),
      ];
    default: {
      const unhandled: never = read;
      return unhandled;
    }
  }
}

export function familyCheckProblemsOf(
  read: FamilyFindingsRead,
  titleAt: (path: string) => string | null,
): readonly RhythmProblem[] {
  switch (read.kind) {
    case "findings":
      return read.findings.map(
        (finding: Finding): RhythmProblem => ({
          raisedBy: "family-check",
          check: finding.check,
          kind: finding.kind,
          detail: finding.detail,
          line: problemLineOf(
            familyCheckLines[finding.check],
            titleAt(finding.path),
          ),
        }),
      );
    case "store-refused":
      return [storeProblemOf(storeRefusalKindOf(read.reason), read.message)];
    case "refused":
      return [
        {
          raisedBy: "family-check",
          check: "refused",
          kind: "refused",
          detail: read.message,
          line: problemLineOf(familyCheckLines.refused, null),
        },
      ];
    default: {
      const unhandled: never = read;
      return unhandled;
    }
  }
}

export function refusalCauseOf(detail: string): string {
  const repairAt = detail.indexOf(` ${repairMarker}`);
  return repairAt === -1 ? detail : detail.slice(0, repairAt);
}

export const missedNightAgeMilliseconds = 36 * 60 * 60 * 1000;

export type LatestPushRead =
  | { readonly kind: "none" }
  | { readonly kind: "pushed"; readonly arrivedAt: string | null };

export function missedNightProblemsOf(
  latest: LatestPushRead,
  now: Date,
): readonly RhythmProblem[] {
  if (latest.kind === "none" || latest.arrivedAt === null) return [];
  const arrivedMilliseconds = Date.parse(latest.arrivedAt);
  if (Number.isNaN(arrivedMilliseconds)) return [];
  if (now.getTime() - arrivedMilliseconds <= missedNightAgeMilliseconds) {
    return [];
  }
  return [
    storeProblemOf(
      "no-recent-push",
      refusalLine({
        problem: `The newest push receipt arrived at ${latest.arrivedAt}.`,
        repair: "check that the nightly run ran, then push its batches.",
      }),
    ),
  ];
}

export type RecordCount = {
  readonly record: RecordId;
  readonly count: number;
};

export type RhythmRecordLists = {
  readonly today: readonly {
    readonly record: RecordId;
    readonly title: string;
    readonly at: string;
  }[];
  readonly rebuiltToday: number;
  readonly outOfDate: readonly {
    readonly record: RecordId;
    readonly outOfDate: boolean;
  }[];
  readonly uncited: readonly RecordCount[];
  readonly checkIn: { readonly week: LogWeek; readonly done: boolean };
  readonly chapters: readonly {
    readonly record: RecordId;
    readonly title: string;
    readonly dueOn: LocalDay;
  }[];
  readonly needsOwner: NeedsOwner;
  readonly pendingSuggestions: readonly RecordCount[];
};

export type RhythmStatusLists = {
  readonly today: RhythmRecordLists["today"] | null;
  readonly briefs: {
    readonly rebuiltToday: number;
    readonly outOfDate: RhythmRecordLists["outOfDate"];
  } | null;
  readonly uncited: RhythmRecordLists["uncited"] | null;
  readonly checkIn: RhythmRecordLists["checkIn"] | null;
  readonly chapters: RhythmRecordLists["chapters"] | null;
  readonly needsOwner: NeedsOwner | null;
  readonly pendingSuggestions: RhythmRecordLists["pendingSuggestions"] | null;
  readonly problems: readonly RhythmProblem[];
};

export type RhythmStatusData = RhythmStatusLists & {
  readonly morningLine: string;
};

export function rhythmStatusListsOf(
  lists: StoreGated<RhythmRecordLists>,
  problems: readonly RhythmProblem[],
): RhythmStatusLists {
  switch (lists.kind) {
    case "read": {
      const { value } = lists;
      return {
        today: value.today,
        briefs: {
          rebuiltToday: value.rebuiltToday,
          outOfDate: value.outOfDate,
        },
        uncited: value.uncited,
        checkIn: value.checkIn,
        chapters: value.chapters,
        needsOwner: value.needsOwner,
        pendingSuggestions: value.pendingSuggestions,
        problems,
      };
    }
    case "unreadable":
      return {
        today: null,
        briefs: null,
        uncited: null,
        checkIn: null,
        chapters: null,
        needsOwner: null,
        pendingSuggestions: null,
        problems,
      };
    default: {
      const unhandled: never = lists;
      return unhandled;
    }
  }
}

export function rhythmStatusReplyOf(
  lists: RhythmStatusLists,
  answer: MorningLineAnswer,
): { readonly message: string; readonly data: RhythmStatusData } {
  switch (answer.kind) {
    case "built":
      return {
        message: answer.line,
        data: { ...lists, morningLine: answer.line },
      };
    case "over-limit":
      return {
        message: morningLineFallback,
        data: {
          ...lists,
          problems: [
            ...lists.problems,
            {
              raisedBy: "rhythm-status",
              kind: "morning-line-over-limit",
              detail: refusalLine({
                problem: `The morning line came to ${String(answer.length)} code points, over its limit.`,
                repair:
                  "run rhythm status --wiki <root> --json and read the lists.",
              }),
              line: morningLineFallback,
            },
          ],
          morningLine: morningLineFallback,
        },
      };
    default: {
      const unhandled: never = answer;
      return unhandled;
    }
  }
}

export function rhythmPlainLines(data: {
  readonly today: readonly { readonly title: string }[] | null;
  readonly briefs: { readonly rebuiltToday: number } | null;
  readonly uncited: readonly { readonly count: number }[] | null;
  readonly problems: readonly { readonly line: string }[];
}): readonly string[] {
  const lines: string[] = [];
  if (data.today !== null && data.today.length > 0) {
    lines.push(`Today: ${data.today.map((entry) => entry.title).join(", ")}.`);
  }
  if (data.briefs !== null && data.briefs.rebuiltToday > 0) {
    lines.push(
      `Briefs rebuilt today: ${countOf(data.briefs.rebuiltToday, "record", "records")}.`,
    );
  }
  if (data.uncited !== null && data.uncited.length > 0) {
    const items = data.uncited.reduce((sum, entry) => sum + entry.count, 0);
    lines.push(
      `Uncited: ${countOf(items, "item", "items")} across ${countOf(data.uncited.length, "record", "records")}.`,
    );
  }
  for (const problem of data.problems) lines.push(`Problem: ${problem.line}`);
  return lines;
}
