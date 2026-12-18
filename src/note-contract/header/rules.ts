import {
  alwaysRenderedFields,
  type Family,
  type FamilyField,
} from "../../family-table/rules.ts";
import { isRealIsoDay, type Note } from "../../shared/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

type HeaderFieldFinding = {
  readonly path: string;
  readonly kind: "header-field-invalid";
  readonly detail: string;
};

type HeaderContractNote = Pick<Note, "path" | "headerFields">;

type HeaderContractOptions = {
  readonly checkKeyOrder?: boolean;
  readonly title?: string | null;
  readonly fieldArchetypes?: ReadonlyMap<string, readonly string[]>;
  readonly skipArchetypeUndeclared?: boolean;
};

const optInRelationshipHeaderFields = ["archetypes", "chapter_length"] as const;

export function familyOmitsTitle(family: Family): boolean {
  return family.family === "person" && family.recordIdRequired === true;
}

export function headerKeyOrderFor(family: Family | null): readonly string[] {
  const omitTitle = family !== null && familyOmitsTitle(family);
  const leadingBase = omitTitle
    ? alwaysRenderedFields.filter((name) => name !== "title")
    : alwaysRenderedFields;
  return [
    ...leadingBase,
    ...(family?.variants === undefined ? [] : ["variant"]),
    "record_id",
    "aliases",
    ...(omitTitle ? [] : ["replaced_by"]),
    ...(family?.contactBase === true ? ["contact_sources"] : []),
    ...(family === null ? [] : family.familyFields.map((field) => field.name)),
  ];
}

export function singleLineText(value: unknown): string | null {
  return typeof value === "string" &&
    value.trim() !== "" &&
    !value.includes("\n") &&
    !value.includes("\r") &&
    value.isWellFormed()
    ? value
    : null;
}

export function uniqueStringList(value: unknown): readonly string[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    const text = singleLineText(item);
    if (text === null || seen.has(text)) return null;
    seen.add(text);
    result.push(text);
  }
  return result;
}

function hasHeaderContract(family: Family): boolean {
  return (
    family.recordIdRequired === true ||
    family.contactBase === true ||
    family.familyFields.some(
      (field) =>
        field.valueType !== undefined ||
        field.required !== undefined ||
        field.values !== undefined ||
        field.pattern !== undefined ||
        field.maxLength !== undefined ||
        field.leadingDate !== undefined ||
        field.writer !== undefined,
    )
  );
}

function finding(
  path: string,
  key: string,
  rule: string,
  reason: string,
): HeaderFieldFinding {
  return {
    path,
    kind: "header-field-invalid",
    detail: `Header field "${key}" breaks rule ${rule}: ${reason}`,
  };
}

function checkTextConstraints(
  path: string,
  field: FamilyField,
  value: string,
): HeaderFieldFinding[] {
  const findings: HeaderFieldFinding[] = [];
  if (field.values !== undefined && !field.values.includes(value)) {
    findings.push(
      finding(
        path,
        field.name,
        "values",
        `expected one of ${field.values.join(", ")}.`,
      ),
    );
  }
  if (field.pattern !== undefined && !new RegExp(field.pattern).test(value)) {
    findings.push(
      finding(path, field.name, "pattern", "value does not match pattern."),
    );
  }
  if (field.maxLength !== undefined && value.length > field.maxLength) {
    findings.push(
      finding(
        path,
        field.name,
        "maxLength",
        `length exceeds ${String(field.maxLength)}.`,
      ),
    );
  }
  if (
    field.leadingDate === true &&
    (value.length < 10 || !isRealIsoDay(value.slice(0, 10)))
  ) {
    findings.push(
      finding(
        path,
        field.name,
        "leadingDate",
        "first ten characters must be a real ISO date.",
      ),
    );
  }
  return findings;
}

function checkListConstraints(
  path: string,
  field: FamilyField,
  items: readonly string[],
): HeaderFieldFinding[] {
  const findings: HeaderFieldFinding[] = [];
  if (
    field.values !== undefined &&
    items.some((item) => !field.values?.includes(item))
  ) {
    findings.push(
      finding(
        path,
        field.name,
        "values",
        `every item must be one of ${field.values.join(", ")}.`,
      ),
    );
  }
  if (field.pattern !== undefined) {
    const regex = new RegExp(field.pattern);
    if (items.some((item) => !regex.test(item))) {
      findings.push(
        finding(path, field.name, "pattern", "an item does not match pattern."),
      );
    }
  }
  if (
    field.maxLength !== undefined &&
    items.some((item) => item.length > (field.maxLength ?? 0))
  ) {
    findings.push(
      finding(
        path,
        field.name,
        "maxLength",
        `an item exceeds ${String(field.maxLength)} characters.`,
      ),
    );
  }
  return findings;
}

function checkEnumValue(
  path: string,
  field: FamilyField,
  value: unknown,
): HeaderFieldFinding[] {
  const text = singleLineText(value);
  if (text === null) {
    return [
      finding(
        path,
        field.name,
        "valueType",
        "expected non-empty single-line text.",
      ),
    ];
  }
  if (field.values !== undefined && !field.values.includes(text)) {
    return [
      finding(
        path,
        field.name,
        "values",
        `expected one of ${field.values.join(", ")}.`,
      ),
    ];
  }
  return [];
}

export function checkDescriptorValue(
  path: string,
  field: FamilyField,
  value: unknown,
): HeaderFieldFinding[] {
  if (field.valueType === "date") {
    return typeof value === "string" && isRealIsoDay(value)
      ? []
      : [finding(path, field.name, "valueType", "expected real ISO date.")];
  }
  if (field.valueType === "list") {
    const items = uniqueStringList(value);
    return items === null
      ? [
          finding(
            path,
            field.name,
            "valueType",
            "expected non-empty list of unique single-line strings.",
          ),
        ]
      : checkListConstraints(path, field, items);
  }
  if (field.valueType === "enum") {
    return checkEnumValue(path, field, value);
  }
  if (field.valueType === "text") {
    const text = singleLineText(value);
    return text === null
      ? [
          finding(
            path,
            field.name,
            "valueType",
            "expected non-empty single-line text.",
          ),
        ]
      : checkTextConstraints(path, field, text);
  }
  return [];
}

function checkRequiredFields(
  note: HeaderContractNote,
  family: Family,
): HeaderFieldFinding[] {
  const findings: HeaderFieldFinding[] = [];
  if (family.recordIdRequired === true) {
    const raw = note.headerFields["record_id"];
    if (
      !Object.hasOwn(note.headerFields, "record_id") ||
      singleLineText(raw) === null
    ) {
      findings.push(
        finding(note.path, "record_id", "required", "missing required key."),
      );
    }
  }
  for (const field of family.familyFields) {
    if (field.required !== true) continue;
    const raw = note.headerFields[field.name];
    if (
      !Object.hasOwn(note.headerFields, field.name) ||
      raw === null ||
      raw === undefined
    ) {
      findings.push(
        finding(note.path, field.name, "required", "missing required key."),
      );
    }
  }
  return findings;
}

function undeclaredFieldReason(
  key: string,
  familyName: string,
  fieldArchetypes?: ReadonlyMap<string, readonly string[]>,
): string {
  const archetypes = fieldArchetypes?.get(key);
  if (archetypes !== undefined && archetypes.length > 0) {
    const label =
      archetypes.length === 1
        ? `archetype "${archetypes[0]}"`
        : `archetypes ${archetypes.map((name) => `"${name}"`).join(", ")}`;
    return refusalLine({
      problem: `key is declared by ${label}, which this note does not compose.`,
      repair: `remove "${key}" from the note header or add ${label} to the note's archetypes.`,
    });
  }
  if (key === "archetypes" || key === "chapter_length") {
    return refusalLine({
      problem: `key is not declared for family "${familyName}".`,
      repair: `remove "${key}" from the note header or declare "${key}" on family "${familyName}" in family-table.json.`,
    });
  }
  return `key is not declared for family "${familyName}".`;
}

function undeclaredFieldFindings(
  path: string,
  key: string,
  familyName: string,
  options: HeaderContractOptions,
): readonly HeaderFieldFinding[] {
  if (
    options.skipArchetypeUndeclared === true &&
    options.fieldArchetypes?.has(key) === true
  ) {
    return [];
  }
  const reason = undeclaredFieldReason(
    key,
    familyName,
    options.fieldArchetypes,
  );
  return [finding(path, key, "undeclared", reason)];
}

function checkOrderAndNames(
  note: HeaderContractNote,
  family: Family,
  archetypeFields: ReadonlyMap<string, FamilyField>,
  options: HeaderContractOptions,
): HeaderFieldFinding[] {
  const checkKeyOrder = options.checkKeyOrder ?? true;
  const fixedIndex = new Map<string, number>(
    headerKeyOrderFor(family).map((key, index) => [key, index]),
  );
  const findings: HeaderFieldFinding[] = [];
  let maxFixed = -1;
  let lastArchetypeField: string | null = null;

  for (const key of Object.keys(note.headerFields)) {
    const position = fixedIndex.get(key);
    if (position !== undefined) {
      if (
        checkKeyOrder &&
        (lastArchetypeField !== null || position < maxFixed)
      ) {
        findings.push(
          finding(
            note.path,
            key,
            "order",
            "key appears out of declared order.",
          ),
        );
      }
      maxFixed = Math.max(maxFixed, position);
      continue;
    }
    if (!archetypeFields.has(key)) {
      findings.push(
        ...undeclaredFieldFindings(note.path, key, family.family, options),
      );
      continue;
    }
    if (
      checkKeyOrder &&
      lastArchetypeField !== null &&
      key < lastArchetypeField
    ) {
      findings.push(
        finding(
          note.path,
          key,
          "order",
          "archetype field key must follow code-point order.",
        ),
      );
    }
    lastArchetypeField = key;
  }
  return findings;
}

export function firstWordOfPath(path: string): string {
  const slash = path.lastIndexOf("/");
  const fileName = slash === -1 ? path : path.slice(slash + 1);
  const stem = fileName.replace(/\.md$/, "");
  return (stem.split(/[-_\s]+/)[0] ?? "").toLowerCase();
}

function firstWordOfTitle(title: string): string {
  return (title.trim().split(/[-_\s]+/)[0] ?? "").toLowerCase();
}

export function checkPersonSummaryFirstWord(
  note: {
    readonly path: string;
    readonly headerFields: Readonly<Record<string, unknown>>;
  },
  family: Family,
  title?: string | null,
): HeaderFieldFinding[] {
  if (family.family !== "person") return [];
  const rawSummary = singleLineText(note.headerFields["summary"]);
  if (rawSummary === null) return [];
  const firstWord = (
    /^[^\s.,;:!?'"()]+/.exec(rawSummary)?.[0] ?? ""
  ).toLowerCase();
  const expected =
    title === undefined
      ? firstWordOfPath(note.path)
      : title === null
        ? ""
        : firstWordOfTitle(title);
  if (expected !== "" && firstWord !== expected)
    return [
      finding(
        note.path,
        "summary",
        "summary-first-word",
        "must start with the first word of the note name.",
      ),
    ];
  return [];
}

export function descriptorMapFor(
  family: Family,
  archetypeFields: ReadonlyMap<string, FamilyField>,
): Map<string, FamilyField> {
  const descriptors = new Map<string, FamilyField>();
  descriptors.set("aliases", { name: "aliases", valueType: "list" });
  if (family.contactBase === true) {
    descriptors.set("contact_sources", {
      name: "contact_sources",
      valueType: "list",
    });
  }
  for (const field of family.familyFields) descriptors.set(field.name, field);
  for (const [name, field] of archetypeFields)
    if (!descriptors.has(name)) descriptors.set(name, field);
  return descriptors;
}

function uncontractedRelationshipFieldFindings(
  note: HeaderContractNote,
  family: Family,
  fieldArchetypes?: ReadonlyMap<string, readonly string[]>,
): HeaderFieldFinding[] {
  const declared = new Set(family.familyFields.map((field) => field.name));
  const findings: HeaderFieldFinding[] = [];
  for (const key of optInRelationshipHeaderFields) {
    if (declared.has(key) || !Object.hasOwn(note.headerFields, key)) continue;
    const reason = undeclaredFieldReason(key, family.family, fieldArchetypes);
    findings.push(finding(note.path, key, "undeclared", reason));
  }
  return findings;
}

export function headerContractFindings(
  note: HeaderContractNote,
  family: Family | null,
  archetypeFields: ReadonlyMap<string, FamilyField> = new Map(),
  options: HeaderContractOptions = {},
): HeaderFieldFinding[] {
  if (family === null) return [];
  if (!hasHeaderContract(family))
    return uncontractedRelationshipFieldFindings(
      note,
      family,
      options.fieldArchetypes,
    );
  const findings: HeaderFieldFinding[] = [
    ...checkRequiredFields(note, family),
    ...checkOrderAndNames(note, family, archetypeFields, options),
    ...checkPersonSummaryFirstWord(note, family, options.title),
  ];
  const descriptors = descriptorMapFor(family, archetypeFields);
  for (const [key, value] of Object.entries(note.headerFields)) {
    const descriptor = descriptors.get(key);
    if (
      descriptor === undefined ||
      (descriptor.required === true && (value === null || value === undefined))
    )
      continue;
    findings.push(...checkDescriptorValue(note.path, descriptor, value));
  }
  return findings;
}
