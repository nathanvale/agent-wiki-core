export const commandTimeoutMilliseconds = 10_000;
export const testTimeoutBufferMilliseconds = 5_000;
const defaultTestTimeoutMilliseconds =
  commandTimeoutMilliseconds + testTimeoutBufferMilliseconds;

function hasTimeoutOption(args: readonly string[]): boolean {
  return args.some(
    (arg) => arg === "--timeout" || arg.startsWith("--timeout="),
  );
}

export function withTestTimeout(args: readonly string[]): readonly string[] {
  return hasTimeoutOption(args)
    ? args
    : ["--timeout", String(defaultTestTimeoutMilliseconds), ...args];
}
