import { describe, expect, test } from "bun:test";
import type { CommandDeclaration } from "agent-cli-kernel";
import { wikiHelpFor } from "agent-wiki-core/commands";

const nineConsumerRoutes: readonly (readonly [string, ...string[]])[] = [
  ["tasks", "list"],
  ["capture", "triage"],
  ["record", "find"],
  ["review", "queue"],
  ["digest", "show"],
  ["agenda", "today"],
  ["links", "audit"],
  ["archive", "scan"],
  ["metrics", "print"],
];

const singleTaskCommands: readonly Pick<CommandDeclaration, "route">[] = [
  { route: ["tasks", "list"] },
];

function invokeRaw(cli: unknown, options: unknown): unknown {
  return Reflect.apply(wikiHelpFor, undefined, [cli, options]);
}

function withTaskStart(start: unknown): unknown {
  return invokeRaw("custom-wiki", { commands: singleTaskCommands, start });
}

function withTaskEntry(entry: unknown): unknown {
  return withTaskStart({ mode: "replace", entries: [entry] });
}

describe("wikiHelpFor start policy isolated guard refusals", () => {
  test("refuses unmounted consumer route in options.start.entries with Repair", () => {
    expect(() =>
      wikiHelpFor("custom-wiki", {
        commands: singleTaskCommands,
        start: {
          mode: "prepend",
          entries: [
            { route: ["capture", "triage"], summary: "Review captures." },
          ],
        },
      }),
    ).toThrow(/capture triage.*not mounted.*Repair:/s);
  });

  test("refuses duplicate consumer route in options.start.entries with Repair", () => {
    expect(() =>
      wikiHelpFor("custom-wiki", {
        commands: singleTaskCommands,
        start: {
          mode: "replace",
          entries: [
            { route: ["tasks", "list"], summary: "First entry." },
            {
              route: ["tasks", "list"],
              args: "--status open",
              summary: "Duplicate route.",
            },
          ],
        },
      }),
    ).toThrow(/duplicate route "tasks list".*Repair:/s);
  });

  test("refuses empty entries and 9 entries in options.start with Repair", () => {
    expect(() => withTaskStart({ mode: "prepend", entries: [] })).toThrow(
      /entries must be a non-empty array.*Repair:/s,
    );

    expect(() =>
      invokeRaw("custom-wiki", {
        commands: nineConsumerRoutes.map((route) => ({ route })),
        start: {
          mode: "replace",
          entries: nineConsumerRoutes.map((route, index) => ({
            route,
            summary: `Entry ${String(index + 1)}.`,
          })),
        },
      }),
    ).toThrow(/at most 8 items.*Repair:/s);
  });

  test("refuses invalid args in options.start.entries one guard at a time with Repair", () => {
    const cases: readonly {
      readonly label: string;
      readonly args: unknown;
      readonly expected: RegExp;
    }[] = [
      {
        label: "empty args",
        args: "",
        expected: /args.*trimmed and non-empty.*Repair:/s,
      },
      {
        label: "leading whitespace",
        args: " --open",
        expected: /args.*trimmed and non-empty.*Repair:/s,
      },
      {
        label: "trailing whitespace",
        args: "--open ",
        expected: /args.*trimmed and non-empty.*Repair:/s,
      },
      {
        label: "control character",
        args: "--open\u0007",
        expected: /args.*control or format.*Repair:/s,
      },
      {
        label: "format character",
        args: "--open\u200b",
        expected: /args.*control or format.*Repair:/s,
      },
      {
        label: "non-string args",
        args: 42,
        expected: /args must be a string or undefined.*Repair:/s,
      },
    ];
    for (const item of cases) {
      expect(
        () =>
          withTaskEntry({
            route: ["tasks", "list"],
            args: item.args,
            summary: "List tasks.",
          }),
        item.label,
      ).toThrow(item.expected);
    }
  });

  test("accepts 120-char rendered command and refuses 121-char rendered command naming options.start.entries", () => {
    const prefixLength = "custom-wiki tasks list ".length;
    const built = wikiHelpFor("custom-wiki", {
      commands: singleTaskCommands,
      start: {
        mode: "replace",
        entries: [
          {
            route: ["tasks", "list"],
            args: "a".repeat(120 - prefixLength),
            summary: "Boundary 120 chars.",
          },
        ],
      },
    });
    expect(built.agentStart?.commands[0]?.command.length).toBe(120);

    expect(() =>
      wikiHelpFor("custom-wiki", {
        commands: singleTaskCommands,
        start: {
          mode: "replace",
          entries: [
            {
              route: ["tasks", "list"],
              args: "a".repeat(121 - prefixLength),
              summary: "Over 120 chars.",
            },
          ],
        },
      }),
    ).toThrow(
      /options\.start\.entries\[0\].*exceeds 120 characters \(121\).*Repair:.*shorten args/s,
    );
  });

  test("accepts 160-char entry summary and refuses 161-char, blank, untrimmed, or control-char summaries", () => {
    const built = wikiHelpFor("custom-wiki", {
      commands: singleTaskCommands,
      start: {
        mode: "replace",
        entries: [{ route: ["tasks", "list"], summary: "s".repeat(160) }],
      },
    });
    expect(built.agentStart?.commands[0]?.summary.length).toBe(160);

    const cases: readonly {
      readonly label: string;
      readonly summary: string;
      readonly expected: RegExp;
    }[] = [
      {
        label: "161 chars",
        summary: "s".repeat(161),
        expected: /at most 160 characters.*Repair:/s,
      },
      {
        label: "blank summary",
        summary: "",
        expected: /summary must be trimmed and non-empty.*Repair:/s,
      },
      {
        label: "untrimmed summary",
        summary: " List tasks. ",
        expected: /summary must be trimmed and non-empty.*Repair:/s,
      },
      {
        label: "control char summary",
        summary: "List\ntasks.",
        expected: /control or format.*Repair:/s,
      },
    ];
    for (const item of cases) {
      expect(
        () =>
          withTaskEntry({ route: ["tasks", "list"], summary: item.summary }),
        item.label,
      ).toThrow(item.expected);
    }
  });

  test("refuses invalid start.mode values including defaults and append with Repair", () => {
    const validEntry = { route: ["tasks", "list"], summary: "List tasks." };
    for (const mode of ["defaults", "append", "", 7, undefined]) {
      expect(
        () => withTaskStart({ mode, entries: [validEntry] }),
        String(mode),
      ).toThrow(/mode must be "prepend" or "replace".*Repair:/s);
    }
  });

  test("refuses unrecognized keys at options, options.start, and options.start.entries with path-specific Repair", () => {
    expect(() =>
      invokeRaw("custom-wiki", {
        commands: singleTaskCommands,
        extraOption: true,
      }),
    ).toThrow(
      /unrecognized option key\(s\): extraOption.*Repair:.*commands, summary, note, and start/s,
    );

    expect(() =>
      withTaskStart({
        mode: "prepend",
        entries: [{ route: ["tasks", "list"], summary: "List tasks." }],
        extraPolicyKey: true,
      }),
    ).toThrow(
      /unrecognized start key\(s\): extraPolicyKey.*Repair:.*mode and entries in options\.start/s,
    );

    expect(() =>
      withTaskEntry({
        route: ["tasks", "list"],
        summary: "List tasks.",
        extraEntryKey: true,
      }),
    ).toThrow(
      /unrecognized entry key\(s\): extraEntryKey.*Repair:.*route, args, and summary in options\.start\.entries/s,
    );
  });

  test("refuses invalid route tokens in options.start.entries naming options.start.entries with Repair", () => {
    const cases: readonly {
      readonly label: string;
      readonly route: unknown;
      readonly expected: RegExp;
    }[] = [
      {
        label: "empty route",
        route: [],
        expected: /non-empty array.*Repair:.*options\.start\.entries/s,
      },
      {
        label: "blank token",
        route: [""],
        expected: /trimmed and non-empty.*Repair:.*options\.start\.entries/s,
      },
      {
        label: "untrimmed token",
        route: [" tasks "],
        expected: /trimmed and non-empty.*Repair:.*options\.start\.entries/s,
      },
      {
        label: "whitespace token",
        route: ["tasks list"],
        expected: /whitespace.*Repair:.*options\.start\.entries/s,
      },
      {
        label: "control char token",
        route: ["tasks\u0007"],
        expected: /control or format.*Repair:.*options\.start\.entries/s,
      },
      {
        label: "non-string token",
        route: [123],
        expected: /non-empty.*Repair:.*options\.start\.entries/s,
      },
    ];
    for (const item of cases) {
      expect(
        () => withTaskEntry({ route: item.route, summary: "List tasks." }),
        item.label,
      ).toThrow(item.expected);
    }
  });
});
