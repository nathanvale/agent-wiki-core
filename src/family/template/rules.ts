import type { Family, FamilyTable, Variant } from "../../family-table/rules.ts";
import {
  familyOmitsTitle,
  headerKeyOrderFor,
  singleLineText,
} from "../../note-contract/header/rules.ts";

type TemplateFill = {
  readonly date: string;
  readonly title?: string;
  readonly summary?: string;
  readonly recordId?: string;
};

type FamilyTemplateRequest = {
  readonly family: string;
  readonly variant?: string;
  readonly title?: string;
  readonly date: string;
  readonly summary?: string;
  readonly recordId?: string;
  readonly allowOmittedTitle?: boolean;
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

function templatePathFor(family: Family, variant?: Variant): string {
  return variant === undefined
    ? `templates/${family.family}.md`
    : `templates/${family.family}-${variant.name}.md`;
}

function replacePlaceholders(text: string, fill: TemplateFill): string {
  return text.replace(/\{\{(date|title)\}\}/g, (match, token: string) => {
    if (token === "date") return fill.date;
    return fill.title === undefined ? match : fill.title;
  });
}

function escapeHtmlCommentText(text: string): string {
  return text
    .replaceAll("-->", "--&gt;")
    .replaceAll("--!>", "--!&gt;")
    .replaceAll("<!--", "&lt;!--");
}

function parseYamlValue(rawValue: string): unknown {
  try {
    return Bun.YAML.parse(rawValue);
  } catch {
    return undefined;
  }
}

function renderStringListYaml(
  items: readonly unknown[],
  fill: TemplateFill,
): string | null {
  const rendered: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") return null;
    rendered.push(JSON.stringify(replacePlaceholders(item, fill)));
  }
  return `[${rendered.join(", ")}]`;
}

export function renderFamilyFieldValue(
  rawValue: string,
  fill: TemplateFill,
): string {
  if (fill.title === undefined || !rawValue.includes("{{title}}")) {
    return rawValue.replaceAll("{{date}}", fill.date);
  }
  const parsed = parseYamlValue(rawValue);
  if (typeof parsed === "string") {
    return JSON.stringify(replacePlaceholders(parsed, fill));
  }
  if (Array.isArray(parsed)) {
    const renderedList = renderStringListYaml(parsed, fill);
    if (renderedList !== null) return renderedList;
  }
  return JSON.stringify(replacePlaceholders(rawValue, fill));
}

function renderHeadingHint(
  hint: string,
  fill: TemplateFill | undefined,
): string {
  if (fill === undefined) return hint;
  return escapeHtmlCommentText(replacePlaceholders(hint, fill));
}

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
  const summaryHeaderValue =
    fill?.summary === undefined ? '""' : JSON.stringify(fill.summary);
  const recordIdHeaderValue =
    fill?.recordId === undefined ? '""' : fill.recordId;
  const renderedValues = new Map<string, string>([
    ["family", family.family],
    ...(omitTitle ? [] : ([["title", titleHeaderValue]] as const)),
    ["summary", summaryHeaderValue],
    ["created", createdHeaderValue],
    ["tags", `[${baseTag === null ? "" : baseTag}]`],
    ...(variant === undefined ? [] : ([["variant", variant.name]] as const)),
    ...(family.recordIdRequired === true
      ? ([["record_id", recordIdHeaderValue]] as const)
      : []),
  ]);
  for (const field of family.familyFields) {
    if (field.required !== false && field.value !== undefined) {
      renderedValues.set(
        field.name,
        fill === undefined
          ? field.value
          : renderFamilyFieldValue(field.value, fill),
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
      : `## ${heading.name}\n\n<!-- ${renderHeadingHint(heading.hint, fill)} -->`,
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
  if (body === "") {
    return `${headerLines.join("\n")}\n`;
  }
  return `${headerLines.join("\n")}\n\n${body}\n`;
}

export function selectFamilyVariant(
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

export function selectFamily(
  table: FamilyTable,
  familyName: string,
):
  | { readonly ok: true; readonly family: Family }
  | { readonly ok: false; readonly message: string } {
  const family = table.families.find((entry) => entry.family === familyName);
  if (family === undefined) {
    const validFamilies = table.families.map((entry) => entry.family);
    const listed = validFamilies.join(", ");
    return {
      ok: false,
      message:
        validFamilies.length === 0
          ? `Unknown family "${familyName}". No families are declared in family-table.json. Repair: declare a family in family-table.json and run the command again.`
          : `Unknown family "${familyName}". Valid families: ${listed}. Repair: pass --family with one of ${listed} and run the command again.`,
    };
  }
  return { ok: true, family };
}

export function renderFamilyTemplateFor(
  table: FamilyTable,
  request: FamilyTemplateRequest,
): FamilyTemplateOutcome {
  const selectedFamily = selectFamily(table, request.family);
  if (!selectedFamily.ok) {
    return selectedFamily;
  }
  const { family } = selectedFamily;
  const selectedVariant = selectFamilyVariant(family, request.variant);
  if (!selectedVariant.ok) {
    return selectedVariant;
  }
  if (request.title !== undefined) {
    if (familyOmitsTitle(family) && request.allowOmittedTitle !== true) {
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
  return {
    ok: true,
    rendered: {
      family: family.family,
      ...(variant === undefined ? {} : { variant: variant.name }),
      path: templatePathFor(family, variant),
      template: renderFamilyTemplate(family, table.baseTag, variant, {
        date: request.date,
        ...(request.title === undefined ? {} : { title: request.title }),
        ...(request.summary === undefined ? {} : { summary: request.summary }),
        ...(request.recordId === undefined
          ? {}
          : { recordId: request.recordId }),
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
      templates[templatePathFor(family)] = renderFamilyTemplate(
        family,
        table.baseTag,
      );
      continue;
    }
    for (const variant of family.variants) {
      templates[templatePathFor(family, variant)] = renderFamilyTemplate(
        family,
        table.baseTag,
        variant,
      );
    }
  }
  return templates;
}
