import { isMarkdownBlockStart, nextFence } from "../../../../shared/rules.ts";

const listMarkerPattern = /^(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;

type LeadingColumns = {
  readonly columns: number;
  readonly index: number;
};

export function leadingColumns(line: string): LeadingColumns {
  let columns = 0;
  let index = 0;
  while (index < line.length) {
    const ch = line[index];
    if (ch === " ") {
      columns += 1;
    } else if (ch === "\t") {
      columns += 4 - (columns % 4);
    } else {
      break;
    }
    index += 1;
  }
  return { columns, index };
}

export function listItemContentColumns(
  clean: string,
  leading: LeadingColumns,
): number | null {
  const rest = clean.slice(leading.index);
  const matched = listMarkerPattern.exec(rest);
  if (matched === null) return null;
  const markerToken = matched[0];
  const markerLength =
    markerToken.endsWith(" ") || markerToken.endsWith("\t")
      ? markerToken.length - 1
      : markerToken.length;
  const afterMarkerColumn = leading.columns + markerLength;
  let col = afterMarkerColumn;
  let pos = leading.index + markerLength;
  while (pos < clean.length) {
    const ch = clean[pos];
    if (ch === " ") {
      col += 1;
    } else if (ch === "\t") {
      col += 4 - (col % 4);
    } else {
      break;
    }
    pos += 1;
  }
  if (pos === clean.length || col - afterMarkerColumn >= 5) {
    return afterMarkerColumn + 1;
  }
  return col;
}

export function openListColumns(
  stack: readonly number[],
  indentColumns: number,
): readonly number[] {
  let end = stack.length;
  while (end > 0 && indentColumns < (stack[end - 1] ?? 0)) {
    end -= 1;
  }
  return end === stack.length ? stack : stack.slice(0, end);
}

function recordLineBacktickRuns(
  cleanLine: string,
  lineIndex: number,
  maxLineByTicks: Map<number, number>,
): void {
  let index = 0;
  while (index < cleanLine.length) {
    if (cleanLine[index] !== "`") {
      index += 1;
      continue;
    }
    const start = index;
    while (index < cleanLine.length && cleanLine[index] === "`") {
      index += 1;
    }
    maxLineByTicks.set(index - start, lineIndex);
  }
}

export function codeSpanCloseCheck(
  lines: readonly string[],
): (startLineIndex: number, tickCount: number) => boolean {
  let segmentEnd = 0;
  const maxLineByTicks = new Map<number, number>();
  return (startLineIndex: number, tickCount: number): boolean => {
    if (startLineIndex >= lines.length) return false;
    if (startLineIndex >= segmentEnd) {
      maxLineByTicks.clear();
      let index = startLineIndex;
      while (index < lines.length) {
        const clean = (lines[index] ?? "").replace(/\r$/, "");
        if (
          clean.trim() === "" ||
          nextFence(null, clean) !== null ||
          isMarkdownBlockStart(clean)
        ) {
          break;
        }
        recordLineBacktickRuns(clean, index, maxLineByTicks);
        index += 1;
      }
      segmentEnd = index;
    }
    if (startLineIndex >= segmentEnd) return false;
    const maxLine = maxLineByTicks.get(tickCount);
    return maxLine !== undefined && maxLine >= startLineIndex;
  };
}
