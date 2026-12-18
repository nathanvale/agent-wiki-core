import { blockKeyMark } from "../../../note-surface/rules.ts";
import {
  type BlockSeal,
  parseBlockSeal,
} from "../../../shared/item-store/rules.ts";
import {
  type LocalDay,
  parseLocalDay,
} from "../../../shared/local-day/rules.ts";
import { hasControlCharacter } from "../../../shared/text/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export const summaryMonthNames = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export const monthNumberByName: Readonly<Record<string, string>> =
  Object.fromEntries(
    summaryMonthNames.map((name, index) => [
      name,
      String(index + 1).padStart(2, "0"),
    ]),
  );

const summaryRevisionPattern = new RegExp(
  `^revised ([1-9]|[12]\\d|3[01]) (${summaryMonthNames.join("|")}) (\\d{4})$`,
);

const revisedBecauseLead = "Revised because:";
const revisedBecausePrefix = `${revisedBecauseLead} `;

export type ProvenanceRevision =
  | { readonly kind: "none" }
  | {
      readonly kind: "revised";
      readonly revisedDate: LocalDay;
      readonly replacesSeal: BlockSeal;
    };

export type SummaryRevision =
  | { readonly kind: "none" }
  | { readonly kind: "revised"; readonly revisedDate: LocalDay };

export type ParsedRevisionReason =
  | { readonly kind: "absent" }
  | {
      readonly kind: "present";
      readonly reason: string;
      readonly raw: string;
      readonly line: number;
    };

type ProvenanceRevisionFault = {
  readonly kind: "shape-provenance-missing-field";
  readonly detail: string;
};

type ParsedRevisionReasonLine =
  | { readonly ok: true; readonly reason: string }
  | { readonly ok: false; readonly detail: string };

export function formatSummaryRevisionTail(input: {
  readonly revisedDate: LocalDay;
}): string {
  const year = input.revisedDate.slice(0, 4);
  const monthIndex = Number.parseInt(input.revisedDate.slice(5, 7), 10) - 1;
  const day = String(Number.parseInt(input.revisedDate.slice(8, 10), 10));
  const monthName = summaryMonthNames[monthIndex] ?? "";
  return `${blockKeyMark}revised ${day} ${monthName} ${year}`;
}

export function formatProvenanceRevisionTail(input: {
  readonly revisedDate: LocalDay;
  readonly replacesSeal: BlockSeal;
}): string {
  return `revised ${input.revisedDate}; replaces ${input.replacesSeal}`;
}

export function isSummaryRevisionPart(input: {
  readonly raw: string;
}): boolean {
  return input.raw === "revised" || input.raw.startsWith("revised ");
}

export function parseSummaryRevisionPart(input: {
  readonly raw: string;
}): LocalDay | null {
  const matched = summaryRevisionPattern.exec(input.raw);
  if (matched === null) return null;
  const day = (matched[1] ?? "").padStart(2, "0");
  const month = monthNumberByName[matched[2] ?? ""];
  const year = matched[3] ?? "";
  if (month === undefined) return null;
  return parseLocalDay(`${year}-${month}-${day}`);
}

export function isValidProvenanceRevisedValue(value: string): boolean {
  return parseLocalDay(value) !== null;
}

export function isValidProvenanceReplacesValue(value: string): boolean {
  return parseBlockSeal(value) !== null;
}

export function parseProvenanceRevisionFields(input: {
  readonly revisedRaw: string | undefined;
  readonly replacesRaw: string | undefined;
}): {
  readonly revision: ProvenanceRevision;
  readonly faults: readonly ProvenanceRevisionFault[];
} {
  if (input.revisedRaw === undefined && input.replacesRaw === undefined) {
    return { revision: { kind: "none" }, faults: [] };
  }
  if (input.revisedRaw !== undefined && input.replacesRaw === undefined) {
    return {
      revision: { kind: "none" },
      faults: [
        {
          kind: "shape-provenance-missing-field",
          detail: refusalLine({
            problem:
              'Provenance field "revised" requires "replaces <seal>" straight after it.',
            repair: 'add "; replaces <seal>" straight after the revised field.',
          }),
        },
      ],
    };
  }
  if (input.revisedRaw === undefined && input.replacesRaw !== undefined) {
    return {
      revision: { kind: "none" },
      faults: [
        {
          kind: "shape-provenance-missing-field",
          detail: refusalLine({
            problem:
              'Provenance field "replaces" requires "revised <YYYY-MM-DD>" straight before it.',
            repair:
              'add "revised <YYYY-MM-DD>; " straight before the replaces field.',
          }),
        },
      ],
    };
  }
  const revisedDate = parseLocalDay(input.revisedRaw ?? "");
  const replacesSeal = parseBlockSeal(input.replacesRaw ?? "");
  if (revisedDate === null || replacesSeal === null) {
    return { revision: { kind: "none" }, faults: [] };
  }
  return {
    revision: { kind: "revised", revisedDate, replacesSeal },
    faults: [],
  };
}

export function isRevisionReasonLine(line: string): boolean {
  return line.startsWith(revisedBecauseLead);
}

function parseRevisionReasonLine(input: {
  readonly text: string;
}): ParsedRevisionReasonLine {
  if (!input.text.startsWith(revisedBecausePrefix)) {
    return {
      ok: false,
      detail: refusalLine({
        problem:
          'A revision reason line must read "Revised because: <reason>".',
        repair: 'format the line as "Revised because: <reason>".',
      }),
    };
  }
  const reason = input.text.slice(revisedBecausePrefix.length);
  if (
    reason.length === 0 ||
    reason.trim() !== reason ||
    hasControlCharacter(reason)
  ) {
    return {
      ok: false,
      detail: refusalLine({
        problem:
          'A revision reason line must carry non-empty single-line text after "Revised because: ".',
        repair: 'provide single-line reason text after "Revised because: ".',
      }),
    };
  }
  return { ok: true, reason };
}

type RevisionReasonLineOutcome =
  | { readonly kind: "absent" }
  | {
      readonly kind: "present";
      readonly reason: string;
      readonly raw: string;
      readonly line: number;
    }
  | {
      readonly kind: "invalid";
      readonly text: string;
      readonly detail: string;
      readonly line: number;
    };

export function readChapterRevisionReasonLine(input: {
  readonly entry: { readonly text: string; readonly line: number } | undefined;
  readonly isDraft: boolean;
  readonly isRevised: boolean;
}): RevisionReasonLineOutcome {
  const { entry } = input;
  if (entry === undefined || !isRevisionReasonLine(entry.text)) {
    return { kind: "absent" };
  }
  if (input.isDraft) {
    return {
      kind: "invalid",
      text: entry.text,
      detail: refusalLine({
        problem: 'A draft chapter must not carry a "Revised because:" line.',
        repair: 'remove the "Revised because:" line from the draft chapter.',
      }),
      line: entry.line,
    };
  }
  if (!input.isRevised) {
    return {
      kind: "invalid",
      text: entry.text,
      detail: refusalLine({
        problem:
          'A non-revised approved chapter must not carry a "Revised because:" line.',
        repair: 'remove the "Revised because:" line from this chapter.',
      }),
      line: entry.line,
    };
  }
  const parsed = parseRevisionReasonLine({ text: entry.text });
  if (!parsed.ok) {
    return {
      kind: "invalid",
      text: entry.text,
      detail: parsed.detail,
      line: entry.line,
    };
  }
  return {
    kind: "present",
    reason: parsed.reason,
    raw: entry.text,
    line: entry.line,
  };
}
