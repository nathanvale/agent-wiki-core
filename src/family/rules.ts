import { placementOf } from "../family-table/rules.ts";
import type {
  Family,
  FamilyField,
  FamilyTable,
} from "../family-table/rules.ts";
import {
  type PrivacyLevel,
  privacyLevelExceeds,
} from "../note-surface/rules.ts";
import {
  defaultWikiHighestLevel,
  wikiHighestLevelFinding,
} from "../relationship/privacy/rules.ts";
import {
  hasNoteLinkReference,
  noteLinkReferenceText,
} from "../relationship/link-guard/rules.ts";
import { composedArchetypeFor } from "../relationship/archetypes/composed/rules.ts";
import {
  archetypeFieldArchetypes,
  selectRecordArchetypes,
} from "../relationship/archetypes/selection/rules.ts";
import {
  type ArchetypeTableRead,
  archetypeFieldToFamilyField,
} from "../relationship/archetypes/table/rules.ts";
import { textOrder } from "../shared/text/rules.ts";
import { headerContractFindings } from "../note-contract/header/rules.ts";
import { baseFieldFindings } from "../note-contract/rules.ts";
import {
  crossRecordNoteNameFindings,
  noteNameFindings,
} from "../note-name/rules.ts";
import { bodyOf, rawSectionsOf, sectionContent } from "../shared/rules.ts";
import type { Note } from "../shared/rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

export type Check =
  | "archetype"
  | "base-fields"
  | "heading-rule"
  | "item-store"
  | "note-name"
  | "relationship"
  | "seal"
  | "surface"
  | "variant"
  | "view"
  | "weekly-log"
  | "wiki-rule";

type HeadingRuleFinding = {
  readonly path: string;
  readonly kind: "required-section-empty";
  readonly detail: string;
};

type VariantFinding = {
  readonly path: string;
  readonly kind: "variant-missing" | "variant-not-installed";
  readonly detail: string;
};

export type WikiRuleFinding = {
  readonly path: string;
  readonly kind: string;
  readonly detail: string;
};

export type NoteRules = (
  note: Note,
  family: Family | null,
  table: FamilyTable,
) => readonly WikiRuleFinding[];

export type CrossRecordRules = (
  records: readonly Note[],
  table: FamilyTable,
) => readonly WikiRuleFinding[];

export type CheckNoteOptions = {
  readonly noteRules?: NoteRules;
};

export type FamilyCheckOptions = CheckNoteOptions & {
  readonly crossRecordRules?: CrossRecordRules;
};

type RecordCheckOptions = FamilyCheckOptions & {
  readonly highestLevel?: PrivacyLevel;
  readonly relationshipSectionHeading?: string;
};

export type Finding = {
  readonly path: string;
  readonly check: Check;
  readonly kind: string;
  readonly detail: string;
};

function headingRuleFindings(
  note: Note,
  family: Family | null,
): HeadingRuleFinding[] {
  if (family === null) return [];
  const sections = rawSectionsOf(note);
  const findings: HeadingRuleFinding[] = [];
  for (const heading of family.headings) {
    if (heading.optional) continue;
    const body = sections.get(heading.name.toLowerCase()) ?? "";
    if (sectionContent(body) === "") {
      findings.push({
        path: note.path,
        kind: "required-section-empty",
        detail: `Required heading "## ${heading.name}" is missing or empty.`,
      });
    }
  }
  return findings;
}

function variantFindings(note: Note, family: Family | null): VariantFinding[] {
  if (family === null || family.variants === undefined) return [];
  if (note.variant === null) {
    return [
      {
        path: note.path,
        kind: "variant-missing",
        detail: `Missing variant header field for family "${family.family}".`,
      },
    ];
  }
  const declared = family.variants.some((entry) => entry.name === note.variant);
  if (!declared) {
    return [
      {
        path: note.path,
        kind: "variant-not-installed",
        detail: `Variant "${note.variant}" is not declared for family "${family.family}" in family-table.json.`,
      },
    ];
  }
  return [];
}

function tagWikiRuleFindings(findings: readonly WikiRuleFinding[]): Finding[] {
  return findings.map((finding) => ({
    ...finding,
    check: "wiki-rule",
  }));
}

function checkNoteWithArchetypeFields(input: {
  readonly note: Note;
  readonly table: FamilyTable;
  readonly options?: CheckNoteOptions;
  readonly archetypeFields: ReadonlyMap<string, FamilyField>;
  readonly fieldArchetypes?: ReadonlyMap<string, readonly string[]>;
  readonly skipArchetypeUndeclared?: boolean;
}): Finding[] {
  const {
    note,
    table,
    options,
    archetypeFields,
    fieldArchetypes,
    skipArchetypeUndeclared,
  } = input;
  const placement = placementOf(note, table);
  if (placement.kind === "unfiled") return [];

  const findings: Finding[] = [
    ...baseFieldFindings(note, table).map((finding) => ({
      ...finding,
      check: "base-fields" as const,
    })),
    ...headerContractFindings(
      note,
      placement.effectiveFamily,
      archetypeFields,
      {
        ...(fieldArchetypes === undefined ? {} : { fieldArchetypes }),
        ...(skipArchetypeUndeclared === true
          ? { skipArchetypeUndeclared: true }
          : {}),
      },
    ).map((finding) => ({
      ...finding,
      check: "base-fields" as const,
    })),
    ...headingRuleFindings(note, placement.effectiveFamily).map((finding) => ({
      ...finding,
      check: "heading-rule" as const,
    })),
    ...noteNameFindings(note, table).map((finding) => ({
      ...finding,
      check: "note-name" as const,
    })),
    ...variantFindings(note, placement.effectiveFamily).map((finding) => ({
      ...finding,
      check: "variant" as const,
    })),
  ];

  if (options?.noteRules !== undefined) {
    findings.push(
      ...tagWikiRuleFindings(
        options.noteRules(note, placement.effectiveFamily, table),
      ),
    );
  }

  return findings;
}

export function checkNote(
  note: Note,
  table: FamilyTable,
  options?: CheckNoteOptions,
): Finding[] {
  return checkNoteWithArchetypeFields({
    note,
    table,
    ...(options === undefined ? {} : { options }),
    archetypeFields: new Map(),
  });
}

function uncoveredSelectionFindings(
  findings: readonly Finding[],
  family: Family | null,
): Finding[] {
  const relationshipTypesField = family?.familyFields.find(
    (field) => field.name === "relationship_types",
  );
  const relationshipTypesUntyped =
    relationshipTypesField !== undefined &&
    relationshipTypesField.valueType === undefined;
  return findings.filter((finding) => {
    if (finding.check === "archetype") return true;
    if (family === null) return true;
    return (
      relationshipTypesUntyped &&
      finding.detail.startsWith('Header field "relationship_types" ')
    );
  });
}

export function noteArchetypeFindings(input: {
  readonly path: string;
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly archetypeTable: ArchetypeTableRead;
  readonly highestLevel?: PrivacyLevel;
  readonly family?: Family | null;
}): {
  readonly fields: ReadonlyMap<string, FamilyField>;
  readonly findings: readonly Finding[];
  readonly selectionRefused: boolean;
} {
  const { path, headerFields, archetypeTable } = input;
  const highestLevel = input.highestLevel ?? defaultWikiHighestLevel;
  const family = input.family ?? null;
  if (archetypeTable.kind === "invalid") {
    const selection = selectRecordArchetypes({
      headerFields,
      family,
      table: null,
      path,
    });
    const namesArchetypes =
      selection.kind === "malformed" &&
      selection.findings.some((finding) => finding.check === "archetype");
    const findings: Finding[] =
      selection.kind === "malformed"
        ? [
            ...(namesArchetypes
              ? [
                  {
                    path,
                    check: "archetype" as const,
                    kind: "archetype-table-invalid",
                    detail: refusalLine({
                      problem:
                        "Archetype table archetypes.json is invalid and must be fixed first.",
                      repair:
                        "fix the findings at archetypes.json and run family check again.",
                    }),
                  },
                ]
              : []),
            ...uncoveredSelectionFindings(
              selection.findings.filter(
                (finding) => finding.check !== "archetype",
              ),
              family,
            ),
          ]
        : [];
    return { fields: new Map(), findings, selectionRefused: false };
  }
  if (archetypeTable.kind === "absent") {
    const selection = selectRecordArchetypes({
      headerFields,
      family,
      table: null,
      path,
    });
    const findings: Finding[] =
      selection.kind === "malformed"
        ? uncoveredSelectionFindings(selection.findings, family)
        : [];
    return {
      fields: new Map(),
      findings,
      selectionRefused: selection.kind === "malformed",
    };
  }
  const composedOutcome = composedArchetypeFor({
    headerFields,
    family,
    table: archetypeTable.table,
    path,
  });
  if (composedOutcome.kind === "refused") {
    return {
      fields: new Map(),
      findings: uncoveredSelectionFindings(composedOutcome.findings, family),
      selectionRefused: true,
    };
  }
  const findings: Finding[] = [];
  if (
    privacyLevelExceeds(composedOutcome.composed.privacyLevel, highestLevel)
  ) {
    findings.push(
      wikiHighestLevelFinding({
        subject: "note",
        path,
        level: composedOutcome.composed.privacyLevel,
        highestLevel,
      }),
    );
  }
  const fields = new Map<string, FamilyField>();
  for (const field of composedOutcome.composed.fields) {
    fields.set(field.name, archetypeFieldToFamilyField(field));
  }
  return { fields, findings, selectionRefused: false };
}

function wrappedLinkFindingsForNoteBody(
  note: Note,
  relationshipSectionHeading: string | undefined,
): readonly Finding[] {
  if (relationshipSectionHeading === undefined) return [];
  const headingLower = relationshipSectionHeading.toLowerCase();
  const lines = bodyOf(note).split("\n");
  let insideRelationshipSection = false;
  for (const line of lines) {
    if (line.startsWith("## ")) {
      insideRelationshipSection =
        line.slice(3).trim().toLowerCase() === headingLower;
      continue;
    }
    if (!insideRelationshipSection && hasNoteLinkReference(line)) {
      return [
        {
          path: note.path,
          check: "relationship",
          kind: "shape-link-wrapped",
          detail: noteLinkReferenceText,
        },
      ];
    }
  }
  return [];
}

export function checkRecords(
  records: readonly Note[],
  table: FamilyTable,
  options?: RecordCheckOptions,
  archetypeTable: ArchetypeTableRead = { kind: "absent" },
): Finding[] {
  const highestLevel = options?.highestLevel ?? defaultWikiHighestLevel;
  const tableFindings: Finding[] =
    archetypeTable.kind === "invalid"
      ? archetypeTable.findings.map((finding) => ({
          ...finding,
          check: "archetype" as const,
        }))
      : [];
  const fieldArchetypes = archetypeFieldArchetypes(archetypeTable);
  const perNote = records.flatMap((note) => {
    const placement = placementOf(note, table);
    if (placement.kind === "unfiled") return [];
    const archetypeCheck = noteArchetypeFindings({
      path: note.path,
      headerFields: note.headerFields,
      archetypeTable,
      highestLevel,
      family: placement.effectiveFamily,
    });
    return [
      ...checkNoteWithArchetypeFields({
        note,
        table,
        ...(options === undefined ? {} : { options }),
        archetypeFields: archetypeCheck.fields,
        fieldArchetypes,
        skipArchetypeUndeclared: archetypeCheck.selectionRefused,
      }),
      ...archetypeCheck.findings,
      ...wrappedLinkFindingsForNoteBody(
        note,
        options?.relationshipSectionHeading,
      ),
    ];
  });
  const crossNoteName = crossRecordNoteNameFindings(records, table).map(
    (finding) => ({
      ...finding,
      check: "note-name" as const,
    }),
  );
  const crossWiki =
    options?.crossRecordRules === undefined
      ? []
      : tagWikiRuleFindings(options.crossRecordRules(records, table));
  return [...tableFindings, ...perNote, ...crossNoteName, ...crossWiki];
}

export type InstalledFamilyTemplate = {
  readonly path: string;
  readonly text: string | null;
};

type TemplateDriftKind =
  | "template-missing"
  | "template-differs"
  | "template-unexpected";

type TemplateDriftFinding = {
  readonly path: string;
  readonly kind: TemplateDriftKind;
  readonly detail: string;
};

export function templateDriftFindings(
  expected: Readonly<Record<string, string>>,
  installed: readonly InstalledFamilyTemplate[],
): TemplateDriftFinding[] {
  const installedByPath = new Map<string, string | null>(
    installed.map((entry) => [entry.path, entry.text]),
  );
  const findings: TemplateDriftFinding[] = [];

  for (const [path, expectedText] of Object.entries(expected)) {
    if (!installedByPath.has(path)) {
      findings.push({
        path,
        kind: "template-missing",
        detail: "Installed family template is missing.",
      });
      continue;
    }
    const actualText = installedByPath.get(path);
    if (actualText === null) {
      findings.push({
        path,
        kind: "template-differs",
        detail: "the path is not a file",
      });
    } else if (actualText !== expectedText) {
      findings.push({
        path,
        kind: "template-differs",
        detail: "Installed family template differs from the rendered template.",
      });
    }
  }

  for (const entry of installed) {
    if (!Object.hasOwn(expected, entry.path)) {
      findings.push({
        path: entry.path,
        kind: "template-unexpected",
        detail: "Installed template is not declared in family-table.json.",
      });
    }
  }

  return findings.toSorted((left, right) => textOrder(left.path, right.path));
}
