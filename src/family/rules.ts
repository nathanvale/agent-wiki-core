import { placementOf } from "../family-table/rules.ts";
import type {
  Family,
  FamilyField,
  FamilyTable,
  Variant,
} from "../family-table/rules.ts";
import { declaredExtrasFor } from "../note-contract/archetypes/rules.ts";
import type { ArchetypeExtrasTable } from "../note-contract/archetypes/rules.ts";
import {
  familyOmitsTitle,
  headerContractFindings,
  headerKeyOrderFor,
} from "../note-contract/header/rules.ts";
import { baseFieldFindings } from "../note-contract/rules.ts";
import {
  crossRecordNoteNameFindings,
  noteNameFindings,
} from "../note-name/rules.ts";
import { rawSectionsOf } from "../shared/rules.ts";
import type { Note } from "../shared/rules.ts";

export type Check =
  | "base-fields"
  | "heading-rule"
  | "note-name"
  | "seal"
  | "surface"
  | "variant"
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

export type Finding = {
  readonly path: string;
  readonly check: Check;
  readonly kind: string;
  readonly detail: string;
};

function meaningfulContent(body: string): string {
  return body.replace(/<!--[\s\S]*?-->/g, "").trim();
}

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
    if (meaningfulContent(body) === "") {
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

function checkNoteWithExtras(
  note: Note,
  table: FamilyTable,
  options: CheckNoteOptions | undefined,
  declaredExtras: ReadonlyMap<string, FamilyField>,
): Finding[] {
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
      declaredExtras,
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
  return checkNoteWithExtras(note, table, options, new Map());
}

export function checkRecords(
  records: readonly Note[],
  table: FamilyTable,
  options?: FamilyCheckOptions,
  archetypeExtras: ArchetypeExtrasTable | null = null,
): Finding[] {
  const perNote = records.flatMap((note) =>
    checkNoteWithExtras(
      note,
      table,
      options,
      archetypeExtras === null
        ? new Map()
        : declaredExtrasFor(note.headerFields, archetypeExtras),
    ),
  );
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
  return [...perNote, ...crossNoteName, ...crossWiki];
}

export type InstalledFamilyTemplate = {
  readonly path: string;
  readonly text: string | null;
};

export type TemplateDriftKind =
  | "template-missing"
  | "template-differs"
  | "template-unexpected";

export type TemplateDriftFinding = {
  readonly path: string;
  readonly kind: TemplateDriftKind;
  readonly detail: string;
};

function renderFamilyTemplate(
  family: Family,
  baseTag: string | null,
  variant?: Variant,
): string {
  const omitTitle = familyOmitsTitle(family);
  const renderedValues = new Map<string, string>([
    ["family", family.family],
    ...(omitTitle ? [] : ([["title", '"{{title}}"']] as const)),
    ["summary", '""'],
    ["created", '"{{date}}"'],
    ["tags", `[${baseTag === null ? "" : baseTag}]`],
    ...(variant === undefined ? [] : ([["variant", variant.name]] as const)),
    ...(family.recordIdRequired === true
      ? ([["record_id", '""']] as const)
      : []),
  ]);
  for (const field of family.familyFields) {
    if (field.required !== false && field.value !== undefined) {
      renderedValues.set(field.name, field.value);
    }
  }
  const headerLines = [
    "---",
    ...headerKeyOrderFor(family).flatMap((key) => {
      const value = renderedValues.get(key);
      return value === undefined ? [] : [`${key}: ${value}`];
    }),
    "---",
  ];
  const orderedHeadings =
    variant === undefined
      ? family.headings
      : [
          ...family.headings.filter(
            (heading) => heading.afterVariants !== true,
          ),
          ...variant.headings,
          ...family.headings.filter(
            (heading) => heading.afterVariants === true,
          ),
        ];
  const sections = orderedHeadings.map((heading) =>
    heading.hint === undefined || heading.hint.trim() === ""
      ? `## ${heading.name}`
      : `## ${heading.name}\n\n<!-- ${heading.hint} -->`,
  );
  const body = (omitTitle ? sections : ["# {{title}}", ...sections]).join(
    "\n\n",
  );
  return `${headerLines.join("\n")}\n\n${body}\n`;
}

export function renderFamilyTemplates(
  table: FamilyTable,
): Readonly<Record<string, string>> {
  const templates: Record<string, string> = {};
  for (const family of table.families) {
    if (family.variants === undefined) {
      templates[`templates/${family.family}.md`] = renderFamilyTemplate(
        family,
        table.baseTag,
      );
      continue;
    }
    for (const variant of family.variants) {
      templates[`templates/${family.family}-${variant.name}.md`] =
        renderFamilyTemplate(family, table.baseTag, variant);
    }
  }
  return templates;
}

function comparePaths(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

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

  return findings.toSorted((left, right) =>
    comparePaths(left.path, right.path),
  );
}
