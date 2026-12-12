import type { Check } from "../../family/rules.ts";
import {
  type StateReportRead,
  type UnfinishedCommandKind,
  stateCommandKind,
  unfinishedNextSteps,
} from "../../ingestion/state-report/rules.ts";
import type { PrivacyLevel, RecordId } from "../../note-surface/rules.ts";
import type {
  ItemStoreProblemKind,
  StoreRefusalReason,
} from "../../shared/item-store/rules.ts";

export const problemLineLimit = 120;

const cutMark = "...";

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
    "No push has arrived in the last 36 hours; check the nightly run.",
} as const satisfies Record<StoreProblemKind, ProblemLine>;

export const stateReportLines = {
  push: () => "A push never finished; push the same batch again.",
  "reflection-add": () =>
    "A reflection capture never finished; the next capture closes it.",
  "chapter-apply": (title) =>
    `A chapter apply for ${title ?? "a record"} never finished; run it again.`,
  "weekly-log-apply": () =>
    "A weekly-log apply never finished; run it again with the same draft.",
  "brief-refresh": () =>
    "A brief refresh never finished; run the same brief refresh again.",
  note: (title) =>
    `A note write for ${title ?? "a record"} never finished; check the note by hand.`,
  other: () => "A change never finished; run state report for its next step.",
  "state-unreadable": () =>
    "The tool's state cannot be read; run state report for the repair.",
} as const satisfies Record<StateReportProblemKind, ProblemLine>;

const controlOrFormat = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;

function codePointsOf(text: string): number {
  return [...text].length;
}

function cutTitle(title: string, budget: number): string {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let kept = "";
  for (const { segment } of segmenter.segment(title)) {
    if (codePointsOf(kept) + codePointsOf(segment) > budget) break;
    kept += segment;
  }
  return `${kept.trimEnd()}${cutMark}`;
}

export function problemLineOf(line: ProblemLine, title: string | null): string {
  if (title === null) return line(null);
  const clean = title.replace(controlOrFormat, " ").trim();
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
        ? "a record"
        : note.title;
    case "high":
    case "strictest":
      return "a record";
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

export type RhythmRecordLists = {
  readonly today: readonly {
    readonly record: RecordId;
    readonly title: string;
    readonly at: string;
  }[];
  readonly rebuiltToday: number;
  readonly uncited: readonly {
    readonly record: RecordId;
    readonly count: number;
  }[];
};

export type RhythmStatusData = {
  readonly today: RhythmRecordLists["today"] | null;
  readonly briefs: { readonly rebuiltToday: number } | null;
  readonly uncited: RhythmRecordLists["uncited"] | null;
  readonly problems: readonly RhythmProblem[];
};

export function rhythmStatusDataOf(
  lists: StoreGated<RhythmRecordLists>,
  problems: readonly RhythmProblem[],
): RhythmStatusData {
  switch (lists.kind) {
    case "read":
      return {
        today: lists.value.today,
        briefs: { rebuiltToday: lists.value.rebuiltToday },
        uncited: lists.value.uncited,
        problems,
      };
    case "unreadable":
      return { today: null, briefs: null, uncited: null, problems };
    default: {
      const unhandled: never = lists;
      return unhandled;
    }
  }
}

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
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
      `Briefs rebuilt today: ${plural(data.briefs.rebuiltToday, "record", "records")}.`,
    );
  }
  if (data.uncited !== null && data.uncited.length > 0) {
    const items = data.uncited.reduce((sum, entry) => sum + entry.count, 0);
    lines.push(
      `Uncited: ${plural(items, "item", "items")} across ${plural(data.uncited.length, "record", "records")}.`,
    );
  }
  for (const problem of data.problems) lines.push(`Problem: ${problem.line}`);
  return lines;
}
