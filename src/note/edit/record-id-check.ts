import {
  grantRecordId,
  type RecordIdGrant,
  type RecordIdGrantHeader,
  type RecordIdRefusalCode,
} from "../../note-name/record-id-grant/rules.ts";
import type {
  NoteSurfaceFactory,
  SurfaceFault,
} from "../../note-surface/rules.ts";
import {
  parseHeaderOutcome,
  parseNote,
} from "../../shared/markdown-sections.ts";
import { filedRecords } from "../../shared/record-resolution.ts";
import { refusalLine } from "../../shared/refusal-line.ts";
import { decodeUtf8 } from "../../shared/strict-text.ts";
import { readEditFamilyTable } from "./tables.ts";

type RecordIdTransactionCheckOutcome =
  | { readonly kind: "ok" }
  | { readonly kind: "surface-fault"; readonly fault: SurfaceFault }
  | {
      readonly kind: "refused";
      readonly code: RecordIdRefusalCode | "record-id-plan-changed";
      readonly message: string;
    };

function grantHeaderOf(
  outcome: ReturnType<typeof parseHeaderOutcome>,
): RecordIdGrantHeader {
  switch (outcome.kind) {
    case "ok":
      return { kind: "ok" };
    case "none":
      return { kind: "none" };
    case "invalid":
      return { kind: "invalid", detail: outcome.detail };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export async function checkRecordIdGrantInTransaction(input: {
  readonly wikiRoot: string;
  readonly notePath: string;
  readonly baseBytes: Uint8Array;
  readonly recordIdGrant: RecordIdGrant;
  readonly noteSurface: NoteSurfaceFactory;
  readonly signal?: AbortSignal;
}): Promise<RecordIdTransactionCheckOutcome> {
  const loaded = readEditFamilyTable({
    wikiRoot: input.wikiRoot,
    route: "note record-id apply",
  });
  if (!loaded.ok) {
    return {
      kind: "refused",
      code: "record-id-not-assignable",
      message: loaded.message,
    };
  }
  const surface = input.noteSurface({
    wikiRoot: input.wikiRoot,
    families: loaded.value.table.families.map((entry) => entry.family),
  });
  const listed = await filedRecords(
    surface,
    input.signal === undefined ? undefined : { signal: input.signal },
  );
  if (!listed.ok) {
    return { kind: "surface-fault", fault: listed.fault };
  }
  const decoded = decodeUtf8(input.baseBytes);
  if (decoded.kind !== "ok") {
    return {
      kind: "refused",
      code: "record-id-not-assignable",
      message: refusalLine({
        problem: `Note "${input.notePath}" is not valid UTF-8.`,
        repair:
          "save the note as valid UTF-8 and run note record-id plan again.",
      }),
    };
  }
  const headerOutcome = parseHeaderOutcome(decoded.text);
  const note = parseNote(input.notePath, decoded.text);
  const regrant = grantRecordId({
    note,
    header: grantHeaderOf(headerOutcome),
    table: loaded.value.table,
    filed: listed.filed,
    reserved: new Set(),
  });
  switch (regrant.kind) {
    case "refused":
      return {
        kind: "refused",
        code: regrant.refusal.code,
        message: regrant.refusal.message,
      };
    case "complete":
      return {
        kind: "refused",
        code: "record-id-plan-changed",
        message: refusalLine({
          problem: `Note "${input.notePath}" already holds a record_id inside the transaction.`,
          repair: "run note record-id plan again.",
        }),
      };
    case "granted": {
      const sameGrant =
        regrant.grant.notePath === input.recordIdGrant.notePath &&
        regrant.grant.recordId === input.recordIdGrant.recordId &&
        regrant.grant.family === input.recordIdGrant.family;
      if (!sameGrant) {
        return {
          kind: "refused",
          code: "record-id-plan-changed",
          message: refusalLine({
            problem: `Derived record ID for "${input.notePath}" changed from "${input.recordIdGrant.recordId}" to "${regrant.grant.recordId}".`,
            repair:
              "run note record-id plan again and pass the new plan fingerprint.",
          }),
        };
      }
      return { kind: "ok" };
    }
    default: {
      const unhandled: never = regrant;
      return unhandled;
    }
  }
}
