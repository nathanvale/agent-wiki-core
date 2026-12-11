import { updateRelativeMarkdownLinks } from "../../src/note/file/links/rules.ts";

const linearGrowthSlack = 4;
const growthSamples = 7;

function fastestRelativeLinkUpdateMs(body: string, batch: number): number {
  let fastest = Number.POSITIVE_INFINITY;
  for (let sample = 0; sample < growthSamples; sample += 1) {
    const started = performance.now();
    for (let call = 0; call < batch; call += 1) {
      updateRelativeMarkdownLinks(
        body,
        "wiki/inbox/growth.md",
        "wiki/projects/growth.md",
      );
    }
    fastest = Math.min(fastest, performance.now() - started);
  }
  return fastest;
}

export function relativeLinkGrowth(input: {
  readonly body: (size: number) => string;
  readonly smallSize: number;
  readonly largeSize: number;
  readonly batch: number;
}): {
  readonly smallSize: number;
  readonly largeSize: number;
  readonly growth: string;
} {
  const smallBody = input.body(input.smallSize);
  const largeBody = input.body(input.largeSize);
  fastestRelativeLinkUpdateMs(smallBody, 1);
  const smallMs = Math.max(
    fastestRelativeLinkUpdateMs(smallBody, input.batch),
    0.001,
  );
  const largeMs = fastestRelativeLinkUpdateMs(largeBody, input.batch);
  const ratio = largeMs / smallMs;
  const linearCeiling = (input.largeSize / input.smallSize) * linearGrowthSlack;
  return {
    smallSize: input.smallSize,
    largeSize: input.largeSize,
    growth:
      ratio < linearCeiling
        ? "linear"
        : `super-linear: ${String(input.largeSize / input.smallSize)}x the input took ${ratio.toFixed(1)}x the time (ceiling ${String(linearCeiling)}x). Repair: find the backtracking regex or rescanning loop in src/note/file/links, then rerun bun run test tests/note-file-links-refusals.test.ts`,
  };
}
