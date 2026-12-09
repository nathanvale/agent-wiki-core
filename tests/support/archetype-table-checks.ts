import { expect } from "bun:test";
import { parseArchetypeTable } from "../../src/relationship/archetypes/table/rules.ts";
import {
  archetypeTextFindings,
  duplicateArchetypeKeyFindings,
} from "../../src/relationship/archetypes/table/text/rules.ts";

export function runArchetypeTableHostileCheck(row: {
  readonly id: string;
  readonly archetypesText: string;
}): Promise<void> {
  const result = parseArchetypeTable({ rawText: row.archetypesText });
  expect(result.kind).toBe(row.id === "crlf-line-ends" ? "valid" : "invalid");
  if (result.kind === "invalid") {
    expect(result.findings.every((item) => item.detail.isWellFormed())).toBe(
      true,
    );
  }
  return Promise.resolve();
}

export function runArchetypeTableTextHostileCheck(row: {
  readonly id: string;
  readonly archetypesText: string;
}): Promise<void> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.archetypesText);
  } catch (error) {
    if (error instanceof SyntaxError) return Promise.resolve();
    throw error;
  }
  const findings = [
    ...duplicateArchetypeKeyFindings(row.archetypesText),
    ...archetypeTextFindings(parsed, ""),
  ];
  expect(findings.every((item) => item.detail.isWellFormed())).toBe(true);
  if (row.id === "lone-surrogate") {
    expect(findings.length).toBeGreaterThanOrEqual(1);
  } else {
    expect(findings).toEqual([]);
  }
  return Promise.resolve();
}
