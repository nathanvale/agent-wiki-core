import { createHash } from "node:crypto";
import { z } from "zod";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import { parseLocalDay } from "../../shared/local-day/rules.ts";
import type { LocalDay } from "../../shared/local-day/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

export const reflectionTextLimitBytes = 16 * 1024;

const captureIdNamespace = "agent-wiki-core:reflection-capture:v1";
const rescueCaptureIdNamespace = "agent-wiki-core:brief-rescue:v1";

const captureIdSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  )
  .brand<"CaptureId">();

export type CaptureId = z.infer<typeof captureIdSchema>;

export type CaptureRefersToSpan = {
  readonly from: LocalDay;
  readonly through: LocalDay;
};

type RefersToParseOutcome =
  | { readonly ok: true; readonly span: CaptureRefersToSpan }
  | { readonly ok: false; readonly message: string };

export function parseRefersToOption(raw: string): RefersToParseOutcome {
  if (raw.includes("..")) {
    const parts = raw.split("..");
    if (parts.length !== 2) {
      return {
        ok: false,
        message: refusalLine({
          problem: "Invalid --refers-to span.",
          repair:
            "pass --refers-to as YYYY-MM-DD or YYYY-MM-DD..YYYY-MM-DD, then run reflection add again.",
        }),
      };
    }
    const from = parseLocalDay(parts[0] ?? "");
    const through = parseLocalDay(parts[1] ?? "");
    if (from === null || through === null) {
      return {
        ok: false,
        message: refusalLine({
          problem: "Invalid --refers-to date in span.",
          repair:
            "pass --refers-to as YYYY-MM-DD or YYYY-MM-DD..YYYY-MM-DD with real calendar dates, then run reflection add again.",
        }),
      };
    }
    if (from > through) {
      return {
        ok: false,
        message: refusalLine({
          problem:
            "Invalid --refers-to span: start date must not be after end date.",
          repair:
            "pass --refers-to as YYYY-MM-DD..YYYY-MM-DD with the earlier date first, then run reflection add again.",
        }),
      };
    }
    return { ok: true, span: { from, through } };
  }
  const day = parseLocalDay(raw);
  if (day === null) {
    return {
      ok: false,
      message: refusalLine({
        problem: "Invalid --refers-to date.",
        repair:
          "pass --refers-to as YYYY-MM-DD or YYYY-MM-DD..YYYY-MM-DD, then run reflection add again.",
      }),
    };
  }
  return { ok: true, span: { from: day, through: day } };
}

function formatUuidBytes(bytes: Uint8Array): string {
  const hex = Buffer.from(bytes).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function captureIdOfFramed(framed: string): CaptureId {
  const digest = createHash("sha256").update(framed, "utf8").digest();
  const uuidBytes = Uint8Array.from(digest.subarray(0, 16));
  const byte6 = uuidBytes[6] ?? 0;
  const byte8 = uuidBytes[8] ?? 0;
  uuidBytes[6] = (byte6 & 0x0f) | 0x80;
  uuidBytes[8] = (byte8 & 0x3f) | 0x80;
  return captureIdSchema.parse(formatUuidBytes(uuidBytes));
}

export function rescueCaptureIdFor(input: {
  readonly recordId: string;
  readonly heading: string;
  readonly keptLines: readonly string[];
}): CaptureId {
  return captureIdOfFramed(
    JSON.stringify([
      rescueCaptureIdNamespace,
      input.recordId,
      input.heading,
      input.keptLines,
    ]),
  );
}

export function captureIdFor(input: {
  readonly recordId: string;
  readonly trimmedText: string;
  readonly refersTo: CaptureRefersToSpan | undefined;
  readonly todayLocalDate: LocalDay;
}): CaptureId {
  const refersToCanonical =
    input.refersTo === undefined
      ? null
      : `${input.refersTo.from}..${input.refersTo.through}`;
  const framed = JSON.stringify([
    captureIdNamespace,
    input.recordId,
    input.trimmedText,
    refersToCanonical,
    input.todayLocalDate,
  ]);
  return captureIdOfFramed(framed);
}

export function buildCaptureLocator(input: {
  readonly reflectionSource: string;
  readonly sourceDeclaration: IngestionDeclarations["sources"][string];
  readonly captureId: CaptureId;
}): string {
  if (input.sourceDeclaration.locator !== undefined) {
    const version = Math.max(...input.sourceDeclaration.locator.versions);
    const uuid32Hex = input.captureId.replaceAll("-", "");
    return `${input.reflectionSource}:v${String(version)}.r${uuid32Hex}`;
  }
  return `${input.reflectionSource}:${input.captureId}`;
}

export function captureSpanLabel(
  todayLocalDate: LocalDay,
  refersTo?: CaptureRefersToSpan,
): string {
  if (refersTo === undefined) return todayLocalDate;
  return refersTo.from === refersTo.through
    ? refersTo.from
    : `${refersTo.from}..${refersTo.through}`;
}

export function buildCaptureBatchRaw(input: {
  readonly reflectionSource: string;
  readonly reflectionKind: string;
  readonly recordId: string;
  readonly captureId: CaptureId;
  readonly locator: string;
  readonly text: string;
  readonly occurred: string;
  readonly storeEpoch: StoreEpoch;
  readonly refersTo?: CaptureRefersToSpan;
}): Readonly<Record<string, unknown>> {
  const through = new Date(Date.parse(input.occurred) + 1).toISOString();
  return {
    version: 1,
    source: input.reflectionSource,
    window: {
      from: input.occurred,
      through,
    },
    records: [input.recordId],
    items: [
      {
        id: input.captureId,
        kind: input.reflectionKind,
        record: input.recordId,
        locator: input.locator,
        occurred: input.occurred,
        text: input.text,
        ...(input.refersTo === undefined
          ? {}
          : {
              refersTo: {
                from: input.refersTo.from,
                through: input.refersTo.through,
              },
            }),
      },
    ],
    storeEpoch: input.storeEpoch,
  };
}
