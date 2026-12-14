import { readBlockMarkers } from "../../../block-marker/rules.ts";
import type { BlockMarkerRead } from "../../../block-marker/rules.ts";
import {
  bodyStartLineAfterHeader,
  markdownSectionSpans,
  unixLineEndings,
} from "../../../shared/rules.ts";
import {
  addLineToSection,
  addSectionAtEnd,
  addSectionBeforeHeading,
  readBodyLineStates,
  removeMatchedLine,
  sectionLastLineIn,
  textFromLines,
  type BodyLineStates,
} from "./line/rules.ts";

export type SectionEditRefusalReason =
  | "section-missing"
  | "section-undeclared"
  | "section-duplicate"
  | "section-command-owned"
  | "section-marked-block"
  | "section-open-fence"
  | "line-invalid"
  | "line-not-found"
  | "line-ambiguous";

type RawSectionEdit =
  | {
      readonly kind: "append";
      readonly section: string;
      readonly line: string;
      readonly createIfMissing: boolean;
    }
  | {
      readonly kind: "replace";
      readonly section: string;
      readonly matchLine: string;
      readonly nextLine: string;
    }
  | {
      readonly kind: "remove";
      readonly section: string;
      readonly matchLine: string;
    };

type SectionEditOutcome =
  | {
      readonly ok: true;
      readonly text: string;
      readonly createdSection: boolean;
    }
  | {
      readonly ok: false;
      readonly reason: SectionEditRefusalReason;
      readonly message: string;
    };

type SectionRefusal = Extract<SectionEditOutcome, { readonly ok: false }>;
type MarkdownSectionSpan = ReturnType<typeof markdownSectionSpans>[number];

function markerLineSetOf(read: BlockMarkerRead): ReadonlySet<number> {
  return new Set(read.markers.map((marker) => marker.line));
}

function unpairedMarkerRefusal(
  marker: BlockMarkerRead["unpaired"][number],
): SectionRefusal {
  switch (marker.kind) {
    case "start":
    case "end": {
      const markerKind = marker.kind === "start" ? "BEGIN" : "END";
      return {
        ok: false,
        reason: "section-marked-block",
        message: `The note body contains an unpaired ${markerKind} block marker for "${marker.key}". Repair: restore or remove the unmatched BEGIN/END block marker in the note and run the command again.`,
      };
    }
    default: {
      const unhandled: never = marker;
      return unhandled;
    }
  }
}

function ownerZoneEndOf(input: {
  readonly read: BlockMarkerRead;
  readonly rawTexts: readonly string[];
  readonly ignoreHeadingLines: readonly boolean[];
  readonly targetSpan: MarkdownSectionSpan;
  readonly markerLines: ReadonlySet<number>;
}): number {
  let limit = input.targetSpan.bodyEndLine;
  const thirdSpans = markdownSectionSpans(
    input.rawTexts.slice(0, input.targetSpan.bodyEndLine),
    input.targetSpan.bodyStartLine,
    3,
    { ignoreLines: input.ignoreHeadingLines },
  );
  const firstSub = thirdSpans[0];
  if (firstSub !== undefined && firstSub.headingLine < limit) {
    limit = firstSub.headingLine;
  }
  for (let index = input.targetSpan.bodyStartLine; index < limit; index += 1) {
    if (input.read.insidePair[index] === true || input.markerLines.has(index)) {
      return index;
    }
  }
  return limit;
}

function appendMissingSectionAtEnd(input: {
  readonly read: BlockMarkerRead;
  readonly heading: string;
  readonly line: string;
  readonly hadTrailingNewline: boolean;
  readonly hasOpenHtmlComment: boolean;
}): SectionEditOutcome {
  if (input.hasOpenHtmlComment) {
    return {
      ok: false,
      reason: "section-open-fence",
      message:
        "The note body ends inside an unclosed HTML comment, so a new section cannot be appended at the end of the note. Repair: close the unclosed HTML comment (-->) in the note and run the command again.",
    };
  }
  return {
    ok: true,
    createdSection: true,
    text: addSectionAtEnd({
      lines: input.read.lines,
      heading: input.heading,
      contentLine: input.line,
      fileEol: input.read.eol,
      hadTrailingNewline: input.hadTrailingNewline,
    }),
  };
}

function createMissingSection(input: {
  readonly read: BlockMarkerRead;
  readonly spans: ReturnType<typeof markdownSectionSpans>;
  readonly allowedHeadings: readonly string[];
  readonly section: string;
  readonly line: string;
  readonly hadTrailingNewline: boolean;
  readonly hasOpenHtmlComment: boolean;
}): SectionEditOutcome {
  const targetKey = input.section.toLowerCase();
  if (input.allowedHeadings.length === 0) {
    return appendMissingSectionAtEnd({
      read: input.read,
      heading: input.section,
      line: input.line,
      hadTrailingNewline: input.hadTrailingNewline,
      hasOpenHtmlComment: input.hasOpenHtmlComment,
    });
  }
  const normalizedAllowed = input.allowedHeadings.map((name) =>
    name.trim().toLowerCase(),
  );
  const targetPos = normalizedAllowed.indexOf(targetKey);
  if (targetPos === -1) {
    return {
      ok: false,
      reason: "section-undeclared",
      message: `Heading "## ${input.section}" is not declared for this note's family. Repair: choose a declared heading from family-table.json or declare "${input.section}" before creating it.`,
    };
  }
  const canonicalHeading = input.allowedHeadings[targetPos] ?? input.section;
  const nextSpan = input.spans.find(
    (span) =>
      input.read.insidePair[span.headingLine] !== true &&
      normalizedAllowed.indexOf(span.key) > targetPos,
  );
  if (nextSpan !== undefined) {
    return {
      ok: true,
      createdSection: true,
      text: addSectionBeforeHeading({
        lines: input.read.lines,
        beforeLine: nextSpan.headingLine,
        heading: canonicalHeading,
        contentLine: input.line,
        fileEol: input.read.eol,
      }),
    };
  }
  return appendMissingSectionAtEnd({
    read: input.read,
    heading: canonicalHeading,
    line: input.line,
    hadTrailingNewline: input.hadTrailingNewline,
    hasOpenHtmlComment: input.hasOpenHtmlComment,
  });
}

function findMatchingLines(input: {
  readonly read: BlockMarkerRead;
  readonly lineStates: BodyLineStates;
  readonly markerLines: ReadonlySet<number>;
  readonly targetSpan: MarkdownSectionSpan;
  readonly matchLine: string;
}): {
  readonly visibleMatches: readonly number[];
  readonly markedBlockHit: boolean;
} {
  const visibleMatches: number[] = [];
  let markedBlockHit = false;
  for (
    let index = input.targetSpan.bodyStartLine;
    index < input.targetSpan.bodyEndLine;
    index += 1
  ) {
    const line = input.read.lines[index];
    if (line === undefined || line.text !== input.matchLine) continue;
    if (input.read.insidePair[index] === true || input.markerLines.has(index)) {
      markedBlockHit = true;
      continue;
    }
    if (
      input.lineStates.fenceLines[index] === true ||
      input.lineStates.commentExcludedLines[index] === true
    ) {
      continue;
    }
    visibleMatches.push(index);
  }
  return { visibleMatches, markedBlockHit };
}

function applyMatchLineEdit(input: {
  readonly read: BlockMarkerRead;
  readonly lineStates: BodyLineStates;
  readonly markerLines: ReadonlySet<number>;
  readonly targetSpan: MarkdownSectionSpan;
  readonly hadTrailingNewline: boolean;
  readonly edit: Extract<
    RawSectionEdit,
    { readonly kind: "replace" | "remove" }
  >;
}): SectionEditOutcome {
  const { visibleMatches, markedBlockHit } = findMatchingLines({
    read: input.read,
    lineStates: input.lineStates,
    markerLines: input.markerLines,
    targetSpan: input.targetSpan,
    matchLine: input.edit.matchLine,
  });
  if (visibleMatches.length === 0) {
    if (markedBlockHit) {
      return {
        ok: false,
        reason: "section-marked-block",
        message: `Target line in section "${input.edit.section}" is inside a marked block and cannot be edited by note edit. Repair: edit only unsealed owner lines outside block markers.`,
      };
    }
    return {
      ok: false,
      reason: "line-not-found",
      message: `Target line was not found in unsealed lines of section "${input.edit.section}". Repair: provide the exact line text as it appears in the section and run the command again.`,
    };
  }
  if (visibleMatches.length > 1) {
    return {
      ok: false,
      reason: "line-ambiguous",
      message: `Target line appears ${String(visibleMatches.length)} times in section "${input.edit.section}". Repair: make the target line unique before replacing or removing it.`,
    };
  }
  const matchIndex = visibleMatches[0];
  const output = [...input.read.lines];
  const matched = matchIndex === undefined ? undefined : output[matchIndex];
  if (matchIndex === undefined || matched === undefined) {
    return {
      ok: false,
      reason: "line-not-found",
      message: `Target line was not found in section "${input.edit.section}". Repair: provide the exact line text and run the command again.`,
    };
  }
  if (input.edit.kind === "replace") {
    output[matchIndex] = { text: input.edit.nextLine, eol: matched.eol };
    return { ok: true, createdSection: false, text: textFromLines(output) };
  }
  return {
    ok: true,
    createdSection: false,
    text: removeMatchedLine({
      lines: input.read.lines,
      matchIndex,
      hadTrailingNewline: input.hadTrailingNewline,
    }),
  };
}

function bodyPreflightRefusal(input: {
  readonly read: BlockMarkerRead;
  readonly lineStates: BodyLineStates;
  readonly commandOwnedKeys: ReadonlySet<string>;
  readonly section: string;
  readonly targetKey: string;
}): SectionRefusal | null {
  if (input.lineStates.hasOpenFence) {
    return {
      ok: false,
      reason: "section-open-fence",
      message:
        "The note body contains an unclosed fenced code block. Repair: close the fenced code block in the note and run the command again.",
    };
  }
  const firstUnpaired = input.read.unpaired[0];
  if (firstUnpaired !== undefined) {
    return unpairedMarkerRefusal(firstUnpaired);
  }
  if (input.commandOwnedKeys.has(input.targetKey)) {
    return {
      ok: false,
      reason: "section-command-owned",
      message: `Section "${input.section}" is command-owned and cannot be edited by note edit. Repair: use the command that owns "${input.section}" instead.`,
    };
  }
  return null;
}

function handleMissingTargetSection(input: {
  readonly read: BlockMarkerRead;
  readonly spans: ReturnType<typeof markdownSectionSpans>;
  readonly allowedHeadings: readonly string[];
  readonly edit: RawSectionEdit;
  readonly hasMarkedTargetHeading: boolean;
  readonly hadTrailingNewline: boolean;
  readonly hasOpenHtmlComment: boolean;
}): SectionEditOutcome {
  if (input.hasMarkedTargetHeading) {
    return {
      ok: false,
      reason: "section-marked-block",
      message: `Section "## ${input.edit.section}" sits inside a marked block and cannot be edited by note edit. Repair: edit only unsealed sections outside block markers.`,
    };
  }
  if (input.edit.kind === "append" && input.edit.createIfMissing) {
    return createMissingSection({
      read: input.read,
      spans: input.spans,
      allowedHeadings: input.allowedHeadings,
      section: input.edit.section,
      line: input.edit.line,
      hadTrailingNewline: input.hadTrailingNewline,
      hasOpenHtmlComment: input.hasOpenHtmlComment,
    });
  }
  const hint =
    input.edit.kind === "append"
      ? `add "## ${input.edit.section}" to the note or set createIfMissing: true`
      : `add "## ${input.edit.section}" to the note`;
  return {
    ok: false,
    reason: "section-missing",
    message: `Section "## ${input.edit.section}" does not exist in the note. Repair: ${hint} and run the command again.`,
  };
}

function applyAppendEdit(input: {
  readonly read: BlockMarkerRead;
  readonly lineStates: BodyLineStates;
  readonly rawTexts: readonly string[];
  readonly visibleHeadingIgnoreLines: readonly boolean[];
  readonly markerLines: ReadonlySet<number>;
  readonly targetSpan: MarkdownSectionSpan;
  readonly hadTrailingNewline: boolean;
  readonly section: string;
  readonly line: string;
}): SectionEditOutcome {
  const ownerZoneEnd = ownerZoneEndOf({
    read: input.read,
    rawTexts: input.rawTexts,
    ignoreHeadingLines: input.visibleHeadingIgnoreLines,
    targetSpan: input.targetSpan,
    markerLines: input.markerLines,
  });
  const lastLine = sectionLastLineIn({
    lines: input.read.lines,
    headingLine: input.targetSpan.headingLine,
    bodyStartLine: input.targetSpan.bodyStartLine,
    ownerZoneEnd,
  });
  if (input.lineStates.commentOpenAfterLine[lastLine] === true) {
    return {
      ok: false,
      reason: "section-open-fence",
      message: `Section "## ${input.section}" ends inside an unclosed HTML comment, so a line cannot be appended there. Repair: close the unclosed HTML comment (-->) in the note and run the command again.`,
    };
  }
  return {
    ok: true,
    createdSection: false,
    text: addLineToSection({
      lines: input.read.lines,
      fileEol: input.read.eol,
      headingLine: input.targetSpan.headingLine,
      bodyStartLine: input.targetSpan.bodyStartLine,
      ownerZoneEnd,
      line: input.line,
      hadTrailingNewline: input.hadTrailingNewline,
    }),
  };
}

export function applySingleSectionEdit(input: {
  readonly text: string;
  readonly closingHeaderLine: number;
  readonly commandOwnedKeys: ReadonlySet<string>;
  readonly allowedHeadings: readonly string[];
  readonly edit: RawSectionEdit;
}): SectionEditOutcome {
  const normalizedCopy = unixLineEndings(input.text.replace(/^\uFEFF/, ""));
  const afterHeader = bodyStartLineAfterHeader(normalizedCopy);
  const bodyStart = afterHeader > 0 ? afterHeader : input.closingHeaderLine + 1;
  const read = readBlockMarkers(input.text, bodyStart);
  const lineStates = readBodyLineStates(read.lines, bodyStart);
  const targetKey = input.edit.section.toLowerCase();
  const preflight = bodyPreflightRefusal({
    read,
    lineStates,
    commandOwnedKeys: input.commandOwnedKeys,
    section: input.edit.section,
    targetKey,
  });
  if (preflight !== null) return preflight;
  const markerLines = markerLineSetOf(read);
  const rawTexts = read.lines.map((line) => line.text);
  const visibleHeadingIgnoreLines = read.lines.map(
    (_line, index) =>
      lineStates.commentIgnoreLines[index] === true ||
      read.insidePair[index] === true ||
      markerLines.has(index),
  );
  const spans = markdownSectionSpans(rawTexts, bodyStart, 2, {
    ignoreLines: visibleHeadingIgnoreLines,
  });
  const allSpans = markdownSectionSpans(rawTexts, bodyStart, 2, {
    ignoreLines: lineStates.commentIgnoreLines,
  });
  const hasMarkedTargetHeading = allSpans.some(
    (span) =>
      span.key === targetKey &&
      (read.insidePair[span.headingLine] === true ||
        markerLines.has(span.headingLine)),
  );
  const matching = spans.filter((span) => span.key === targetKey);
  if (matching.length > 1) {
    return {
      ok: false,
      reason: "section-duplicate",
      message: `Heading "## ${input.edit.section}" appears ${String(matching.length)} times in the note. Repair: keep one "## ${input.edit.section}" section and run the command again.`,
    };
  }
  const hadTrailingNewline =
    read.lines.length === 0 ? true : (read.lines.at(-1)?.eol ?? "") !== "";
  const targetSpan = matching[0];
  if (targetSpan === undefined) {
    return handleMissingTargetSection({
      read,
      spans,
      allowedHeadings: input.allowedHeadings,
      edit: input.edit,
      hasMarkedTargetHeading,
      hadTrailingNewline,
      hasOpenHtmlComment: lineStates.hasOpenHtmlComment,
    });
  }
  if (input.edit.kind === "append") {
    return applyAppendEdit({
      read,
      lineStates,
      rawTexts,
      visibleHeadingIgnoreLines,
      markerLines,
      targetSpan,
      hadTrailingNewline,
      section: input.edit.section,
      line: input.edit.line,
    });
  }
  return applyMatchLineEdit({
    read,
    lineStates,
    markerLines,
    targetSpan,
    hadTrailingNewline,
    edit: input.edit,
  });
}
