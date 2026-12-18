export type TextLine = {
  readonly text: string;
  readonly eol: string;
};

export type BlockMarkerSpan = {
  readonly key: string;
  readonly startLine: number;
  readonly endLine: number;
};

export type BlockMarkerFault = {
  readonly key: string;
  readonly line: number;
  readonly kind: "presentation" | "duplicate-block";
  readonly detail: string;
};

type BlockMarker =
  | {
      readonly kind: "start";
      readonly key: string;
      readonly line: number;
    }
  | { readonly kind: "end"; readonly key: string; readonly line: number };

export type BlockMarkerRead = {
  readonly text: string;
  readonly eol: "\r\n" | "\n";
  readonly lines: readonly TextLine[];
  readonly insidePair: readonly boolean[];
  readonly fenceOpenBefore: readonly boolean[];
  readonly markers: readonly BlockMarker[];
  readonly pairs: readonly BlockMarkerSpan[];
  readonly unpaired: readonly BlockMarker[];
};

type SectionBlockMarkers = {
  readonly blocks: readonly BlockMarkerSpan[];
  readonly faults: readonly BlockMarkerFault[];
  readonly faultedKeys: ReadonlySet<string>;
};

export type BlockMarkerSection = {
  readonly name: string;
  readonly startLine: number;
  readonly endLine: number;
};

export type BlockMarkerEdit =
  | { readonly kind: "keep"; readonly block: BlockMarkerSpan }
  | {
      readonly kind: "put";
      readonly key: string;
      readonly interior: readonly string[];
      readonly block: BlockMarkerSpan | null;
    };

export type BlockMarkerOutcome =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly repair: string };

import { refusalLine } from "../shared/refusal-line.ts";

const blockMarkerName = "agent-wiki-core-block";
const startMarkerPattern = /^<!-- BEGIN:agent-wiki-core-block (.*) -->$/;
const endMarkerPattern = /^<!-- END:agent-wiki-core-block (.*) -->$/;
const backtickFenceOpenPattern = /^ {0,3}(`{3,})[^`]*$/;
const tildeFenceOpenPattern = /^ {0,3}(~{3,})/;
const fenceClosePattern = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
export const maxBlockKeyLength = 120;
const markerRepair = "put back or remove the marker named.";

export function nextFence(fence: string | null, line: string): string | null {
  if (fence === null) {
    const backtickMatch = backtickFenceOpenPattern.exec(line);
    if (backtickMatch !== null) return backtickMatch[1] ?? null;
    const tildeMatch = tildeFenceOpenPattern.exec(line);
    if (tildeMatch !== null) return tildeMatch[1] ?? null;
    return null;
  }
  const closeMatch = fenceClosePattern.exec(line);
  if (closeMatch === null) return fence;
  const run = closeMatch[1] ?? "";
  return run[0] === fence[0] && run.length >= fence.length ? null : fence;
}

export function isBlockMarkerKey(key: string): boolean {
  return (
    key.length >= 1 &&
    key.length <= maxBlockKeyLength &&
    !/[\r\n>]/.test(key) &&
    !key.includes("--") &&
    key.trim() === key
  );
}

type BlockMarkerLines = {
  readonly start: string;
  readonly end: string;
};

function formatBlockMarkers(key: string): BlockMarkerLines {
  return {
    start: `<!-- BEGIN:${blockMarkerName} ${key} -->`,
    end: `<!-- END:${blockMarkerName} ${key} -->`,
  };
}

type ParsedBlockMarker =
  | { readonly kind: "start"; readonly key: string }
  | { readonly kind: "end"; readonly key: string };

export function parseBlockMarker(text: string): ParsedBlockMarker | null {
  const start = startMarkerPattern.exec(text);
  if (start !== null) {
    const key = start[1] ?? "";
    return isBlockMarkerKey(key) ? { kind: "start", key } : null;
  }
  const end = endMarkerPattern.exec(text);
  if (end !== null) {
    const key = end[1] ?? "";
    return isBlockMarkerKey(key) ? { kind: "end", key } : null;
  }
  return null;
}

export function blockLinesWithMarkers(
  key: string,
  interior: readonly string[],
): readonly string[] {
  const markers = formatBlockMarkers(key);
  return [markers.start, ...interior, markers.end];
}

function splitTextLines(text: string): readonly TextLine[] {
  const lines: TextLine[] = [];
  const linePattern = /([^\r\n]*)(\r\n|\n|\r|$)/g;
  let offset = 0;
  while (offset < text.length) {
    linePattern.lastIndex = offset;
    const match = linePattern.exec(text);
    if (match === null || match[0].length === 0) break;
    lines.push({ text: match[1] ?? "", eol: match[2] ?? "" });
    offset += match[0].length;
  }
  return lines;
}

function pairMarkers(markers: readonly BlockMarker[]): {
  readonly pairs: readonly BlockMarkerSpan[];
  readonly unpaired: readonly BlockMarker[];
} {
  const pairs: BlockMarkerSpan[] = [];
  const unpaired: BlockMarker[] = [];
  let index = 0;
  while (index < markers.length) {
    const marker = markers[index];
    const next = markers[index + 1];
    if (marker === undefined) break;
    if (
      marker.kind === "start" &&
      next !== undefined &&
      next.kind === "end" &&
      next.key === marker.key
    ) {
      pairs.push({
        key: marker.key,
        startLine: marker.line,
        endLine: next.line,
      });
      index += 2;
      continue;
    }
    unpaired.push(marker);
    index += 1;
  }
  return { pairs, unpaired };
}

export function readBlockMarkers(
  text: string,
  fromLine: number,
): BlockMarkerRead {
  const lines = splitTextLines(text);
  const clampedFrom = Math.max(0, Math.min(fromLine, lines.length));
  const markers: BlockMarker[] = [];
  const fenceOpenBefore: boolean[] = Array.from(
    { length: clampedFrom },
    () => false,
  );
  let fence: string | null = null;
  for (let index = clampedFrom; index < lines.length; index += 1) {
    fenceOpenBefore.push(fence !== null);
    const line = lines[index]?.text ?? "";
    const updatedFence = nextFence(fence, line);
    if (fence !== null || updatedFence !== null) {
      fence = updatedFence;
      continue;
    }
    const parsed = parseBlockMarker(line);
    if (parsed !== null) markers.push({ ...parsed, line: index });
  }
  fenceOpenBefore.push(fence !== null);
  const { pairs, unpaired } = pairMarkers(markers);
  const insidePair: boolean[] = Array.from(
    { length: lines.length },
    () => false,
  );
  for (const pair of pairs) {
    for (let index = pair.startLine; index <= pair.endLine; index += 1) {
      insidePair[index] = true;
    }
  }
  return {
    text,
    eol: text.includes("\r\n") ? "\r\n" : "\n",
    lines,
    insidePair,
    fenceOpenBefore,
    markers,
    pairs,
    unpaired,
  };
}

function unpairedDetail(
  marker: BlockMarker,
  markers: readonly BlockMarker[],
): string {
  const position = markers.indexOf(marker);
  if (marker.kind === "start") {
    const hasLaterEnd = markers
      .slice(position + 1)
      .some((other) => other.kind === "end" && other.key === marker.key);
    const next = markers[position + 1];
    return hasLaterEnd && next !== undefined
      ? `Start marker for "${marker.key}" holds a marker for "${next.key}" before its end marker.`
      : `Start marker for "${marker.key}" has no end marker.`;
  }
  const hasEarlierStart = markers
    .slice(0, position)
    .some((other) => other.kind === "start" && other.key === marker.key);
  const previous = markers[position - 1];
  return hasEarlierStart && previous !== undefined
    ? `End marker for "${marker.key}" follows a marker for "${previous.key}" inside its block.`
    : `End marker for "${marker.key}" has no start marker before it.`;
}

function sectionFaults(
  read: BlockMarkerRead,
  section: BlockMarkerSection,
): readonly BlockMarkerFault[] {
  const inRegion = (line: number): boolean =>
    line >= section.startLine && line < section.endLine;
  const faults: BlockMarkerFault[] = read.unpaired
    .filter((marker) => inRegion(marker.line))
    .map((marker) => ({
      key: marker.key,
      line: marker.line,
      kind: "presentation",
      detail: unpairedDetail(marker, read.markers),
    }));
  const seen = new Set<string>();
  for (const pair of read.pairs) {
    if (!inRegion(pair.startLine)) continue;
    if (seen.has(pair.key)) {
      faults.push({
        key: pair.key,
        line: pair.startLine,
        kind: "duplicate-block",
        detail: `Block key "${pair.key}" is marked twice in "${section.name}".`,
      });
    } else {
      seen.add(pair.key);
    }
  }
  return faults.toSorted((left, right) => left.line - right.line);
}

export function blockMarkersIn(
  read: BlockMarkerRead,
  section: BlockMarkerSection,
): SectionBlockMarkers {
  const faults: BlockMarkerFault[] = [];
  const faultedKeys = new Set<string>();
  for (const fault of sectionFaults(read, section)) {
    if (faultedKeys.has(fault.key)) continue;
    faultedKeys.add(fault.key);
    faults.push({
      ...fault,
      detail: refusalLine({ problem: fault.detail, repair: markerRepair }),
    });
  }
  const blocks = read.pairs
    .filter(
      (pair) =>
        pair.startLine >= section.startLine &&
        pair.startLine < section.endLine &&
        !faultedKeys.has(pair.key),
    )
    .map((pair) => ({
      key: pair.key,
      startLine: pair.startLine,
      endLine: pair.endLine,
    }));
  return { blocks, faults, faultedKeys };
}

export function sealedTextOf(
  read: BlockMarkerRead,
  block: BlockMarkerSpan,
): string {
  return read.lines
    .slice(block.startLine + 1, block.endLine)
    .map((line) => line.text)
    .join("\n");
}
