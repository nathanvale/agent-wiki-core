import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { parseJsonRecord, readObject, readString } from "./json.ts";

type DiagnosticsEnvelope = {
  readonly causeCode: string;
  readonly diagnosticsFile: string;
  readonly status: string;
  readonly closed: boolean;
  readonly droppedRecords: number;
};

type ParsedDiagnostics = {
  readonly rawText: string;
  readonly records: readonly Record<string, unknown>[];
};

export function parseDiagnosticsEnvelope(stdout: string): DiagnosticsEnvelope {
  const envelope = parseJsonRecord(stdout, "envelope");
  const result = readObject(
    envelope["result"],
    "envelope.result",
    (record, recordPath) => ({
      causeCode: readString(record["causeCode"], `${recordPath}.causeCode`),
    }),
  );
  const diagnostics = readObject(
    envelope["diagnostics"],
    "envelope.diagnostics",
    (record, recordPath) => ({
      status: readString(record["status"], `${recordPath}.status`),
      file: readString(record["file"], `${recordPath}.file`),
      closed: record["closed"] === true,
      droppedRecords:
        typeof record["droppedRecords"] === "number"
          ? record["droppedRecords"]
          : -1,
    }),
  );
  return {
    causeCode: result.causeCode,
    diagnosticsFile: diagnostics.file,
    status: diagnostics.status,
    closed: diagnostics.closed,
    droppedRecords: diagnostics.droppedRecords,
  };
}

function readDiagnosticRecords(filePath: string): ParsedDiagnostics {
  const rawText = readFileSync(filePath, "utf8");
  const records = rawText
    .trim()
    .split("\n")
    .filter((line) => line !== "")
    .map((line, index) => parseJsonRecord(line, `diagnostics[${index}]`));
  return { rawText, records };
}

export function findLeakedCanaries(
  rawText: string,
  canaries: readonly string[],
): readonly string[] {
  const lower = rawText.toLowerCase();
  return canaries.filter((canary) => lower.includes(canary.toLowerCase()));
}

export function assertCleanDiagnostics(
  envelope: DiagnosticsEnvelope,
  stateHome: string,
): ParsedDiagnostics {
  expect(envelope.status).toBe("available");
  expect(envelope.closed).toBe(true);
  expect(envelope.droppedRecords).toBe(0);
  expect(envelope.diagnosticsFile.startsWith(stateHome)).toBe(true);
  expect(envelope.diagnosticsFile.endsWith(".jsonl")).toBe(true);
  const parsed = readDiagnosticRecords(envelope.diagnosticsFile);
  expect(parsed.records.length).toBeGreaterThan(0);
  return parsed;
}

export function readInProcessDiagnostics(
  diagnostics:
    | {
        readonly status: string;
        readonly file?: string | null;
        readonly closed?: boolean;
        readonly droppedRecords?: number;
      }
    | undefined,
  stateHome: string,
): ParsedDiagnostics {
  expect(diagnostics?.status).toBe("available");
  if (
    diagnostics?.status !== "available" ||
    typeof diagnostics.file !== "string"
  ) {
    throw new Error("Expected available diagnostics file.");
  }
  expect(diagnostics.closed).toBe(true);
  expect(diagnostics.droppedRecords).toBe(0);
  expect(diagnostics.file.startsWith(stateHome)).toBe(true);
  expect(diagnostics.file.endsWith(".jsonl")).toBe(true);
  return readDiagnosticRecords(diagnostics.file);
}
