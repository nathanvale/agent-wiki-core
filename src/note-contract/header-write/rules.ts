import type { FamilyFieldValueType } from "../../family-table/fields/rules.ts";
import type {
  Family,
  FamilyField,
  FamilyTable,
} from "../../family-table/rules.ts";
import type { HeaderFieldWrite } from "../../note-surface/rules.ts";
import { baseFields, folderOf } from "../../shared/rules.ts";
import { declaredExtrasFor } from "../archetypes/rules.ts";
import type { ArchetypeExtrasTable } from "../archetypes/rules.ts";
import {
  applyOrderedHeaderWrites,
  cloneHeaderFields,
  cloneHeaderValue,
  isHoldableHeaderValue,
} from "../header-values/rules.ts";
export {
  cloneHeaderFields,
  headerFieldsEqual,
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

function resolveFamily(
  input: HeaderFieldWriteInput,
  table: FamilyTable,
): { readonly familyName: string; readonly family: Family | null } {
  const explicitName = input.familyName;
  if (explicitName !== undefined && explicitName !== "") {
    return {
      familyName: explicitName,
      family:
        table.families.find((entry) => entry.family === explicitName) ?? null,
    };
  }
  const fromHeader = input.baseHeaderFields["family"];
  if (typeof fromHeader === "string" && fromHeader !== "") {
    return {
      familyName: fromHeader,
      family:
        table.families.find((entry) => entry.family === fromHeader) ?? null,
    };
  }
  const folder = folderOf(input.notePath);
  const byFolder =
    folder === null
      ? null
      : (table.families.find((entry) => entry.folder === folder) ?? null);
  return {
    familyName: byFolder?.family ?? "",
    family: byFolder,
  };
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
): boolean {
  if (name === "family") return table.familyHeader !== "from-folder";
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
  fixedIndex: ReadonlyMap<string, number>,
  declaredExtras: ReadonlyMap<string, FamilyField>,
): Map<string, FamilyField> {
  const descriptors = new Map<string, FamilyField>();
  for (const [name, kind] of Object.entries(baseFields)) {
    if (!fixedIndex.has(name)) continue;
    const required = baseFieldRequired(name, table, family);
    descriptors.set(name, {
      name,
      valueType: baseValueTypeFor(kind),
      ...(required ? { required: true } : {}),
      ...(name === "summary" && table.summaryMaxLength !== null
        ? { maxLength: table.summaryMaxLength }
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

function previewHeaderFields(
  baseHeaderFields: Readonly<Record<string, unknown>>,
  writes: readonly HeaderFieldWrite[],
): Record<string, unknown> {
  const preview = cloneHeaderFields(baseHeaderFields);
  for (const write of writes) {
    if (write.value === null) {
      delete preview[write.name];
    } else {
      Object.defineProperty(preview, write.name, {
        value: cloneHeaderValue(write.value),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return preview;
}

function checkBaseSpecificWrite(
  write: HeaderFieldWrite,
  table: FamilyTable,
  familyName: string,
): HeaderFieldWritePlan | null {
  if (write.name === "family" && write.value !== familyName) {
    return refusalFor(write.name, "family", `expected family "${familyName}".`);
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
      `key is not declared for family "${context.familyName}".`,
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
    return checkBaseSpecificWrite(write, context.table, context.familyName);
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

export function planHeaderFieldWrites(
  input: HeaderFieldWriteInput,
): HeaderFieldWritePlan {
  if (input.writes.length === 0) {
    return {
      ok: true,
      headerFields: cloneHeaderFields(input.baseHeaderFields),
    };
  }
  if (input.table === null) {
    return planUncontractedWrites(input);
  }
  const { familyName, family } = resolveFamily(input, input.table);
  const fixedKeys =
    family !== null ? headerKeyOrderFor(family) : Object.keys(baseFields);
  const fixedIndex = new Map<string, number>(
    fixedKeys.map((key, index) => [key, index]),
  );
  const preview = previewHeaderFields(input.baseHeaderFields, input.writes);
  const declaredExtras =
    input.archetypeExtras === null
      ? new Map<string, FamilyField>()
      : declaredExtrasFor(preview, input.archetypeExtras);
  const descriptors = fullDescriptorMapFor(
    input.table,
    family,
    fixedIndex,
    declaredExtras,
  );
  for (const write of input.writes) {
    const refusal = validateSingleContractWrite(write, {
      notePath: input.notePath,
      familyName,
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
  const postFailure = checkPostWriteInvariants(
    input.notePath,
    ordered,
    family,
    descriptors,
  );
  if (postFailure !== null) return postFailure;
  return { ok: true, headerFields: ordered };
}
