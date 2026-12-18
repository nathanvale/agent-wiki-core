import type { SectionRead } from "../../../note-surface/rules.ts";
import {
  draftSummaryFromHeader,
  type ValidParsedDraftHeader,
} from "../parse/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export type DraftThroughLineChange =
  | {
      readonly status: "unchanged";
      readonly current: string | null;
    }
  | {
      readonly status: "changed";
      readonly current: string | null;
      readonly proposed: string;
    };

export function draftThroughLineChangeForSection(
  section: SectionRead,
  header: ValidParsedDraftHeader | null,
): DraftThroughLineChange {
  const raw = Object.hasOwn(section.note.context.headerFields, "summary")
    ? section.note.context.headerFields["summary"]
    : undefined;
  const current = typeof raw === "string" ? raw : null;
  const proposed = header === null ? null : draftSummaryFromHeader(header);
  if (proposed === null || proposed === current) {
    return { status: "unchanged", current };
  }
  return { status: "changed", current, proposed };
}

type ThroughLineFindingKind =
  | "through-line-missing"
  | "through-line-too-long"
  | "through-line-name";

type ThroughLineFinding = {
  readonly check: "draft-audit";
  readonly kind: ThroughLineFindingKind;
  readonly line: number;
  readonly detail: string;
};

function throughLineFinding(
  kind: ThroughLineFindingKind,
  line: number,
  detail: string,
): ThroughLineFinding {
  return { check: "draft-audit", kind, line, detail };
}

function firstWordOfNoteName(noteName: string | null): string | null {
  if (noteName === null) return null;
  const trimmed = noteName.trim();
  if (trimmed === "") return null;
  const matched = /^[\p{L}\p{N}]+/u.exec(trimmed);
  return matched?.[0] ?? null;
}

const wordCharacterPattern = /[\p{L}\p{N}]/u;

function startsWithFirstName(summary: string, firstWord: string): boolean {
  if (!summary.toLowerCase().startsWith(firstWord.toLowerCase())) return false;
  const next = summary.slice(firstWord.length, firstWord.length + 1);
  return next === "" || !wordCharacterPattern.test(next);
}

export function newChapterThroughLineFindings(
  header: ValidParsedDraftHeader,
  summaryMaxLength: number | null,
  isPersonRecord: boolean,
  noteName: string | null,
): ThroughLineFinding[] {
  if (header.kind === "none") {
    return [
      throughLineFinding(
        "through-line-missing",
        1,
        refusalLine({
          problem:
            'Draft adds a chapter without header fields holding "summary".',
          repair:
            "open the draft with YAML front matter holding only a single-line summary field.",
        }),
      ),
    ];
  }
  const line = header.summaryLine ?? 1;
  if (!Object.hasOwn(header.properties, "summary")) {
    return [
      throughLineFinding(
        "through-line-missing",
        1,
        refusalLine({
          problem: 'Draft header fields omit "summary".',
          repair:
            "open the draft with YAML front matter holding only a single-line summary field.",
        }),
      ),
    ];
  }
  if (Object.keys(header.properties).some((key) => key !== "summary")) {
    return [
      throughLineFinding(
        "through-line-missing",
        line,
        refusalLine({
          problem: 'Draft header fields must hold only "summary".',
          repair:
            "remove every header field other than summary from the draft.",
        }),
      ),
    ];
  }
  const raw = header.properties["summary"];
  if (typeof raw !== "string" || raw.trim() === "") {
    return [
      throughLineFinding(
        "through-line-missing",
        line,
        refusalLine({
          problem: 'Draft "summary" header field is empty.',
          repair:
            "write a non-empty single-line summary in the draft header fields.",
        }),
      ),
    ];
  }
  if (
    header.summarySpansMultipleLines ||
    raw.includes("\n") ||
    raw.includes("\r")
  ) {
    return [
      throughLineFinding(
        "through-line-missing",
        line,
        refusalLine({
          problem: 'Draft "summary" header field spans more than one line.',
          repair: "write the proposed summary on one line.",
        }),
      ),
    ];
  }
  const findings: ThroughLineFinding[] = [];
  if (summaryMaxLength !== null && raw.length > summaryMaxLength) {
    findings.push(
      throughLineFinding(
        "through-line-too-long",
        line,
        refusalLine({
          problem: `Proposed summary is ${String(raw.length)} characters; the limit is ${String(summaryMaxLength)}.`,
          repair: `shorten the draft summary to at most ${String(summaryMaxLength)} characters.`,
        }),
      ),
    );
  }
  if (isPersonRecord) {
    const firstWord = firstWordOfNoteName(noteName);
    if (firstWord !== null && !startsWithFirstName(raw, firstWord)) {
      findings.push(
        throughLineFinding(
          "through-line-name",
          line,
          refusalLine({
            problem: `Proposed summary does not start with "${firstWord}".`,
            repair: `write the proposed summary in third person starting with "${firstWord}".`,
          }),
        ),
      );
    }
  }
  return findings;
}
