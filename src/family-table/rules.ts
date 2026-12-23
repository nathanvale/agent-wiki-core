import { textRefusal } from "../shared/text/rules.ts";
import { checkFamilyExample } from "./example/rules.ts";
import type { FamilyExample } from "./example/rules.ts";
import {
  alwaysRenderedFields,
  checkFamilyFields,
  checkOptionalBoolean,
  fail,
  nonBlankString,
  ok,
  toRecord,
} from "./fields/rules.ts";
import type { FamilyField } from "./fields/rules.ts";
import {
  checkHeadingOptions,
  checkUniqueHeadingOptions,
  headingOptionKeys,
} from "./headings/rules.ts";
import type { HeadingOptions } from "./headings/rules.ts";
import {
  checkNoteNames,
  checkTableSettings,
  tableSettingKeys,
} from "./settings/rules.ts";
import type {
  Check,
  NoteNamesSetting,
  TableSettings,
} from "./settings/rules.ts";
import {
  checkAfterVariants,
  checkFamilyVariantRules,
  checkVariants,
} from "./variants/rules.ts";
import type { Variant, VariantHeading } from "./variants/rules.ts";

export { alwaysRenderedFields };
export { familyFolderFor, placementOf } from "./placement/rules.ts";
export type { FamilyExample, FamilyField, Variant, VariantHeading };

export type Heading = HeadingOptions & {
  readonly name: string;
  readonly hint?: string;
  readonly optional: boolean;
  readonly afterVariants?: boolean;
};

export type Rename = {
  readonly kind: "family" | "folder" | "heading";
  readonly from: string;
  readonly to: string;
};

export type Family = {
  readonly family: string;
  readonly folder: string;
  readonly recordIdRequired?: boolean;
  readonly contactBase?: boolean;
  readonly familyFields: readonly FamilyField[];
  readonly headings: readonly Heading[];
  readonly variants?: readonly Variant[];
  readonly noteNames?: NoteNamesSetting;
  readonly example?: FamilyExample;
};

export type FamilyTable = TableSettings & {
  readonly baseTag: string | null;
  readonly discoveryTags: readonly string[] | null;
  readonly tagLimit: number | null;
  readonly summaryMaxLength: number | null;
  readonly unfiledFolder: string | null;
  readonly familyFreeFolders: readonly string[];
  readonly reservedFamilies: Readonly<Record<string, string>>;
  readonly renames: readonly Rename[];
  readonly families: readonly Family[];
};

const tableKeys = new Set([
  ...tableSettingKeys,
  "baseTag",
  "discoveryTags",
  "tagLimit",
  "summaryMaxLength",
  "unfiledFolder",
  "familyFreeFolders",
  "reservedFamilies",
  "renames",
  "families",
]);

const familyKeys = new Set([
  "family",
  "folder",
  "recordIdRequired",
  "contactBase",
  "familyFields",
  "headings",
  "variants",
  "noteNames",
  "example",
]);
const headingKeys = new Set([
  "name",
  "hint",
  "optional",
  "afterVariants",
  ...headingOptionKeys,
]);
const renameKeys = new Set(["kind", "from", "to"]);

const defaultTagLimit = 2;
const defaultSummaryMaxLength = 200;
const defaultUnfiledFolder = "wiki/inbox/";

function checkAllowedKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  prefix: string,
): string | null {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      const refusal = textRefusal(key, prefix === "" ? "family-table" : prefix);
      if (refusal !== null) return refusal;
      const qualified = prefix === "" ? key : `${prefix}.${key}`;
      return `Unknown key "${qualified}".`;
    }
  }
  return null;
}

function nullableString(
  value: unknown,
  key: string,
  fallback: string | null,
): Check<string | null> {
  if (value === undefined) return ok(fallback);
  if (value === null) return ok(null);
  return nonBlankString(value, key);
}

function nullableInteger(
  value: unknown,
  key: string,
  minimum: number,
  fallback: number,
): Check<number | null> {
  if (value === undefined) return ok(fallback);
  if (value === null) return ok(null);
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < minimum
  ) {
    return fail(
      `Key "${key}" must be an integer >= ${String(minimum)} or null.`,
    );
  }
  return ok(value);
}

function checkList<T>(
  value: unknown,
  key: string,
  checkItem: (item: unknown, itemKey: string) => Check<T>,
  notArrayDetail = `Key "${key}" must be an array.`,
): Check<readonly T[]> {
  if (!Array.isArray(value)) return fail(notArrayDetail);
  const items: T[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const item = checkItem(value[index], `${key}[${String(index)}]`);
    if (!item.ok) return item;
    items.push(item.value);
  }
  return ok(items);
}

function stringList(value: unknown, key: string): Check<readonly string[]> {
  return checkList(
    value,
    key,
    nonBlankString,
    `Key "${key}" must be an array of strings.`,
  );
}

function nullableStringList(
  value: unknown,
  key: string,
): Check<readonly string[] | null> {
  if (value === undefined || value === null) return ok(null);
  return stringList(value, key);
}

function checkReservedFamilies(
  value: unknown,
): Check<Readonly<Record<string, string>>> {
  if (value === undefined) return ok({});
  const record = toRecord(value);
  if (record === null) {
    return fail('Key "reservedFamilies" must be an object.');
  }
  const result: Record<string, string> = {};
  for (const [folder, familyName] of Object.entries(record)) {
    const folderRefusal = textRefusal(folder, "reservedFamilies");
    if (folderRefusal !== null) return fail(folderRefusal);
    if (folder.trim() === "") {
      return fail('Key "reservedFamilies" cannot contain an empty folder key.');
    }
    const checked = nonBlankString(familyName, `reservedFamilies.${folder}`);
    if (!checked.ok) return checked;
    result[folder] = checked.value;
  }
  return ok(result);
}

function checkRenameKind(
  value: unknown,
  key: string,
): Check<"family" | "folder" | "heading"> {
  if (value === "family" || value === "folder" || value === "heading") {
    return ok(value);
  }
  if (typeof value === "string") {
    const refusal = textRefusal(value, key);
    if (refusal !== null) return fail(refusal);
  }
  return fail(`Key "${key}" must be "family", "folder", or "heading".`);
}

function checkRename(value: unknown, prefix: string): Check<Rename> {
  const record = toRecord(value);
  if (record === null) return fail(`Key "${prefix}" must be an object.`);
  const unknown = checkAllowedKeys(record, renameKeys, prefix);
  if (unknown !== null) return fail(unknown);
  const kind = checkRenameKind(record["kind"], `${prefix}.kind`);
  if (!kind.ok) return kind;
  const from = nonBlankString(record["from"], `${prefix}.from`);
  if (!from.ok) return from;
  const to = nonBlankString(record["to"], `${prefix}.to`);
  if (!to.ok) return to;
  return ok({ kind: kind.value, from: from.value, to: to.value });
}

function checkRenames(value: unknown): Check<readonly Rename[]> {
  if (value === undefined) return ok([]);
  return checkList(value, "renames", checkRename);
}

function checkHeading(value: unknown, prefix: string): Check<Heading> {
  const record = toRecord(value);
  if (record === null) return fail(`Key "${prefix}" must be an object.`);
  const unknown = checkAllowedKeys(record, headingKeys, prefix);
  if (unknown !== null) return fail(unknown);
  const name = nonBlankString(record["name"], `${prefix}.name`);
  if (!name.ok) return name;
  const optional = record["optional"];
  if (typeof optional !== "boolean") {
    return fail(`Key "${prefix}.optional" must be a boolean.`);
  }
  const hint = record["hint"];
  if (hint !== undefined) {
    if (typeof hint !== "string") {
      return fail(`Key "${prefix}.hint" must be a string when present.`);
    }
    const hintRefusal = textRefusal(hint, `${prefix}.hint`);
    if (hintRefusal !== null) return fail(hintRefusal);
  }
  const afterVariants = checkAfterVariants(record["afterVariants"], prefix);
  if (!afterVariants.ok) return afterVariants;
  const headingOptions = checkHeadingOptions(record, prefix);
  if (!headingOptions.ok) return headingOptions;
  return ok({
    name: name.value,
    ...(hint === undefined ? {} : { hint }),
    optional,
    ...(afterVariants.value === undefined
      ? {}
      : { afterVariants: afterVariants.value }),
    ...headingOptions.value,
  });
}

function checkHeadings(
  value: unknown,
  prefix: string,
): Check<readonly Heading[]> {
  const checked = checkList(value, prefix, checkHeading);
  if (!checked.ok) return checked;
  const headingOptionFailure = checkUniqueHeadingOptions(checked.value, prefix);
  return headingOptionFailure === null ? checked : fail(headingOptionFailure);
}

const variantHelpers = {
  toRecord,
  checkAllowedKeys,
  nonBlankString,
  checkList,
};

function checkFamilyFlags(
  record: Record<string, unknown>,
  prefix: string,
): Check<Pick<Family, "recordIdRequired" | "contactBase">> {
  const recordIdRequired = checkOptionalBoolean(
    record["recordIdRequired"],
    `${prefix}.recordIdRequired`,
  );
  if (!recordIdRequired.ok) return recordIdRequired;
  const contactBase = checkOptionalBoolean(
    record["contactBase"],
    `${prefix}.contactBase`,
  );
  if (!contactBase.ok) return contactBase;
  return ok({
    ...(recordIdRequired.value === undefined
      ? {}
      : { recordIdRequired: recordIdRequired.value }),
    ...(contactBase.value === undefined
      ? {}
      : { contactBase: contactBase.value }),
  });
}

function checkFamily(value: unknown, prefix: string): Check<Family> {
  const record = toRecord(value);
  if (record === null) return fail(`Key "${prefix}" must be an object.`);
  const unknown = checkAllowedKeys(record, familyKeys, prefix);
  if (unknown !== null) return fail(unknown);
  const family = nonBlankString(record["family"], `${prefix}.family`);
  if (!family.ok) return family;
  const folder = nonBlankString(record["folder"], `${prefix}.folder`);
  if (!folder.ok) return folder;
  const flags = checkFamilyFlags(record, prefix);
  if (!flags.ok) return flags;
  const familyFields = checkFamilyFields(
    record["familyFields"],
    `${prefix}.familyFields`,
  );
  if (!familyFields.ok) return familyFields;
  const headings = checkHeadings(record["headings"], `${prefix}.headings`);
  if (!headings.ok) return headings;
  const variants = checkVariants(
    record["variants"],
    `${prefix}.variants`,
    variantHelpers,
  );
  if (!variants.ok) return variants;
  const variantRuleFailure = checkFamilyVariantRules(
    prefix,
    familyFields.value,
    headings.value,
    variants.value,
  );
  if (variantRuleFailure !== null) return fail(variantRuleFailure);
  const example = checkFamilyExample(
    record["example"],
    `${prefix}.example`,
    variantHelpers,
  );
  if (!example.ok) return example;
  const rawNoteNames = record["noteNames"];
  const base: Family = {
    family: family.value,
    folder: folder.value,
    ...flags.value,
    familyFields: familyFields.value,
    headings: headings.value,
    ...(variants.value === undefined ? {} : { variants: variants.value }),
    ...(example.value === undefined ? {} : { example: example.value }),
  };
  if (rawNoteNames === undefined) return ok(base);
  const noteNames = checkNoteNames(rawNoteNames, `${prefix}.noteNames`);
  if (!noteNames.ok) return noteNames;
  return ok({ ...base, noteNames: noteNames.value });
}

function checkFamilies(value: unknown): Check<readonly Family[]> {
  return checkList(
    value,
    "families",
    checkFamily,
    'Key "families" is required and must be an array.',
  );
}

export function familyFieldNamesOf(table: FamilyTable): ReadonlySet<string> {
  const names = new Set<string>();
  for (const family of table.families) {
    for (const field of family.familyFields) {
      names.add(field.name);
    }
  }
  return names;
}

export function familyTableFrom(
  value: unknown,
):
  | { readonly ok: true; readonly table: FamilyTable }
  | { readonly ok: false; readonly detail: string } {
  const record = toRecord(value);
  if (record === null) {
    return { ok: false, detail: "Family table must be a JSON object." };
  }
  const unknown = checkAllowedKeys(record, tableKeys, "");
  if (unknown !== null) return { ok: false, detail: unknown };

  const settings = checkTableSettings(record);
  if (!settings.ok) return settings;
  const baseTag = nullableString(record["baseTag"], "baseTag", null);
  if (!baseTag.ok) return baseTag;
  const discoveryTags = nullableStringList(
    record["discoveryTags"],
    "discoveryTags",
  );
  if (!discoveryTags.ok) return discoveryTags;
  const tagLimit = nullableInteger(
    record["tagLimit"],
    "tagLimit",
    0,
    defaultTagLimit,
  );
  if (!tagLimit.ok) return tagLimit;
  const summaryMaxLength = nullableInteger(
    record["summaryMaxLength"],
    "summaryMaxLength",
    1,
    defaultSummaryMaxLength,
  );
  if (!summaryMaxLength.ok) return summaryMaxLength;
  const unfiledFolder = nullableString(
    record["unfiledFolder"],
    "unfiledFolder",
    defaultUnfiledFolder,
  );
  if (!unfiledFolder.ok) return unfiledFolder;
  const familyFreeFolders =
    record["familyFreeFolders"] === undefined
      ? ok<readonly string[]>([])
      : stringList(record["familyFreeFolders"], "familyFreeFolders");
  if (!familyFreeFolders.ok) return familyFreeFolders;
  const reservedFamilies = checkReservedFamilies(record["reservedFamilies"]);
  if (!reservedFamilies.ok) return reservedFamilies;
  const renames = checkRenames(record["renames"]);
  if (!renames.ok) return renames;
  const families = checkFamilies(record["families"]);
  if (!families.ok) return families;

  return {
    ok: true,
    table: {
      ...settings.value,
      baseTag: baseTag.value,
      discoveryTags: discoveryTags.value,
      tagLimit: tagLimit.value,
      summaryMaxLength: summaryMaxLength.value,
      unfiledFolder: unfiledFolder.value,
      familyFreeFolders: familyFreeFolders.value,
      reservedFamilies: reservedFamilies.value,
      renames: renames.value,
      families: families.value,
    },
  };
}
