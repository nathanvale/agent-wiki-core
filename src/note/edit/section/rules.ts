import { readBlockMarkers } from "../../../block-marker/rules.ts";
import type { BlockMarkerRead, TextLine } from "../../../block-marker/rules.ts";
import {
  bodyStartLineAfterHeader,
  markdownSectionSpans,
  unixLineEndings,
} from "../../../shared/rules.ts";
import {
  addSectionAtEnd,
  addSectionBeforeHeading,
  ensureLineEol,
  readBodyLineStates,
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

function markerLineSetOf(read: BlockMarkerRead): ReadonlySet<number> {
  return new Set(read.markers.map((marker) => marker.line));
}

function ownerZoneEndOf(input: {
  readonly read: BlockMarkerRead;
  readonly rawTexts: readonly string[];
  readonly lineStates: BodyLineStates;
  readonly bodyStartLine: number;
  readonly bodyEndLine: number;
  readonly markerLines: ReadonlySet<number>;
}): number {
  let limit = input.bodyEndLine;
  const thirdSpans = markdownSectionSpans(
    input.rawTexts.slice(0, input.bodyEndLine),
    input.bodyStartLine,
    3,
    { ignoreLines: input.lineStates.commentIgnoreLines },
  );
  const firstSub = thirdSpans[0];
  if (firstSub !== undefined && firstSub.headingLine < limit) {
    limit = firstSub.headingLine;
  }
  for (let index = input.bodyStartLine; index < limit; index += 1) {
    if (input.read.insidePair[index] === true || input.markerLines.has(index)) {
      return index;
    }
  }
  return limit;
}

function lastNonBlankLineIn(
  lines: readonly TextLine[],
  start: number,
  end: number,
): number {
  let found = -1;
  for (let index = start; index < end; index += 1) {
    if ((lines[index]?.text ?? "").trim() !== "") found = index;
  }
  return found;
}

function appendIntoEmptyOwnerZone(input: {
  readonly output: TextLine[];
  readonly headingLine: number;
  readonly bodyStartLine: number;
  readonly ownerZoneEnd: number;
  readonly line: string;
  readonly fileEol: "\r\n" | "\n";
  readonly hadTrailingNewline: boolean;
}): string {
  const { output, fileEol } = input;
  const eofLine: TextLine = {
    text: input.line,
    eol: input.hadTrailingNewline ? fileEol : "",
  };
  if (input.bodyStartLine === output.length) {
    ensureLineEol(output, input.headingLine, fileEol);
    output.push({ text: "", eol: fileEol }, eofLine);
    return textFromLines(output);
  }
  if (input.bodyStartLine === input.ownerZoneEnd) {
    ensureLineEol(output, input.headingLine, fileEol);
    output.splice(
      input.bodyStartLine,
      0,
      { text: "", eol: fileEol },
      { text: input.line, eol: fileEol },
      { text: "", eol: fileEol },
    );
    return textFromLines(output);
  }
  const afterFirstBlank = input.bodyStartLine + 1;
  ensureLineEol(output, input.bodyStartLine, fileEol);
  if (afterFirstBlank === output.length) {
    output.push(eofLine);
  } else if (afterFirstBlank === input.ownerZoneEnd) {
    output.splice(
      afterFirstBlank,
      0,
      { text: input.line, eol: fileEol },
      { text: "", eol: fileEol },
    );
  } else {
    output.splice(afterFirstBlank, 0, { text: input.line, eol: fileEol });
  }
  return textFromLines(output);
}

function appendIntoExistingSection(input: {
  readonly read: BlockMarkerRead;
  readonly headingLine: number;
  readonly bodyStartLine: number;
  readonly ownerZoneEnd: number;
  readonly line: string;
  readonly hadTrailingNewline: boolean;
}): string {
  const output = [...input.read.lines];
  const fileEol = input.read.eol;
  const lastNonBlank = lastNonBlankLineIn(
    output,
    input.bodyStartLine,
    input.ownerZoneEnd,
  );
  if (lastNonBlank === -1) {
    return appendIntoEmptyOwnerZone({
      output,
      headingLine: input.headingLine,
      bodyStartLine: input.bodyStartLine,
      ownerZoneEnd: input.ownerZoneEnd,
      line: input.line,
      fileEol,
      hadTrailingNewline: input.hadTrailingNewline,
    });
  }
  const insertAt = lastNonBlank + 1;
  ensureLineEol(output, lastNonBlank, fileEol);
  if (insertAt === output.length) {
    output.push({
      text: input.line,
      eol: input.hadTrailingNewline ? fileEol : "",
    });
  } else {
    output.splice(insertAt, 0, { text: input.line, eol: fileEol });
  }
  return textFromLines(output);
}

function createMissingSection(input: {
  readonly read: BlockMarkerRead;
  readonly spans: ReturnType<typeof markdownSectionSpans>;
  readonly allowedHeadings: readonly string[];
  readonly section: string;
  readonly line: string;
  readonly hadTrailingNewline: boolean;
}): SectionEditOutcome {
  const targetKey = input.section.toLowerCase();
  if (input.allowedHeadings.length === 0) {
    return {
      ok: true,
      createdSection: true,
      text: addSectionAtEnd({
        lines: input.read.lines,
        heading: input.section,
        contentLine: input.line,
        fileEol: input.read.eol,
        hadTrailingNewline: input.hadTrailingNewline,
      }),
    };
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
    (span) => normalizedAllowed.indexOf(span.key) > targetPos,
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
  return {
    ok: true,
    createdSection: true,
    text: addSectionAtEnd({
      lines: input.read.lines,
      heading: canonicalHeading,
      contentLine: input.line,
      fileEol: input.read.eol,
      hadTrailingNewline: input.hadTrailingNewline,
    }),
  };
}

function findMatchingLines(input: {
  readonly read: BlockMarkerRead;
  readonly lineStates: BodyLineStates;
  readonly markerLines: ReadonlySet<number>;
  readonly bodyStartLine: number;
  readonly bodyEndLine: number;
  readonly matchLine: string;
}): {
  readonly visibleMatches: readonly number[];
  readonly markedBlockHit: boolean;
} {
  const visibleMatches: number[] = [];
  let markedBlockHit = false;
  for (let index = input.bodyStartLine; index < input.bodyEndLine; index += 1) {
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
  readonly bodyStartLine: number;
  readonly bodyEndLine: number;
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
    bodyStartLine: input.bodyStartLine,
    bodyEndLine: input.bodyEndLine,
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
  output.splice(matchIndex, 1);
  if (
    !input.hadTrailingNewline &&
    matchIndex === input.read.lines.length - 1 &&
    output.length > 0
  ) {
    const last = output[output.length - 1];
    if (last !== undefined) {
      output[output.length - 1] = { text: last.text, eol: "" };
    }
  }
  return { ok: true, createdSection: false, text: textFromLines(output) };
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
  if (lineStates.hasOpenFence) {
    return {
      ok: false,
      reason: "section-open-fence",
      message:
        "The note body contains an unclosed fenced code block. Repair: close the fenced code block in the note and run the command again.",
    };
  }
  const targetKey = input.edit.section.toLowerCase();
  if (input.commandOwnedKeys.has(targetKey)) {
    return {
      ok: false,
      reason: "section-command-owned",
      message: `Section "${input.edit.section}" is command-owned and cannot be edited by note edit. Repair: use the command that owns "${input.edit.section}" instead.`,
    };
  }
  const rawTexts = read.lines.map((line) => line.text);
  const spans = markdownSectionSpans(rawTexts, bodyStart, 2, {
    ignoreLines: lineStates.commentIgnoreLines,
  });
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
    if (input.edit.kind === "append" && input.edit.createIfMissing) {
      return createMissingSection({
        read,
        spans,
        allowedHeadings: input.allowedHeadings,
        section: input.edit.section,
        line: input.edit.line,
        hadTrailingNewline,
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
  const markerLines = markerLineSetOf(read);
  if (input.edit.kind === "append") {
    const ownerZoneEnd = ownerZoneEndOf({
      read,
      rawTexts,
      lineStates,
      bodyStartLine: targetSpan.bodyStartLine,
      bodyEndLine: targetSpan.bodyEndLine,
      markerLines,
    });
    return {
      ok: true,
      createdSection: false,
      text: appendIntoExistingSection({
        read,
        headingLine: targetSpan.headingLine,
        bodyStartLine: targetSpan.bodyStartLine,
        ownerZoneEnd,
        line: input.edit.line,
        hadTrailingNewline,
      }),
    };
  }
  return applyMatchLineEdit({
    read,
    lineStates,
    markerLines,
    bodyStartLine: targetSpan.bodyStartLine,
    bodyEndLine: targetSpan.bodyEndLine,
    hadTrailingNewline,
    edit: input.edit,
  });
}
