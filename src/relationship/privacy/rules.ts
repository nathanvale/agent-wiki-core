import {
  type PrivacyLevel,
  privacyLevelExceeds,
} from "../../note-surface/rules.ts";
import type { WeeklyLogRow } from "../weekly-log/rules.ts";

export const defaultWikiHighestLevel: PrivacyLevel = "high";

export function wikiHighestLevelOf(relationship?: {
  readonly highestLevel?: PrivacyLevel;
}): PrivacyLevel {
  return relationship?.highestLevel ?? defaultWikiHighestLevel;
}

type LevelAboveWikiFinding = {
  readonly path: string;
  readonly check: "archetype";
  readonly kind: "level-above-wiki";
  readonly detail: string;
};

export function wikiHighestLevelFinding(
  input:
    | {
        readonly subject: "note";
        readonly path: string;
        readonly level: PrivacyLevel;
        readonly highestLevel: PrivacyLevel;
      }
    | {
        readonly subject: "log-row";
        readonly path: string;
        readonly rowId: string;
        readonly line: number;
        readonly level: PrivacyLevel;
        readonly highestLevel: PrivacyLevel;
      },
): LevelAboveWikiFinding {
  if (input.subject === "note") {
    return {
      path: input.path,
      check: "archetype",
      kind: "level-above-wiki",
      detail: `Composed privacy level "${input.level}" exceeds wiki highest level "${input.highestLevel}". Repair: lower the note's archetype privacy level to "${input.highestLevel}" or below, raise relationship.highestLevel if the note surface allows it, or move the note to locked storage.`,
    };
  }
  return {
    path: input.path,
    check: "archetype",
    kind: "level-above-wiki",
    detail: `Log row ${input.rowId} at line ${String(input.line)} has privacy level "${input.level}", which exceeds wiki highest level "${input.highestLevel}". Repair: keep "${input.level}" events in locked storage instead of this wiki's weekly log, or raise relationship.highestLevel if the note surface allows it.`,
  };
}

export function weeklyLogLevelFindings(
  rows: readonly WeeklyLogRow[],
  highestLevel: PrivacyLevel,
): readonly LevelAboveWikiFinding[] {
  const findings: LevelAboveWikiFinding[] = [];
  for (const row of rows) {
    if (!privacyLevelExceeds(row.level, highestLevel)) continue;
    findings.push(
      wikiHighestLevelFinding({
        subject: "log-row",
        path: row.file,
        rowId: row.id,
        line: row.line,
        level: row.level,
        highestLevel,
      }),
    );
  }
  return findings;
}

function privacyRefusedMessage(input: {
  readonly recordId?: string;
  readonly path: string;
  readonly noteLevel: PrivacyLevel;
  readonly highestLevel: PrivacyLevel;
}): string {
  const target =
    input.recordId === undefined
      ? `Note "${input.path}"`
      : `Record "${input.recordId}"`;
  return `${target} has composed privacy level "${input.noteLevel}", which exceeds wiki highest level "${input.highestLevel}" (privacy-refused). Repair: move the note to locked storage, lower its archetype privacy level to "${input.highestLevel}" or below, or raise relationship.highestLevel if the note surface allows it.`;
}

export function notePrivacyRefusal(input: {
  readonly recordId?: string;
  readonly path: string;
  readonly noteLevel: PrivacyLevel;
  readonly highestLevel?: PrivacyLevel;
}): string | null {
  const highestLevel = input.highestLevel ?? defaultWikiHighestLevel;
  return privacyLevelExceeds(input.noteLevel, highestLevel)
    ? privacyRefusedMessage({
        ...(input.recordId === undefined ? {} : { recordId: input.recordId }),
        path: input.path,
        noteLevel: input.noteLevel,
        highestLevel,
      })
    : null;
}
