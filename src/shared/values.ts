const cyclicYamlAliasText = "cyclic YAML alias";

type ValueWalkFrame = {
  readonly node: object;
  readonly children: readonly unknown[];
  index: number;
};

function childValues(node: object): readonly unknown[] {
  return Array.isArray(node) ? node : Object.values(node);
}

export function headerAliasLoopRefusal(value: unknown): string | null {
  if (value === null || typeof value !== "object") return null;
  const visiting = new Set<object>([value]);
  const visited = new Set<object>();
  const stack: ValueWalkFrame[] = [
    { node: value, children: childValues(value), index: 0 },
  ];
  while (stack.length > 0) {
    const frame = stack.at(-1);
    if (frame === undefined) break;
    if (frame.index >= frame.children.length) {
      stack.pop();
      visiting.delete(frame.node);
      visited.add(frame.node);
      continue;
    }
    const child = frame.children[frame.index];
    frame.index += 1;
    if (child === null || typeof child !== "object") continue;
    if (visiting.has(child)) return cyclicYamlAliasText;
    if (visited.has(child)) continue;
    visiting.add(child);
    stack.push({ node: child, children: childValues(child), index: 0 });
  }
  return null;
}

export function fieldsOf(value: unknown): Record<string, unknown> | null {
  const isMap =
    typeof value === "object" && value !== null && !Array.isArray(value);
  return isMap ? Object.fromEntries(Object.entries(value)) : null;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

export function nonBlank(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

export function texts(value: unknown): string[] {
  const items: unknown[] = Array.isArray(value) ? value : [value];
  return items.flatMap((item) => {
    const text = nonBlank(item);
    return text === null ? [] : [text];
  });
}

export { unixLineEndings } from "./rules.ts";

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isoDate(value: unknown): string | null {
  const date = nonEmpty(value);
  if (date === null || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const real = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(real.getTime()) && utcDay(real) === date ? date : null;
}

export function dateProperty(value: unknown): string | null {
  if (value instanceof Date) return isoDate(utcDay(value));
  return isoDate(nonBlank(value));
}
