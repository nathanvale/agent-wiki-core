export { headerAliasLoopRefusal } from "../note-contract/header-text/keys/rules.ts";
import { nonBlank } from "./rules.ts";

export { dateProperty, nonBlank, unixLineEndings } from "./rules.ts";

export function fieldsOf(value: unknown): Record<string, unknown> | null {
  const isMap =
    typeof value === "object" && value !== null && !Array.isArray(value);
  return isMap ? Object.fromEntries(Object.entries(value)) : null;
}

export function texts(value: unknown): string[] {
  const items: unknown[] = Array.isArray(value) ? value : [value];
  return items.flatMap((item) => {
    const text = nonBlank(item);
    return text === null ? [] : [text];
  });
}
