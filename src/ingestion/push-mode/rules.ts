export type PushMode =
  | { readonly kind: "batch"; readonly path: string }
  | { readonly kind: "erase"; readonly path: string }
  | { readonly kind: "resume-erase"; readonly requestId: string };

export function pushModeOf(input: {
  readonly batch: string | undefined;
  readonly erase: string | undefined;
  readonly resumeErase: string | undefined;
}): PushMode | undefined {
  if (input.batch !== undefined) return { kind: "batch", path: input.batch };
  if (input.erase !== undefined) return { kind: "erase", path: input.erase };
  if (input.resumeErase !== undefined)
    return { kind: "resume-erase", requestId: input.resumeErase };
  return undefined;
}

export function ownerRequiredFor(mode: PushMode): boolean {
  switch (mode.kind) {
    case "batch":
      return false;
    case "erase":
    case "resume-erase":
      return true;
    default: {
      const unhandled: never = mode;
      return unhandled;
    }
  }
}

export function ownWordsBatchNeedsOwner(input: {
  readonly batchSource: string;
  readonly ownWordsSource: string | undefined;
}): boolean {
  return (
    input.ownWordsSource !== undefined &&
    input.batchSource === input.ownWordsSource
  );
}
