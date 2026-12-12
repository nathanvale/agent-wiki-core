export type CappedText = { readonly text: string; readonly truncated: boolean };

type BarrierRead =
  | { readonly kind: "reached"; readonly bytes: Uint8Array }
  | { readonly kind: "ended"; readonly text: string }
  | { readonly kind: "over-limit" };

export const captureByteLimit = 1_000_000;

function wholeCharacterEnd(bytes: Uint8Array, end: number): number {
  let cut = end;
  while (cut > 0 && cut > end - 4) {
    if (cut === bytes.length || ((bytes[cut] ?? 0) & 0xc0) !== 0x80) return cut;
    cut -= 1;
  }
  return cut;
}

function capUtf8Text(
  chunks: readonly Uint8Array[],
  maxBytes: number,
): CappedText {
  const joined = Buffer.concat(chunks);
  if (joined.byteLength <= maxBytes) {
    return { text: new TextDecoder().decode(joined), truncated: false };
  }
  const end = wholeCharacterEnd(joined, maxBytes);
  return {
    text: new TextDecoder().decode(joined.subarray(0, end)),
    truncated: true,
  };
}

type CappedCollector = {
  readonly closed: Promise<void>;
  readonly cancel: () => void;
  readonly captured: () => CappedText;
};

export function collectCappedText(
  stream: ReadableStream<Uint8Array>,
  options: {
    readonly maxBytes: number;
    readonly before?: Uint8Array;
    readonly onPastCap?: () => void;
  },
): CappedCollector {
  const kept: Uint8Array[] =
    options.before === undefined ? [] : [options.before];
  let keptBytes = options.before?.byteLength ?? 0;
  let overflow = false;
  let cancelled = false;
  const reader = stream.getReader();
  const passCap = (): void => {
    if (overflow) return;
    overflow = true;
    options.onPastCap?.();
  };
  const closed = (async (): Promise<void> => {
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) return;
        if (keptBytes > options.maxBytes) {
          passCap();
          continue;
        }
        kept.push(next.value);
        keptBytes += next.value.byteLength;
        if (keptBytes > options.maxBytes) passCap();
      }
    } catch (error) {
      if (!cancelled) throw error;
    } finally {
      reader.releaseLock();
    }
  })();
  return {
    closed,
    cancel: () => {
      cancelled = true;
      void reader.cancel().catch(() => undefined);
    },
    captured: () => {
      const capped = capUtf8Text(kept, options.maxBytes);
      return { text: capped.text, truncated: capped.truncated || overflow };
    },
  };
}

export async function readCappedText(
  stream: ReadableStream<Uint8Array>,
  options: { readonly maxBytes: number; readonly before?: Uint8Array },
): Promise<CappedText> {
  const collector = collectCappedText(stream, options);
  await collector.closed;
  return collector.captured();
}

export function captureLimitMessage(label: string): string {
  return `${label} passed the ${String(captureByteLimit)}-byte capture limit. Repair: reduce what the command writes, or raise captureByteLimit in tests/support/process-output.ts.`;
}

export function refusePastCaptureLimit(
  run: { readonly exitedDueToMaxBuffer?: boolean | undefined },
  label: string,
): void {
  if (run.exitedDueToMaxBuffer === true) {
    throw new Error(captureLimitMessage(label));
  }
}

export async function readCapturedText(
  stream: ReadableStream<Uint8Array>,
  options: { readonly label: string; readonly before?: Uint8Array },
): Promise<string> {
  const captured = await readCappedText(stream, {
    maxBytes: captureByteLimit,
    ...(options.before === undefined ? {} : { before: options.before }),
  });
  if (captured.truncated) {
    throw new Error(captureLimitMessage(options.label));
  }
  return captured.text;
}

export async function readToBarrier(
  stream: ReadableStream<Uint8Array>,
  options: {
    readonly barrier: string;
    readonly maxBytes: number;
    readonly giveUp: AbortSignal;
  },
): Promise<BarrierRead> {
  const reader = stream.getReader();
  const cancel = (): void => {
    void reader.cancel().catch(() => undefined);
  };
  if (options.giveUp.aborted) cancel();
  options.giveUp.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let text = "";
  try {
    while (!text.includes(options.barrier)) {
      const chunk = await reader.read();
      if (chunk.done) return { kind: "ended", text: text + decoder.decode() };
      chunks.push(chunk.value);
      bytes += chunk.value.byteLength;
      if (bytes > options.maxBytes) return { kind: "over-limit" };
      text += decoder.decode(chunk.value, { stream: true });
    }
    return { kind: "reached", bytes: Buffer.concat(chunks) };
  } finally {
    options.giveUp.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
