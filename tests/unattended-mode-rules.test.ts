import { describe, expect, test } from "bun:test";
import {
  ownerRequiredFor,
  ownWordsBatchNeedsOwner,
  pushModeOf,
} from "../src/ingestion/push-mode/rules.ts";
import type { PushMode } from "../src/ingestion/push-mode/rules.ts";
import {
  ownerRequiredRefusal,
  unattendedModeOf,
} from "../src/shared/unattended/rules.ts";

const variable = "WIKI_UNATTENDED";

function generatedValues(): readonly string[] {
  const values: string[] = [];
  for (let code = 0; code < 0x80; code += 1) {
    values.push(String.fromCodePoint(code));
  }
  let seed = 438;
  for (let index = 0; index < 64; index += 1) {
    let text = "";
    const length = 1 + (index % 7);
    for (let at = 0; at < length; at += 1) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      text += String.fromCodePoint(0x20 + (seed % 0x2fe0));
    }
    values.push(text);
  }
  return [...values, "0", "false", "no", "off", " ", "1"];
}

describe("unattended mode rules", () => {
  test("the option alone, the variable alone, both, neither and an empty variable each give their own tag", () => {
    expect(unattendedModeOf({ option: true, environment: {} })).toEqual({
      kind: "unattended",
      setBy: "option",
    });
    expect(
      unattendedModeOf({ option: undefined, environment: { [variable]: "1" } }),
    ).toEqual({ kind: "unattended", setBy: "environment" });
    expect(
      unattendedModeOf({ option: true, environment: { [variable]: "1" } }),
    ).toEqual({ kind: "unattended", setBy: "option" });
    expect(unattendedModeOf({ option: undefined, environment: {} })).toEqual({
      kind: "attended",
    });
    expect(
      unattendedModeOf({ option: false, environment: { [variable]: "" } }),
    ).toEqual({ kind: "attended" });
    expect(
      unattendedModeOf({
        option: undefined,
        environment: { [variable]: undefined },
      }),
    ).toEqual({ kind: "attended" });
  });

  test("every non-empty variable value sets unattended mode, so nothing in the variable turns it off", () => {
    const values = generatedValues();
    expect(values.length).toBe(198);
    const attended = values.filter(
      (value) =>
        unattendedModeOf({
          option: undefined,
          environment: { [variable]: value },
        }).kind === "attended",
    );
    expect(attended).toEqual([]);
  });

  test("an inherited prototype property is not the variable", () => {
    const prototype: Record<string, string> = { [variable]: "1" };
    const environment: Record<string, string | undefined> = {};
    Object.setPrototypeOf(environment, prototype);
    expect(unattendedModeOf({ option: undefined, environment })).toEqual({
      kind: "attended",
    });
  });

  test("the refusal message names what set the mode and ends in the repair", () => {
    expect(
      ownerRequiredRefusal("ingestion-batch push --erase", {
        kind: "unattended",
        setBy: "option",
      }),
    ).toBe(
      "ingestion-batch push --erase needs the owner, and the --unattended option marks this run as unattended. Repair: Run this with the owner present.",
    );
    expect(
      ownerRequiredRefusal("ingestion-batch push --erase", {
        kind: "unattended",
        setBy: "environment",
      }),
    ).toBe(
      "ingestion-batch push --erase needs the owner, and the WIKI_UNATTENDED environment variable marks this run as unattended. Repair: Run this with the owner present.",
    );
  });
});

describe("push mode rules", () => {
  const modes: readonly (readonly [PushMode, boolean])[] = [
    [{ kind: "batch", path: "batch.json" }, false],
    [{ kind: "erase", path: "erase.json" }, true],
    [{ kind: "resume-erase", requestId: "request-1" }, true],
  ];

  test("ownerRequiredFor refuses exactly the erase and resume-erase modes", () => {
    expect(
      modes.map(([mode]) => [mode.kind, ownerRequiredFor(mode)] as const),
    ).toEqual(modes.map(([mode, expected]) => [mode.kind, expected] as const));
  });

  test("the three mode options parse once into one tagged mode", () => {
    expect(
      pushModeOf({ batch: "b.json", erase: undefined, resumeErase: undefined }),
    ).toEqual({ kind: "batch", path: "b.json" });
    expect(
      pushModeOf({ batch: undefined, erase: "e.json", resumeErase: undefined }),
    ).toEqual({ kind: "erase", path: "e.json" });
    expect(
      pushModeOf({ batch: undefined, erase: undefined, resumeErase: "r-1" }),
    ).toEqual({ kind: "resume-erase", requestId: "r-1" });
    expect(
      pushModeOf({
        batch: undefined,
        erase: undefined,
        resumeErase: undefined,
      }),
    ).toBeUndefined();
  });

  test("ownWordsBatchNeedsOwner is true only for a batch from the declared own-words source", () => {
    expect(
      ownWordsBatchNeedsOwner({
        batchSource: "reflection",
        ownWordsSource: "reflection",
      }),
    ).toBe(true);
    expect(
      ownWordsBatchNeedsOwner({
        batchSource: "chat",
        ownWordsSource: "reflection",
      }),
    ).toBe(false);
    expect(
      ownWordsBatchNeedsOwner({
        batchSource: "reflection",
        ownWordsSource: undefined,
      }),
    ).toBe(false);
  });
});
