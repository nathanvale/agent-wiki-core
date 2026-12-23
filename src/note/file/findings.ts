import type { FamilyTable } from "../../family-table/rules.ts";
import { checkRecord } from "../../family/rules.ts";
import type { Finding, NoteRules } from "../../family/rules.ts";
import type { PrivacyLevel } from "../../note-surface/rules.ts";
import { briefHeadingContextFor } from "../../relationship/brief-headings/rules.ts";
import { wikiHighestLevelOf } from "../../relationship/privacy/rules.ts";
import {
  familyFieldNamesOf,
  readArchetypeTable,
} from "../../shared/family-table.ts";
import { parseNote } from "../../shared/markdown-sections.ts";
import { noteWriteReplyData } from "../write.ts";
import type { NoteWritePrepareOutcome } from "../write.ts";
import { noteWritePlainLines, ownString } from "../write/rules.ts";
import type { NoteFilePlan } from "./rules.ts";

export type PreparedNoteFilePlan = NoteFilePlan & {
  readonly findings: readonly Finding[];
};

export function withFiledNoteFindings(
  checked: NoteWritePrepareOutcome<NoteFilePlan>,
  table: FamilyTable,
  familyCheck?: NoteFileRecordCheckOptions,
): NoteWritePrepareOutcome<PreparedNoteFilePlan> {
  if (checked.kind !== "ready") return checked;
  return {
    kind: "ready",
    wikiRoot: checked.wikiRoot,
    plan: {
      ...checked.plan,
      findings: filedNoteFindings({
        wikiRoot: checked.wikiRoot,
        table,
        plan: checked.plan,
        ...(familyCheck === undefined ? {} : { familyCheck }),
      }),
    },
  };
}

export type NoteFileRecordCheckOptions = {
  readonly noteRules?: NoteRules;
  readonly relationship?: {
    readonly highestLevel?: PrivacyLevel;
    readonly sectionHeading: string;
    readonly briefHeadings?: Readonly<Record<string, string>>;
  };
};

function filedNoteFindings(input: {
  readonly wikiRoot: string;
  readonly table: FamilyTable;
  readonly plan: NoteFilePlan;
  readonly familyCheck?: NoteFileRecordCheckOptions;
}): readonly Finding[] {
  const briefContext = briefHeadingContextFor({
    briefHeadings: input.familyCheck?.relationship?.briefHeadings,
  });
  const archetypeTable = readArchetypeTable(input.wikiRoot, {
    familyFieldNames: familyFieldNamesOf(input.table),
    reservedHeadings: briefContext.reservedHeadings,
  });
  const filedNote = parseNote(input.plan.path, input.plan.content);
  return checkRecord(
    filedNote,
    input.table,
    {
      ...(input.familyCheck?.noteRules === undefined
        ? {}
        : { noteRules: input.familyCheck.noteRules }),
      highestLevel: wikiHighestLevelOf(input.familyCheck?.relationship),
      ...(input.familyCheck?.relationship === undefined
        ? {}
        : {
            relationshipSectionHeading:
              input.familyCheck.relationship.sectionHeading,
          }),
    },
    archetypeTable,
  );
}

export function noteFileReplyBody<Proof>(
  plan: PreparedNoteFilePlan,
  proof: Proof,
) {
  return {
    message: noteFileReplyMessage(plan),
    data: {
      ...noteWriteReplyData("filed", plan),
      created: plan.created,
      createdFrom: plan.createdFrom,
      findings: plan.findings,
    },
    transaction: proof,
  };
}

function noteFileReplyMessage(plan: PreparedNoteFilePlan): string {
  const prefix = `Filed ${plan.sourcePath} to ${plan.path} for family "${plan.family}" (created ${plan.created}, from ${plan.createdFrom})`;
  if (plan.findings.length === 0) {
    return `${prefix} with 0 findings. Cross-note and item store checks need family check.`;
  }
  const findingNoun = plan.findings.length === 1 ? "finding" : "findings";
  return `${prefix} with ${String(plan.findings.length)} ${findingNoun}; cross-note and item store checks need family check. Fix the findings, then run family check.`;
}

function parsePlainFindingLine(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const path = ownString(raw, "path");
  const check = ownString(raw, "check");
  const kind = ownString(raw, "kind");
  const detail = ownString(raw, "detail");
  if (
    path === undefined ||
    check === undefined ||
    kind === undefined ||
    detail === undefined
  ) {
    return null;
  }
  return `  ${path} [${check}] ${kind}: ${detail}`;
}

export function noteFilePlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const lines = noteWritePlainLines(envelope, true);
  const data = envelope.result.data;
  if (typeof data !== "object" || data === null) {
    throw new Error("Fall back to default kernel plain output.");
  }
  const created = ownString(data, "created");
  const createdFrom = ownString(data, "createdFrom");
  const rawFindings: unknown = Object.hasOwn(data, "findings")
    ? Reflect.get(data, "findings")
    : undefined;
  if (
    created === undefined ||
    createdFrom === undefined ||
    !Array.isArray(rawFindings)
  ) {
    throw new Error("Fall back to default kernel plain output.");
  }
  const findingLines = rawFindings.flatMap((entry) => {
    const line = parsePlainFindingLine(entry);
    return line === null ? [] : [line];
  });
  return [
    ...lines,
    `Created: ${created} (from ${createdFrom})`,
    `Findings: ${String(rawFindings.length)} (cross-note and item store checks need family check)`,
    ...findingLines,
    ...(rawFindings.length === 0
      ? []
      : ["Fix the findings, then run family check."]),
  ];
}
