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
  singleLineText,
} from "../note-contract/header/rules.ts";
import { baseFieldFindings } from "../note-contract/rules.ts";
import {
  crossRecordNoteNameFindings,
  noteNameFindings,
} from "../note-name/rules.ts";
import { rawSectionsOf, sectionContent } from "../shared/rules.ts";
import type { Note } from "../shared/rules.ts";

export type Check =
  | "base-fields"
  | "heading-rule"
  | "item-store"
  | "note-name"
  | "relationship"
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

type TemplateDriftKind =
  | "template-missing"
  | "template-differs"
  | "template-unexpected";

type TemplateDriftFinding = {
  readonly path: string;
  readonly kind: TemplateDriftKind;
  readonly detail: string;
};

type TemplateFill = {
  readonly date: string;
  readonly title?: string;
};

type FamilyTemplateRequest = {
  readonly family: string;
  readonly variant?: string;
  readonly title?: string;
  readonly date: string;
};

type RenderedFamilyTemplate = {
  readonly family: string;
  readonly variant?: string;
  readonly path: string;
  readonly template: string;
};

type FamilyTemplateOutcome =
  | { readonly ok: true; readonly rendered: RenderedFamilyTemplate }
  | { readonly ok: false; readonly message: string };

function renderedHeaderLines(
  family: Family,
  baseTag: string | null,
  variant: Variant | undefined,
  fill: TemplateFill | undefined,
): readonly string[] {
  const omitTitle = familyOmitsTitle(family);
  const titleHeaderValue =
    fill?.title === undefined ? '"{{title}}"' : JSON.stringify(fill.title);
  const createdHeaderValue =
    fill === undefined ? '"{{date}}"' : JSON.stringify(fill.date);
  const renderedValues = new Map<string, string>([
    ["family", family.family],
    ...(omitTitle ? [] : ([["title", titleHeaderValue]] as const)),
    ["summary", '""'],
    ["created", createdHeaderValue],
    ["tags", `[${baseTag === null ? "" : baseTag}]`],
    ...(variant === undefined ? [] : ([["variant", variant.name]] as const)),
    ...(family.recordIdRequired === true
      ? ([["record_id", '""']] as const)
      : []),
  ]);
  for (const field of family.familyFields) {
    if (field.required !== false && field.value !== undefined) {
      renderedValues.set(
        field.name,
        fill === undefined
          ? field.value
          : field.value.replaceAll("{{date}}", fill.date),
      );
    }
  }
  return [
    "---",
    ...headerKeyOrderFor(family).flatMap((key) => {
      const value = renderedValues.get(key);
      return value === undefined ? [] : [`${key}: ${value}`];
    }),
    "---",
  ];
}

function renderedBodySections(
  family: Family,
  variant: Variant | undefined,
  fill: TemplateFill | undefined,
): readonly string[] {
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
  if (familyOmitsTitle(family)) return sections;
  const titleHeading =
    fill?.title === undefined ? "# {{title}}" : `# ${fill.title}`;
  return [titleHeading, ...sections];
}

function renderFamilyTemplate(
  family: Family,
  baseTag: string | null,
  variant?: Variant,
  fill?: TemplateFill,
): string {
  const headerLines = renderedHeaderLines(family, baseTag, variant, fill);
  const body = renderedBodySections(family, variant, fill).join("\n\n");
  return `${headerLines.join("\n")}\n\n${body}\n`;
}

function selectFamilyVariant(
  family: Family,
  variantName: string | undefined,
):
  | { readonly ok: true; readonly variant: Variant | undefined }
  | { readonly ok: false; readonly message: string } {
  if (family.variants === undefined) {
    if (variantName !== undefined) {
      return {
        ok: false,
        message: `Family "${family.family}" has no variants, so --variant "${variantName}" cannot be used. Repair: run family render --family ${family.family} without --variant.`,
      };
    }
    return { ok: true, variant: undefined };
  }
  const validVariants = family.variants.map((entry) => entry.name);
  const listed = validVariants.join(", ");
  if (variantName === undefined) {
    return {
      ok: false,
      message: `Family "${family.family}" requires --variant (${listed}). Repair: pass --variant with one of ${listed} and run the command again.`,
    };
  }
  const variant = family.variants.find((entry) => entry.name === variantName);
  if (variant === undefined) {
    return {
      ok: false,
      message: `Unknown variant "${variantName}" for family "${family.family}". Valid variants: ${listed}. Repair: pass --variant with one of ${listed} and run the command again.`,
    };
  }
  return { ok: true, variant };
}

export function renderFamilyTemplateFor(
  table: FamilyTable,
  request: FamilyTemplateRequest,
): FamilyTemplateOutcome {
  const family = table.families.find(
    (entry) => entry.family === request.family,
  );
  if (family === undefined) {
    const validFamilies = table.families.map((entry) => entry.family);
    const listed = validFamilies.join(", ");
    return {
      ok: false,
      message:
        validFamilies.length === 0
          ? `Unknown family "${request.family}". No families are declared in family-table.json. Repair: declare a family in family-table.json and run the command again.`
          : `Unknown family "${request.family}". Valid families: ${listed}. Repair: pass --family with one of ${listed} and run the command again.`,
    };
  }
  const selectedVariant = selectFamilyVariant(family, request.variant);
  if (!selectedVariant.ok) {
    return selectedVariant;
  }
  if (request.title !== undefined) {
    if (familyOmitsTitle(family)) {
      return {
        ok: false,
        message: `Family "${family.family}" omits its title, so --title cannot be used. Repair: run family render --family ${family.family} without --title.`,
      };
    }
    if (singleLineText(request.title) === null) {
      return {
        ok: false,
        message:
          "Title must be non-empty single-line text. Repair: pass a single-line --title without line breaks and run the command again.",
      };
    }
  }
  const { variant } = selectedVariant;
  const path =
    variant === undefined
      ? `templates/${family.family}.md`
      : `templates/${family.family}-${variant.name}.md`;
  return {
    ok: true,
    rendered: {
      family: family.family,
      ...(variant === undefined ? {} : { variant: variant.name }),
      path,
      template: renderFamilyTemplate(family, table.baseTag, variant, {
        date: request.date,
        ...(request.title === undefined ? {} : { title: request.title }),
      }),
    },
  };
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
