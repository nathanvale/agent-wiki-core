import { refusalLine } from "../../shared/refusal-line.ts";
import type { Family, Variant } from "../rules.ts";
import type { Check } from "../settings/rules.ts";

export function orderedFamilyHeadingNames(
  family: Pick<Family, "headings">,
  variant: Pick<Variant, "headings"> | undefined,
): readonly string[] {
  if (variant === undefined) {
    return family.headings.map((heading) => heading.name);
  }
  return [
    ...family.headings
      .filter((heading) => heading.afterVariants !== true)
      .map((heading) => heading.name),
    ...variant.headings.map((heading) => heading.name),
    ...family.headings
      .filter((heading) => heading.afterVariants === true)
      .map((heading) => heading.name),
  ];
}

export type HeadingOptions = {
  readonly plainText?: boolean;
  readonly sourceLines?: boolean;
};

export const headingOptionKeys = ["plainText", "sourceLines"] as const;

type HeadingOptionKey = (typeof headingOptionKeys)[number];

function checkHeadingOptionBoolean(
  value: unknown,
  prefix: string,
  key: HeadingOptionKey,
): Check<boolean | undefined> {
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== "boolean") {
    return {
      ok: false,
      detail: refusalLine({
        problem: `Key "${prefix}.${key}" must be a boolean when present.`,
        repair: `set "${prefix}.${key}" to true or false, or omit it, in family-table.json.`,
      }),
    };
  }
  return { ok: true, value };
}

export function checkHeadingOptions(
  record: Record<string, unknown>,
  prefix: string,
): Check<HeadingOptions> {
  const plainText = checkHeadingOptionBoolean(
    record["plainText"],
    prefix,
    "plainText",
  );
  if (!plainText.ok) return plainText;
  const sourceLines = checkHeadingOptionBoolean(
    record["sourceLines"],
    prefix,
    "sourceLines",
  );
  if (!sourceLines.ok) return sourceLines;
  return {
    ok: true,
    value: {
      ...(plainText.value === undefined ? {} : { plainText: plainText.value }),
      ...(sourceLines.value === undefined
        ? {}
        : { sourceLines: sourceLines.value }),
    },
  };
}

export function checkUniqueHeadingOptions(
  headings: readonly ({ readonly name: string } & HeadingOptions)[],
  prefix: string,
): string | null {
  for (const key of headingOptionKeys) {
    let firstMarked: string | undefined;
    for (let index = 0; index < headings.length; index += 1) {
      const heading = headings[index];
      if (heading === undefined || heading[key] !== true) continue;
      if (firstMarked !== undefined) {
        return refusalLine({
          problem: `Key "${prefix}[${String(index)}].${key}" marks a second heading "${heading.name}" as ${key} (already marked on "${firstMarked}").`,
          repair: `keep "${key}": true on at most one heading under ${prefix} in family-table.json.`,
        });
      }
      firstMarked = heading.name;
    }
  }
  return null;
}
