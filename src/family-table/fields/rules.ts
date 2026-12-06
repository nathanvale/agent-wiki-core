import { baseFields } from "../../shared/rules.ts";
import { textRefusal } from "../../shared/text/rules.ts";
import type { Check } from "../settings/rules.ts";

export type FamilyFieldValueType = "text" | "list" | "date";

export type FamilyField = {
  readonly name: string;
  readonly value?: string;
  readonly valueType?: FamilyFieldValueType;
  readonly required?: boolean;
  readonly values?: readonly string[];
  readonly pattern?: string;
  readonly maxLength?: number;
  readonly leadingDate?: boolean;
  readonly writer?: string;
};

export const alwaysRenderedFields = [
  "family",
  "title",
  "summary",
  "created",
  "tags",
] as const satisfies readonly (keyof typeof baseFields)[];

const reservedFieldNames: ReadonlySet<string> = new Set([
  ...Object.keys(baseFields),
  "contact_sources",
]);

const familyFieldNamePattern = /^[a-z][a-z0-9_]*$/;

const familyFieldKeys = new Set([
  "name",
  "value",
  "valueType",
  "required",
  "values",
  "pattern",
  "maxLength",
  "leadingDate",
  "writer",
]);

export function ok<T>(value: T): Check<T> {
  return { ok: true, value };
}

export function fail<T>(detail: string): Check<T> {
  return { ok: false, detail };
}

export function nonBlankString(value: unknown, key: string): Check<string> {
  if (typeof value !== "string" || value.trim() === "") {
    return fail(`Key "${key}" must be a non-empty string.`);
  }
  const refusal = textRefusal(value, key);
  if (refusal !== null) return fail(refusal);
  return ok(value);
}

export function toRecord(value: unknown): Record<string, unknown> | null {
  const isMap =
    typeof value === "object" && value !== null && !Array.isArray(value);
  return isMap ? Object.fromEntries(Object.entries(value)) : null;
}

function checkValueType(
  value: unknown,
  key: string,
): Check<FamilyFieldValueType | undefined> {
  if (value === undefined) return ok(undefined);
  if (value === "text" || value === "list" || value === "date") {
    return ok(value);
  }
  if (typeof value === "string") {
    const refusal = textRefusal(value, key);
    if (refusal !== null) return fail(refusal);
  }
  return fail(`Key "${key}" must be "text", "list", or "date".`);
}

export function checkOptionalBoolean(
  value: unknown,
  key: string,
): Check<boolean | undefined> {
  if (value === undefined) return ok(undefined);
  if (typeof value !== "boolean")
    return fail(`Key "${key}" must be a boolean.`);
  return ok(value);
}

function checkOptionalValues(
  value: unknown,
  key: string,
): Check<readonly string[] | undefined> {
  if (value === undefined) return ok(undefined);
  if (!Array.isArray(value) || value.length === 0) {
    return fail(`Key "${key}" must be a non-empty array of strings.`);
  }
  const items: string[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const item = nonBlankString(value[index], `${key}[${String(index)}]`);
    if (!item.ok) return item;
    items.push(item.value);
  }
  return ok(items);
}

function checkOptionalPattern(
  value: unknown,
  key: string,
): Check<string | undefined> {
  if (value === undefined) return ok(undefined);
  if (typeof value !== "string" || value.trim() === "") {
    return fail(`Key "${key}" must be a non-empty regex pattern.`);
  }
  const refusal = textRefusal(value, key);
  if (refusal !== null) return fail(refusal);
  try {
    new RegExp(value);
  } catch {
    return fail(`Key "${key}" must be a valid regular expression.`);
  }
  return ok(value);
}

function checkOptionalMaxLength(
  value: unknown,
  key: string,
): Check<number | undefined> {
  if (value === undefined) return ok(undefined);
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    return fail(`Key "${key}" must be an integer >= 1.`);
  }
  return ok(value);
}

function checkOptionalWriter(
  value: unknown,
  key: string,
): Check<string | undefined> {
  if (value === undefined) return ok(undefined);
  return nonBlankString(value, key);
}

function checkFieldValue(
  value: unknown,
  key: string,
  required: boolean | undefined,
): Check<string | undefined> {
  if (value === undefined) {
    if (required === false) return ok(undefined);
    return fail(`Key "${key}" must be a single-line YAML string.`);
  }
  if (typeof value !== "string") {
    return fail(`Key "${key}" must be a single-line YAML string.`);
  }
  const refusal = textRefusal(value, key);
  if (refusal !== null) return fail(refusal);
  if (value.includes("\n") || value.includes("\r")) {
    return fail(`Key "${key}" must be a single-line YAML string.`);
  }
  return ok(value);
}

function checkFieldName(value: unknown, prefix: string): Check<string> {
  if (typeof value === "string") {
    const refusal = textRefusal(value, `${prefix}.name`);
    if (refusal !== null) return fail(refusal);
  }
  if (typeof value !== "string" || !familyFieldNamePattern.test(value)) {
    return fail(
      `Key "${prefix}.name" (${String(value)}) must match ^[a-z][a-z0-9_]*$.`,
    );
  }
  if (reservedFieldNames.has(value)) {
    return fail(
      `Key "${prefix}.name" cannot be "${value}", which is a reserved base or contact base field.`,
    );
  }
  return ok(value);
}

type FieldConstraints = Pick<
  FamilyField,
  "values" | "pattern" | "maxLength" | "leadingDate" | "writer"
>;

function checkConstraintApplicability(
  prefix: string,
  valueType: FamilyFieldValueType | undefined,
  constraints: {
    readonly values: readonly string[] | undefined;
    readonly pattern: string | undefined;
    readonly maxLength: number | undefined;
    readonly leadingDate: boolean | undefined;
  },
): string | null {
  const allowsTextOrList = valueType === "text" || valueType === "list";
  if (constraints.values !== undefined && !allowsTextOrList) {
    return `Key "${prefix}.values" is only allowed when valueType is "text" or "list".`;
  }
  if (constraints.pattern !== undefined && !allowsTextOrList) {
    return `Key "${prefix}.pattern" is only allowed when valueType is "text" or "list".`;
  }
  if (constraints.maxLength !== undefined && !allowsTextOrList) {
    return `Key "${prefix}.maxLength" is only allowed when valueType is "text" or "list".`;
  }
  if (constraints.leadingDate !== undefined && valueType !== "text") {
    return `Key "${prefix}.leadingDate" is only allowed when valueType is "text".`;
  }
  return null;
}

function checkFieldConstraints(
  record: Record<string, unknown>,
  prefix: string,
  valueType: FamilyFieldValueType | undefined,
): Check<FieldConstraints> {
  const values = checkOptionalValues(record["values"], `${prefix}.values`);
  if (!values.ok) return values;
  const pattern = checkOptionalPattern(record["pattern"], `${prefix}.pattern`);
  if (!pattern.ok) return pattern;
  const maxLength = checkOptionalMaxLength(
    record["maxLength"],
    `${prefix}.maxLength`,
  );
  if (!maxLength.ok) return maxLength;
  const leadingDate = checkOptionalBoolean(
    record["leadingDate"],
    `${prefix}.leadingDate`,
  );
  if (!leadingDate.ok) return leadingDate;
  const applicabilityError = checkConstraintApplicability(prefix, valueType, {
    values: values.value,
    pattern: pattern.value,
    maxLength: maxLength.value,
    leadingDate: leadingDate.value,
  });
  if (applicabilityError !== null) return fail(applicabilityError);
  const writer = checkOptionalWriter(record["writer"], `${prefix}.writer`);
  if (!writer.ok) return writer;
  return ok({
    ...(values.value === undefined ? {} : { values: values.value }),
    ...(pattern.value === undefined ? {} : { pattern: pattern.value }),
    ...(maxLength.value === undefined ? {} : { maxLength: maxLength.value }),
    ...(leadingDate.value === undefined
      ? {}
      : { leadingDate: leadingDate.value }),
    ...(writer.value === undefined ? {} : { writer: writer.value }),
  });
}

function checkFamilyField(value: unknown, prefix: string): Check<FamilyField> {
  const record = toRecord(value);
  if (record === null) return fail(`Key "${prefix}" must be an object.`);
  for (const key of Object.keys(record)) {
    if (!familyFieldKeys.has(key)) {
      const refusal = textRefusal(key, prefix);
      if (refusal !== null) return fail(refusal);
      return fail(`Unknown key "${prefix}.${key}".`);
    }
  }
  const name = checkFieldName(record["name"], prefix);
  if (!name.ok) return name;
  const valueType = checkValueType(record["valueType"], `${prefix}.valueType`);
  if (!valueType.ok) return valueType;
  const required = checkOptionalBoolean(
    record["required"],
    `${prefix}.required`,
  );
  if (!required.ok) return required;
  const constraints = checkFieldConstraints(record, prefix, valueType.value);
  if (!constraints.ok) return constraints;
  const fieldValue = checkFieldValue(
    record["value"],
    `${prefix}.value`,
    required.value,
  );
  if (!fieldValue.ok) return fieldValue;
  return ok({
    name: name.value,
    ...(fieldValue.value === undefined ? {} : { value: fieldValue.value }),
    ...(valueType.value === undefined ? {} : { valueType: valueType.value }),
    ...(required.value === undefined ? {} : { required: required.value }),
    ...constraints.value,
  });
}

function checkExtraFieldDescriptor(
  value: unknown,
  prefix: string,
): Check<FamilyField> {
  const record = toRecord(value);
  if (record === null) return fail(`Key "${prefix}" must be an object.`);
  const cleaned = Object.fromEntries(
    Object.entries(record).filter(([key]) => key !== "means"),
  );
  return checkFamilyField(cleaned, prefix);
}

function checkFieldList(
  value: unknown,
  prefix: string,
  checkOne: (item: unknown, itemPrefix: string) => Check<FamilyField>,
): Check<readonly FamilyField[]> {
  if (!Array.isArray(value)) return fail(`Key "${prefix}" must be an array.`);
  const items: FamilyField[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const itemPrefix = `${prefix}[${String(index)}]`;
    const item = checkOne(value[index], itemPrefix);
    if (!item.ok) return item;
    if (seen.has(item.value.name)) {
      return fail(
        `Key "${itemPrefix}.name" duplicates field "${item.value.name}".`,
      );
    }
    seen.add(item.value.name);
    items.push(item.value);
  }
  return ok(items);
}

export function checkExtraFieldDescriptors(
  value: unknown,
  prefix: string,
): Check<readonly FamilyField[]> {
  return checkFieldList(value, prefix, checkExtraFieldDescriptor);
}

export function checkFamilyFields(
  value: unknown,
  prefix: string,
): Check<readonly FamilyField[]> {
  if (value === undefined) return ok([]);
  return checkFieldList(value, prefix, checkFamilyField);
}
