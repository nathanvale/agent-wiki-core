import { z } from "zod";
import { contactValues } from "../../contact-values/rules.ts";
import {
  type ReopenReason,
  parseReopenReasonBrand,
  reopenReasonLimit,
} from "../../shared/item-store/reopen-requests/rules.ts";
import type { ChapterKey } from "../../shared/item-store/rules.ts";
import { hasRelationshipWordRun, wordsPattern } from "../rules.ts";
import type { Bytes } from "../weekly-log/rules.ts";

const bytesSchema = z.int().min(0).brand<"Bytes">();

export const reasonFileLimitBytes: Bytes = bytesSchema.parse(4096);

function hasLineBreakOrControl(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f || code === 0x2028 || code === 0x2029) {
      return true;
    }
  }
  return false;
}

export type ReopenCommandMode =
  | { readonly kind: "because-file"; readonly path: string }
  | { readonly kind: "from-edit" }
  | { readonly kind: "dismiss" };

export type ReopenModeParseOutcome =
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
    message:
      "Chapter reopen needs one of --because-file <path>, --from-edit, or --dismiss. Repair: pass one mode option and run chapter reopen again.",
  };
}

export type ReopenReasonParseOutcome =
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
      message:
        "The reopen reason file is empty. Repair: write one non-empty line explaining why the chapter is being reopened and run chapter reopen again.",
    };
  }
  if (hasLineBreakOrControl(trimmed)) {
    return {
      ok: false,
      kind: "multiline-or-control",
      message:
        "The reopen reason must be a single line with no line breaks or control characters. Repair: replace the file with one plain line and run chapter reopen again.",
    };
  }
  if ([...trimmed].length > reopenReasonLimit) {
    return {
      ok: false,
      kind: "too-long",
      message: `The reopen reason exceeds ${String(reopenReasonLimit)} characters. Repair: shorten the reason to at most ${String(reopenReasonLimit)} characters and run chapter reopen again.`,
    };
  }
  if (trimmed.startsWith(">")) {
    return {
      ok: false,
      kind: "blockquote",
      message:
        "The reopen reason must not be a blockquote. Repair: state the reason in your own plain sentence without leading '>' and run chapter reopen again.",
    };
  }
  if (hasRelationshipWordRun(trimmed)) {
    return {
      ok: false,
      kind: "quote-run",
      message:
        "The reopen reason must not contain a quoted run of four or more words. Repair: summarize the reason in your own words without long quotes and run chapter reopen again.",
    };
  }
  const labelPattern = wordsPattern(input.labelWords);
  if (labelPattern !== null && labelPattern.test(trimmed)) {
    return {
      ok: false,
      kind: "label-word",
      message:
        "The reopen reason contains a label word that is not allowed in relationship notes. Repair: describe what changed in plain factual words and run chapter reopen again.",
    };
  }
  if (contactValues(trimmed, { mode: "strict" }).length > 0) {
    return {
      ok: false,
      kind: "contact-value",
      message:
        "The reopen reason contains a contact value (phone number or email address). Repair: remove all phone numbers and email addresses from the reason file and run chapter reopen again.",
    };
  }
  const branded = parseReopenReasonBrand(trimmed);
  if (branded === null) {
    return {
      ok: false,
      kind: "empty",
      message:
        "The reopen reason is not valid. Repair: write one plain line of at most 200 characters and run chapter reopen again.",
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
