function readRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return Object.fromEntries(Object.entries(value));
}

function readStringField(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

function readStringList(value: unknown): readonly string[] | null {
  if (!Array.isArray(value)) return null;
  const strings = value.flatMap((entry) =>
    typeof entry === "string" ? [entry] : [],
  );
  return strings.length === value.length ? strings : null;
}

function formatPlainSection(
  heading: string,
  value: unknown,
  formatEntry: (entry: Record<string, unknown>) => string | null,
): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const lines = value.flatMap((raw) => {
    const entry = readRecord(raw);
    if (entry === null) return [];
    const formatted = formatEntry(entry);
    return formatted === null ? [] : [formatted];
  });
  return lines.length === 0 ? [] : [heading, ...lines];
}

export function cuesPlainLines(input: {
  readonly value: unknown;
}): readonly string[] {
  return formatPlainSection("Cues:", input.value, (entry) => {
    const label = readStringField(entry, "label");
    const kinds = readStringList(entry["kinds"]);
    if (label === null || kinds === null) return null;
    return kinds.length === 0
      ? `- ${label}`
      : `- ${label} (${kinds.join(", ")})`;
  });
}

export function lensesPlainLines(input: {
  readonly value: unknown;
}): readonly string[] {
  return formatPlainSection("Lenses:", input.value, (entry) => {
    const book = readStringField(entry, "book");
    const author = readStringField(entry, "author");
    const wording = readStringField(entry, "wording");
    const grounding = readStringField(entry, "grounding");
    if (book === null || author === null || wording === null) return null;
    return grounding === null
      ? `- ${book} by ${author}: ${wording}`
      : `- ${book} by ${author} (${grounding}): ${wording}`;
  });
}

export function archetypeFieldsPlainLines(input: {
  readonly value: unknown;
}): readonly string[] {
  return formatPlainSection("Archetype fields:", input.value, (entry) => {
    const name = readStringField(entry, "name");
    const valueType = readStringField(entry, "valueType");
    const writer = readStringField(entry, "writer");
    const means = readStringField(entry, "means");
    if (
      name === null ||
      valueType === null ||
      writer === null ||
      means === null
    ) {
      return null;
    }
    return `- ${name} (${valueType}, ${writer}): ${means}`;
  });
}
