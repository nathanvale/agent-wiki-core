import { isMarkdownBlockStart, nextFence } from "../../../shared/rules.ts";
import { leadingColumns, listItemContentColumns } from "./block/rules.ts";
import { updateHtmlLinkAt } from "./html/rules.ts";
import {
  type RelativeLinkContext,
  formatRelativeLinkPath,
  hasValidLinkTitle,
  parseLinkPathSpan,
  relativeLinkContext,
} from "./path/rules.ts";

const referenceDefinitionPattern =
  /^((?: {0,3}>[ \t]?)* {0,3}\[(?!\^)(?:\\.|[^\]])+\]:[ \t]*)(<[^>\r\n]+>|\S+)(.*)$/;

type UpdateRelativeLinksOutcome =
  | { readonly kind: "ok"; readonly body: string }
  | { readonly kind: "refused"; readonly destination: string };

type ReferenceLineOutcome =
  | { readonly kind: "none" }
  | { readonly kind: "ok"; readonly line: string }
  | { readonly kind: "refused"; readonly destination: string };

function rebaseReferenceDefinitionLine(
  cleanLine: string,
  context: RelativeLinkContext,
): ReferenceLineOutcome {
  const matched = referenceDefinitionPattern.exec(cleanLine);
  if (matched === null) return { kind: "none" };
  const prefix = matched[1] ?? "";
  const rawToken = matched[2] ?? "";
  const rest = matched[3] ?? "";
  if (!hasValidLinkTitle(rest)) return { kind: "none" };
  const rebased = formatRelativeLinkPath({ rawToken, context });
  if (rebased.kind === "refused") return rebased;
  return { kind: "ok", line: `${prefix}${rebased.destination}${rest}` };
}

function countBackticks(line: string, start: number): number {
  let index = start;
  while (index < line.length && line[index] === "`") {
    index += 1;
  }
  return index - start;
}

function findCodeSpanEnd(
  line: string,
  afterOpen: number,
  tickCount: number,
): number | null {
  let index = afterOpen;
  while (index < line.length) {
    if (line[index] !== "`") {
      index += 1;
      continue;
    }
    const run = countBackticks(line, index);
    if (run === tickCount) return index + run;
    index += run;
  }
  return null;
}

function hasClosingBackticksInParagraph(input: {
  readonly lines: readonly string[];
  readonly startLineIndex: number;
  readonly tickCount: number;
}): boolean {
  for (let i = input.startLineIndex; i < input.lines.length; i += 1) {
    const clean = (input.lines[i] ?? "").replace(/\r$/, "");
    if (
      clean.trim() === "" ||
      nextFence(null, clean) !== null ||
      isMarkdownBlockStart(clean)
    ) {
      return false;
    }
    if (findCodeSpanEnd(clean, 0, input.tickCount) !== null) return true;
  }
  return false;
}

type InlineBracketOutcome =
  | { readonly kind: "none" }
  | { readonly kind: "ok"; readonly text: string; readonly nextIndex: number }
  | { readonly kind: "refused"; readonly destination: string };

function tryRebaseInlineAtBracket(input: {
  readonly line: string;
  readonly index: number;
  readonly context: RelativeLinkContext;
}): InlineBracketOutcome {
  const { line, index, context } = input;
  if (line[index + 1] !== "(") return { kind: "none" };
  const parsed = parseLinkPathSpan(line, index + 1);
  if (parsed === null) return { kind: "none" };
  const rawToken = line.slice(parsed.destStart, parsed.destEnd);
  const rebased = formatRelativeLinkPath({ rawToken, context });
  if (rebased.kind === "refused") return rebased;
  return {
    kind: "ok",
    text: `${line.slice(index, parsed.destStart)}${rebased.destination}${line.slice(parsed.destEnd, parsed.closeParen + 1)}`,
    nextIndex: parsed.closeParen + 1,
  };
}

type InlineLineOutcome =
  | {
      readonly kind: "ok";
      readonly line: string;
      readonly bracketDepth: number;
      readonly openCodeTicks: number;
    }
  | { readonly kind: "refused"; readonly destination: string };

function consumeBacktickToken(input: {
  readonly line: string;
  readonly index: number;
  readonly lineIndex: number;
  readonly lines: readonly string[];
}): {
  readonly text: string;
  readonly nextIndex: number;
  readonly openedTicks: number;
} {
  const tickCount = countBackticks(input.line, input.index);
  const codeEnd = findCodeSpanEnd(
    input.line,
    input.index + tickCount,
    tickCount,
  );
  if (codeEnd !== null) {
    return {
      text: input.line.slice(input.index, codeEnd),
      nextIndex: codeEnd,
      openedTicks: 0,
    };
  }
  if (
    hasClosingBackticksInParagraph({
      lines: input.lines,
      startLineIndex: input.lineIndex + 1,
      tickCount,
    })
  ) {
    return {
      text: input.line.slice(input.index),
      nextIndex: input.line.length,
      openedTicks: tickCount,
    };
  }
  return {
    text: input.line.slice(input.index, input.index + tickCount),
    nextIndex: input.index + tickCount,
    openedTicks: 0,
  };
}

type InlineStepOutcome =
  | {
      readonly kind: "ok";
      readonly text: string;
      readonly nextIndex: number;
      readonly bracketDepth: number;
      readonly openCodeTicks: number;
    }
  | { readonly kind: "refused"; readonly destination: string };

function stepCloseBracket(input: {
  readonly line: string;
  readonly index: number;
  readonly bracketDepth: number;
  readonly context: RelativeLinkContext;
}): InlineStepOutcome {
  const rebased = tryRebaseInlineAtBracket({
    line: input.line,
    index: input.index,
    context: input.context,
  });
  if (rebased.kind === "refused") return rebased;
  if (rebased.kind === "ok") {
    return {
      kind: "ok",
      text: rebased.text,
      nextIndex: rebased.nextIndex,
      bracketDepth: input.bracketDepth - 1,
      openCodeTicks: 0,
    };
  }
  return {
    kind: "ok",
    text: "]",
    nextIndex: input.index + 1,
    bracketDepth: input.bracketDepth - 1,
    openCodeTicks: 0,
  };
}

function stepInlineCharacter(input: {
  readonly line: string;
  readonly index: number;
  readonly lineIndex: number;
  readonly lines: readonly string[];
  readonly bracketDepth: number;
  readonly context: RelativeLinkContext;
}): InlineStepOutcome {
  const { line, index, lineIndex, lines, bracketDepth, context } = input;
  const ch = line[index];
  if (ch === "\\" && index + 1 < line.length) {
    return {
      kind: "ok",
      text: line.slice(index, index + 2),
      nextIndex: index + 2,
      bracketDepth,
      openCodeTicks: 0,
    };
  }
  if (ch === "`") {
    const span = consumeBacktickToken({ line, index, lineIndex, lines });
    return {
      kind: "ok",
      text: span.text,
      nextIndex: span.nextIndex,
      bracketDepth,
      openCodeTicks: span.openedTicks,
    };
  }
  if (ch === "<") {
    const anchor = updateHtmlLinkAt({ line, index, context });
    if (anchor.kind === "refused") return anchor;
    if (anchor.kind === "ok") {
      return {
        kind: "ok",
        text: anchor.text,
        nextIndex: anchor.nextIndex,
        bracketDepth,
        openCodeTicks: 0,
      };
    }
  }
  if (ch === "[") {
    return {
      kind: "ok",
      text: ch,
      nextIndex: index + 1,
      bracketDepth: bracketDepth + 1,
      openCodeTicks: 0,
    };
  }
  if (ch === "]" && bracketDepth > 0) {
    return stepCloseBracket({ line, index, bracketDepth, context });
  }
  return {
    kind: "ok",
    text: ch ?? "",
    nextIndex: index + 1,
    bracketDepth,
    openCodeTicks: 0,
  };
}

function rebaseInlineLinksOnLine(input: {
  readonly line: string;
  readonly lineIndex: number;
  readonly lines: readonly string[];
  readonly initialBracketDepth: number;
  readonly initialOpenCodeTicks: number;
  readonly context: RelativeLinkContext;
}): InlineLineOutcome {
  const { line, lineIndex, lines, context } = input;
  let output = "";
  let index = 0;
  let bracketDepth = input.initialBracketDepth;
  let openCodeTicks = input.initialOpenCodeTicks;
  if (openCodeTicks > 0) {
    const closeEnd = findCodeSpanEnd(line, 0, openCodeTicks);
    if (closeEnd === null) {
      return { kind: "ok", line, bracketDepth, openCodeTicks };
    }
    output = line.slice(0, closeEnd);
    index = closeEnd;
    openCodeTicks = 0;
  }
  while (index < line.length) {
    const step = stepInlineCharacter({
      line,
      index,
      lineIndex,
      lines,
      bracketDepth,
      context,
    });
    if (step.kind === "refused") return step;
    output += step.text;
    index = step.nextIndex;
    bracketDepth = step.bracketDepth;
    openCodeTicks = step.openCodeTicks;
  }
  return { kind: "ok", line: output, bracketDepth, openCodeTicks };
}

type LineScanState = {
  readonly fence: string | null;
  readonly bracketDepth: number;
  readonly openCodeTicks: number;
  readonly canStartIndentedCode: boolean;
  readonly listContentIndent: number | null;
};

type LineProcessOutcome =
  | {
      readonly kind: "ok";
      readonly line: string;
      readonly state: LineScanState;
    }
  | { readonly kind: "refused"; readonly destination: string };

function nextListContentColumns(input: {
  readonly clean: string;
  readonly indent: { readonly columns: number; readonly index: number };
  readonly startsBlock: boolean;
  readonly state: LineScanState;
}): number | null {
  const { clean, indent, startsBlock, state } = input;
  const markerIndent = listItemContentColumns(clean, indent);
  if (markerIndent !== null) return markerIndent;
  if (state.listContentIndent === null) return null;
  if (indent.columns >= state.listContentIndent) {
    return state.listContentIndent;
  }
  if (!state.canStartIndentedCode && !startsBlock) {
    return state.listContentIndent;
  }
  return null;
}

function skipNonLinkLine(input: {
  readonly line: string;
  readonly clean: string;
  readonly indentColumns: number;
  readonly state: LineScanState;
}): LineProcessOutcome | null {
  const { line, clean, indentColumns, state } = input;
  const updatedFence = nextFence(state.fence, clean);
  if (state.fence !== null || updatedFence !== null) {
    const nextListIndent =
      state.listContentIndent !== null &&
      indentColumns >= state.listContentIndent
        ? state.listContentIndent
        : null;
    return {
      kind: "ok",
      line,
      state: {
        fence: updatedFence,
        bracketDepth: 0,
        openCodeTicks: 0,
        canStartIndentedCode: false,
        listContentIndent: nextListIndent,
      },
    };
  }
  if (clean.trim() === "") {
    return {
      kind: "ok",
      line,
      state: {
        fence: null,
        bracketDepth: 0,
        openCodeTicks: 0,
        canStartIndentedCode: true,
        listContentIndent: state.listContentIndent,
      },
    };
  }
  const indentedCodeThreshold = (state.listContentIndent ?? 0) + 4;
  if (
    state.openCodeTicks === 0 &&
    state.canStartIndentedCode &&
    indentColumns >= indentedCodeThreshold
  ) {
    return {
      kind: "ok",
      line,
      state: { ...state, fence: null, bracketDepth: 0 },
    };
  }
  return null;
}

function processMarkdownLine(input: {
  readonly line: string;
  readonly lineIndex: number;
  readonly lines: readonly string[];
  readonly state: LineScanState;
  readonly context: RelativeLinkContext;
}): LineProcessOutcome {
  const { line, lineIndex, lines, state, context } = input;
  const clean = line.replace(/\r$/, "");
  const carriageReturn = line.endsWith("\r") ? "\r" : "";
  const indent = leadingColumns(clean);
  const skipped = skipNonLinkLine({
    line,
    clean,
    indentColumns: indent.columns,
    state,
  });
  if (skipped !== null) return skipped;
  const startsBlock = isMarkdownBlockStart(clean);
  const effectiveOpenCodeTicks = startsBlock ? 0 : state.openCodeTicks;
  const effectiveBracketDepth = startsBlock ? 0 : state.bracketDepth;
  const nextListIndent = nextListContentColumns({
    clean,
    indent,
    startsBlock,
    state,
  });
  if (effectiveOpenCodeTicks === 0) {
    const refOutcome = rebaseReferenceDefinitionLine(clean, context);
    if (refOutcome.kind === "refused") return refOutcome;
    if (refOutcome.kind === "ok") {
      return {
        kind: "ok",
        line: `${refOutcome.line}${carriageReturn}`,
        state: {
          fence: null,
          bracketDepth: 0,
          openCodeTicks: 0,
          canStartIndentedCode: false,
          listContentIndent: nextListIndent,
        },
      };
    }
  }
  const inlineResult = rebaseInlineLinksOnLine({
    line: clean,
    lineIndex,
    lines,
    initialBracketDepth: effectiveBracketDepth,
    initialOpenCodeTicks: effectiveOpenCodeTicks,
    context,
  });
  if (inlineResult.kind === "refused") return inlineResult;
  return {
    kind: "ok",
    line: `${inlineResult.line}${carriageReturn}`,
    state: {
      fence: null,
      bracketDepth: inlineResult.bracketDepth,
      openCodeTicks: inlineResult.openCodeTicks,
      canStartIndentedCode: false,
      listContentIndent: nextListIndent,
    },
  };
}

export function updateRelativeMarkdownLinks(
  body: string,
  sourcePath: string,
  targetPath: string,
): UpdateRelativeLinksOutcome {
  const context = relativeLinkContext({ sourcePath, targetPath });
  const lines = body.split("\n");
  const result: string[] = [];
  let state: LineScanState = {
    fence: null,
    bracketDepth: 0,
    openCodeTicks: 0,
    canStartIndentedCode: true,
    listContentIndent: null,
  };
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const processed = processMarkdownLine({
      line: lines[lineIndex] ?? "",
      lineIndex,
      lines,
      state,
      context,
    });
    if (processed.kind === "refused") return processed;
    state = processed.state;
    result.push(processed.line);
  }
  return { kind: "ok", body: result.join("\n") };
}
