import type { LocalDay } from "../../../shared/local-day/rules.ts";
import { textOrder } from "../../../shared/text/rules.ts";
import type { ParsedRelationshipSection } from "../../section/rules.ts";
import { chapterKeyOf } from "../../section/title/rules.ts";
import {
  type NonEmptyFoldedChapters,
  type VolumeKey,
  parseVolumeKey,
  toNonEmptyFoldedChapters,
} from "../rules.ts";

const shortMonthNames = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export type VolumeStem = {
  readonly volumeKey: VolumeKey;
  readonly foldedChapters: NonEmptyFoldedChapters;
  readonly titlePrefix: string;
  readonly summaryStem: string;
  readonly provenancePrefix: string;
};

function formatVolumeTitlePrefix(input: {
  readonly volumeKey: VolumeKey;
  readonly chapterCount: number;
}): string {
  const word = input.chapterCount === 1 ? "chapter" : "chapters";
  return `${input.volumeKey} · volume, ${String(input.chapterCount)} ${word}`;
}

function formatFriendlyLocalDay(localDay: LocalDay): string {
  const day = Number.parseInt(localDay.slice(8, 10), 10);
  const monthIndex = Number.parseInt(localDay.slice(5, 7), 10) - 1;
  const month = shortMonthNames[monthIndex] ?? localDay.slice(5, 7);
  const calendarVolume = localDay.slice(0, 4);
  return `${String(day)} ${month} ${calendarVolume}`;
}

function formatVolumeSummaryStem(input: {
  readonly volumeKey: VolumeKey;
  readonly chapterCount: number;
  readonly foldedOn: LocalDay;
}): string {
  const word = input.chapterCount === 1 ? "chapter" : "chapters";
  return `1 Jan to 31 Dec ${input.volumeKey} · ${String(input.chapterCount)} approved ${word} folded on ${formatFriendlyLocalDay(input.foldedOn)}.`;
}

export function foldDueForSection(input: {
  readonly parsed: ParsedRelationshipSection;
  readonly today: LocalDay;
}): readonly string[] {
  const currentVolume = input.today.slice(0, 4);
  const dueKeys = new Set<string>();
  for (const block of input.parsed.blocks) {
    if (block.kind !== "chapter" || block.isDraft) continue;
    if (
      block.entry === null ||
      block.provenance === null ||
      !block.provenance.approved ||
      block.provenance.faults.length > 0
    ) {
      continue;
    }
    const fallbackKey =
      block.provenance.window === null
        ? null
        : chapterKeyOf(block.provenance.window.firstLocalDate.slice(0, 7));
    const key = block.title.key ?? fallbackKey;
    if (key !== null && key.slice(0, 4) < currentVolume) {
      dueKeys.add(key);
    }
  }
  return [...dueKeys].toSorted(textOrder);
}

function groupDueKeysByVolume(
  foldDue: readonly string[],
): Map<VolumeKey, Set<string>> {
  const keysByVolume = new Map<VolumeKey, Set<string>>();
  for (const chapterKey of foldDue) {
    const volumeKey = parseVolumeKey(chapterKey.slice(0, 4));
    if (volumeKey === null) continue;
    const bucket = keysByVolume.get(volumeKey) ?? new Set<string>();
    bucket.add(chapterKey);
    keysByVolume.set(volumeKey, bucket);
  }
  return keysByVolume;
}

function mergeExistingVolumeKeys(
  parsed: ParsedRelationshipSection,
  keysByVolume: Map<VolumeKey, Set<string>>,
): void {
  for (const block of parsed.blocks) {
    if (block.kind !== "volume" || block.title.volumeKey === null) continue;
    const bucket = keysByVolume.get(block.title.volumeKey);
    if (bucket === undefined || block.blockEntry === null) continue;
    for (const existingKey of block.blockEntry.foldedChapters) {
      bucket.add(existingKey);
    }
  }
}

export function volumeStemsForSection(input: {
  readonly parsed: ParsedRelationshipSection;
  readonly foldDue: readonly string[];
  readonly today: LocalDay;
}): readonly VolumeStem[] {
  if (input.foldDue.length === 0) return [];
  const keysByVolume = groupDueKeysByVolume(input.foldDue);
  mergeExistingVolumeKeys(input.parsed, keysByVolume);

  const stems: VolumeStem[] = [];
  const orderedKeys = [...keysByVolume.keys()].toSorted((a, b) =>
    textOrder(b, a),
  );
  for (const volumeKey of orderedKeys) {
    const sorted = [...(keysByVolume.get(volumeKey) ?? [])].toSorted(textOrder);
    const foldedChapters = toNonEmptyFoldedChapters(sorted);
    if (foldedChapters === null) continue;
    stems.push({
      volumeKey,
      foldedChapters,
      titlePrefix: formatVolumeTitlePrefix({
        volumeKey,
        chapterCount: foldedChapters.length,
      }),
      summaryStem: formatVolumeSummaryStem({
        volumeKey,
        chapterCount: foldedChapters.length,
        foldedOn: input.today,
      }),
      provenancePrefix: `foldedChapters ${foldedChapters.join(", ")}`,
    });
  }
  return stems;
}
