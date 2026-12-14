import { expect } from "bun:test";
import { parseNoteEditFileText } from "../../src/note/edit/rules.ts";

export function runNoteEditFileTextHostileCheck(row: {
  readonly id: string;
  readonly noteEditText: string;
}): Promise<void> {
  const result = parseNoteEditFileText(row.noteEditText);
  if (row.id === "crlf-line-ends") {
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.changes.kind).toBe("header-only");
    }
  } else {
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Repair:");
      expect(result.message.isWellFormed()).toBe(true);
    }
  }
  return Promise.resolve();
}
