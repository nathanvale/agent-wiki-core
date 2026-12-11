import { describe, expect, test } from "bun:test";
import {
  commandTimeoutMilliseconds,
  testTimeoutBufferMilliseconds,
  withTestTimeout,
} from "../scripts/test-timeout.ts";

const defaultTimeout = String(
  commandTimeoutMilliseconds + testTimeoutBufferMilliseconds,
);
const otherArgs = [[], ["tests/cli.test.ts"], ["--bail=3"], ["-t", "name"]];
const explicitTimeouts = [["--timeout", "60000"], ["--timeout=60000"]];

describe("withTestTimeout", () => {
  test("the default timeout outlasts the command timeout", () => {
    expect(Number(defaultTimeout)).toBeGreaterThan(commandTimeoutMilliseconds);
  });

  test("the default timeout is 15000 ms", () => {
    expect(withTestTimeout([])).toEqual(["--timeout", "15000"]);
  });

  test("an option that only starts with --timeout still gets the default", () => {
    expect(withTestTimeout(["--timeout-ms=1"])).toEqual([
      "--timeout",
      "15000",
      "--timeout-ms=1",
    ]);
  });

  test.each(otherArgs)("adds the default timeout before %p", (...args) => {
    expect(withTestTimeout(args)).toEqual([
      "--timeout",
      defaultTimeout,
      ...args,
    ]);
  });

  for (const explicit of explicitTimeouts) {
    for (const before of otherArgs) {
      const args = [...before, ...explicit];
      test(`keeps an explicit timeout in ${JSON.stringify(args)}`, () => {
        expect(withTestTimeout(args)).toEqual(args);
      });
    }
  }
});
