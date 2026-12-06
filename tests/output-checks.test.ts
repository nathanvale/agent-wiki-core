import { describe, expect, test } from "bun:test";
import {
  expectNoLeak,
  expectPlainCovers,
  type LeakValue,
  type PlainCoverageOptions,
} from "./support/output-checks.ts";

function captureError(run: () => void): Error {
  try {
    run();
  } catch (error) {
    if (error instanceof Error) return error;
    return new Error(String(error));
  }
  throw new Error("Expected helper to throw, but it passed.");
}

function expectErrorContaining(
  run: () => void,
  snippets: readonly string[],
): Error {
  const error = captureError(run);
  for (const snippet of snippets) {
    expect(error.message).toContain(snippet);
  }
  return error;
}

describe("expectNoLeak", () => {
  test("passes when no private value appears anywhere in the output", () => {
    const output =
      "Store summary for fixture wiki\nStore ID: 11111111-1111-4111-8111-111111111111\nCounts: 2 items, 2 item revisions, 1 push receipt";
    expectNoLeak(output, [
      "PRIVATE_ITEM_BODY_98765",
      { label: "locator", value: "chat:secret-locator-42" },
      { label: "phone", value: "+61400111222" },
      { label: "email", value: "ada.private@example.test" },
    ]);
  });

  test("fails when a value leaks, names which value leaked, and never prints the value in full", () => {
    const secret = "PRIVATE_REFLECTION_BODY_TOKEN_98765";
    const locator = "chat:secret-locator-42";
    const output = `line one\nleaked: ${secret}\nand ${locator}\nline four`;

    const error = expectErrorContaining(
      () =>
        expectNoLeak(
          output,
          [
            { label: "item text", value: secret },
            { label: "chat locator", value: locator },
          ],
          { context: "plain stdout" },
        ),
      ["plain stdout", "item text", "chat locator"],
    );
    expect(error.message).not.toContain(secret);
    expect(error.message).not.toContain(locator);
  });

  test("never prints short or ellipsis-shaped leaked values in full", () => {
    for (const secret of ["x", "ab", "abc", "ab...cd", "123456", "1234567"]) {
      const error = expectErrorContaining(
        () =>
          expectNoLeak(`prefix ${secret} suffix`, [
            { label: "short-token", value: secret },
          ]),
        ["short-token"],
      );
      expect(error.message).not.toContain(secret);
    }
  });

  test("refuses empty values list and empty string entries so checks cannot pass vacuously", () => {
    expectErrorContaining(
      () => expectNoLeak("clean output", []),
      ["at least one"],
    );
    expectErrorContaining(
      () => expectNoLeak("clean output", ["valid-secret", ""]),
      ["empty"],
    );
  });

  test("property check: every generated private value planted anywhere fails without printing the full value", () => {
    const makeEntry = (
      i: number,
    ): { readonly label: string; readonly value: string } => {
      const s = String(i);
      const templates: readonly [string, string][] = [
        [`item-text-${s}`, `PRIVATE_BODY_LINE_${s}_SECRET_PAYLOAD`],
        [`locator-${s}`, `chat:thread-${s}/msg-${String(i * 7 + 3)}`],
        [`phone-${s}`, `+61400${String(100000 + i * 97)}`],
        [`email-${s}`, `person.${s}.private@example.test`],
        [`meta-${s}`, `sec[${s}]...($token)`],
      ];
      const pair = templates[(i - 1) % templates.length];
      if (pair === undefined) throw new Error("Missing generator template.");
      return { label: pair[0], value: pair[1] };
    };

    const generated: LeakValue[] = Array.from({ length: 40 }, (_, index) =>
      makeEntry(index + 1),
    );

    const cleanOutput =
      "Header: clean\nBody: public summary line\nFooter: ok\n";
    expectNoLeak(cleanOutput, generated);

    for (const entry of generated) {
      if (typeof entry === "string") continue;
      for (const planted of [
        `${entry.value}\n${cleanOutput}`,
        `Header: clean\nMiddle ${entry.value} tail\nFooter: ok\n`,
        `${cleanOutput}${entry.value}`,
      ]) {
        const error = expectErrorContaining(
          () => expectNoLeak(planted, generated),
          [entry.label],
        );
        expect(error.message).not.toContain(entry.value);
      }
    }
  });
});

describe("expectPlainCovers", () => {
  test("passes when every non-omitted JSON field is shown and every plain line and token is grounded", () => {
    const json = {
      storeId: "11111111-1111-4111-8111-111111111111",
      storeExists: true,
      formatVersion: 3,
      counts: { items: 4, itemRevisions: 5, pushReceipts: 3 },
      readThrough: 5,
      hiddenInternalNote: "internal-only-value",
      waiting: [{ record: "person_waiting_example", itemCount: 1 }],
      coverage: [
        {
          source: "chat",
          record: "person_ada_example",
          coveredTo: "2026-11-12T00:00:00Z",
        },
      ],
    };
    const plain = [
      "Store ID: 11111111-1111-4111-8111-111111111111",
      "Format version: 3",
      "Counts: 4 items, 5 item revisions, 3 push receipts",
      "Read-through: 5",
      "Waiting records:",
      "  person_waiting_example: 1 item",
      "Coverage:",
      "  chat / person_ada_example: covered to 2026-11-12T00:00:00 UTC",
    ].join("\n");

    const options: PlainCoverageOptions = {
      omit: ["hiddenInternalNote", "storeExists"],
      format: {
        "coverage[].coveredTo": (value) =>
          typeof value === "string" && value.endsWith("Z")
            ? `${value.slice(0, -1)} UTC`
            : String(value),
      },
    };

    expectPlainCovers(json, plain, options);
  });

  test("fails on a dropped number field even when its digits appear inside another number or date", () => {
    expectErrorContaining(
      () =>
        expectPlainCovers(
          { formatVersion: 3, readThrough: 30, windowStart: "2026-03-01" },
          "Read-through: 30\nWindow start: 2026-03-01",
        ),
      ["formatVersion"],
    );
  });

  test("fails when plain output invents a line, invents a data token, or leaves an empty section header", () => {
    const json = {
      chapterKey: "2026-04",
      counts: { items: 4 },
      records: [{ record: "person_ada_example" }],
    };
    const base =
      "Chapter: 2026-04\nCounts: 4 items\nRecord: person_ada_example";
    const cases: readonly [string, string][] = [
      [`${base}\nInvented label: phantom text`, "Invented label: phantom text"],
      [
        "Chapter: 2026-04\nCounts: 4 items, 99 ghosts\nRecord: person_ada_example",
        "99",
      ],
      [
        "Chapter: 2026-04\nCounts: 4 items\nRecord: person_ada_example, person_ghost_example",
        "person_ghost_example",
      ],
      [`${base}\nCoverage gaps:`, "Coverage gaps:"],
    ];
    for (const [plain, snippet] of cases) {
      expectErrorContaining(() => expectPlainCovers(json, plain), [snippet]);
    }
  });

  test("fails when plain shows a value from an omitted field or when JSON has zero checkable fields", () => {
    expectErrorContaining(
      () =>
        expectPlainCovers(
          { visible: "shown-value", secret: "omitted_record_id" },
          "Visible: shown-value (omitted_record_id)",
          { omit: ["secret"] },
        ),
      ["omitted_record_id"],
    );
    expectErrorContaining(
      () =>
        expectPlainCovers({ flag: true, empty: null }, "Status: ok", {
          omit: ["flag", "empty"],
        }),
      ["no checkable"],
    );
  });

  test("fails when two fields share a value that appears only once in plain output", () => {
    expectErrorContaining(
      () =>
        expectPlainCovers(
          {
            counts: { items: 0, itemRevisions: 0, pushReceipts: 0 },
            readThrough: 0,
          },
          "Read-through: 0",
        ),
      [
        "counts.items",
        "counts.itemRevisions",
        "counts.pushReceipts",
        "readThrough",
      ],
    );
    expectErrorContaining(
      () =>
        expectPlainCovers(
          {
            nowFiled: ["person_ada_example"],
            records: [{ record: "person_ada_example" }],
          },
          "Now filed: person_ada_example.",
        ),
      ["records[].record", "nowFiled[]"],
    );
    expectPlainCovers(
      {
        counts: { items: 0, itemRevisions: 0 },
        nowFiled: ["person_ada_example"],
        records: [{ record: "person_ada_example" }],
      },
      "Counts: 0 items, 0 item revisions\nNow filed: person_ada_example.\n  person_ada_example: filed",
    );
  });

  test("refuses boolean and null fields that are neither formatted nor omitted", () => {
    const refused: readonly [Record<string, unknown>, readonly string[]][] = [
      [
        { storeId: "store-1", storeExists: true },
        ["storeExists", "format", "omit"],
      ],
      [
        { storeId: "store-1", latestPush: null },
        ["latestPush", "format", "omit"],
      ],
      [
        { storeId: "store-1", details: { active: false, closedAt: null } },
        ["details.active", "details.closedAt"],
      ],
    ];
    for (const [json, snippets] of refused) {
      expectErrorContaining(
        () => expectPlainCovers(json, "Store ID: store-1"),
        snippets,
      );
    }

    expectPlainCovers(
      {
        storeId: "store-1",
        storeExists: false,
        latestPush: null,
        hiddenFlag: true,
      },
      ["Store ID: store-1", "Store: none", "Latest push: none"].join("\n"),
      {
        omit: ["hiddenFlag"],
        format: {
          storeExists: (value) => (value === false ? "Store: none" : ""),
          latestPush: (value) => (value === null ? "Latest push: none" : ""),
        },
      },
    );
  });

  test("fails on a dropped number whose digits appear as a decimal fragment, while accepting sentence punctuation", () => {
    expectErrorContaining(
      () => expectPlainCovers({ count: 4, ratio: 4.5 }, "Ratio: 4.5"),
      ["count"],
    );
    expectErrorContaining(
      () => expectPlainCovers({ count: 5, ratio: 4.5 }, "Ratio: 4.5"),
      ["count"],
    );
    for (let whole = 1; whole <= 5; whole += 1) {
      const frac = whole + 2;
      const ratio = Number(`${String(whole)}.${String(frac)}`);
      const plain = `Ratio: ${String(ratio)}`;
      expectErrorContaining(
        () => expectPlainCovers({ count: whole, ratio }, plain),
        ["count"],
      );
      expectErrorContaining(
        () => expectPlainCovers({ part: frac, ratio }, plain),
        ["part"],
      );
    }
    expectPlainCovers({ count: 4, ratio: 4.5 }, "Count: 4\nRatio: 4.5");
    expectPlainCovers({ count: 4 }, "Count: 4.");
    expectPlainCovers({ count: 4 }, "Count: 4. Done");
    expectPlainCovers({ count: 4 }, "Count: 4, ok");
  });

  test("refuses empty string fields that are neither formatted nor omitted", () => {
    expectErrorContaining(
      () => expectPlainCovers({ label: "", count: 1 }, "Count: 1"),
      ["label", "format", "omit", "Repair:"],
    );
    expectErrorContaining(
      () => expectPlainCovers({ count: 1, details: { note: "" } }, "Count: 1"),
      ["details.note", "format", "omit", "Repair:"],
    );
    expectPlainCovers({ label: "", count: 1 }, "Count: 1", { omit: ["label"] });
    expectPlainCovers({ label: "", count: 1 }, "Label: none\nCount: 1", {
      format: {
        label: (value) => (value === "" ? "Label: none" : String(value)),
      },
    });
  });

  test("refuses NaN and infinite number fields with path and Repair", () => {
    const nonFiniteValues = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];
    for (const value of nonFiniteValues) {
      expectErrorContaining(
        () => expectPlainCovers({ label: "ok", count: value }, "Label: ok"),
        ["count", "Repair:"],
      );
      expectErrorContaining(
        () =>
          expectPlainCovers(
            { label: "ok", metrics: { score: value } },
            "Label: ok",
          ),
        ["metrics.score", "Repair:"],
      );
    }
    expectPlainCovers({ label: "ok", count: Number.NaN }, "Label: ok", {
      omit: ["count"],
    });
  });

  test("requires distinct non-overlapping occurrences across match kinds", () => {
    expectErrorContaining(
      () => expectPlainCovers({ count: 7, label: "7" }, "Count: 7"),
      ["count", "label"],
    );
    for (let value = 1; value <= 6; value += 1) {
      const text = String(value);
      expectErrorContaining(
        () =>
          expectPlainCovers({ count: value, label: text }, `Count: ${text}`),
        ["count", "label"],
      );
      expectPlainCovers(
        { count: value, label: text },
        `Count: ${text}\nLabel: ${text}`,
      );
    }
    expectPlainCovers({ count: 7, label: "7" }, "Label: 7\nCode: 7a");
  });

  test("property check: duplicate-value fields require distinct occurrences and unformatted booleans or nulls are refused", () => {
    for (let count = 2; count <= 5; count += 1) {
      const value = count * 11;
      const numericJson: Record<string, number> = {};
      const allLines: string[] = [];
      const paths: string[] = [];
      for (let fieldIndex = 0; fieldIndex < count; fieldIndex += 1) {
        const key = `metric_${String(fieldIndex)}`;
        numericJson[key] = value;
        paths.push(key);
        allLines.push(`Metric ${String(fieldIndex)}: ${String(value)}`);
      }

      expectPlainCovers(numericJson, allLines.join("\n"));
      expectErrorContaining(
        () =>
          expectPlainCovers(
            numericJson,
            allLines.slice(0, count - 1).join("\n"),
          ),
        paths,
      );
    }

    const unhandledCases: readonly [string, Record<string, unknown>][] = [
      ["flag", { label: "ok", flag: true }],
      ["flag", { label: "ok", flag: false }],
      ["empty", { label: "ok", empty: null }],
      ["nested.flag", { label: "ok", nested: { flag: true } }],
      ["nested.empty", { label: "ok", nested: { empty: null } }],
    ];
    for (const [path, json] of unhandledCases) {
      expectErrorContaining(
        () => expectPlainCovers(json, "Label: ok"),
        [path, "format", "omit"],
      );
    }
  });

  test("property check: dropping any rendered field or inventing any extra field turns the helper red", () => {
    for (let index = 1; index <= 12; index += 1) {
      const day = String(index).padStart(2, "0");
      const json = {
        window: {
          firstLocalDate: `2026-${day}-01`,
          lastLocalDate: `2026-${day}-28`,
          timeZone: "Europe/Lisbon",
        },
        chapterKey: `2026-${day}`,
        counts: { items: index * 10 + 1, receipts: index * 10 + 2 },
        records: [
          {
            record: `person_member_${String(index)}`,
            locator: `chat:item-${String(index)}`,
          },
        ],
        omittedField: `internal_only_${String(index)}`,
      };
      const lines: readonly [string, string][] = [
        ["window.firstLocalDate", `Start: ${json.window.firstLocalDate}`],
        ["window.lastLocalDate", `End: ${json.window.lastLocalDate}`],
        ["window.timeZone", `Zone: ${json.window.timeZone}`],
        ["chapterKey", `Chapter: ${json.chapterKey}`],
        ["counts.items", `Items: ${String(json.counts.items)}`],
        ["counts.receipts", `Receipts: ${String(json.counts.receipts)}`],
        ["records[].record", `Record: ${json.records[0]?.record ?? ""}`],
        ["records[].locator", `Locator: ${json.records[0]?.locator ?? ""}`],
      ];
      const fullPlain = lines.map(([, text]) => text).join("\n");
      const options: PlainCoverageOptions = { omit: ["omittedField"] };
      expectPlainCovers(json, fullPlain, options);

      for (let dropIndex = 0; dropIndex < lines.length; dropIndex += 1) {
        const dropped = lines[dropIndex];
        if (dropped === undefined) continue;
        const partialPlain = lines
          .filter((_, lineIndex) => lineIndex !== dropIndex)
          .map(([, text]) => text)
          .join("\n");
        expectErrorContaining(
          () => expectPlainCovers(json, partialPlain, options),
          [dropped[0]],
        );
      }

      for (const invented of [
        `Extra line: invented-${String(index)}`,
        `Phantom record: person_phantom_${String(index)}`,
        `Phantom date: 2099-${day}-15`,
        `Phantom count: ${String(index * 100 + 77)}`,
        "Phantom section:",
      ]) {
        expect(
          captureError(() =>
            expectPlainCovers(json, `${fullPlain}\n${invented}`, options),
          ).message.length,
        ).toBeGreaterThan(0);
      }
    }
  });
});
