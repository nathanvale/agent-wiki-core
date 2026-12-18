import { z } from "zod";
import { contactValues } from "../../contact-values/rules.ts";
import {
  type ReopenReason,
  hasControlOrLineEnd,
  parseReopenReasonBrand,
  reopenReasonLimit,
} from "../../shared/item-store/reopen-requests/rules.ts";
import type { ChapterKey } from "../../shared/item-store/rules.ts";
import { hasRelationshipWordRun, wordsPattern } from "../rules.ts";
import type { Bytes } from "../weekly-log/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

const bytesSchema = z.int().min(0).brand<"Bytes">();

export const reasonFileLimitBytes: Bytes = bytesSchema.parse(4096);

export type ReopenCommandMode =
  | { readonly kind: "because-file"; readonly path: string }
  | { readonly kind: "from-edit" }
  | { readonly kind: "dismiss" };

type ReopenModeParseOutcome =
  | { readonly ok: true; readonly mode: ReopenCommandMode }
  | { readonly ok: false; readonly message: string };

export function parseReopenCommandMode(parsed: {
  readonly "--because-file"?: string | undefined;
  readonly "--from-edit"?: boolean | undefined;
  readonly "--dismiss"?: boolean | undefined;
}): ReopenModeParseOutcome {
  if (parsed["--because-file"] !== undefined) {
    return {
      ok: true,
      mode: { kind: "because-file", path: parsed["--because-file"] },
    };
  }
  if (parsed["--from-edit"] === true) {
    return { ok: true, mode: { kind: "from-edit" } };
  }
  if (parsed["--dismiss"] === true) {
    return { ok: true, mode: { kind: "dismiss" } };
  }
  return {
    ok: false,
    message: refusalLine({
      problem:
        "Chapter reopen needs one of --because-file <path>, --from-edit, or --dismiss.",
      repair: "pass one mode option and run chapter reopen again.",
    }),
  };
}

type ReopenReasonParseOutcome =
  | { readonly ok: true; readonly reason: ReopenReason }
  | {
      readonly ok: false;
      readonly kind:
        | "empty"
        | "multiline-or-control"
        | "too-long"
        | "blockquote"
        | "quote-run"
        | "label-word"
        | "contact-value";
      readonly message: string;
    };

export function parseReopenReason(input: {
  readonly rawText: string;
  readonly labelWords: readonly string[];
}): ReopenReasonParseOutcome {
  const trimmed = input.rawText.trim();
  if (trimmed === "") {
    return {
      ok: false,
      kind: "empty",
      message: refusalLine({
        problem: "The reopen reason file is empty.",
        repair:
          "write one non-empty line explaining why the chapter is being reopened and run chapter reopen again.",
      }),
    };
  }
  if (hasControlOrLineEnd(trimmed)) {
    return {
      ok: false,
      kind: "multiline-or-control",
      message: refusalLine({
        problem:
          "The reopen reason must be a single line with no line breaks or control characters.",
        repair:
          "replace the file with one plain line and run chapter reopen again.",
      }),
    };
  }
  if ([...trimmed].length > reopenReasonLimit) {
    return {
      ok: false,
      kind: "too-long",
      message: refusalLine({
        problem: `The reopen reason exceeds ${String(reopenReasonLimit)} characters.`,
        repair: `shorten the reason to at most ${String(reopenReasonLimit)} characters and run chapter reopen again.`,
      }),
    };
  }
  if (trimmed.startsWith(">")) {
    return {
      ok: false,
      kind: "blockquote",
      message: refusalLine({
        problem: "The reopen reason must not be a blockquote.",
        repair:
          "state the reason in your own plain sentence without leading '>' and run chapter reopen again.",
      }),
    };
  }
  if (hasRelationshipWordRun(trimmed)) {
    return {
      ok: false,
      kind: "quote-run",
      message: refusalLine({
        problem:
          "The reopen reason must not contain a quoted run of four or more words.",
        repair:
          "summarize the reason in your own words without long quotes and run chapter reopen again.",
      }),
    };
  }
  const labelPattern = wordsPattern(input.labelWords);
  if (labelPattern !== null && labelPattern.test(trimmed)) {
    return {
      ok: false,
      kind: "label-word",
      message: refusalLine({
        problem:
          "The reopen reason contains a label word that is not allowed in relationship notes.",
        repair:
          "describe what changed in plain factual words and run chapter reopen again.",
      }),
    };
  }
  if (contactValues(trimmed, { mode: "strict" }).length > 0) {
    return {
      ok: false,
      kind: "contact-value",
      message: refusalLine({
        problem:
          "The reopen reason contains a contact value (phone number or email address).",
        repair:
          "remove all phone numbers and email addresses from the reason file and run chapter reopen again.",
      }),
    };
  }
  const branded = parseReopenReasonBrand(trimmed);
  if (branded === null) {
    return {
      ok: false,
      kind: "empty",
      message: refusalLine({
        problem: "The reopen reason is not valid.",
        repair:
          "write one plain line of at most 200 characters and run chapter reopen again.",
      }),
    };
  }
  return { ok: true, reason: branded };
}

export type ChapterReopenData =
  | {
      readonly status: "opened";
      readonly record: string;
      readonly chapterKey: ChapterKey;
      readonly reason: string;
      readonly proposedLines: readonly string[];
    }
  | {
      readonly status: "proposed";
      readonly record: string;
      readonly chapterKey: ChapterKey;
      readonly requestState: "proposed" | "open";
      readonly proposedLines: readonly string[];
      readonly location: string;
    }
  | {
      readonly status: "restored";
      readonly record: string;
      readonly chapterKey: ChapterKey;
      readonly proposedLines: readonly string[];
      readonly location: string;
    }
  | {
      readonly status: "dismissed";
      readonly record: string;
      readonly chapterKey: ChapterKey;
    }
  | {
      readonly status: "unchanged";
      readonly record: string;
      readonly chapterKey: ChapterKey;
      readonly requestState: "proposed" | "open" | "closed" | null;
      readonly proposedLines?: readonly string[];
      readonly location?: string;
    };

const chapterReopenPlainDataSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("opened"),
    record: z.string(),
    chapterKey: z.string(),
    reason: z.string(),
    proposedLines: z.array(z.string()),
  }),
  z.strictObject({
    status: z.literal("proposed"),
    record: z.string(),
    chapterKey: z.string(),
    requestState: z.enum(["proposed", "open"]),
    proposedLines: z.array(z.string()),
    location: z.string(),
  }),
  z.strictObject({
    status: z.literal("restored"),
    record: z.string(),
    chapterKey: z.string(),
    proposedLines: z.array(z.string()),
    location: z.string(),
  }),
  z.strictObject({
    status: z.literal("dismissed"),
    record: z.string(),
    chapterKey: z.string(),
  }),
  z.strictObject({
    status: z.literal("unchanged"),
    record: z.string(),
    chapterKey: z.string(),
    requestState: z.enum(["proposed", "open", "closed"]).nullable(),
    proposedLines: z.array(z.string()).optional(),
    location: z.string().optional(),
  }),
]);

export function chapterReopenPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const parsed = chapterReopenPlainDataSchema.safeParse(envelope.result.data);
  if (!parsed.success) return [];
  const data = parsed.data;
  switch (data.status) {
    case "opened":
      return [
        `Record: ${data.record}`,
        `Chapter: ${data.chapterKey}`,
        `Status: opened`,
        `Reason: ${data.reason}`,
        ...data.proposedLines.map((line) => `  proposed line: ${line}`),
      ];
    case "proposed":
      return [
        `Record: ${data.record}`,
        `Chapter: ${data.chapterKey}`,
        `Status: ${data.requestState}`,
        `Location: ${data.location}`,
        ...data.proposedLines.map((line) => `  proposed line: ${line}`),
      ];
    case "restored":
      return [
        `Record: ${data.record}`,
        `Chapter: ${data.chapterKey}`,
        `Status: restored`,
        `Location: ${data.location}`,
      ];
    case "dismissed":
      return [
        `Record: ${data.record}`,
        `Chapter: ${data.chapterKey}`,
        `Status: dismissed`,
      ];
    case "unchanged":
      return [
        `Record: ${data.record}`,
        `Chapter: ${data.chapterKey}`,
        `Status: unchanged`,
        ...(data.requestState === null ? [] : [`State: ${data.requestState}`]),
        ...(data.location === undefined ? [] : [`Location: ${data.location}`]),
        ...(data.proposedLines ?? []).map((line) => `  proposed line: ${line}`),
      ];
    default: {
      const unhandled: never = data;
      return unhandled;
    }
  }
}
