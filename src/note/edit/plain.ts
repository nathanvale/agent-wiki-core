export function ownField(record: object, key: string): unknown {
  return Object.hasOwn(record, key) ? Reflect.get(record, key) : undefined;
}

export function ownString(record: object, key: string): string | undefined {
  const value = ownField(record, key);
  return typeof value === "string" ? value : undefined;
}

export function plainDataWithStatus(envelope: {
  readonly result: { readonly data: unknown };
}): { readonly data: object; readonly status: string } {
  const data = envelope.result.data;
  if (typeof data !== "object" || data === null) {
    throw new Error("Fall back to default kernel plain output.");
  }
  const status = ownString(data, "status");
  if (status === undefined) {
    throw new Error("Fall back to default kernel plain output.");
  }
  return { data, status };
}

function formatScalarOrList(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => formatScalarOrList(item)).join(", ")}]`;
  }
  if (value === null) return "null";
  return JSON.stringify(value) ?? "";
}

function formatHeaderChangeLine(entry: unknown): string | null {
  if (typeof entry !== "object" || entry === null) return null;
  const kind = ownString(entry, "kind");
  const name = ownString(entry, "name");
  if (kind === undefined || name === undefined) return null;
  if (kind === "add") {
    return `  add ${name}: ${formatScalarOrList(ownField(entry, "after"))}`;
  }
  if (kind === "update") {
    return `  update ${name}: ${formatScalarOrList(ownField(entry, "before"))} -> ${formatScalarOrList(ownField(entry, "after"))}`;
  }
  if (kind === "remove") {
    return `  remove ${name}: ${formatScalarOrList(ownField(entry, "before"))}`;
  }
  return null;
}

function formatAppendSectionLine(
  entry: object,
  section: string,
): string | null {
  const line = ownString(entry, "line");
  if (line === undefined) return null;
  const createdSuffix =
    ownField(entry, "createdSection") === true ? " (created section)" : "";
  return `  append ${section}${createdSuffix}: ${line}`;
}

function formatReplaceSectionLine(
  entry: object,
  section: string,
): string | null {
  const beforeLine = ownString(entry, "beforeLine");
  const afterLine = ownString(entry, "afterLine");
  return beforeLine === undefined || afterLine === undefined
    ? null
    : `  replace ${section}: ${beforeLine} -> ${afterLine}`;
}

function formatRemoveSectionLine(
  entry: object,
  section: string,
): string | null {
  const removedLine = ownString(entry, "removedLine");
  return removedLine === undefined
    ? null
    : `  remove ${section}: ${removedLine}`;
}

function formatSectionChangeLine(entry: unknown): string | null {
  if (typeof entry !== "object" || entry === null) return null;
  const kind = ownString(entry, "kind");
  const section = ownString(entry, "section");
  if (kind === undefined || section === undefined) return null;
  if (kind === "append") return formatAppendSectionLine(entry, section);
  if (kind === "replace") return formatReplaceSectionLine(entry, section);
  if (kind === "remove") return formatRemoveSectionLine(entry, section);
  return null;
}

export function noteEditPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const { data, status } = plainDataWithStatus(envelope);
  const notePath = ownString(data, "notePath");
  const baseFingerprint = ownString(data, "baseFingerprint");
  const afterFingerprint = ownString(data, "afterFingerprint");
  if (
    notePath === undefined ||
    baseFingerprint === undefined ||
    afterFingerprint === undefined
  ) {
    throw new Error("Fall back to default kernel plain output.");
  }
  const rawHeaderChanges = ownField(data, "headerChanges");
  const headerLines = Array.isArray(rawHeaderChanges)
    ? rawHeaderChanges.flatMap((entry) => {
        const line = formatHeaderChangeLine(entry);
        return line === null ? [] : [line];
      })
    : [];
  const rawSectionChanges = ownField(data, "sectionChanges");
  const sectionLines = Array.isArray(rawSectionChanges)
    ? rawSectionChanges.flatMap((entry) => {
        const line = formatSectionChangeLine(entry);
        return line === null ? [] : [line];
      })
    : [];
  return [
    `Status: ${status}`,
    `Note: ${notePath}`,
    `Base fingerprint: ${baseFingerprint}`,
    `After fingerprint: ${afterFingerprint}`,
    ...(headerLines.length === 0 ? [] : ["Header changes:", ...headerLines]),
    ...(sectionLines.length === 0 ? [] : ["Section changes:", ...sectionLines]),
  ];
}
