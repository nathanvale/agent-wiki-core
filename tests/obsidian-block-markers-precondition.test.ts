import { describe, expect, test } from "bun:test";
import {
  fixedRouteCase,
  fixtureRouteWriter,
  generatedRouteCase,
  routeFailures,
  routeKinds,
  runRoute,
  surfaceStepsWithoutPrecondition,
} from "./support/block-marker-routes.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const routeSeed = 185;
const generatedRouteCount = 24;

describe("block markers check 3: the one precondition refuses every route that removes unchecked bytes", () => {
  for (const kind of routeKinds) {
    test(
      `block markers check 3: ${kind} is refused naming the key with the note's bytes unchanged`,
      async () => {
        const run = await runRoute(fixtureRouteWriter(), fixedRouteCase(kind));
        expect(routeFailures(run)).toEqual([]);
      },
      testTimeoutForCommands(4),
    );
  }

  test(
    `block markers check 3: ${String(generatedRouteCount)} generated routes (seed ${String(routeSeed)}) are each refused naming the key with the note's bytes unchanged`,
    async () => {
      const failures: string[] = [];
      for (let index = 0; index < generatedRouteCount; index += 1) {
        const run = await runRoute(
          fixtureRouteWriter(),
          generatedRouteCase(routeSeed, index),
        );
        failures.push(...routeFailures(run));
      }
      expect(failures).toEqual([]);
    },
    testTimeoutForCommands(generatedRouteCount * 3),
  );

  for (const kind of routeKinds) {
    test(
      `block markers check 3 negative control: without the precondition, ${kind} removes the owner's bytes and the check fails`,
      async () => {
        const run = await runRoute(
          surfaceStepsWithoutPrecondition,
          fixedRouteCase(kind),
        );
        const failures = routeFailures(run);
        expect(failures.join("\n")).toContain("the note's bytes changed");
        expect(failures.join("\n")).toContain("the write was not refused");
      },
      testTimeoutForCommands(4),
    );
  }
});
