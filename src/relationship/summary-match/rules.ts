import type {
  ParsedProvenance,
  ParsedProvenanceWindow,
} from "../section/provenance/rules.ts";
import type {
  ProvenanceRevision,
  SummaryRevision,
} from "../section/revision/rules.ts";
import type { ParsedChapterBlock } from "../section/rules.ts";
import type {
  CountedKindEntry,
  ParsedCountedSummary,
  ParsedSummaryLine,
} from "../section/summary-line/rules.ts";
import {
  type SummaryMatchFinding,
  titleAndWindowFindings,
} from "./window/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

type ValidSummaryLine = Extract<ParsedSummaryLine, { readonly ok: true }>;

const maxNamedCountedKinds = 3;

function mismatch(detail: string): SummaryMatchFinding {
  return { kind: "summary-mismatch", detail };
}

function formatKindList(kinds: readonly CountedKindEntry[]): string {
  if (kinds.length === 0) return "no messages";
  return kinds
    .map((entry) => `${String(entry.count)} ${entry.name}`)
    .join(", ");
}

function formatCountedPart(part: ParsedCountedSummary): string {
  const head = formatKindList(part.kinds);
  return part.otherCount > 0
    ? `${head} and ${String(part.otherCount)} other`
    : head;
}

function formatGapCount(count: number): string {
  if (count === 0) return "no gaps (0)";
  if (count === 1) return "1 gap (1)";
  return `${String(count)} gaps (${String(count)})`;
}

function expectedCountedPart(
  counted: readonly CountedKindEntry[],
): ParsedCountedSummary {
  if (counted.length <= maxNamedCountedKinds) {
    return { kinds: counted, otherCount: 0 };
  }
  const otherCount = counted
    .slice(maxNamedCountedKinds)
    .reduce((total, entry) => total + entry.count, 0);
  return { kinds: counted.slice(0, maxNamedCountedKinds), otherCount };
}

function sameKindsExactly(
  left: readonly CountedKindEntry[],
  right: readonly CountedKindEntry[],
): boolean {
  if (left.length !== right.length) return false;
  return left.every(
    (entry, index) =>
      entry.count === right[index]?.count && entry.name === right[index]?.name,
  );
}

function isKindOrderPermutation(
  left: readonly CountedKindEntry[],
  right: readonly CountedKindEntry[],
): boolean {
  if (left.length !== right.length) return false;
  const sortKey = (entry: CountedKindEntry): string =>
    `${entry.name}\u0000${String(entry.count)}`;
  const leftKeys = left.map(sortKey).toSorted();
  const rightKeys = right.map(sortKey).toSorted();
  return leftKeys.every((key, index) => key === rightKeys[index]);
}

function missingCountedPartFindings(
  heading: string,
  provenanceCounted: readonly CountedKindEntry[] | null,
  hasGapsPart: boolean,
): SummaryMatchFinding[] {
  const expectedText =
    provenanceCounted === null
      ? "the recorded counted part"
      : formatCountedPart(expectedCountedPart(provenanceCounted));
  const repair = hasGapsPart
    ? `include "${expectedText}" in the summary line.`
    : `include "${expectedText}" and the gaps part in the summary line.`;
  return [
    mismatch(
      refusalLine({
        problem: `Chapter "${heading}" summary line omits the counted part (summary line has none; provenance fields expect "${expectedText}").`,
        repair,
      }),
    ),
  ];
}

function missingGapsPartFindings(
  heading: string,
  provenanceGapCount: number | null,
): SummaryMatchFinding[] {
  const expectedText =
    provenanceGapCount === null
      ? "the recorded gaps part"
      : formatGapCount(provenanceGapCount);
  return [
    mismatch(
      refusalLine({
        problem: `Chapter "${heading}" summary line omits the gaps part (summary line has none; provenance fields expect "${expectedText}").`,
        repair:
          "include the gaps part matching provenance coverage gaps in the summary line.",
      }),
    ),
  ];
}

function compareNamedKinds(
  heading: string,
  actual: readonly CountedKindEntry[],
  expected: readonly CountedKindEntry[],
): SummaryMatchFinding[] {
  if (sameKindsExactly(actual, expected)) return [];
  if (isKindOrderPermutation(actual, expected)) {
    return [
      mismatch(
        refusalLine({
          problem: `Chapter "${heading}" summary line kind order ("${formatKindList(actual)}") does not match provenance counted order ("${formatKindList(expected)}").`,
          repair:
            "order the summary line's kinds to match the provenance counted field.",
        }),
      ),
    ];
  }
  const findings: SummaryMatchFinding[] = [];
  for (let index = 0; index < actual.length; index += 1) {
    const actualEntry = actual[index];
    const expectedEntry = expected[index];
    if (actualEntry === undefined || expectedEntry === undefined) continue;
    if (
      actualEntry.name === expectedEntry.name &&
      actualEntry.count !== expectedEntry.count
    ) {
      findings.push(
        mismatch(
          refusalLine({
            problem: `Chapter "${heading}" summary line count ("${String(actualEntry.count)} ${actualEntry.name}") does not match provenance counted ("${String(expectedEntry.count)} ${expectedEntry.name}").`,
            repair:
              "update the summary line count to match the provenance counted field.",
          }),
        ),
      );
    } else if (
      actualEntry.count === expectedEntry.count &&
      actualEntry.name !== expectedEntry.name
    ) {
      findings.push(
        mismatch(
          refusalLine({
            problem: `Chapter "${heading}" summary line count name ("${actualEntry.name}") does not match provenance counted name ("${expectedEntry.name}").`,
            repair:
              "update the summary line count name to match the provenance counted field.",
          }),
        ),
      );
    } else if (
      actualEntry.count !== expectedEntry.count ||
      actualEntry.name !== expectedEntry.name
    ) {
      findings.push(
        mismatch(
          refusalLine({
            problem: `Chapter "${heading}" summary line counted entry ("${String(actualEntry.count)} ${actualEntry.name}") does not match provenance counted entry ("${String(expectedEntry.count)} ${expectedEntry.name}").`,
            repair:
              "update the summary line counted part to match the provenance counted field.",
          }),
        ),
      );
    }
  }
  return findings;
}

function compareCountedParts(
  heading: string,
  actual: ParsedCountedSummary,
  provenanceCounted: readonly CountedKindEntry[],
): SummaryMatchFinding[] {
  const expected = expectedCountedPart(provenanceCounted);
  if (actual.kinds.length !== expected.kinds.length) {
    return [
      mismatch(
        refusalLine({
          problem: `Chapter "${heading}" summary line counted part ("${formatCountedPart(actual)}") does not match provenance counted ("${formatCountedPart(expected)}").`,
          repair: `update the summary line counted part to "${formatCountedPart(expected)}".`,
        }),
      ),
    ];
  }
  const findings = compareNamedKinds(heading, actual.kinds, expected.kinds);
  if (actual.otherCount !== expected.otherCount) {
    findings.push(
      mismatch(
        refusalLine({
          problem: `Chapter "${heading}" summary line "other" sum (${String(actual.otherCount)}) does not match provenance counted remainder (${String(expected.otherCount)}).`,
          repair:
            'update the summary line "other" count to match the sum of the remaining provenance kinds.',
        }),
      ),
    );
  }
  return findings;
}

function dateFindings(
  heading: string,
  summaryLine: ValidSummaryLine,
  window: ParsedProvenanceWindow,
): SummaryMatchFinding[] {
  const findings: SummaryMatchFinding[] = [];
  if (summaryLine.firstLocalDate !== window.firstLocalDate) {
    findings.push(
      mismatch(
        refusalLine({
          problem: `Chapter "${heading}" summary line first date (${summaryLine.firstLocalDate}) does not match provenance window first date (${window.firstLocalDate}).`,
          repair:
            "update the summary line or provenance window so both name the same first local day.",
        }),
      ),
    );
  }
  if (summaryLine.lastLocalDate !== window.lastLocalDate) {
    findings.push(
      mismatch(
        refusalLine({
          problem: `Chapter "${heading}" summary line last date (${summaryLine.lastLocalDate}) does not match provenance window last date (${window.lastLocalDate}).`,
          repair:
            "update the summary line or provenance window so both name the same last local day.",
        }),
      ),
    );
  }
  return findings;
}

function revisionDateFindings(input: {
  readonly heading: string;
  readonly summaryRevision: SummaryRevision;
  readonly provenance: ParsedProvenance;
}): SummaryMatchFinding[] {
  const { heading, summaryRevision, provenance } = input;
  const provenanceRevision: ProvenanceRevision = provenance.revision;
  const hasMalformedProvenanceRevision =
    provenanceRevision.kind === "none" &&
    (provenance.fields.has("revised") || provenance.fields.has("replaces"));
  if (hasMalformedProvenanceRevision) return [];
  switch (summaryRevision.kind) {
    case "none":
      switch (provenanceRevision.kind) {
        case "none":
          return [];
        case "revised":
          return [
            mismatch(
              refusalLine({
                problem: `Chapter "${heading}" provenance carries revised date (${provenanceRevision.revisedDate}) but its summary line has no revised part.`,
                repair: `append " · revised <day> <Mon> <year>" matching "${provenanceRevision.revisedDate}" to the summary line.`,
              }),
            ),
          ];
        default: {
          const unhandled: never = provenanceRevision;
          return unhandled;
        }
      }
    case "revised":
      switch (provenanceRevision.kind) {
        case "none":
          return [
            mismatch(
              refusalLine({
                problem: `Chapter "${heading}" summary line carries revised date (${summaryRevision.revisedDate}) but provenance has no revised field.`,
                repair: `add "revised ${summaryRevision.revisedDate}; replaces <seal>" to provenance or remove the revised part from the summary line.`,
              }),
            ),
          ];
        case "revised":
          return summaryRevision.revisedDate === provenanceRevision.revisedDate
            ? []
            : [
                mismatch(
                  refusalLine({
                    problem: `Chapter "${heading}" summary line revised date (${summaryRevision.revisedDate}) does not match provenance revised date (${provenanceRevision.revisedDate}).`,
                    repair:
                      "update the summary line or provenance revised field so both name the same local day.",
                  }),
                ),
              ];
        default: {
          const unhandled: never = provenanceRevision;
          return unhandled;
        }
      }
    default: {
      const unhandled: never = summaryRevision;
      return unhandled;
    }
  }
}

function summaryLineFindings(
  block: ParsedChapterBlock,
  summaryLine: ValidSummaryLine,
  provenance: ParsedProvenance,
): SummaryMatchFinding[] {
  const findings: SummaryMatchFinding[] = [];
  if (provenance.window !== null) {
    findings.push(
      ...dateFindings(block.heading, summaryLine, provenance.window),
    );
  }
  if (summaryLine.counted === null) {
    findings.push(
      ...missingCountedPartFindings(
        block.heading,
        provenance.counted,
        summaryLine.gapCount !== null,
      ),
    );
  } else if (provenance.counted !== null) {
    findings.push(
      ...compareCountedParts(
        block.heading,
        summaryLine.counted,
        provenance.counted,
      ),
    );
  }
  if (summaryLine.gapCount === null) {
    if (summaryLine.counted !== null) {
      findings.push(
        ...missingGapsPartFindings(block.heading, provenance.coverageGapCount),
      );
    }
  } else if (
    provenance.coverageGapCount !== null &&
    summaryLine.gapCount !== provenance.coverageGapCount
  ) {
    findings.push(
      mismatch(
        refusalLine({
          problem: `Chapter "${block.heading}" summary line gap count (${formatGapCount(summaryLine.gapCount)}) does not match provenance coverage gaps (${formatGapCount(provenance.coverageGapCount)}).`,
          repair:
            "update the summary line gaps part to match the number of coverage gap entries.",
        }),
      ),
    );
  }
  if (
    !block.isDraft &&
    summaryLine.attribution !== null &&
    provenance.attribution !== null &&
    summaryLine.attribution !== provenance.attribution
  ) {
    findings.push(
      mismatch(
        refusalLine({
          problem: `Chapter "${block.heading}" summary line attribution ("${summaryLine.attribution}") does not match provenance approved attribution ("${provenance.attribution}").`,
          repair:
            "update the summary line or provenance approved field so both name the same attribution.",
        }),
      ),
    );
  }
  if (!block.isDraft) {
    findings.push(
      ...revisionDateFindings({
        heading: block.heading,
        summaryRevision: summaryLine.revision,
        provenance,
      }),
    );
  }
  return findings;
}

export function summaryMatchFindingsForChapter(
  block: ParsedChapterBlock,
): SummaryMatchFinding[] {
  if (block.entry === null || block.provenance === null) return [];
  const findings: SummaryMatchFinding[] = [];
  if (block.summaryLine !== null && block.summaryLine.ok) {
    findings.push(
      ...summaryLineFindings(block, block.summaryLine, block.provenance),
    );
  }
  if (block.provenance.window !== null) {
    findings.push(...titleAndWindowFindings(block, block.provenance.window));
  }
  return findings;
}
