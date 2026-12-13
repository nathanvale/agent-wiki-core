import { z } from "zod";
import type { RecordId } from "../../note-surface/rules.ts";
import type { StoreArrival } from "../generated-blocks/rules.ts";

const chapterKeySchema = z
  .string()
  .regex(/^\d{4}-(?:0[1-9]|1[0-2])$/)
  .brand<"ChapterKey">();

export type ChapterKey = z.infer<typeof chapterKeySchema>;

export function parseChapterKey(raw: string): ChapterKey | null {
  const parsed = chapterKeySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const blockSealSchema = z
  .string()
  .regex(/^v1:sha256:[0-9a-f]{64}$/)
  .brand<"BlockSeal">();

export type BlockSeal = z.infer<typeof blockSealSchema>;

export function parseBlockSeal(raw: string): BlockSeal | null {
  const parsed = blockSealSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const blockVersionSchema = z.int().min(1).brand<"BlockVersion">();

export type BlockVersion = z.infer<typeof blockVersionSchema>;

export function parseBlockVersion(raw: number): BlockVersion | null {
  const parsed = blockVersionSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const logRowNumberSchema = z.int().min(0).brand<"LogRowNumber">();

export type LogRowNumber = z.infer<typeof logRowNumberSchema>;

export const initialLogRowNumber: LogRowNumber = logRowNumberSchema.parse(0);

export function parseLogRowNumber(raw: number): LogRowNumber | null {
  const parsed = logRowNumberSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export type StoreReadThroughItem = {
  readonly source: string;
  readonly record: RecordId;
  readonly kind: string;
  readonly locator: string;
  readonly occurredMilliseconds: number;
  readonly arrival: StoreArrival;
};

export type StoreRefusalReason =
  | "busy"
  | "not-writable"
  | "interrupted-write"
  | "newer-format"
  | "identity"
  | "corrupt"
  | "below-floor"
  | "erasure-pending"
  | "store-error";

export type ItemStoreProblemKind =
  | "below-floor"
  | "newer-format"
  | "wrong-identity"
  | "corrupt"
  | "unreadable"
  | "interrupted-write"
  | "busy"
  | "store-error";
