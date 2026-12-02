import { nextFence } from "../shared/rules.ts";
import type { BlockKey, SurfaceFinding } from "./rules.ts";

const startMarkerPattern = /^<!-- agent:start v(\d+) (.*) -->$/;
const endMarkerPattern = /^<!-- agent:end (.*) -->$/;
const sectionHeadingPattern = /^## (.+?)[ \t]*$/;
export const maxBlockKeyLength = 120;
const blockMarkerVersion = "1";

type BlockMarker =
  | {
      readonly kind: "start";
      readonly key: BlockKey;
      readonly version: string;
      readonly line: number;
    }
  | { readonly kind: "end"; readonly key: BlockKey; readonly line: number };

export type BlockMarkerSpan = {
  readonly key: BlockKey;
  readonly startLine: number;
  readonly endLine: number;
};

export type SectionBlockMarkers = {
  readonly name: string;
  readonly headingLine: number;
  readonly bodyStartLine: number;
  readonly bodyEndLine: number;
  readonly blocks: readonly BlockMarkerSpan[];
  readonly findings: readonly SurfaceFinding[];
  readonly faultedKeys: ReadonlySet<BlockKey>;
  readonly endsInFence: boolean;
};

export type NoteBlockMarkers = {
  readonly sections: readonly SectionBlockMarkers[];
  readonly fenceOpenBefore: readonly boolean[];
};

export function isBlockMarkerKey(key: string): boolean {
  return (
    key.length >= 1 &&
    key.length <= maxBlockKeyLength &&
    !/[\r\n>]/.test(key) &&
    !key.includes("--") &&
    key.trim() === key
  );
}

export function blockStartMarker(key: BlockKey): string {
  return `<!-- agent:start v${blockMarkerVersion} ${key} -->`;
}

export function blockEndMarker(key: BlockKey): string {
  return `<!-- agent:end ${key} -->`;
}

function markerAt(text: string, line: number): BlockMarker | null {
  const withoutReturn = text.endsWith("\r") ? text.slice(0, -1) : text;
  const start = startMarkerPattern.exec(withoutReturn);
  if (start !== null) {
    const key = start[2] ?? "";
    if (!isBlockMarkerKey(key)) return null;
    return { kind: "start", key, version: start[1] ?? "", line };
  }
  const end = endMarkerPattern.exec(withoutReturn);
  if (end !== null) {
    const key = end[1] ?? "";
    return isBlockMarkerKey(key) ? { kind: "end", key, line } : null;
  }
  return null;
}

type PairedMarkers = {
  readonly pairs: readonly {
    readonly key: BlockKey;
    readonly version: string;
    readonly startLine: number;
    readonly endLine: number;
  }[];
  readonly unpaired: readonly BlockMarker[];
};

function pairMarkers(markers: readonly BlockMarker[]): PairedMarkers {
  const pairs: {
    key: BlockKey;
    version: string;
    startLine: number;
    endLine: number;
  }[] = [];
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
        version: marker.version,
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

type SectionSpan = {
  readonly name: string;
  readonly headingLine: number;
  readonly bodyStartLine: number;
  readonly bodyEndLine: number;
  readonly endsInFence: boolean;
};

function scanSectionSpans(
  lines: readonly string[],
  bodyStartLine: number,
  insidePair: readonly boolean[],
): {
  readonly spans: readonly SectionSpan[];
  readonly fenceOpenBefore: readonly boolean[];
} {
  const spans: SectionSpan[] = [];
  const fenceOpenBefore: boolean[] = [];
  let fence: string | null = null;
  let current: { name: string; headingLine: number } | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    fenceOpenBefore.push(fence !== null);
    if (index < bodyStartLine || insidePair[index] === true) continue;
    const line = lines[index] ?? "";
    fence = nextFence(fence, line);
    const heading =
      fence === null
        ? sectionHeadingPattern.exec(line)?.[1]?.trim()
        : undefined;
    if (heading === undefined) continue;
    if (current !== null) {
      spans.push({
        name: current.name,
        headingLine: current.headingLine,
        bodyStartLine: current.headingLine + 1,
        bodyEndLine: index,
        endsInFence: fenceOpenBefore[index] === true,
      });
    }
    current = { name: heading, headingLine: index };
  }
  fenceOpenBefore.push(fence !== null);
  if (current !== null) {
    spans.push({
      name: current.name,
      headingLine: current.headingLine,
      bodyStartLine: current.headingLine + 1,
      bodyEndLine: lines.length,
      endsInFence: fence !== null,
    });
  }
  return { spans, fenceOpenBefore };
}

const markerRepair = "Repair: put back or remove the marker named.";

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

type SectionFault = {
  readonly key: BlockKey;
  readonly line: number;
  readonly kind: SurfaceFinding["kind"];
  readonly detail: string;
};

function sectionFaults(
  section: SectionSpan,
  paired: PairedMarkers,
  markers: readonly BlockMarker[],
): readonly SectionFault[] {
  const inSection = (line: number): boolean =>
    line >= section.bodyStartLine && line < section.bodyEndLine;
  const faults: SectionFault[] = [];
  for (const marker of paired.unpaired) {
    if (!inSection(marker.line)) continue;
    faults.push({
      key: marker.key,
      line: marker.line,
      kind: "presentation",
      detail: unpairedDetail(marker, markers),
    });
  }
  const seen = new Map<BlockKey, number>();
  for (const pair of paired.pairs) {
    if (!inSection(pair.startLine)) continue;
    if (pair.version !== blockMarkerVersion) {
      faults.push({
        key: pair.key,
        line: pair.startLine,
        kind: "presentation",
        detail: `Start marker for "${pair.key}" has version v${pair.version}; this surface reads only v${blockMarkerVersion}.`,
      });
      continue;
    }
    const firstLine = seen.get(pair.key);
    if (firstLine === undefined) {
      seen.set(pair.key, pair.startLine);
      continue;
    }
    faults.push({
      key: pair.key,
      line: pair.startLine,
      kind: "duplicate-block",
      detail: `Block key "${pair.key}" is marked twice in section "${section.name}".`,
    });
  }
  return faults.toSorted((left, right) => left.line - right.line);
}

function markedSectionFor(
  section: SectionSpan,
  paired: PairedMarkers,
  markers: readonly BlockMarker[],
): SectionBlockMarkers {
  const faults = sectionFaults(section, paired, markers);
  const findings: SurfaceFinding[] = [];
  const faultedKeys = new Set<BlockKey>();
  for (const fault of faults) {
    if (faultedKeys.has(fault.key)) continue;
    faultedKeys.add(fault.key);
    findings.push({
      block: fault.key,
      kind: fault.kind,
      line: fault.line + 1,
      detail: `${fault.detail} ${markerRepair}`,
    });
  }
  const blocks = paired.pairs
    .filter(
      (pair) =>
        pair.startLine >= section.bodyStartLine &&
        pair.startLine < section.bodyEndLine &&
        !faultedKeys.has(pair.key),
    )
    .map((pair) => ({
      key: pair.key,
      startLine: pair.startLine,
      endLine: pair.endLine,
    }));
  return {
    name: section.name,
    headingLine: section.headingLine,
    bodyStartLine: section.bodyStartLine,
    bodyEndLine: section.bodyEndLine,
    blocks,
    findings,
    faultedKeys,
    endsInFence: section.endsInFence,
  };
}

export function scanNoteBlockMarkers(
  lines: readonly string[],
  bodyStartLine: number,
): NoteBlockMarkers {
  const markers: BlockMarker[] = [];
  for (let index = bodyStartLine; index < lines.length; index += 1) {
    const marker = markerAt(lines[index] ?? "", index);
    if (marker !== null) markers.push(marker);
  }
  const paired = pairMarkers(markers);
  const insidePair: boolean[] = Array.from(
    { length: lines.length },
    () => false,
  );
  for (const pair of paired.pairs) {
    for (let index = pair.startLine; index <= pair.endLine; index += 1) {
      insidePair[index] = true;
    }
  }
  const scanned = scanSectionSpans(lines, bodyStartLine, insidePair);
  return {
    sections: scanned.spans.map((span) =>
      markedSectionFor(span, paired, markers),
    ),
    fenceOpenBefore: scanned.fenceOpenBefore,
  };
}
