import type { HeaderFieldWrite } from "../../note-surface/rules.ts";

function cloneHeaderValue(value: unknown): unknown {
  return Array.isArray(value)
    ? Array.from(value, (item: unknown) => item)
    : value;
}

export function cloneHeaderFields(
  fields: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    Object.defineProperty(result, key, {
      value: cloneHeaderValue(value),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return result;
}

function plainObjectEntries(
  value: unknown,
): readonly [string, unknown][] | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return null;
  }
  return Object.entries(value);
}

export function headerEntryValuesEqual(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => headerEntryValuesEqual(item, right[index]))
    );
  }
  if (left instanceof Date && right instanceof Date) {
    return Object.is(left.getTime(), right.getTime());
  }
  const leftEntries = plainObjectEntries(left);
  const rightEntries = plainObjectEntries(right);
  if (leftEntries !== null && rightEntries !== null) {
    if (leftEntries.length !== rightEntries.length) return false;
    return leftEntries.every(([key, value], index) => {
      const rightEntry = rightEntries[index];
      return (
        rightEntry !== undefined &&
        rightEntry[0] === key &&
        headerEntryValuesEqual(value, rightEntry[1])
      );
    });
  }
  return Object.is(left, right);
}

export function headerFieldsEqual(
  left: Readonly<Record<string, unknown>>,
  right: Readonly<Record<string, unknown>>,
): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (let index = 0; index < leftKeys.length; index += 1) {
    const key = leftKeys[index];
    if (key === undefined || key !== rightKeys[index]) return false;
    if (!headerEntryValuesEqual(left[key], right[key])) return false;
  }
  return true;
}

export function isHoldableHeaderValue(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value === "string") {
    return !value.includes("\n") && !value.includes("\r");
  }
  if (Array.isArray(value)) {
    return value.every(
      (item) =>
        typeof item === "string" &&
        !item.includes("\n") &&
        !item.includes("\r"),
    );
  }
  return false;
}

const indexKeyPattern = /^(?:0|[1-9][0-9]*)$/;

export function isIndexKey(key: string): boolean {
  if (!indexKeyPattern.test(key)) return false;
  const numeric = Number(key);
  return Number.isInteger(numeric) && numeric >= 0 && numeric < 0xffffffff;
}

function compareContractKeyOrder(
  left: string,
  right: string,
  fixedIndex: ReadonlyMap<string, number>,
): number {
  const leftPos = fixedIndex.get(left);
  const rightPos = fixedIndex.get(right);
  if (leftPos !== undefined && rightPos !== undefined) {
    return leftPos - rightPos;
  }
  if (leftPos !== undefined) return -1;
  if (rightPos !== undefined) return 1;
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function applyOrderedHeaderWrites(
  baseHeaderFields: Readonly<Record<string, unknown>>,
  writes: readonly HeaderFieldWrite[],
  fixedIndex: ReadonlyMap<string, number> | null,
): Record<string, unknown> {
  const entries: [string, unknown][] = Object.entries(baseHeaderFields).map(
    ([key, value]) => [key, cloneHeaderValue(value)],
  );
  for (const write of writes) {
    const existingIndex = entries.findIndex(([key]) => key === write.name);
    if (write.value === null) {
      if (existingIndex !== -1) entries.splice(existingIndex, 1);
      continue;
    }
    const nextValue = cloneHeaderValue(write.value);
    if (existingIndex !== -1) {
      entries[existingIndex] = [write.name, nextValue];
      continue;
    }
    if (fixedIndex === null) {
      entries.push([write.name, nextValue]);
      continue;
    }
    const insertAt = entries.findIndex(
      ([existingKey]) =>
        !isIndexKey(existingKey) &&
        compareContractKeyOrder(existingKey, write.name, fixedIndex) > 0,
    );
    if (insertAt === -1) {
      entries.push([write.name, nextValue]);
    } else {
      entries.splice(insertAt, 0, [write.name, nextValue]);
    }
  }
  const ordered: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    Object.defineProperty(ordered, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return ordered;
}
