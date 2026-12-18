import { setTimeout } from "node:timers/promises";
import { z } from "zod";
import { refusalLine } from "../../shared/refusal-line.ts";

const linkReferencePattern = /^x[0-9a-f]{24}$/;
const wrappedWikilinkPattern = /!?\[\[[^\]]*\bx[0-9a-f]{24}\b[^\]]*\]\]/;
const wrappedMarkdownLinkPattern = /\[[^\]]*\]\([^)]*\bx[0-9a-f]{24}\b[^)]*\)/;

const linkReferenceSchema = z
  .string()
  .regex(linkReferencePattern)
  .brand<"LinkReference">();

export type LinkReference = z.infer<typeof linkReferenceSchema>;

export const unavailablePlaceholder = "(unavailable)" as const;

export type LinkGuardPurpose = "audit" | "show";

export type LinkGuardAnswer =
  | "link-only"
  | "shown-to-owner"
  | "paraphrase"
  | "unavailable";

export type LinkGuardRequest = {
  readonly reference: string;
  readonly citingRecord: string;
  readonly purpose: LinkGuardPurpose;
  readonly signal?: AbortSignal;
};

export type LinkGuard = (request: LinkGuardRequest) => Promise<LinkGuardAnswer>;

const defaultLinkGuardTimeoutMs = 5_000;
const maxLinkGuardTimeoutMs = 2_147_483_647;

const linkGuardAnswerSchema = z.enum([
  "link-only",
  "shown-to-owner",
  "paraphrase",
  "unavailable",
]);

const timeoutOutcome = Symbol("link-guard-timeout");
const failedOutcome = Symbol("link-guard-failed");

export function parseLinkReference(value: unknown): LinkReference | null {
  const parsed = linkReferenceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function hasNoteLinkReference(text: string): boolean {
  return (
    wrappedWikilinkPattern.test(text) || wrappedMarkdownLinkPattern.test(text)
  );
}

export const noteLinkReferenceText = refusalLine({
  problem:
    'A link reference must not be wrapped in a wikilink ("[[...]]"), embed ("![[...]]"), or Markdown link ("[...](...)").',
  repair:
    'remove the wrapper or cite the link reference in provenance as "link x<24hex>".',
});

export function noteLinkReferenceFindings(
  items: readonly {
    readonly kind: string;
    readonly raw?: string;
    readonly text?: string;
  }[],
): readonly {
  readonly kind: "shape-link-wrapped";
  readonly detail: string;
  readonly itemIndex: number;
}[] {
  const findings: {
    readonly kind: "shape-link-wrapped";
    readonly detail: string;
    readonly itemIndex: number;
  }[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const text = item?.raw ?? item?.text ?? null;
    if (text !== null && hasNoteLinkReference(text)) {
      findings.push({
        kind: "shape-link-wrapped",
        detail: noteLinkReferenceText,
        itemIndex: index,
      });
    }
  }
  return findings;
}

export function linkGuardFault(linkGuard: unknown): string | null {
  return linkGuard === undefined || typeof linkGuard === "function"
    ? null
    : "linkGuard must be a function";
}

export function linkGuardTimeoutMsFault(timeoutMs: unknown): string | null {
  if (timeoutMs === undefined) return null;
  if (
    typeof timeoutMs !== "number" ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > maxLinkGuardTimeoutMs
  ) {
    return `linkGuardTimeoutMs must be an integer between 1 and ${String(maxLinkGuardTimeoutMs)}`;
  }
  return null;
}

export function linkUnavailableText(reference: LinkReference): string {
  return refusalLine({
    problem: `Link reference "${reference}" is ${unavailablePlaceholder}.`,
    repair:
      "obtain or renew the owner's approval for this cross-note link, or remove the link reference from the draft.",
  });
}

function effectiveLinkGuardTimeoutMs(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs)) {
    return defaultLinkGuardTimeoutMs;
  }
  const truncated = Math.trunc(timeoutMs);
  if (truncated < 1) return 1;
  if (truncated > maxLinkGuardTimeoutMs) return maxLinkGuardTimeoutMs;
  return truncated;
}

async function askLinkGuardOnce(input: {
  readonly guard: LinkGuard;
  readonly reference: LinkReference;
  readonly citingRecord: string;
  readonly purpose: LinkGuardPurpose;
  readonly timeoutMs: number;
}): Promise<LinkGuardAnswer> {
  const guardController = new AbortController();
  const timerController = new AbortController();
  let guardPromise: Promise<unknown>;
  try {
    guardPromise = Promise.resolve(
      input.guard({
        reference: input.reference,
        citingRecord: input.citingRecord,
        purpose: input.purpose,
        signal: guardController.signal,
      }),
    );
  } catch (error) {
    void error;
    return "unavailable";
  }
  const settledGuard: Promise<unknown> = guardPromise.catch((error) => {
    void error;
    return failedOutcome;
  });
  const timerPromise = setTimeout(input.timeoutMs, timeoutOutcome, {
    signal: timerController.signal,
  }).catch((error) => {
    void error;
    return failedOutcome;
  });
  try {
    const outcome = await Promise.race([settledGuard, timerPromise]);
    if (outcome === timeoutOutcome) {
      guardController.abort();
      return "unavailable";
    }
    if (outcome === failedOutcome) {
      return "unavailable";
    }
    const parsed = linkGuardAnswerSchema.safeParse(outcome);
    return parsed.success ? parsed.data : "unavailable";
  } finally {
    timerController.abort();
  }
}

export async function checkLinkReferences(input: {
  readonly references: readonly LinkReference[];
  readonly citingRecord: string;
  readonly purpose: LinkGuardPurpose;
  readonly guard?: LinkGuard;
  readonly timeoutMs?: number;
}): Promise<ReadonlyMap<LinkReference, LinkGuardAnswer>> {
  const answers = new Map<LinkReference, LinkGuardAnswer>();
  if (input.references.length === 0) return answers;
  if (input.guard === undefined) {
    for (const reference of input.references) {
      if (!answers.has(reference)) {
        answers.set(reference, "unavailable");
      }
    }
    return answers;
  }
  const timeoutMs = effectiveLinkGuardTimeoutMs(input.timeoutMs);
  for (const reference of input.references) {
    if (answers.has(reference)) continue;
    const answer = await askLinkGuardOnce({
      guard: input.guard,
      reference,
      citingRecord: input.citingRecord,
      purpose: input.purpose,
      timeoutMs,
    });
    answers.set(reference, answer);
  }
  return answers;
}
