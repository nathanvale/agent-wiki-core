import { orderedFamilyHeadingNames } from "../../../family-table/headings/rules.ts";
import type { Family, Variant } from "../../../family-table/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";
import {
  isMarkdownTitleLine,
  markdownSectionSpans,
} from "../../../shared/rules.ts";

type PrepareFiledBodyInput = {
  readonly body: string;
  readonly family: Family;
  readonly variantName?: string;
  readonly source?: string;
};

type PrepareFiledBodyOutcome =
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly message: string };

type MarkdownSectionSpan = ReturnType<typeof markdownSectionSpans>[number];

function trimBlankEdgeLines(text: string): string {
  const trimmed = text.replace(/^\n+/, "").replace(/\n+$/, "");
  return trimmed.trim() === "" ? "" : trimmed;
}

function findMarkedHeading(
  family: Family,
  variant: Variant | undefined,
  key: "plainText" | "sourceLines",
): string | undefined {
  return (
    family.headings.find((heading) => heading[key] === true)?.name ??
    variant?.headings.find((heading) => heading[key] === true)?.name
  );
}

function wrapPlainTextBody(body: string, headingName: string): string {
  const cleaned = trimBlankEdgeLines(body);
  if (cleaned === "") return body;
  const lines = cleaned.split("\n");
  const spans = markdownSectionSpans(lines, 0, 2);
  if (spans.length > 0) return body;
  const [firstLine, ...restLines] = lines;
  if (firstLine !== undefined && isMarkdownTitleLine(firstLine)) {
    const text = trimBlankEdgeLines(restLines.join("\n"));
    return text === "" ? body : `${firstLine}\n\n## ${headingName}\n\n${text}`;
  }
  return `## ${headingName}\n\n${cleaned}`;
}

function lastNonBlankLineIn(
  lines: readonly string[],
  start: number,
  end: number,
): number {
  for (let index = end - 1; index >= start; index -= 1) {
    if ((lines[index] ?? "").trim() !== "") return index;
  }
  return -1;
}

function appendToExistingSection(
  lines: readonly string[],
  existing: MarkdownSectionSpan,
  bullet: string,
): string {
  const lastContentIndex = lastNonBlankLineIn(
    lines,
    existing.bodyStartLine,
    existing.bodyEndLine,
  );
  if (lastContentIndex !== -1) {
    return [
      ...lines.slice(0, lastContentIndex + 1),
      bullet,
      ...lines.slice(lastContentIndex + 1),
    ].join("\n");
  }
  const after = lines.slice(existing.bodyEndLine);
  return [
    ...lines.slice(0, existing.headingLine + 1),
    "",
    bullet,
    ...(after.length === 0 ? [] : ["", ...after]),
  ].join("\n");
}

function insertMissingSection(input: {
  readonly cleaned: string;
  readonly lines: readonly string[];
  readonly spans: readonly MarkdownSectionSpan[];
  readonly orderedNames: readonly string[];
  readonly headingName: string;
  readonly bullet: string;
}): string {
  const normalizedOrder = input.orderedNames.map((name) =>
    name.trim().toLowerCase(),
  );
  const targetPos = normalizedOrder.indexOf(
    input.headingName.trim().toLowerCase(),
  );
  const nextSpan =
    targetPos === -1
      ? undefined
      : input.spans.find(
          (span) => normalizedOrder.indexOf(span.key) > targetPos,
        );
  if (nextSpan === undefined) {
    return `${input.cleaned}\n\n## ${input.headingName}\n\n${input.bullet}`;
  }
  const lastBefore = lastNonBlankLineIn(input.lines, 0, nextSpan.headingLine);
  const before = lastBefore === -1 ? [] : input.lines.slice(0, lastBefore + 1);
  const after = input.lines.slice(nextSpan.headingLine);
  return [
    ...before,
    ...(before.length === 0 ? [] : [""]),
    `## ${input.headingName}`,
    "",
    input.bullet,
    "",
    ...after,
  ].join("\n");
}

function insertSourceLine(input: {
  readonly body: string;
  readonly family: Family;
  readonly variant: Variant | undefined;
  readonly headingName: string;
  readonly sourceText: string;
}): string {
  const bullet = `- ${input.sourceText}`;
  const cleaned = trimBlankEdgeLines(input.body);
  if (cleaned === "") {
    return `## ${input.headingName}\n\n${bullet}`;
  }
  const lines = cleaned.split("\n");
  const spans = markdownSectionSpans(lines, 0, 2);
  const targetKey = input.headingName.trim().toLowerCase();
  const existing = spans.find((span) => span.key === targetKey);
  if (existing !== undefined) {
    return appendToExistingSection(lines, existing, bullet);
  }
  return insertMissingSection({
    cleaned,
    lines,
    spans,
    orderedNames: orderedFamilyHeadingNames(input.family, input.variant),
    headingName: input.headingName,
    bullet,
  });
}

function resolveSourceTarget(
  family: Family,
  variant: Variant | undefined,
  rawSource: string,
):
  | {
      readonly ok: true;
      readonly headingName: string;
      readonly sourceText: string;
    }
  | { readonly ok: false; readonly message: string } {
  if (rawSource.includes("\n") || rawSource.includes("\r")) {
    return {
      ok: false,
      message: refusalLine({
        problem: "Source text for --source cannot contain a line break.",
        repair: "pass one line to --source and run note file again.",
      }),
    };
  }
  const trimmed = rawSource.trim();
  if (trimmed === "") {
    return {
      ok: false,
      message: refusalLine({
        problem: "Source text for --source cannot be blank.",
        repair: "pass one non-empty line to --source and run note file again.",
      }),
    };
  }
  const headingName = findMarkedHeading(family, variant, "sourceLines");
  if (headingName === undefined) {
    return {
      ok: false,
      message: refusalLine({
        problem: `Family "${family.family}" marks no sourceLines heading in family-table.json.`,
        repair: `mark one heading with "sourceLines": true on family "${family.family}" in family-table.json, or omit --source and run note file again.`,
      }),
    };
  }
  return { ok: true, headingName, sourceText: trimmed };
}

export function prepareFiledBody(
  input: PrepareFiledBodyInput,
): PrepareFiledBodyOutcome {
  const variant =
    input.variantName === undefined
      ? undefined
      : input.family.variants?.find(
          (entry) => entry.name === input.variantName,
        );
  const sourceTarget =
    input.source === undefined
      ? undefined
      : resolveSourceTarget(input.family, variant, input.source);
  if (sourceTarget !== undefined && !sourceTarget.ok) return sourceTarget;
  const plainTextHeading = findMarkedHeading(
    input.family,
    variant,
    "plainText",
  );
  const wrappedBody =
    plainTextHeading === undefined
      ? input.body
      : wrapPlainTextBody(input.body, plainTextHeading);
  if (sourceTarget === undefined) {
    return { ok: true, body: wrappedBody };
  }
  return {
    ok: true,
    body: insertSourceLine({
      body: wrappedBody,
      family: input.family,
      variant,
      headingName: sourceTarget.headingName,
      sourceText: sourceTarget.sourceText,
    }),
  };
}
