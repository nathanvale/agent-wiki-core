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
