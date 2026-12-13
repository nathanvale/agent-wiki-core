import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  commandTimeoutMilliseconds,
  testTimeoutBufferMilliseconds,
} from "../scripts/test-timeout.ts";

const testRunSetting = z.object({
  testRun: z.object({ testTimeoutMilliseconds: z.number() }),
});

test("package.json testRun.testTimeoutMilliseconds is one command timeout plus the buffer, so a test that runs one command outlasts it", () => {
  const manifest: unknown = JSON.parse(
    readFileSync(join(import.meta.dir, "../package.json"), "utf8"),
  );
  const parsed = testRunSetting.safeParse(manifest);
  expect(
    parsed.success ? parsed.data.testRun.testTimeoutMilliseconds : null,
    "Repair: set package.json testRun.testTimeoutMilliseconds to commandTimeoutMilliseconds plus testTimeoutBufferMilliseconds from scripts/test-timeout.ts.",
  ).toBe(15_000);
  expect(commandTimeoutMilliseconds + testTimeoutBufferMilliseconds).toBe(
    15_000,
  );
});
