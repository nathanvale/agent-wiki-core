import { z } from "zod";

export const morningLineLimit = 200;

export const cutMark = "...";

export const morningLineFallback =
  "Problems: the morning line could not be built. Run rhythm status --json.";

const morningLineWords = {
  problems: "Problems",
  today: "Today",
  briefsRebuilt: "Briefs rebuilt",
  needsYou: "Needs you",
  noProblems: "none",
  nobodyToday: "nobody booked",
  nothingNeeded: "nothing",
  unknown: "unknown",
  checkIn: "check-in",
} as const;

export type NeedsOwner = {
  readonly suggestions: number;
  readonly dueNextTimeNotes: number;
  readonly staleFacts: number;
  readonly reconfirmations: number;
  readonly proposedReopens: number;
};

export function countOf(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

const needsOwnerWords = {
  suggestions: (count) => countOf(count, "suggestion", "suggestions"),
  dueNextTimeNotes: (count) =>
    countOf(count, "due next-time note", "due next-time notes"),
  staleFacts: (count) => countOf(count, "stale fact", "stale facts"),
  reconfirmations: (count) =>
    countOf(count, "reconfirmation", "reconfirmations"),
  proposedReopens: (count) =>
    countOf(count, "proposed reopen", "proposed reopens"),
} as const satisfies Record<keyof NeedsOwner, (count: number) => string>;

const needsOwnerOrder = [
  "suggestions",
  "dueNextTimeNotes",
  "staleFacts",
  "reconfirmations",
  "proposedReopens",
] as const satisfies readonly (keyof NeedsOwner)[];

export type MorningLineLists = {
  readonly today:
    | readonly {
        readonly record: string;
        readonly title: string;
      }[]
    | null;
  readonly briefs: { readonly rebuiltToday: number } | null;
  readonly checkIn: { readonly done: boolean } | null;
  readonly chapters: readonly unknown[] | null;
  readonly needsOwner: NeedsOwner | null;
  readonly problems: readonly { readonly line: string }[];
};

export function codePointsOf(text: string): number {
  return [...text].length;
}

function withinMorningLineLimit(line: string): boolean {
  return codePointsOf(line) <= morningLineLimit;
}

const morningLineSchema = z
  .string()
  .refine(withinMorningLineLimit)
  .brand<"MorningLine">();

type MorningLine = z.infer<typeof morningLineSchema>;

export type MorningLineAnswer =
  | { readonly kind: "built"; readonly line: MorningLine }
  | { readonly kind: "over-limit"; readonly length: number };

export function morningLineAnswerOf(line: string): MorningLineAnswer {
  const parsed = morningLineSchema.safeParse(line);
  return parsed.success
    ? { kind: "built", line: parsed.data }
    : { kind: "over-limit", length: codePointsOf(line) };
}

const controlOrFormat = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;

export function oneLineOf(text: string): string {
  return text.replace(controlOrFormat, " ").trim();
}

function todayTitlesOf(
  today: NonNullable<MorningLineLists["today"]>,
): readonly string[] {
  const seen = new Set<string>();
  const titles: string[] = [];
  for (const entry of today) {
    if (seen.has(entry.record)) continue;
    seen.add(entry.record);
    titles.push(oneLineOf(entry.title));
  }
  return titles;
}

function needsYouItemsOf(lists: MorningLineLists): readonly string[] | null {
  if (
    lists.checkIn === null ||
    lists.chapters === null ||
    lists.needsOwner === null
  ) {
    return null;
  }
  const items: string[] = [];
  if (!lists.checkIn.done) items.push(morningLineWords.checkIn);
  if (lists.chapters.length > 0) {
    items.push(
      `${countOf(lists.chapters.length, "chapter", "chapters")} to close`,
    );
  }
  const orderedNeeds: Record<(typeof needsOwnerOrder)[number], number> =
    lists.needsOwner;
  const verifiedNeeds: NeedsOwner = orderedNeeds;
  for (const key of needsOwnerOrder) {
    const count = verifiedNeeds[key];
    if (count > 0) items.push(needsOwnerWords[key](count));
  }
  return items;
}

type MorningLineParts = {
  readonly firstProblem: string | null;
  readonly moreProblems: number;
  readonly todayTitles: readonly string[] | null;
  readonly rebuilt: string;
  readonly needsYou: readonly string[] | null;
};

function keptWithMore(
  items: readonly string[],
  kept: number,
  empty: string,
): string {
  if (items.length === 0) return empty;
  const shown = items.slice(0, kept).join(", ");
  const dropped = items.length - kept;
  if (dropped === 0) return shown;
  return kept === 0
    ? `+${String(dropped)} more`
    : `${shown} +${String(dropped)} more`;
}

function spelledLine(
  parts: MorningLineParts,
  cut: {
    readonly problem: string | null;
    readonly todayKept: number;
    readonly needsKept: number;
  },
): string {
  const words = morningLineWords;
  const problems =
    cut.problem === null
      ? words.noProblems
      : parts.moreProblems === 0
        ? cut.problem
        : `${cut.problem} +${String(parts.moreProblems)} more`;
  const today =
    parts.todayTitles === null
      ? words.unknown
      : keptWithMore(parts.todayTitles, cut.todayKept, words.nobodyToday);
  const needsYou =
    parts.needsYou === null
      ? words.unknown
      : keptWithMore(parts.needsYou, cut.needsKept, words.nothingNeeded);
  return `${words.problems}: ${problems}. ${words.today}: ${today}. ${words.briefsRebuilt}: ${parts.rebuilt}. ${words.needsYou}: ${needsYou}.`;
}

export function cutTitle(title: string, budget: number): string {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let kept = "";
  for (const { segment } of segmenter.segment(title)) {
    if (codePointsOf(kept) + codePointsOf(segment) > budget) break;
    kept += segment;
  }
  return `${kept.trimEnd()}${cutMark}`;
}

function partsOf(lists: MorningLineLists): MorningLineParts {
  const [first] = lists.problems;
  return {
    firstProblem:
      first === undefined ? null : oneLineOf(first.line).replace(/\.$/u, ""),
    moreProblems: Math.max(lists.problems.length - 1, 0),
    todayTitles: lists.today === null ? null : todayTitlesOf(lists.today),
    rebuilt:
      lists.briefs === null
        ? morningLineWords.unknown
        : String(lists.briefs.rebuiltToday),
    needsYou: needsYouItemsOf(lists),
  };
}

function fittedLine(parts: MorningLineParts): string {
  let todayKept = parts.todayTitles?.length ?? 0;
  let needsKept = parts.needsYou?.length ?? 0;
  const lineOf = (problem: string | null) =>
    spelledLine(parts, { problem, todayKept, needsKept });
  while (!withinMorningLineLimit(lineOf(parts.firstProblem)) && todayKept > 0) {
    todayKept -= 1;
  }
  while (!withinMorningLineLimit(lineOf(parts.firstProblem)) && needsKept > 0) {
    needsKept -= 1;
  }
  const whole = lineOf(parts.firstProblem);
  if (withinMorningLineLimit(whole) || parts.firstProblem === null) {
    return whole;
  }
  const room =
    morningLineLimit - (codePointsOf(whole) - codePointsOf(parts.firstProblem));
  return lineOf(
    cutTitle(parts.firstProblem, Math.max(room - codePointsOf(cutMark), 0)),
  );
}

export function morningLineOf(lists: MorningLineLists): MorningLineAnswer {
  return morningLineAnswerOf(fittedLine(partsOf(lists)));
}
