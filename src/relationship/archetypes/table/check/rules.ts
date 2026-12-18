import { reservedFieldNames } from "../../../../family-table/fields/rules.ts";
import { relationshipSectionHeadings } from "../../../section/rules.ts";
import { isChapterHeading } from "../../../section/title/rules.ts";
import { isVolumeHeading } from "../../../volume/rules.ts";
import { coreLogKindNames } from "../../../weekly-log/rules.ts";
import { type ArchetypeTableFinding, tableFinding } from "../text/rules.ts";
import { refusalLine } from "../../../../shared/refusal-line.ts";

type CheckedArchetypeSection = {
  readonly id: string;
  readonly title: string;
  readonly columns: readonly string[];
};

type CheckedArchetypeKind = {
  readonly name: string;
  readonly means: string;
};

type CheckedArchetypeCue = {
  readonly label: string;
  readonly kinds: readonly string[];
};

type CheckedArchetypeField = {
  readonly name: string;
  readonly means: string;
  readonly valueType: "text" | "list" | "date";
  readonly required: false;
  readonly writer: "owner" | "nightly";
  readonly values?: readonly string[] | undefined;
  readonly maxLength?: number | undefined;
};

type CheckedArchetypeEntry = {
  readonly sections: readonly CheckedArchetypeSection[];
  readonly kinds: readonly CheckedArchetypeKind[];
  readonly cues?: readonly CheckedArchetypeCue[] | undefined;
  readonly lens?:
    | {
        readonly book: string;
        readonly author: string;
        readonly grounding?: string | undefined;
      }
    | undefined;
  readonly fields?: readonly CheckedArchetypeField[] | undefined;
  readonly retired?: true | undefined;
};

type CheckedArchetypeTable = {
  readonly archetypes: ReadonlyMap<string, CheckedArchetypeEntry>;
  readonly lensWording?: string | undefined;
  readonly relationshipDefaults: ReadonlyMap<string, readonly string[]>;
};

const coreLogKindSet: ReadonlySet<string> = new Set(coreLogKindNames);
const sectionHeadingSet: ReadonlySet<string> = new Set(
  relationshipSectionHeadings,
);
const contactFactFieldNames: ReadonlySet<string> = new Set([
  "birthday",
  "phone",
  "email",
  "address",
  "street",
  "postcode",
  "postal_code",
]);
const editorReservedFieldNames: ReadonlySet<string> = new Set([
  "type",
  "tags",
  "aliases",
  "cssclasses",
  "publish",
  "permalink",
  "description",
  "image",
  "cover",
  "tag",
  "alias",
  "cssclass",
]);
const reservedCueLabels: ReadonlySet<string> = new Set(["Next", "Open loop"]);
const lensBookDelimiterPattern = /[:|;/]/;

function sameStringList(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  if (left === undefined && right === undefined) return true;
  if (left === undefined || right === undefined) return false;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function sameArchetypeFieldDefinition(
  left: CheckedArchetypeField,
  right: CheckedArchetypeField,
): boolean {
  return (
    left.means === right.means &&
    left.valueType === right.valueType &&
    left.writer === right.writer &&
    left.maxLength === right.maxLength &&
    sameStringList(left.values, right.values)
  );
}

function checkKindSemantics(
  archetypes: ReadonlyMap<string, CheckedArchetypeEntry>,
): ArchetypeTableFinding[] {
  const findings: ArchetypeTableFinding[] = [];
  const seenMeans = new Map<string, string>();
  for (const [name, entry] of archetypes) {
    for (let index = 0; index < entry.kinds.length; index += 1) {
      const item = entry.kinds[index];
      if (item === undefined) continue;
      const position = `archetypes.${name}.kinds[${String(index)}]`;
      if (coreLogKindSet.has(item.name)) {
        findings.push(
          tableFinding(
            "kind-conflict",
            `At ${position}: kind "${item.name}" shadows a core log kind.`,
          ),
        );
        continue;
      }
      const existing = seenMeans.get(item.name);
      if (existing === undefined) {
        seenMeans.set(item.name, item.means);
      } else if (existing !== item.means) {
        findings.push(
          tableFinding(
            "kind-conflict",
            `At ${position}: kind "${item.name}" is declared with conflicting meaning.`,
          ),
        );
      }
    }
  }
  return findings;
}

function checkSingleSection(input: {
  readonly section: CheckedArchetypeSection;
  readonly position: string;
  readonly byId: Map<string, CheckedArchetypeSection>;
  readonly idByTitle: Map<string, string>;
  readonly reservedHeadingsLower: ReadonlySet<string>;
}): ArchetypeTableFinding[] {
  const { section, position, byId, idByTitle, reservedHeadingsLower } = input;
  const findings: ArchetypeTableFinding[] = [];
  if (
    sectionHeadingSet.has(section.title) ||
    isVolumeHeading(section.title) ||
    isChapterHeading(section.title)
  ) {
    findings.push(
      tableFinding(
        "section-title-conflict",
        `At ${position}: section title "${section.title}" collides with a built-in relationship block.`,
      ),
    );
  } else if (reservedHeadingsLower.has(section.title.toLowerCase())) {
    findings.push(
      tableFinding(
        "section-title-conflict",
        `At ${position}: section title "${section.title}" collides with a reserved brief heading.`,
      ),
    );
  }
  const existingById = byId.get(section.id);
  if (existingById === undefined) {
    byId.set(section.id, section);
  } else if (
    existingById.title !== section.title ||
    !sameStringList(existingById.columns, section.columns)
  ) {
    findings.push(
      tableFinding(
        "section-conflict",
        `At ${position}: section "${section.id}" is declared with conflicting title or columns.`,
      ),
    );
  }
  const existingIdForTitle = idByTitle.get(section.title);
  if (existingIdForTitle === undefined) {
    idByTitle.set(section.title, section.id);
  } else if (existingIdForTitle !== section.id) {
    findings.push(
      tableFinding(
        "section-title-conflict",
        `At ${position}: section title "${section.title}" is already used by section "${existingIdForTitle}".`,
      ),
    );
  }
  return findings;
}

function checkSectionSemantics(
  archetypes: ReadonlyMap<string, CheckedArchetypeEntry>,
  reservedHeadings: ReadonlySet<string> | undefined,
): ArchetypeTableFinding[] {
  const findings: ArchetypeTableFinding[] = [];
  const byId = new Map<string, CheckedArchetypeSection>();
  const idByTitle = new Map<string, string>();
  const reservedHeadingsLower = new Set<string>(
    [...(reservedHeadings ?? [])].map((heading) => heading.toLowerCase()),
  );
  for (const [name, entry] of archetypes) {
    for (let index = 0; index < entry.sections.length; index += 1) {
      const section = entry.sections[index];
      if (section === undefined) continue;
      findings.push(
        ...checkSingleSection({
          section,
          position: `archetypes.${name}.sections[${String(index)}]`,
          byId,
          idByTitle,
          reservedHeadingsLower,
        }),
      );
    }
  }
  return findings;
}

function checkSingleField(
  field: CheckedArchetypeField,
  position: string,
  familyFieldNames: ReadonlySet<string>,
  seenFields: Map<string, CheckedArchetypeField>,
): ArchetypeTableFinding[] {
  const findings: ArchetypeTableFinding[] = [];
  if (
    field.valueType === "date" &&
    (field.values !== undefined || field.maxLength !== undefined)
  ) {
    findings.push(
      tableFinding(
        "shape",
        `At ${position}: field "${field.name}" with valueType "date" cannot declare values or maxLength.`,
      ),
    );
  }
  if (contactFactFieldNames.has(field.name)) {
    findings.push(
      tableFinding(
        "field-contact-fact",
        `At ${position}: field "${field.name}" names a contact fact and cannot be an archetype field.`,
      ),
    );
    return findings;
  }
  if (
    reservedFieldNames.has(field.name) ||
    editorReservedFieldNames.has(field.name) ||
    familyFieldNames.has(field.name)
  ) {
    findings.push(
      tableFinding(
        "field-conflict",
        `At ${position}: field "${field.name}" collides with a reserved or family field.`,
      ),
    );
    return findings;
  }
  const existing = seenFields.get(field.name);
  if (existing === undefined) {
    seenFields.set(field.name, field);
  } else if (!sameArchetypeFieldDefinition(existing, field)) {
    findings.push(
      tableFinding(
        "field-conflict",
        `At ${position}: field "${field.name}" is declared with conflicting definition.`,
      ),
    );
  }
  return findings;
}

function checkFieldSemantics(
  archetypes: ReadonlyMap<string, CheckedArchetypeEntry>,
  familyFieldNames: ReadonlySet<string>,
): ArchetypeTableFinding[] {
  const findings: ArchetypeTableFinding[] = [];
  const seenFields = new Map<string, CheckedArchetypeField>();
  for (const [name, entry] of archetypes) {
    const fields = entry.fields ?? [];
    for (let index = 0; index < fields.length; index += 1) {
      const field = fields[index];
      if (field === undefined) continue;
      findings.push(
        ...checkSingleField(
          field,
          `archetypes.${name}.fields[${String(index)}]`,
          familyFieldNames,
          seenFields,
        ),
      );
    }
  }
  return findings;
}

function checkCueSemantics(
  archetypes: ReadonlyMap<string, CheckedArchetypeEntry>,
): ArchetypeTableFinding[] {
  const findings: ArchetypeTableFinding[] = [];
  for (const [name, entry] of archetypes) {
    const cues = entry.cues ?? [];
    for (let index = 0; index < cues.length; index += 1) {
      const cue = cues[index];
      if (cue === undefined) continue;
      if (reservedCueLabels.has(cue.label)) {
        findings.push(
          tableFinding(
            "cue-reserved",
            `At archetypes.${name}.cues[${String(index)}]: cue label "${cue.label}" is reserved.`,
          ),
        );
      }
    }
  }
  return findings;
}

function countPlaceholder(text: string, token: string): number {
  let count = 0;
  let cursor = 0;
  for (;;) {
    const found = text.indexOf(token, cursor);
    if (found === -1) return count;
    count += 1;
    cursor = found + token.length;
  }
}

function checkLensWordingSemantics(
  table: CheckedArchetypeTable,
): ArchetypeTableFinding[] {
  let anyLens = false;
  for (const entry of table.archetypes.values()) {
    if (entry.lens !== undefined) {
      anyLens = true;
      break;
    }
  }
  if (table.lensWording === undefined) {
    return anyLens
      ? [
          tableFinding(
            "lens-wording",
            'At lensWording: table declares a lens but lacks "lensWording".',
          ),
        ]
      : [];
  }
  const bookCount = countPlaceholder(table.lensWording, "<BOOK>");
  const authorCount = countPlaceholder(table.lensWording, "<AUTHOR>");
  if (bookCount !== 1 || authorCount !== 1) {
    return [
      tableFinding(
        "lens-wording",
        'At lensWording: "lensWording" must contain <BOOK> and <AUTHOR> exactly once each.',
      ),
    ];
  }
  return [];
}

function checkLensSemantics(
  archetypes: ReadonlyMap<string, CheckedArchetypeEntry>,
): ArchetypeTableFinding[] {
  const findings: ArchetypeTableFinding[] = [];
  const seenByBook = new Map<
    string,
    { readonly author: string; readonly grounding: string | null }
  >();
  for (const [name, entry] of archetypes) {
    const lens = entry.lens;
    if (lens === undefined) continue;
    if (lens.book.trim() !== lens.book) {
      findings.push(
        tableFinding(
          "lens-book",
          refusalLine({
            problem: `At archetypes.${name}.lens.book: book title "${lens.book}" has leading or trailing whitespace.`,
            repair: "remove leading and trailing spaces from the book title.",
          }),
        ),
      );
    }
    if (lensBookDelimiterPattern.test(lens.book)) {
      findings.push(
        tableFinding(
          "lens-book",
          refusalLine({
            problem: `At archetypes.${name}.lens.book: book title "${lens.book}" contains a delimiter (":", "|", ";", or "/") that breaks recalled ideas provenance.`,
            repair: 'remove ":", "|", ";", and "/" from the book title.',
          }),
        ),
      );
    }
    const grounding = lens.grounding ?? null;
    const existing = seenByBook.get(lens.book);
    if (existing === undefined) {
      seenByBook.set(lens.book, { author: lens.author, grounding });
    } else if (
      existing.author !== lens.author ||
      existing.grounding !== grounding
    ) {
      findings.push(
        tableFinding(
          "lens-conflict",
          refusalLine({
            problem: `At archetypes.${name}.lens: book "${lens.book}" is declared with a conflicting author or grounding.`,
            repair:
              "align the lens author and grounding across archetypes or use distinct book titles.",
          }),
        ),
      );
    }
  }
  return findings;
}

function checkDefaultSemantics(
  table: CheckedArchetypeTable,
): ArchetypeTableFinding[] {
  const findings: ArchetypeTableFinding[] = [];
  for (const [relationship, names] of table.relationshipDefaults) {
    for (let index = 0; index < names.length; index += 1) {
      const name = names[index];
      if (name === undefined) continue;
      const entry = table.archetypes.get(name);
      if (entry === undefined) {
        findings.push(
          tableFinding(
            "default-unknown",
            `At relationshipDefaults.${relationship}[${String(index)}]: archetype "${name}" is not declared in archetypes.`,
          ),
        );
      } else if (entry.retired === true) {
        findings.push(
          tableFinding(
            "default-unknown",
            `At relationshipDefaults.${relationship}[${String(index)}]: archetype "${name}" is retired and cannot be a default.`,
          ),
        );
      }
    }
  }
  return findings;
}

export function archetypeTableRuleFindings(
  table: CheckedArchetypeTable,
  familyFieldNames: ReadonlySet<string>,
  reservedHeadings?: ReadonlySet<string>,
): ArchetypeTableFinding[] {
  return [
    ...checkKindSemantics(table.archetypes),
    ...checkSectionSemantics(table.archetypes, reservedHeadings),
    ...checkFieldSemantics(table.archetypes, familyFieldNames),
    ...checkCueSemantics(table.archetypes),
    ...checkLensWordingSemantics(table),
    ...checkLensSemantics(table.archetypes),
    ...checkDefaultSemantics(table),
  ];
}
