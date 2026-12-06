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

describe("expectNoLeak", () => {
  test("passes when no private value appears anywhere in the output", () => {
    const output = [
      "Store summary for fixture wiki",
      "Store ID: 11111111-1111-4111-8111-111111111111",
      "Counts: 2 items, 2 item revisions, 1 push receipt",
    ].join("\n");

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

    const error = captureError(() => {
      expectNoLeak(
        output,
        [
          { label: "item text", value: secret },
          { label: "chat locator", value: locator },
        ],
        { context: "plain stdout" },
      );
    });

    expect(error.message).toContain("plain stdout");
    expect(error.message).toContain("item text");
    expect(error.message).toContain("chat locator");
    expect(error.message).not.toContain(secret);
    expect(error.message).not.toContain(locator);
  });

  test("never prints short or ellipsis-shaped leaked values in full", () => {
    const trickyValues = ["x", "ab", "abc", "ab...cd", "123456", "1234567"];
    for (const secret of trickyValues) {
      const error = captureError(() => {
        expectNoLeak(`prefix ${secret} suffix`, [
          { label: "short-token", value: secret },
        ]);
      });
      expect(error.message).toContain("short-token");
      expect(error.message).not.toContain(secret);
    }
  });

  test("refuses empty values list and empty string entries so checks cannot pass vacuously", () => {
    const emptyListError = captureError(() => {
      expectNoLeak("clean output", []);
    });
    expect(emptyListError.message).toContain("at least one");

    const emptyEntryError = captureError(() => {
      expectNoLeak("clean output", ["valid-secret", ""]);
    });
    expect(emptyEntryError.message).toContain("empty");
  });

  test("property check: every generated private value planted anywhere fails without printing the full value", () => {
    const kinds = [
      (i: number) => ({
        label: `item-text-${String(i)}`,
        value: `PRIVATE_BODY_LINE_${String(i)}_SECRET_PAYLOAD`,
      }),
      (i: number) => ({
        label: `locator-${String(i)}`,
        value: `chat:thread-${String(i)}/msg-${String(i * 7 + 3)}`,
      }),
      (i: number) => ({
        label: `phone-${String(i)}`,
        value: `+61400${String(100000 + i * 97)}`,
      }),
      (i: number) => ({
        label: `email-${String(i)}`,
        value: `person.${String(i)}.private@example.test`,
      }),
      (i: number) => ({
        label: `meta-${String(i)}`,
        value: `sec[${String(i)}]...($token)`,
      }),
    ] as const;

    const generated: LeakValue[] = Array.from({ length: 40 }, (_, index) => {
      const factory = kinds[index % kinds.length];
      if (factory === undefined) {
        throw new Error("Missing generator factory.");
      }
      return factory(index + 1);
    });

    const cleanOutput =
      "Header: clean\nBody: public summary line\nFooter: ok\n";
    expectNoLeak(cleanOutput, generated);

    for (let index = 0; index < generated.length; index += 1) {
      const entry = generated[index];
      if (entry === undefined || typeof entry === "string") continue;
      const placements = [
        `${entry.value}\n${cleanOutput}`,
        `Header: clean\nMiddle ${entry.value} tail\nFooter: ok\n`,
        `${cleanOutput}${entry.value}`,
      ];
      for (const planted of placements) {
        const error = captureError(() => {
          expectNoLeak(planted, generated);
        });
        expect(error.message).toContain(entry.label);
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
    const json = {
      formatVersion: 3,
      readThrough: 30,
      windowStart: "2026-03-01",
    };
    const plain = ["Read-through: 30", "Window start: 2026-03-01"].join("\n");

    const error = captureError(() => {
      expectPlainCovers(json, plain);
    });
    expect(error.message).toContain("formatVersion");
  });

  test("fails when plain output invents a line, invents a data token, or leaves an empty section header", () => {
    const json = {
      chapterKey: "2026-04",
      counts: { items: 4 },
      records: [{ record: "person_ada_example" }],
    };

    const inventedLineError = captureError(() => {
      expectPlainCovers(
        json,
        [
          "Chapter: 2026-04",
          "Counts: 4 items",
          "Record: person_ada_example",
          "Invented label: phantom text",
        ].join("\n"),
      );
    });
    expect(inventedLineError.message).toContain("Invented label: phantom text");

    const inventedNumberError = captureError(() => {
      expectPlainCovers(
        json,
        [
          "Chapter: 2026-04",
          "Counts: 4 items, 99 ghosts",
          "Record: person_ada_example",
        ].join("\n"),
      );
    });
    expect(inventedNumberError.message).toContain("99");

    const inventedRecordError = captureError(() => {
      expectPlainCovers(
        json,
        [
          "Chapter: 2026-04",
          "Counts: 4 items",
          "Record: person_ada_example, person_ghost_example",
        ].join("\n"),
      );
    });
    expect(inventedRecordError.message).toContain("person_ghost_example");

    const orphanHeaderError = captureError(() => {
      expectPlainCovers(
        json,
        [
          "Chapter: 2026-04",
          "Counts: 4 items",
          "Record: person_ada_example",
          "Coverage gaps:",
        ].join("\n"),
      );
    });
    expect(orphanHeaderError.message).toContain("Coverage gaps:");
  });

  test("fails when plain shows a value from an omitted field or when JSON has zero checkable fields", () => {
    const omittedLeakError = captureError(() => {
      expectPlainCovers(
        { visible: "shown-value", secret: "omitted_record_id" },
        "Visible: shown-value (omitted_record_id)",
        { omit: ["secret"] },
      );
    });
    expect(omittedLeakError.message).toContain("omitted_record_id");

    const emptyJsonError = captureError(() => {
      expectPlainCovers({ flag: true, empty: null }, "Status: ok", {
        omit: ["flag", "empty"],
      });
    });
    expect(emptyJsonError.message).toContain("no checkable");
  });

  test("fails when two fields share a value that appears only once in plain output", () => {
    const duplicateNumberError = captureError(() => {
      expectPlainCovers(
        {
          counts: { items: 0, itemRevisions: 0, pushReceipts: 0 },
          readThrough: 0,
        },
        "Read-through: 0",
      );
    });
    expect(duplicateNumberError.message).toContain("counts.items");
    expect(duplicateNumberError.message).toContain("counts.itemRevisions");
    expect(duplicateNumberError.message).toContain("counts.pushReceipts");
    expect(duplicateNumberError.message).toContain("readThrough");

    const duplicateIdentifierError = captureError(() => {
      expectPlainCovers(
        {
          nowFiled: ["person_ada_example"],
          records: [{ record: "person_ada_example" }],
        },
        "Now filed: person_ada_example.",
      );
    });
    expect(duplicateIdentifierError.message).toContain("records[].record");
    expect(duplicateIdentifierError.message).toContain("nowFiled[]");

    expectPlainCovers(
      {
        counts: { items: 0, itemRevisions: 0 },
        nowFiled: ["person_ada_example"],
        records: [{ record: "person_ada_example" }],
      },
      [
        "Counts: 0 items, 0 item revisions",
        "Now filed: person_ada_example.",
        "  person_ada_example: filed",
      ].join("\n"),
    );
  });

  test("refuses boolean and null fields that are neither formatted nor omitted", () => {
    const booleanError = captureError(() => {
      expectPlainCovers(
        { storeId: "store-1", storeExists: true },
        "Store ID: store-1",
      );
    });
    expect(booleanError.message).toContain("storeExists");
    expect(booleanError.message).toContain("format");
    expect(booleanError.message).toContain("omit");

    const nullError = captureError(() => {
      expectPlainCovers(
        { storeId: "store-1", latestPush: null },
        "Store ID: store-1",
      );
    });
    expect(nullError.message).toContain("latestPush");
    expect(nullError.message).toContain("format");
    expect(nullError.message).toContain("omit");

    const nestedError = captureError(() => {
      expectPlainCovers(
        {
          storeId: "store-1",
          details: { active: false, closedAt: null },
        },
        "Store ID: store-1",
      );
    });
    expect(nestedError.message).toContain("details.active");
    expect(nestedError.message).toContain("details.closedAt");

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

      const shortError = captureError(() => {
        expectPlainCovers(numericJson, allLines.slice(0, count - 1).join("\n"));
      });
      for (const path of paths) {
        expect(shortError.message).toContain(path);
      }
    }

    const unhandledCases: readonly {
      readonly path: string;
      readonly json: Record<string, unknown>;
    }[] = [
      { path: "flag", json: { label: "ok", flag: true } },
      { path: "flag", json: { label: "ok", flag: false } },
      { path: "empty", json: { label: "ok", empty: null } },
      { path: "nested.flag", json: { label: "ok", nested: { flag: true } } },
      { path: "nested.empty", json: { label: "ok", nested: { empty: null } } },
    ];
    for (const entry of unhandledCases) {
      const error = captureError(() => {
        expectPlainCovers(entry.json, "Label: ok");
      });
      expect(error.message).toContain(entry.path);
      expect(error.message).toContain("format");
      expect(error.message).toContain("omit");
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
        counts: {
          items: index * 10 + 1,
          receipts: index * 10 + 2,
        },
        records: [
          {
            record: `person_member_${String(index)}`,
            locator: `chat:item-${String(index)}`,
          },
        ],
        omittedField: `internal_only_${String(index)}`,
      };
      const lines = [
        {
          path: "window.firstLocalDate",
          text: `Start: ${json.window.firstLocalDate}`,
        },
        {
          path: "window.lastLocalDate",
          text: `End: ${json.window.lastLocalDate}`,
        },
        {
          path: "window.timeZone",
          text: `Zone: ${json.window.timeZone}`,
        },
        {
          path: "chapterKey",
          text: `Chapter: ${json.chapterKey}`,
        },
        {
          path: "counts.items",
          text: `Items: ${String(json.counts.items)}`,
        },
        {
          path: "counts.receipts",
          text: `Receipts: ${String(json.counts.receipts)}`,
        },
        {
          path: "records[].record",
          text: `Record: ${json.records[0]?.record ?? ""}`,
        },
        {
          path: "records[].locator",
          text: `Locator: ${json.records[0]?.locator ?? ""}`,
        },
      ];
      const fullPlain = lines.map((entry) => entry.text).join("\n");
      const options: PlainCoverageOptions = { omit: ["omittedField"] };

      expectPlainCovers(json, fullPlain, options);

      for (let dropIndex = 0; dropIndex < lines.length; dropIndex += 1) {
        const dropped = lines[dropIndex];
        if (dropped === undefined) continue;
        const partialPlain = lines
          .filter((_, lineIndex) => lineIndex !== dropIndex)
          .map((entry) => entry.text)
          .join("\n");
        const error = captureError(() => {
          expectPlainCovers(json, partialPlain, options);
        });
        expect(error.message).toContain(dropped.path);
      }

      const inventions = [
        `Extra line: invented-${String(index)}`,
        `Phantom record: person_phantom_${String(index)}`,
        `Phantom date: 2099-${day}-15`,
        `Phantom count: ${String(index * 100 + 77)}`,
        "Phantom section:",
      ];
      for (const invented of inventions) {
        const error = captureError(() => {
          expectPlainCovers(json, `${fullPlain}\n${invented}`, options);
        });
        expect(error.message.length).toBeGreaterThan(0);
      }
    }
  });
});
