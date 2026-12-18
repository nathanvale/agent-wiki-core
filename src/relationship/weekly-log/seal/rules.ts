import { refusalLine } from "../../../shared/refusal-line.ts";
import { createHash } from "node:crypto";
import type { WeeklyLogFileKey } from "../../../shared/local-day/rules.ts";
import type { SealedRowText } from "../parse/line/rules.ts";
import {
  type LogRowSeal,
  type RowSealValue,
  type WeeklyLogRelativePath,
  formatRowSeal,
  parseRowSealValue,
} from "../rules.ts";

export type RowSealPrevious =
  | { readonly kind: "first" }
  | { readonly kind: "after"; readonly value: RowSealValue };

type SealFailureSpan =
  | { readonly kind: "single-row"; readonly line: number }
  | {
      readonly kind: "since-row";
      readonly fromPath: WeeklyLogRelativePath;
      readonly fromLine: number;
      readonly toLine: number;
    }
  | { readonly kind: "from-start"; readonly toLine: number };

export type WeeklyLogSealFinding =
  | {
      readonly kind: "seal-broken";
      readonly path: WeeklyLogRelativePath;
      readonly line: number;
      readonly span: SealFailureSpan;
    }
  | {
      readonly kind: "seal-malformed";
      readonly path: WeeklyLogRelativePath;
      readonly line: number;
    };

const verifiedLogTailBrand: unique symbol = Symbol("VerifiedLogTail");

export type VerifiedLogTail = {
  readonly [verifiedLogTailBrand]: true;
  readonly previous: RowSealPrevious;
  readonly latestFileKey: WeeklyLogFileKey | null;
};

const verifiedLogTails = new WeakMap<
  VerifiedLogTail,
  {
    readonly previous: RowSealPrevious;
    readonly latestFileKey: WeeklyLogFileKey | null;
  }
>();

export type ChainLogRow = {
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
  readonly sealedRowText: SealedRowText;
  readonly seal: LogRowSeal;
};

type VerifyWeeklyLogChainOutcome = {
  readonly findings: readonly WeeklyLogSealFinding[];
  readonly tail: VerifiedLogTail | null;
};

type DraftSealRowInput = {
  readonly sealedRowText: SealedRowText;
  readonly seal: LogRowSeal;
};

type SealedDraftLogRow = {
  readonly sealedRowText: SealedRowText;
  readonly value: RowSealValue;
  readonly sealText: string;
  readonly lineText: string;
};

type SealDraftLogRowsOutcome =
  | {
      readonly ok: true;
      readonly rows: readonly [SealedDraftLogRow, ...SealedDraftLogRow[]];
      readonly previous: RowSealPrevious;
    }
  | { readonly ok: false; readonly index: number };

function computeRowSealValue(
  previous: RowSealPrevious,
  sealedRowText: SealedRowText,
): RowSealValue {
  const preimage = `${previous.kind === "first" ? "" : previous.value}\n${sealedRowText}`;
  const hex = createHash("sha256").update(preimage, "utf8").digest("hex");
  const value = parseRowSealValue(hex);
  if (value === null) {
    throw new Error("SHA-256 digest must be 64 lower-case hex characters.");
  }
  return value;
}

function failureSpanFor(
  line: number,
  sawNonSealedSinceVerified: boolean,
  lastVerified: {
    readonly path: WeeklyLogRelativePath;
    readonly line: number;
  } | null,
): SealFailureSpan {
  if (!sawNonSealedSinceVerified) {
    return { kind: "single-row", line };
  }
  if (lastVerified !== null) {
    return {
      kind: "since-row",
      fromPath: lastVerified.path,
      fromLine: lastVerified.line,
      toLine: line,
    };
  }
  return { kind: "from-start", toLine: line };
}

export function verifyWeeklyLogChain(input: {
  readonly rows: readonly ChainLogRow[];
  readonly latestFileKey: WeeklyLogFileKey | null;
  readonly hasWeeklyLogFindings: boolean;
}): VerifyWeeklyLogChainOutcome {
  const findings: WeeklyLogSealFinding[] = [];
  let previous: RowSealPrevious = { kind: "first" };
  let lastVerified: {
    readonly path: WeeklyLogRelativePath;
    readonly line: number;
  } | null = null;
  let sawNonSealedSinceVerified = false;
  for (const row of input.rows) {
    const computed = computeRowSealValue(previous, row.sealedRowText);
    if (row.seal.kind === "unsealed") {
      previous = { kind: "after", value: computed };
      sawNonSealedSinceVerified = true;
      continue;
    }
    if (row.seal.kind === "malformed") {
      findings.push({
        kind: "seal-malformed",
        path: row.path,
        line: row.line,
      });
      previous = { kind: "after", value: computed };
      sawNonSealedSinceVerified = true;
      continue;
    }
    if (computed === row.seal.value) {
      lastVerified = { path: row.path, line: row.line };
    } else {
      findings.push({
        kind: "seal-broken",
        path: row.path,
        line: row.line,
        span: failureSpanFor(row.line, sawNonSealedSinceVerified, lastVerified),
      });
    }
    previous = { kind: "after", value: row.seal.value };
    sawNonSealedSinceVerified = false;
  }
  let tail: VerifiedLogTail | null = null;
  if (!input.hasWeeklyLogFindings && findings.length === 0) {
    tail = Object.freeze({
      [verifiedLogTailBrand]: true,
      previous,
      latestFileKey: input.latestFileKey,
    });
    verifiedLogTails.set(tail, {
      previous,
      latestFileKey: input.latestFileKey,
    });
  }
  return { findings, tail };
}

export function sealDraftLogRows(input: {
  readonly tail: VerifiedLogTail;
  readonly rows: readonly [DraftSealRowInput, ...DraftSealRowInput[]];
}): SealDraftLogRowsOutcome {
  const verified = verifiedLogTails.get(input.tail);
  if (verified === undefined) {
    throw new Error("VerifiedLogTail must come from verifyWeeklyLogChain.");
  }
  let previous = verified.previous;
  const sealed: SealedDraftLogRow[] = [];
  for (let index = 0; index < input.rows.length; index += 1) {
    const row = input.rows[index];
    if (row === undefined || row.seal.kind !== "unsealed") {
      return { ok: false, index };
    }
    const value = computeRowSealValue(previous, row.sealedRowText);
    const sealText = formatRowSeal(value);
    sealed.push({
      sealedRowText: row.sealedRowText,
      value,
      sealText,
      lineText: `${row.sealedRowText}\t${sealText}`,
    });
    previous = { kind: "after", value };
  }
  const [first, ...rest] = sealed;
  if (first === undefined) {
    return { ok: false, index: 0 };
  }
  return {
    ok: true,
    rows: [first, ...rest],
    previous,
  };
}

function spanDetailText(path: string, span: SealFailureSpan): string {
  switch (span.kind) {
    case "single-row":
      return `${path}:${String(span.line)}: Row seal does not match this row and the chain before it.`;
    case "since-row":
      return `${path}:${String(span.toLine)}: Row seal does not match; a row between ${span.fromPath}:${String(span.fromLine)} and ${path}:${String(span.toLine)} was changed, added, or removed.`;
    case "from-start":
      return `${path}:${String(span.toLine)}: Row seal does not match; a row from the start of the weekly log through ${path}:${String(span.toLine)} was changed, added, or removed.`;
    default: {
      const unhandled: never = span;
      return unhandled;
    }
  }
}

export function formatWeeklyLogSealFindingText(
  finding: WeeklyLogSealFinding,
  historyKind: "git" | "none",
): string {
  const headline =
    finding.kind === "seal-broken"
      ? spanDetailText(finding.path, finding.span)
      : `${finding.path}:${String(finding.line)}: Row seal cell is malformed; expected "-" or "v1:sha256:<64 lower-case hex>".`;
  const repair =
    historyKind === "git"
      ? `inspect changes from the wiki root with \`git diff -- ${finding.path}\` and restore the file with \`git restore -- ${finding.path}\` (warning: \`git restore\` drops rows appended since the last commit); to fix a wrong row, append a \`correction\` row through weekly-log apply.`
      : "restore the changed row from the wiki's version history; to fix a wrong row, append a `correction` row through weekly-log apply.";
  return refusalLine({ problem: headline, repair });
}
