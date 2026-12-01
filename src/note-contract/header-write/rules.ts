import type { FamilyFieldValueType } from "../../family-table/fields/rules.ts";
import { placementOf } from "../../family-table/rules.ts";
import type {
  Family,
  FamilyField,
  FamilyTable,
} from "../../family-table/rules.ts";
import type { HeaderFieldWrite } from "../../note-surface/rules.ts";
import { baseFields } from "../../shared/rules.ts";
import { declaredExtrasFor } from "../archetypes/rules.ts";
import type { ArchetypeExtrasTable } from "../archetypes/rules.ts";
import {
  applyOrderedHeaderWrites,
  cloneHeaderFields,
  headerEntryValuesEqual,
  isHoldableHeaderValue,
} from "../header-values/rules.ts";
import {
  checkDescriptorValue,
  checkPersonSummaryFirstWord,
  descriptorMapFor,
  headerKeyOrderFor,
  singleLineText,
  uniqueStringList,
} from "../header/rules.ts";

export type HeaderFieldWriteRefusal = {
  readonly key: string;
  readonly rule: string;
  readonly repair: string;
};

export type HeaderFieldWritePlan =
  | {
      readonly ok: true;
      readonly headerFields: Record<string, unknown>;
    }
  | {
      readonly ok: false;
      readonly refusal: HeaderFieldWriteRefusal;
    };

export type HeaderFieldWriteInput = {
  readonly notePath: string;
  readonly recordId?: string;
  readonly familyName?: string;
  readonly baseHeaderFields: Readonly<Record<string, unknown>>;
  readonly writes: readonly HeaderFieldWrite[];
  readonly commandIdentity: string;
  readonly table: FamilyTable | null;
  readonly archetypeExtras: ArchetypeExtrasTable | null;
  readonly unsupportedKeys?: ReadonlySet<string>;
};

function refusalFor(
  key: string,
  rule: string,
  reason: string,
): HeaderFieldWritePlan {
  return {
    ok: false,
    refusal: {
      key,
      rule,
      repair: `Header field "${key}" breaks rule ${rule}: ${reason}`,
    },
  };
}

function explicitFamilyNameFor(input: HeaderFieldWriteInput): string | null {
  const explicitName = input.familyName;
  if (explicitName !== undefined && explicitName !== "") return explicitName;
  const fromHeader = input.baseHeaderFields["family"];
  return typeof fromHeader === "string" && fromHeader !== ""
    ? fromHeader
    : null;
}

function baseValueTypeFor(
  kind: (typeof baseFields)[keyof typeof baseFields],
): FamilyFieldValueType {
  if (kind === "list") return "list";
  if (kind === "date") return "date";
  return "text";
}

function baseFieldRequired(
  name: string,
  table: FamilyTable,
  family: Family | null,
  inFamilyFolder: boolean,
): boolean {
  if (name === "family") {
    return inFamilyFolder && table.familyHeader !== "from-folder";
  }
  if (name === "summary") return table.summaryRequired;
  if (name === "created") return table.createdRequired;
  if (name === "tags") return table.baseTag !== null;
  if (name === "record_id") return family?.recordIdRequired === true;
  if (name === "variant") return family?.variants !== undefined;
  return false;
}

function fullDescriptorMapFor(
  table: FamilyTable,
  family: Family | null,
  inFamilyFolder: boolean,
  fixedIndex: ReadonlyMap<string, number>,
  declaredExtras: ReadonlyMap<string, FamilyField>,
): Map<string, FamilyField> {
  const descriptors = new Map<string, FamilyField>();
  for (const [name, kind] of Object.entries(baseFields)) {
    if (!fixedIndex.has(name)) continue;
    const required = baseFieldRequired(name, table, family, inFamilyFolder);
    descriptors.set(name, {
      name,
      valueType: baseValueTypeFor(kind),
      ...(required ? { required: true } : {}),
      ...(name === "summary" && table.summaryMaxLength !== null
        ? { maxLength: table.summaryMaxLength }
        : {}),
      ...(name === "variant" && family?.variants !== undefined
        ? { values: family.variants.map((variant) => variant.name) }
        : {}),
    });
  }
  if (family !== null) {
    for (const [name, descriptor] of descriptorMapFor(family, declaredExtras)) {
      descriptors.set(name, descriptor);
    }
  }
  return descriptors;
}

function checkFamilyWrite(
  value: unknown,
  table: FamilyTable,
  expectedFamily: string | null,
): HeaderFieldWritePlan | null {
  if (expectedFamily !== null) {
    if (value !== expectedFamily) {
      return refusalFor(
        "family",
        "family",
        `expected family "${expectedFamily}".`,
      );
    }
    return null;
  }
  const declaredFamilies = table.families.map((entry) => entry.family);
  if (typeof value === "string" && declaredFamilies.includes(value)) {
    return null;
  }
  const reason =
    declaredFamilies.length > 0
      ? `expected one of ${declaredFamilies.join(", ")}.`
      : "no families are declared in family-table.json.";
  return refusalFor("family", "family", reason);
}

function checkBaseSpecificWrite(
  write: HeaderFieldWrite,
  table: FamilyTable,
  expectedFamily: string | null,
): HeaderFieldWritePlan | null {
  if (write.name === "family") {
    return checkFamilyWrite(write.value, table, expectedFamily);
  }
  if (write.name !== "tags") return null;
  const items = uniqueStringList(write.value);
  if (items === null) return null;
  if (table.baseTag !== null && !items.includes(table.baseTag)) {
    return refusalFor(
      write.name,
      "baseTag",
      `must include base tag "${table.baseTag}".`,
    );
  }
  if (table.discoveryTags !== null) {
    const approved = new Set(table.discoveryTags);
    const badTag = items.find(
      (tag) => tag !== table.baseTag && !approved.has(tag),
    );
    if (badTag !== undefined) {
      return refusalFor(
        write.name,
        "discoveryTags",
        `tag "${badTag}" is not in discoveryTags.`,
      );
    }
  }
  if (table.tagLimit !== null && items.length > table.tagLimit) {
    return refusalFor(
      write.name,
      "tagLimit",
      `cannot exceed ${String(table.tagLimit)} tags.`,
    );
  }
  return null;
}

function extractRuleFromDetail(detail: string): string {
  const matched = /breaks rule ([a-zA-Z0-9_-]+):/.exec(detail);
  return matched?.[1] ?? "valueType";
}

function validateSingleContractWrite(
  write: HeaderFieldWrite,
  context: {
    readonly notePath: string;
    readonly familyName: string;
    readonly expectedFamily: string | null;
    readonly commandIdentity: string;
    readonly table: FamilyTable;
    readonly fixedIndex: ReadonlyMap<string, number>;
    readonly declaredExtras: ReadonlyMap<string, FamilyField>;
    readonly descriptors: ReadonlyMap<string, FamilyField>;
    readonly unsupportedKeys: ReadonlySet<string> | undefined;
  },
): HeaderFieldWritePlan | null {
  if (context.unsupportedKeys?.has(write.name) === true) {
    return refusalFor(
      write.name,
      "unsupported",
      "this surface cannot hold this header field.",
    );
  }
  if (
    !context.fixedIndex.has(write.name) &&
    !context.declaredExtras.has(write.name)
  ) {
    return refusalFor(
      write.name,
      "undeclared",
      context.familyName === ""
        ? "key is not a declared base field."
        : `key is not declared for family "${context.familyName}".`,
    );
  }
  const descriptor = context.descriptors.get(write.name);
  if (
    descriptor?.writer !== undefined &&
    descriptor.writer !== context.commandIdentity
  ) {
    return refusalFor(
      write.name,
      "writer",
      `only "${descriptor.writer}" may write it (caller is "${context.commandIdentity}").`,
    );
  }
  if (write.value === null) {
    if (descriptor?.required === true) {
      return refusalFor(
        write.name,
        "required",
        "cannot remove a required key with null.",
      );
    }
    return null;
  }
  if (descriptor !== undefined && descriptor.valueType !== undefined) {
    const findings = checkDescriptorValue(
      context.notePath,
      descriptor,
      write.value,
    );
    const first = findings[0];
    if (first !== undefined) {
      return {
        ok: false,
        refusal: {
          key: write.name,
          rule: extractRuleFromDetail(first.detail),
          repair: first.detail,
        },
      };
    }
    return checkBaseSpecificWrite(write, context.table, context.expectedFamily);
  }
  if (!isHoldableHeaderValue(write.value)) {
    return refusalFor(
      write.name,
      "valueType",
      "value must be single-line text, a list of single-line strings, or null.",
    );
  }
  return null;
}

function hasPresentRequiredValue(
  headerFields: Readonly<Record<string, unknown>>,
  descriptor: FamilyField,
): boolean {
  if (!Object.hasOwn(headerFields, descriptor.name)) return false;
  const raw = headerFields[descriptor.name];
  if (raw === null || raw === undefined) return false;
  if (descriptor.valueType === "list") return uniqueStringList(raw) !== null;
  if (descriptor.valueType === "text") return singleLineText(raw) !== null;
  return true;
}

function checkPostWriteInvariants(
  notePath: string,
  headerFields: Readonly<Record<string, unknown>>,
  family: Family | null,
  descriptors: ReadonlyMap<string, FamilyField>,
): HeaderFieldWritePlan | null {
  if (family !== null) {
    const summaryFindings = checkPersonSummaryFirstWord(
      { path: notePath, headerFields },
      family,
    );
    const first = summaryFindings[0];
    if (first !== undefined) {
      return {
        ok: false,
        refusal: {
          key: "summary",
          rule: "summary-first-word",
          repair: first.detail,
        },
      };
    }
  }
  for (const descriptor of descriptors.values()) {
    if (descriptor.required !== true) continue;
    if (!hasPresentRequiredValue(headerFields, descriptor)) {
      return refusalFor(
        descriptor.name,
        "required",
        `resulting header is missing required key "${descriptor.name}".`,
      );
    }
  }
  return null;
}

function planUncontractedWrites(
  input: HeaderFieldWriteInput,
): HeaderFieldWritePlan {
  for (const write of input.writes) {
    if (input.unsupportedKeys?.has(write.name) === true) {
      return refusalFor(
        write.name,
        "unsupported",
        "this surface cannot hold this header field.",
      );
    }
    if (!isHoldableHeaderValue(write.value)) {
      return refusalFor(
        write.name,
        "valueType",
        "value must be single-line text, a list of single-line strings, or null.",
      );
    }
  }
  return {
    ok: true,
    headerFields: applyOrderedHeaderWrites(
      input.baseHeaderFields,
      input.writes,
      null,
    ),
  };
}

function checkRecordIdWrites(
  baseHeaderFields: Readonly<Record<string, unknown>>,
  recordId: string | undefined,
  writes: readonly HeaderFieldWrite[],
): HeaderFieldWritePlan | null {
  const currentRecordId = Object.hasOwn(baseHeaderFields, "record_id")
    ? baseHeaderFields["record_id"]
    : recordId;
  for (const write of writes) {
    if (write.name !== "record_id") continue;
    const unchanged =
      currentRecordId !== undefined &&
      write.value !== null &&
      headerEntryValuesEqual(currentRecordId, write.value);
    if (!unchanged) {
      return refusalFor(
        "record_id",
        "record_id",
        "record_id is stable and cannot be written or removed.",
      );
    }
  }
  return null;
}

export function planHeaderFieldWrites(
  input: HeaderFieldWriteInput,
): HeaderFieldWritePlan {
  if (input.writes.length === 0) {
    return {
      ok: true,
      headerFields: cloneHeaderFields(input.baseHeaderFields),
    };
  }
  const recordIdRefusal = checkRecordIdWrites(
    input.baseHeaderFields,
    input.recordId,
    input.writes,
  );
  if (recordIdRefusal !== null) return recordIdRefusal;
  if (input.table === null) {
    return planUncontractedWrites(input);
  }
  const explicitFamilyName = explicitFamilyNameFor(input);
  const placement = placementOf(
    { path: input.notePath, family: explicitFamilyName },
    input.table,
  );
  const family = placement.effectiveFamily;
  const familyName =
    explicitFamilyName ?? placement.expectedFamily ?? family?.family ?? "";
  const inFamilyFolder = placement.kind === "family-folder";
  const fixedKeys = headerKeyOrderFor(family);
  const fixedIndex = new Map<string, number>(
    fixedKeys.map((key, index) => [key, index]),
  );
  const preview = applyOrderedHeaderWrites(
    input.baseHeaderFields,
    input.writes,
    null,
  );
  const declaredExtras =
    input.archetypeExtras === null
      ? new Map<string, FamilyField>()
      : declaredExtrasFor(preview, input.archetypeExtras);
  const descriptors = fullDescriptorMapFor(
    input.table,
    family,
    inFamilyFolder,
    fixedIndex,
    declaredExtras,
  );
  for (const write of input.writes) {
    const refusal = validateSingleContractWrite(write, {
      notePath: input.notePath,
      familyName,
      expectedFamily: placement.expectedFamily,
      commandIdentity: input.commandIdentity,
      table: input.table,
      fixedIndex,
      declaredExtras,
      descriptors,
      unsupportedKeys: input.unsupportedKeys,
    });
    if (refusal !== null) return refusal;
  }
  const ordered = applyOrderedHeaderWrites(
    input.baseHeaderFields,
    input.writes,
    fixedIndex,
  );
  const postFamily =
    !inFamilyFolder && !Object.hasOwn(ordered, "family") ? null : family;
  const postDescriptors =
    postFamily === family
      ? descriptors
      : fullDescriptorMapFor(
          input.table,
          null,
          inFamilyFolder,
          new Map(headerKeyOrderFor(null).map((key, index) => [key, index])),
          new Map(),
        );
  const postFailure = checkPostWriteInvariants(
    input.notePath,
    ordered,
    postFamily,
    postDescriptors,
  );
  if (postFailure !== null) return postFailure;
  return { ok: true, headerFields: ordered };
}
