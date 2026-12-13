export type CappedText = { readonly text: string; readonly truncated: boolean };

export const captureByteLimit = 1_000_000;

export function captureLimitMessage(label: string): string {
  return `${label} passed the ${String(captureByteLimit)}-byte capture limit. Repair: reduce what the command writes, or raise captureByteLimit in tests/support/process-output.ts.`;
}
