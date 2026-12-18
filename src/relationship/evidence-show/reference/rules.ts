import { z } from "zod";
import {
  type ChapterKey,
  parseChapterKey,
} from "../../../shared/item-store/rules.ts";
import {
  type EvidenceEntry,
  parseEvidenceEntry,
} from "../../section/claim-evidence/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export { type ChapterKey, parseChapterKey };

const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;
const claimChapterAddressPattern =
  /^claim (\d{4}-(?:0[1-9]|1[0-2])) ([1-9]\d*)$/;
const claimBriefAddressPattern = /^brief ([1-9]\d*)$/;

const claimAddressSchema = z
  .string()
  .regex(/^(?:claim \d{4}-(?:0[1-9]|1[0-2]) [1-9]\d*|brief [1-9]\d*)$/)
  .brand<"ClaimAddress">();

export type ClaimAddress = z.infer<typeof claimAddressSchema>;

export type ParsedClaimAddress =
  | {
      readonly scope: "chapter";
      readonly address: ClaimAddress;
      readonly chapterKey: ChapterKey;
      readonly position: number;
    }
  | {
      readonly scope: "brief";
      readonly address: ClaimAddress;
      readonly position: number;
    };

type ResolvableEvidenceEntry = Exclude<
  EvidenceEntry,
  { readonly kind: "unknown" | "link-malformed" }
>;

type EvidenceShowTarget =
  | { readonly kind: "whole-note" }
  | { readonly kind: "chapter"; readonly chapterKey: ChapterKey }
  | {
      readonly kind: "claim";
      readonly address: ClaimAddress;
      readonly parsed: ParsedClaimAddress;
    }
  | {
      readonly kind: "entry";
      readonly entry: ResolvableEvidenceEntry;
    };

type EvidenceShowTargetOutcome =
  | { readonly ok: true; readonly target: EvidenceShowTarget }
  | { readonly ok: false; readonly message: string };

function parseClaimAddress(raw: string): ParsedClaimAddress | null {
  const branded = claimAddressSchema.safeParse(raw);
  if (!branded.success) return null;
  const chapterMatch = claimChapterAddressPattern.exec(raw);
  if (chapterMatch !== null) {
    const chapterKey = parseChapterKey(chapterMatch[1] ?? "");
    const position = Number(chapterMatch[2] ?? "");
    if (
      chapterKey === null ||
      !Number.isSafeInteger(position) ||
      position < 1
    ) {
      return null;
    }
    return {
      scope: "chapter",
      address: branded.data,
      chapterKey,
      position,
    };
  }
  const briefMatch = claimBriefAddressPattern.exec(raw);
  if (briefMatch !== null) {
    const position = Number(briefMatch[1] ?? "");
    if (!Number.isSafeInteger(position) || position < 1) {
      return null;
    }
    return {
      scope: "brief",
      address: branded.data,
      position,
    };
  }
  return null;
}

export function parseEvidenceShowReference(
  rawReference: string | undefined,
): EvidenceShowTargetOutcome {
  if (rawReference === undefined) {
    return { ok: true, target: { kind: "whole-note" } };
  }
  const trimmed = rawReference.trim();
  if (trimmed === "") {
    return {
      ok: false,
      message: refusalLine({
        problem: "Reference cannot be blank.",
        repair:
          'omit --reference for a whole-note read, or pass a chapter key (yyyy-mm), claim address ("claim <yyyy-mm> <n>" or "brief <n>"), or evidence entry.',
      }),
    };
  }
  if (isoDatePattern.test(trimmed)) {
    return {
      ok: false,
      message: refusalLine({
        problem: `Reference "${trimmed}" is a full date (yyyy-mm-dd), not a chapter key (yyyy-mm).`,
        repair: `pass a chapter key such as "${trimmed.slice(0, 7)}" instead of a full date.`,
      }),
    };
  }
  const chapterKey = parseChapterKey(trimmed);
  if (chapterKey !== null) {
    return { ok: true, target: { kind: "chapter", chapterKey } };
  }
  const claimAddress = parseClaimAddress(trimmed);
  if (claimAddress !== null) {
    return {
      ok: true,
      target: {
        kind: "claim",
        address: claimAddress.address,
        parsed: claimAddress,
      },
    };
  }
  const entry = parseEvidenceEntry(trimmed);
  switch (entry.kind) {
    case "locator":
    case "chapter":
    case "log":
    case "link":
    case "contact":
      return { ok: true, target: { kind: "entry", entry } };
    case "link-malformed":
      return {
        ok: false,
        message: refusalLine({
          problem: `Reference "${trimmed}" is a malformed link reference.`,
          repair:
            'pass a valid link reference ("link x<24hex>") and run evidence show again.',
        }),
      };
    case "unknown":
      return {
        ok: false,
        message: refusalLine({
          problem: `Reference "${trimmed}" could not be parsed.`,
          repair:
            'pass a chapter key (yyyy-mm), a claim address ("claim <yyyy-mm> <n>" or "brief <n>"), or an evidence entry ("<source>:<reference>", "chapter <yyyy-mm>", "log L<n>", or "link x<24hex>").',
        }),
      };
    default: {
      const unhandled: never = entry;
      return unhandled;
    }
  }
}
