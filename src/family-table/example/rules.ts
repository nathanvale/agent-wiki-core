import { textRefusal } from "../../shared/text/rules.ts";
import type { Check } from "../settings/rules.ts";
import { checkUniqueNonEmptyVariantList } from "../variants/rules.ts";
import type { VariantCheckHelpers } from "../variants/rules.ts";

export type FamilyExample = {
  readonly name: string;
  readonly variants?: readonly string[];
  readonly fingerprint: string;
};

const exampleKeys = new Set(["name", "variants", "fingerprint"]);
const fingerprintPattern = /^sha256:[0-9a-f]{64}$/;

function checkExampleVariants(
  value: unknown,
  prefix: string,
  helpers: VariantCheckHelpers,
): Check<readonly string[] | undefined> {
  if (value === undefined) return { ok: true, value: undefined };
  return checkUniqueNonEmptyVariantList(
    helpers.checkList(value, prefix, helpers.nonBlankString),
    prefix,
    (variantName) => variantName,
    (index) => `${prefix}[${String(index)}]`,
  );
}

export function checkFamilyExample(
  value: unknown,
  prefix: string,
  helpers: VariantCheckHelpers,
): Check<FamilyExample | undefined> {
  if (value === undefined) return { ok: true, value: undefined };
  const record = helpers.toRecord(value);
  if (record === null) {
    return { ok: false, detail: `Key "${prefix}" must be an object.` };
  }
  const unknown = helpers.checkAllowedKeys(record, exampleKeys, prefix);
  if (unknown !== null) return { ok: false, detail: unknown };
  const name = helpers.nonBlankString(record["name"], `${prefix}.name`);
  if (!name.ok) return name;
  const rawFingerprint = record["fingerprint"];
  if (typeof rawFingerprint === "string") {
    const fingerprintRefusal = textRefusal(
      rawFingerprint,
      `${prefix}.fingerprint`,
    );
    if (fingerprintRefusal !== null) {
      return { ok: false, detail: fingerprintRefusal };
    }
  }
  if (
    typeof rawFingerprint !== "string" ||
    !fingerprintPattern.test(rawFingerprint)
  ) {
    return {
      ok: false,
      detail: `Key "${prefix}.fingerprint" must be a sha256:<64 hex characters> fingerprint.`,
    };
  }
  const variants = checkExampleVariants(
    record["variants"],
    `${prefix}.variants`,
    helpers,
  );
  if (!variants.ok) return variants;
  return {
    ok: true,
    value: {
      name: name.value,
      ...(variants.value === undefined ? {} : { variants: variants.value }),
      fingerprint: rawFingerprint,
    },
  };
}
