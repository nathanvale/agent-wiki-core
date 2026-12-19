import { ownField, ownString, plainDataWithStatus } from "../edit/plain.ts";

function formatPlainEntryLine(item: unknown): string | null {
  if (typeof item !== "object" || item === null) return null;
  const note = ownString(item, "note");
  const family = ownString(item, "family");
  const recordId = ownString(item, "recordId");
  if (note === undefined || family === undefined || recordId === undefined) {
    return null;
  }
  return `  ${note} (${family}): + record_id: ${recordId}`;
}

export function recordIdPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const { data, status } = plainDataWithStatus(envelope);
  const lines: string[] = [`Status: ${status}`];
  const planFingerprint = ownString(data, "planFingerprint");
  if (planFingerprint !== undefined) {
    lines.push(`Plan fingerprint: ${planFingerprint}`);
  }
  const entries = ownField(data, "entries");
  if (!Array.isArray(entries) || entries.length === 0) return lines;
  const items: readonly unknown[] = entries;
  const entryLines = items.flatMap((item) => {
    const line = formatPlainEntryLine(item);
    return line === null ? [] : [line];
  });
  return entryLines.length === 0
    ? lines
    : [...lines, "Entries:", ...entryLines];
}
