import { isRealIsoDay, nextFence } from "../../../shared/rules.ts";
import { isValidMomentTitle } from "../title/rules.ts";

export const relationshipSectionWords = {
  briefHeading: "The story so far",
  suggestedMomentPrefix: "Suggested moment: ",
  recalledIdeasPrefix: "Recalled ideas from ",
  provenancePrefix: "provenance:",
  ownerConfirmed: "Owner confirmed",
  toneUnclear: "unclear",
} as const;

const briefCuePattern = /^- \*\*([^*]+?):\*\*[ \t]+(.+)$/;
const recalledIdeasPattern =
  /^Recalled ideas from ([^:]+): ([^/]+) \/ ([^/]+) \/ ([^/]+)$/;
const ownerConfirmedPattern =
  /\bOwner confirmed (\d{4}-\d{2}-\d{2})(?![-\p{L}\p{N}])/u;
const inlineFootnotePattern = /\^\[/;
const numberedFootnotePattern = /\[\^[^\]]+\]/;
const trailingBracketedListPattern = /\[[^\]]+\][ \t]*$/;
const blockquotePattern = /^[ \t]*>/;
const provenanceLinePattern = /^[ \t]*provenance:/i;
const deeperHeadingPattern = /^#{4,6}[ \t]+(.+?)[ \t]*$/;

type MemoMark = "Observed" | "Inferred" | "Owner's word" | "Pattern";

const memoMarkPrefixes: readonly {
  readonly mark: MemoMark;
  readonly prefix: string;
}[] = [
  { mark: "Observed", prefix: "Observed: " },
  { mark: "Inferred", prefix: "Inferred: " },
  { mark: "Owner's word", prefix: "Owner's word: " },
  { mark: "Pattern", prefix: "Pattern: " },
];

export type BlockBodyItem =
  | { readonly kind: "blockquote"; readonly text: string }
  | { readonly kind: "fenced-block" }
  | { readonly kind: "unknown-heading"; readonly heading: string }
  | { readonly kind: "provenance"; readonly text: string }
  | { readonly kind: "prose"; readonly text: string }
  | { readonly kind: "wrapped-claim"; readonly text: string }
  | { readonly kind: "draft-line"; readonly text: string }
  | {
      readonly kind: "draft-line-invalid";
      readonly text: string;
      readonly detail: string;
    }
  | {
      readonly kind: "brief-line";
      readonly raw: string;
      readonly text: string;
      readonly cueValid: boolean;
      readonly hasVisibleEvidence: boolean;
    }
  | {
      readonly kind: "chapter-claim";
      readonly raw: string;
      readonly text: string;
      readonly mark: MemoMark | null;
      readonly hasVisibleEvidence: boolean;
      readonly ownerConfirmed: boolean;
    };

function hasVisibleEvidence(line: string): boolean {
  return (
    inlineFootnotePattern.test(line) ||
    numberedFootnotePattern.test(line) ||
    trailingBracketedListPattern.test(line)
  );
}

function hasValidOwnerConfirmation(text: string): boolean {
  const matched = ownerConfirmedPattern.exec(text);
  return matched !== null && isRealIsoDay(matched[1] ?? "");
}

function parseMemoMarkClaim(line: string): BlockBodyItem {
  const afterBullet = line.slice(2);
  for (const entry of memoMarkPrefixes) {
    if (afterBullet.startsWith(entry.prefix)) {
      const claimText = afterBullet.slice(entry.prefix.length).trim();
      if (claimText.length > 0) {
        return {
          kind: "chapter-claim",
          raw: line,
          text: claimText,
          mark: entry.mark,
          hasVisibleEvidence: hasVisibleEvidence(line),
          ownerConfirmed: hasValidOwnerConfirmation(claimText),
        };
      }
    }
  }
  return {
    kind: "chapter-claim",
    raw: line,
    text: afterBullet.trim(),
    mark: null,
    hasVisibleEvidence: hasVisibleEvidence(line),
    ownerConfirmed: false,
  };
}

function parseBriefBullet(line: string): BlockBodyItem {
  const matched = briefCuePattern.exec(line);
  if (matched !== null) {
    const cue = (matched[1] ?? "").trim();
    const text = (matched[2] ?? "").trim();
    return {
      kind: "brief-line",
      raw: line,
      text,
      cueValid: cue.length > 0 && text.length > 0,
      hasVisibleEvidence: hasVisibleEvidence(line),
    };
  }
  return {
    kind: "brief-line",
    raw: line,
    text: line.slice(2).trim(),
    cueValid: false,
    hasVisibleEvidence: hasVisibleEvidence(line),
  };
}

function isValidRecalledIdeasLine(line: string): boolean {
  const matched = recalledIdeasPattern.exec(line);
  if (matched === null) return false;
  return [matched[1], matched[2], matched[3], matched[4]].every(
    (part) => part !== undefined && part.trim().length > 0,
  );
}

function isDraftDetailLine(line: string): boolean {
  return (
    line.startsWith(relationshipSectionWords.suggestedMomentPrefix) ||
    line.startsWith(relationshipSectionWords.recalledIdeasPrefix)
  );
}

function validateDraftDetailLine(
  line: string,
  isDraft: boolean,
  seenSuggested: boolean,
  seenRecalled: boolean,
): {
  readonly item: BlockBodyItem;
  readonly isSuggested: boolean;
  readonly isRecalled: boolean;
} {
  const isSuggested = line.startsWith(
    relationshipSectionWords.suggestedMomentPrefix,
  );
  const isRecalled = line.startsWith(
    relationshipSectionWords.recalledIdeasPrefix,
  );
  if (!isDraft) {
    return {
      item: {
        kind: "draft-line-invalid",
        text: line,
        detail:
          "an approved chapter must not carry a Suggested moment or Recalled ideas line",
      },
      isSuggested,
      isRecalled,
    };
  }
  if (isSuggested) {
    const moment = line.slice(
      relationshipSectionWords.suggestedMomentPrefix.length,
    );
    const invalid =
      seenSuggested || seenRecalled || !isValidMomentTitle(moment);
    return {
      item: invalid
        ? {
            kind: "draft-line-invalid",
            text: line,
            detail:
              'a draft chapter carries at most one "Suggested moment: <moment title>" line straight after the summary line',
          }
        : { kind: "draft-line", text: line },
      isSuggested,
      isRecalled,
    };
  }
  return {
    item: isValidRecalledIdeasLine(line)
      ? { kind: "draft-line", text: line }
      : {
          kind: "draft-line-invalid",
          text: line,
          detail:
            'a recalled-ideas line must read "Recalled ideas from <book>: <idea> / <idea> / <idea>"',
        },
    isSuggested,
    isRecalled,
  };
}

type LineScanMode = "brief" | "chapter-body" | "plain-lines";

type ClassifiedLine = {
  readonly item: BlockBodyItem;
  readonly countsAsContent: boolean;
  readonly isBullet: boolean;
};

function classifyBodyLine(
  line: string,
  mode: LineScanMode,
  previousWasBullet: boolean,
): ClassifiedLine {
  const deeper = deeperHeadingPattern.exec(line);
  if (deeper !== null && deeper[1] !== undefined) {
    return {
      item: { kind: "unknown-heading", heading: deeper[1].trim() },
      countsAsContent: false,
      isBullet: false,
    };
  }
  if (blockquotePattern.test(line)) {
    return {
      item: { kind: "blockquote", text: line },
      countsAsContent: false,
      isBullet: false,
    };
  }
  if (provenanceLinePattern.test(line)) {
    return {
      item: { kind: "provenance", text: line },
      countsAsContent: false,
      isBullet: false,
    };
  }
  if (mode === "chapter-body" && isDraftDetailLine(line)) {
    return {
      item: {
        kind: "draft-line-invalid",
        text: line,
        detail:
          "Suggested moment and Recalled ideas lines belong directly after a draft chapter's summary line",
      },
      countsAsContent: false,
      isBullet: false,
    };
  }
  if (mode !== "plain-lines" && line.startsWith("- ")) {
    return {
      item:
        mode === "brief" ? parseBriefBullet(line) : parseMemoMarkClaim(line),
      countsAsContent: true,
      isBullet: true,
    };
  }
  return previousWasBullet
    ? {
        item: { kind: "wrapped-claim", text: line },
        countsAsContent: false,
        isBullet: true,
      }
    : {
        item: { kind: "prose", text: line },
        countsAsContent: true,
        isBullet: false,
      };
}

export function scanBodyItems(
  lines: readonly string[],
  mode: LineScanMode,
): {
  readonly items: readonly BlockBodyItem[];
  readonly contentLineCount: number;
} {
  const items: BlockBodyItem[] = [];
  let contentLineCount = 0;
  let fence: string | null = null;
  let previousWasBullet = false;

  for (const line of lines) {
    const updatedFence = nextFence(fence, line);
    if (fence === null && updatedFence !== null) {
      fence = updatedFence;
      previousWasBullet = false;
      items.push({ kind: "fenced-block" });
      continue;
    }
    if (fence !== null) {
      fence = updatedFence;
      continue;
    }
    if (line.trim() === "") {
      previousWasBullet = false;
      continue;
    }
    const classified = classifyBodyLine(line, mode, previousWasBullet);
    previousWasBullet = classified.isBullet;
    if (classified.countsAsContent) contentLineCount += 1;
    items.push(classified.item);
  }
  return { items, contentLineCount };
}

export function isNonSummaryLine(line: string): boolean {
  return (
    line.startsWith("- ") ||
    deeperHeadingPattern.test(line) ||
    blockquotePattern.test(line) ||
    provenanceLinePattern.test(line) ||
    nextFence(null, line) !== null ||
    isDraftDetailLine(line)
  );
}

export function nextContentLineIndex(
  lines: readonly string[],
  start: number,
): number {
  let cursor = start;
  while (cursor < lines.length) {
    const current = lines[cursor] ?? "";
    if (current.trim() !== "") break;
    cursor += 1;
  }
  return cursor;
}

export function readDraftChapterLines(
  bodyLines: readonly string[],
  start: number,
  isDraft: boolean,
): { readonly nextCursor: number; readonly items: readonly BlockBodyItem[] } {
  const items: BlockBodyItem[] = [];
  let cursor = start;
  let seenSuggested = false;
  let seenRecalled = false;
  while (cursor < bodyLines.length) {
    const line = bodyLines[cursor] ?? "";
    if (!isDraftDetailLine(line)) break;
    const checked = validateDraftDetailLine(
      line,
      isDraft,
      seenSuggested,
      seenRecalled,
    );
    if (checked.isSuggested) seenSuggested = true;
    if (checked.isRecalled) seenRecalled = true;
    items.push(checked.item);
    cursor += 1;
  }
  return { nextCursor: cursor, items };
}
