export type HeaderRendering = {
  readonly name: string;
  readonly holds: (
    field: string,
    lines: readonly string[],
    value: unknown,
  ) => boolean;
};

type ItemPlace = "scalar" | "flow" | "block";

const otherReadersNonText: ReadonlySet<string> = new Set([
  "yes",
  "no",
  "on",
  "off",
  "y",
  "n",
]);

function readsBackAt(place: ItemPlace, text: string): string {
  if (place === "scalar") return `k: ${text}`;
  if (place === "flow") return `k: [${text}]`;
  return `k:\n  - ${text}`;
}

function parseYamlProbe(
  source: string,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: Bun.YAML.parse(source) };
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError) {
      return { ok: false };
    }
    throw error;
  }
}

function plainReadsBack(text: string, place: ItemPlace): boolean {
  if (text.includes("\n") || text.includes("\r")) return false;
  if (otherReadersNonText.has(text.toLowerCase())) return false;
  const probed = parseYamlProbe(readsBackAt(place, text));
  if (!probed.ok) return false;
  const expected = place === "scalar" ? text : [text];
  return Bun.deepEquals(probed.value, { k: expected }, true);
}

function writtenItem(text: string, place: ItemPlace): string {
  return plainReadsBack(text, place) ? text : JSON.stringify(text);
}

function itemHolds(rendered: string, item: unknown, place: ItemPlace): boolean {
  if (typeof item !== "string") return false;
  return rendered.startsWith('"')
    ? rendered === JSON.stringify(item)
    : rendered === item && plainReadsBack(item, place);
}

function stringItems(value: unknown): readonly string[] | null {
  if (!Array.isArray(value)) return null;
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    items.push(item);
  }
  return items;
}

function flowItemsHold(inner: string, items: readonly string[]): boolean {
  let position = 0;
  for (const [index, item] of items.entries()) {
    const quoted = inner[position] === '"';
    if (!quoted && !plainReadsBack(item, "flow")) return false;
    const rendered = quoted ? JSON.stringify(item) : item;
    if (!inner.startsWith(rendered, position)) return false;
    position += rendered.length;
    if (index < items.length - 1) {
      if (!inner.startsWith(", ", position)) return false;
      position += 2;
    }
  }
  return position === inner.length;
}

function valueAfter(field: string, lines: readonly string[]): string | null {
  const [only] = lines;
  if (lines.length !== 1 || only === undefined) return null;
  const prefix = `${field}: `;
  return only.startsWith(prefix) ? only.slice(prefix.length) : null;
}

export const headerRenderings: readonly HeaderRendering[] = [
  {
    name: "plain value",
    holds: (field, lines, value) => {
      const rendered = valueAfter(field, lines);
      return (
        rendered !== null &&
        !rendered.startsWith('"') &&
        itemHolds(rendered, value, "scalar")
      );
    },
  },
  {
    name: "double-quoted value",
    holds: (field, lines, value) => {
      const rendered = valueAfter(field, lines);
      return (
        rendered !== null &&
        rendered.startsWith('"') &&
        itemHolds(rendered, value, "scalar")
      );
    },
  },
  {
    name: "boolean value",
    holds: (field, lines, value) => {
      const rendered = valueAfter(field, lines);
      return (
        rendered !== null &&
        typeof value === "boolean" &&
        rendered === String(value)
      );
    },
  },
  {
    name: "number value",
    holds: (field, lines, value) => {
      const rendered = valueAfter(field, lines);
      return (
        rendered !== null &&
        typeof value === "number" &&
        Number.isFinite(value) &&
        !Object.is(value, -0) &&
        rendered === String(value)
      );
    },
  },
  {
    name: "flow list",
    holds: (field, lines, value) => {
      const rendered = valueAfter(field, lines);
      const items = stringItems(value);
      if (rendered === null || items === null) return false;
      if (!rendered.startsWith("[") || !rendered.endsWith("]")) return false;
      return flowItemsHold(rendered.slice(1, -1), items);
    },
  },
  {
    name: "two-space block list",
    holds: (field, lines, value) => {
      const items = stringItems(value);
      if (items === null || items.length === 0) return false;
      if (lines[0] !== `${field}:` || lines.length !== items.length + 1) {
        return false;
      }
      return items.every((item, index) => {
        const line = lines[index + 1] ?? "";
        return (
          line.startsWith("  - ") && itemHolds(line.slice(4), item, "block")
        );
      });
    },
  },
  {
    name: "empty value",
    holds: (field, lines, value) =>
      value === null && lines.length === 1 && lines[0] === `${field}:`,
  },
];

export function isBlockList(field: string, lines: readonly string[]): boolean {
  return lines.length > 1 && lines[0] === `${field}:`;
}

export function renderHeaderField(
  field: string,
  value: string | number | boolean | readonly string[],
  asBlockList: boolean,
  quoteString = false,
): readonly string[] {
  if (typeof value === "boolean" || typeof value === "number") {
    return [`${field}: ${String(value)}`];
  }
  if (typeof value === "string") {
    return [
      `${field}: ${quoteString ? JSON.stringify(value) : writtenItem(value, "scalar")}`,
    ];
  }
  if (asBlockList && value.length > 0) {
    return [
      `${field}:`,
      ...value.map((item) => `  - ${writtenItem(item, "block")}`),
    ];
  }
  return [
    `${field}: [${value.map((item) => writtenItem(item, "flow")).join(", ")}]`,
  ];
}
