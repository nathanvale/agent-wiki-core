import type { FamilyTable } from "../../family-table/rules.ts";
import { plansHeading } from "../fact-tables/plans/rules.ts";
import { standingFactsHeading } from "../fact-tables/rules.ts";
import { supersededFactsHeading } from "../fact-tables/superseded/rules.ts";
import { relationshipSectionWords } from "../section/body/rules.ts";
import { isChapterHeading } from "../section/title/rules.ts";
import { isVolumeHeading } from "../volume/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

export type BriefHeadingContext = {
  readonly activeHeading: string;
  readonly reservedHeadings: ReadonlySet<string>;
};

type BriefHeadingFamilyFinding = {
  readonly path: string;
  readonly kind: "brief-heading-unknown-family";
  readonly detail: string;
};

const builtInBriefCollisionsLower: ReadonlySet<string> = new Set(
  [
    relationshipSectionWords.briefHeading,
    "Coming up",
    standingFactsHeading,
    plansHeading,
    supersededFactsHeading,
    "My notes",
  ].map((heading) => heading.toLowerCase()),
);

const lineBreakPattern = /[\r\n]/;

function singleBriefHeadingFault(
  family: string,
  value: unknown,
): string | null {
  if (family.trim() === "") {
    return "a briefHeadings family key is blank";
  }
  if (family.trim() !== family) {
    return `briefHeadings family key "${family}" must not carry surrounding whitespace`;
  }
  if (lineBreakPattern.test(family)) {
    return `briefHeadings family key "${family}" must be a single line`;
  }
  if (typeof value !== "string") {
    return `briefHeadings["${family}"] must be a string`;
  }
  if (value.trim() === "") {
    return `briefHeadings["${family}"] is blank`;
  }
  if (value.trim() !== value) {
    return `briefHeadings["${family}"] must not carry surrounding whitespace`;
  }
  if (lineBreakPattern.test(value)) {
    return `briefHeadings["${family}"] must be a single line`;
  }
  if (
    builtInBriefCollisionsLower.has(value.toLowerCase()) ||
    isChapterHeading(value) ||
    isVolumeHeading(value)
  ) {
    return `briefHeadings["${family}"] ("${value}") collides with a built-in relationship block heading`;
  }
  return null;
}

export function briefHeadingsFault(input: {
  readonly briefHeadings: unknown;
}): string | null {
  const { briefHeadings } = input;
  if (briefHeadings === undefined) return null;
  if (
    typeof briefHeadings !== "object" ||
    briefHeadings === null ||
    Array.isArray(briefHeadings)
  ) {
    return "briefHeadings must be an object mapping family names to heading strings";
  }
  for (const [family, value] of Object.entries(briefHeadings)) {
    const fault = singleBriefHeadingFault(family, value);
    if (fault !== null) return fault;
  }
  return null;
}

export function briefHeadingContextFor(input: {
  readonly briefHeadings?: Readonly<Record<string, string>> | undefined;
  readonly familyName?: string | null | undefined;
}): BriefHeadingContext {
  const reserved = new Set<string>([relationshipSectionWords.briefHeading]);
  const map = input.briefHeadings;
  if (map !== undefined) {
    for (const heading of Object.values(map)) {
      reserved.add(heading);
    }
  }
  const familyName = input.familyName;
  const activeHeading =
    familyName !== undefined &&
    familyName !== null &&
    map !== undefined &&
    Object.hasOwn(map, familyName)
      ? (map[familyName] ?? relationshipSectionWords.briefHeading)
      : relationshipSectionWords.briefHeading;
  return {
    activeHeading,
    reservedHeadings: reserved,
  };
}

export function briefHeadingFamilyFindings(input: {
  readonly briefHeadings?: Readonly<Record<string, string>> | undefined;
  readonly table: Pick<FamilyTable, "families" | "reservedFamilies">;
  readonly path?: string | undefined;
}): readonly BriefHeadingFamilyFinding[] {
  if (input.briefHeadings === undefined) return [];
  const declaredFamilies = new Set<string>([
    ...input.table.families.map((entry) => entry.family),
    ...Object.values(input.table.reservedFamilies),
  ]);
  const path = input.path ?? "family-table.json";
  const findings: BriefHeadingFamilyFinding[] = [];
  for (const family of Object.keys(input.briefHeadings)) {
    if (declaredFamilies.has(family)) continue;
    findings.push({
      path,
      kind: "brief-heading-unknown-family",
      detail: refusalLine({
        problem: `Relationship briefHeadings names family "${family}", which is not declared in family-table.json.`,
        repair: `add family "${family}" to family-table.json or remove "${family}" from relationship.briefHeadings.`,
      }),
    });
  }
  return findings;
}
