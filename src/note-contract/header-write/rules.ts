import type { FamilyFieldValueType } from "../../family-table/fields/rules.ts";
import { placementOf } from "../../family-table/rules.ts";
import type {
  Family,
  FamilyField,
  FamilyTable,
} from "../../family-table/rules.ts";
import type { HeaderFieldWrite } from "../../note-surface/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";
import { baseFields } from "../../shared/rules.ts";
import { composedArchetypeFor } from "../../relationship/archetypes/composed/rules.ts";
import { selectRecordArchetypes } from "../../relationship/archetypes/selection/rules.ts";
import {
  type ArchetypeTable,
  archetypeFieldToFamilyField,
} from "../../relationship/archetypes/table/rules.ts";
import {
  applyOrderedHeaderWrites,
  cloneHeaderFields,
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

import { type HeaderFieldWriter, writerRefusalReason } from "./writer/rules.ts";

type HeaderFieldWriteRefusal = {
  readonly key: string;
  readonly rule: string;
  readonly repair: string;
};

type HeaderFieldWritePlan =
  | {
      readonly ok: true;
      readonly headerFields: Record<string, unknown>;
    }
  | {
      readonly ok: false;
      readonly refusal: HeaderFieldWriteRefusal;
    };

type HeaderFieldWriteInput = {
  readonly notePath: string;
  readonly familyName?: string;
  readonly baseHeaderFields: Readonly<Record<string, unknown>>;
  readonly writes: readonly HeaderFieldWrite[];
  readonly writer: HeaderFieldWriter;
  readonly table: FamilyTable | null;
  readonly archetypeTable: ArchetypeTable | null;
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
  archetypeFields: ReadonlyMap<string, FamilyField>,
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
    for (const [name, descriptor] of descriptorMapFor(
      family,
      archetypeFields,
    )) {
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
    readonly writer: HeaderFieldWriter;
    readonly table: FamilyTable;
    readonly fixedIndex: ReadonlyMap<string, number>;
    readonly archetypeFields: ReadonlyMap<string, FamilyField>;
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
    !context.archetypeFields.has(write.name)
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
  const writerRefusal = writerRefusalReason({
    descriptor,
    writer: context.writer,
  });
  if (writerRefusal !== null) {
    return refusalFor(write.name, "writer", writerRefusal);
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
      "value must be single-line text, a finite number, a boolean, a list of single-line strings, or null.",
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
  if (descriptor.valueType === "text" || descriptor.valueType === "enum") {
    return singleLineText(raw) !== null;
  }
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
      const missingProblem = `resulting header is missing required key "${descriptor.name}".`;
      const reason =
        descriptor.name === "record_id"
          ? refusalLine({
              problem: missingProblem,
              repair: `run note record-id plan --wiki <root> --note ${notePath} and pass its planFingerprint to note record-id apply --wiki <root> --note ${notePath} --plan-fingerprint <sha256>, then run the command again.`,
            })
          : missingProblem;
      return refusalFor(descriptor.name, "required", reason);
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
        "value must be single-line text, a finite number, a boolean, a list of single-line strings, or null.",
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

function resolveArchetypeFieldsForWrite(
  headerFields: Readonly<Record<string, unknown>>,
  family: Family | null,
  table: ArchetypeTable | null,
  path: string,
):
  | { readonly ok: true; readonly fields: ReadonlyMap<string, FamilyField> }
  | { readonly ok: false; readonly refusal: HeaderFieldWriteRefusal } {
  const outcome =
    table === null
      ? selectRecordArchetypes({ headerFields, family, table: null, path })
      : composedArchetypeFor({ headerFields, family, table, path });
  if (outcome.kind === "malformed" || outcome.kind === "refused") {
    const first = outcome.findings[0];
    return {
      ok: false,
      refusal: { key: "archetypes", rule: first.kind, repair: first.detail },
    };
  }
  const fields =
    outcome.kind === "composed"
      ? new Map(
          outcome.composed.fields.map((field) => [
            field.name,
            archetypeFieldToFamilyField(field),
          ]),
        )
      : new Map<string, FamilyField>();
  return { ok: true, fields };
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
  const resolvedArchetypeFields = resolveArchetypeFieldsForWrite(
    preview,
    family,
    input.archetypeTable,
    input.notePath,
  );
  if (!resolvedArchetypeFields.ok) {
    return { ok: false, refusal: resolvedArchetypeFields.refusal };
  }
  const archetypeFields = resolvedArchetypeFields.fields;
  const descriptors = fullDescriptorMapFor(
    input.table,
    family,
    inFamilyFolder,
    fixedIndex,
    archetypeFields,
  );
  for (const write of input.writes) {
    const refusal = validateSingleContractWrite(write, {
      notePath: input.notePath,
      familyName,
      expectedFamily: placement.expectedFamily,
      writer: input.writer,
      table: input.table,
      fixedIndex,
      archetypeFields,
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
