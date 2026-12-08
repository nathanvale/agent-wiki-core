import type { NoteRead, ObservedBlock } from "../note-surface/rules.ts";
import { chapterKeyOf } from "../relationship/section/title/rules.ts";
import type { StoredBlockEntry } from "../shared/item-store/blocks.ts";
import { sealOfBlock } from "../shared/section-seals.ts";
import type { MatchedBlockEntry } from "../shared/section-seals.ts";
import type { Finding } from "./rules.ts";

const isoDateTimeWithOffsetPattern =
  /\b(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})\b/;
const isoDateTimePattern = /\b(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})\b/;
const isoDatePattern = /\b(\d{4}-\d{2}-\d{2})\b/;

function writtenTimeParts(writtenAt: string): {
  readonly day: string;
  readonly minute: string;
} {
  const parsed = Date.parse(writtenAt);
  const iso = Number.isNaN(parsed) ? writtenAt : new Date(parsed).toISOString();
  return {
    day: iso.slice(0, 10),
    minute: iso.slice(0, 16),
  };
}

function titleNoteMatchesWrittenAt(
  callout: "command" | "generated",
  titleNote: string | null,
  writtenAt: string,
): boolean {
  if (titleNote === null) return false;
  const expected = writtenTimeParts(writtenAt);
  const withOffset = isoDateTimeWithOffsetPattern.exec(titleNote);
  if (withOffset !== null) {
    const parsed = Date.parse(withOffset[0]);
    if (Number.isNaN(parsed)) return false;
    return new Date(parsed).toISOString().slice(0, 16) === expected.minute;
  }
  const dateTime = isoDateTimePattern.exec(titleNote);
  if (
    dateTime !== null &&
    dateTime[1] !== undefined &&
    dateTime[2] !== undefined
  ) {
    return `${dateTime[1]}T${dateTime[2]}` === expected.minute;
  }
  if (callout === "generated") return false;
  const dateOnly = isoDatePattern.exec(titleNote);
  if (dateOnly !== null && dateOnly[1] !== undefined) {
    return dateOnly[1] === expected.day;
  }
  return false;
}

function headingFromBlock(block: ObservedBlock): string {
  if (block.plain === null) return block.key;
  const firstLine = block.plain.split("\n")[0]?.trim() ?? "";
  return firstLine === "" ? block.key : firstLine;
}

function brokenSealDetail(note: NoteRead, pair: MatchedBlockEntry): string {
  const heading = headingFromBlock(pair.block);
  const writtenDay = writtenTimeParts(pair.entry.writtenAt).day;
  if (pair.entry.route === "chapter apply") {
    if (pair.entry.plainText !== null) {
      const chapterKey =
        chapterKeyOf(pair.entry.blockKey) ?? pair.entry.blockKey;
      return `Block "${heading}" in section "${note.section}" (written ${writtenDay}): chapter ${chapterKey} changed after approval. Repair: run \`chapter apply --repair\` to restore the approved chapter.`;
    }
    return `Block "${heading}" in section "${note.section}" (written ${writtenDay}) no longer matches its seal. Repair: run \`chapter apply --draft <path>\` with a draft that holds the text you intend.`;
  }
  const repair =
    pair.entry.plainText === null
      ? `Repair: put back what the command wrote, or remove the block and its markers by hand, then run \`${pair.entry.route}\` with the text you intend.`
      : "Repair: put back what the command wrote. Its approved text is kept in its block entry, and a command does not write it back.";
  return `Block "${heading}" in section "${note.section}" (written ${writtenDay}) no longer matches its seal, so its text is the owner's and \`${pair.entry.route}\` refuses to replace or leave it out. ${repair}`;
}

function missingSealDetail(note: NoteRead, entry: StoredBlockEntry): string {
  const writtenDay = writtenTimeParts(entry.writtenAt).day;
  if (entry.route === "chapter apply") {
    if (entry.plainText !== null) {
      const chapterKey = chapterKeyOf(entry.blockKey) ?? entry.blockKey;
      return `Block "${entry.blockKey}" in section "${note.section}" (written ${writtenDay}): chapter ${chapterKey} is missing after approval. Repair: run \`chapter apply --repair\` to restore the approved chapter.`;
    }
    return `Block "${entry.blockKey}" in section "${note.section}" (written ${writtenDay}) is missing from the section. Repair: run \`chapter apply --draft <path>\` with a draft that holds the text you intend.`;
  }
  const repair =
    entry.plainText === null
      ? `Repair: run \`${entry.route}\` with the text you intend.`
      : `Repair: put back what the command wrote or run \`${entry.route}\` to replace it. Its approved text is kept in its block entry, and a command does not write it back.`;
  return `Block "${entry.blockKey}" in section "${note.section}" (written ${writtenDay}) is missing from the section. ${repair}`;
}

export function sealFindingsForSection(
  note: NoteRead,
  matched: readonly MatchedBlockEntry[],
  missing: readonly StoredBlockEntry[],
): Finding[] {
  const findings: Finding[] = [];
  for (const pair of matched) {
    if (sealOfBlock(pair.block) === pair.entry.seal) continue;
    findings.push({
      path: note.location.label,
      check: "seal",
      kind: "seal-broken",
      detail: brokenSealDetail(note, pair),
    });
  }
  for (const entry of missing) {
    findings.push({
      path: note.location.label,
      check: "seal",
      kind: "seal-missing",
      detail: missingSealDetail(note, entry),
    });
  }
  return findings;
}

export function surfaceFindingsForSection(
  note: NoteRead,
  matched: readonly MatchedBlockEntry[],
): Finding[] {
  const findings: Finding[] = note.findings.map((finding) => ({
    path: note.location.label,
    check: "surface",
    kind: finding.kind,
    detail: finding.detail,
  }));
  for (const pair of matched) {
    const appearance = pair.block.appearance;
    if (appearance.kind !== "callout") continue;
    if (appearance.callout !== "command" && appearance.callout !== "generated")
      continue;
    if (
      titleNoteMatchesWrittenAt(
        appearance.callout,
        appearance.titleNote,
        pair.entry.writtenAt,
      )
    )
      continue;
    const titleNoteLabel = appearance.titleNote ?? "(missing)";
    findings.push({
      path: note.location.label,
      check: "surface",
      kind: "presentation",
      detail: `Block "${pair.block.key}" in section "${note.section}" has title note "${titleNoteLabel}" but its block entry was written at ${pair.entry.writtenAt}. Repair: run \`${pair.entry.route}\` with the text you intend.`,
    });
  }
  return findings;
}
