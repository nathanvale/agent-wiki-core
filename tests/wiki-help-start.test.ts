import { describe, expect, test } from "bun:test";
import { commonCauses, contractFor, runInProcess } from "agent-cli-kernel";
import type { CommandDeclaration } from "agent-cli-kernel";
import {
  noInput,
  wikiCoreCauses,
  wikiHelpFor,
  wikiOption,
  wikiReadCommand,
} from "agent-wiki-core/commands";
import type {
  WikiHelpOptions,
  WikiHelpStartCandidate,
  WikiHelpStartPolicy,
} from "agent-wiki-core/commands";

const allCoreRoutes: readonly (readonly [string, ...string[]])[] = [
  ["family", "list"],
  ["note", "edit", "example"],
  ["note", "edit", "plan"],
  ["note", "check"],
  ["family", "check"],
  ["rhythm", "status"],
  ["ingestion-batch", "plan"],
  ["state", "report"],
];

const consumerRoutes: readonly (readonly [string, ...string[]])[] = [
  ["tasks", "list"],
  ["capture", "triage"],
  ["record", "find"],
  ["review", "queue"],
  ["digest", "show"],
  ["agenda", "today"],
  ["links", "audit"],
  ["archive", "scan"],
];

const singleTaskCommands = [{ route: ["tasks", "list"] }] as const;

function routeEntries(
  routes: readonly (readonly [string, ...string[]])[],
): readonly Pick<CommandDeclaration, "route">[] {
  return routes.map((route) => ({ route }));
}

function invokeRaw(cli: unknown, options: unknown): unknown {
  return Reflect.apply(wikiHelpFor, undefined, [cli, options]);
}

function startEntriesOf(built: ReturnType<typeof wikiHelpFor>) {
  return [...(built.agentStart?.commands ?? [])];
}

function readAgentStartCommands(
  data: unknown,
): readonly { readonly command: string; readonly summary: string }[] {
  if (typeof data !== "object" || data === null) {
    throw new Error("Expected help data record.");
  }
  const agentStart: unknown = Reflect.get(data, "agentStart");
  if (typeof agentStart !== "object" || agentStart === null) {
    throw new Error("Expected agentStart record.");
  }
  const commands: unknown = Reflect.get(agentStart, "commands");
  if (!Array.isArray(commands)) {
    throw new Error("Expected agentStart.commands array.");
  }
  return commands.map((item: unknown) => {
    if (typeof item !== "object" || item === null) {
      throw new Error("Expected agentStart entry record.");
    }
    const command: unknown = Reflect.get(item, "command");
    const summary: unknown = Reflect.get(item, "summary");
    if (typeof command !== "string" || typeof summary !== "string") {
      throw new Error("Expected string command and summary.");
    }
    return { command, summary };
  });
}

function makeReadCommand(input: {
  readonly cli: string;
  readonly route: readonly [string, ...string[]];
  readonly summary: string;
  readonly withWiki: boolean;
}) {
  return wikiReadCommand(
    {
      identity: `${input.cli}.${input.route.join(".")}`,
      route: input.route,
      summary: input.summary,
    },
    input.withWiki ? ({ ...noInput, options: [wikiOption] } as const) : noInput,
    () => ({ message: input.summary, data: { ok: true } }),
  );
}

describe("wikiHelpFor start policy positive controls", () => {
  test("omitting start preserves built-in default filtering and fallback", () => {
    const built = wikiHelpFor("custom-wiki", {
      commands: routeEntries([
        ["tasks", "list"],
        ["family", "list"],
        ["state", "report"],
      ]),
    });
    expect(startEntriesOf(built)).toEqual([
      {
        command: "custom-wiki family list --wiki <root>",
        summary:
          "List declared families, folders, tags, and accepted renames from family-table.json.",
      },
      {
        command: "custom-wiki state report",
        summary: "List unfinished changes and any pending recovery steps.",
      },
    ]);
    const fallback = wikiHelpFor("custom-wiki", {
      commands: singleTaskCommands,
    });
    expect(startEntriesOf(fallback)).toEqual([
      {
        command: "custom-wiki --discover-command <identity>",
        summary: "Inspect one command's options and possible results.",
      },
    ]);
  });

  test("prepend places consumer entries first, supersedes colliding defaults, omits args cleanly, and caps at 8", () => {
    const built = wikiHelpFor("custom-wiki", {
      commands: routeEntries([
        ...allCoreRoutes,
        ["tasks", "list"],
        ["capture", "triage"],
      ]),
      start: {
        mode: "prepend",
        entries: [
          {
            route: ["tasks", "list"],
            args: "--wiki <root> --status open",
            summary: "List open tasks in this wiki.",
          },
          {
            route: ["capture", "triage"],
            summary: "Review unfiled captures with no extra flags.",
          },
          {
            route: ["family", "list"],
            args: "--wiki <root> --compact",
            summary: "Custom summary for family list.",
          },
          {
            route: ["state", "report"],
            summary: "Custom summary for state report.",
          },
        ],
      },
    });
    expect(startEntriesOf(built)).toEqual([
      {
        command: "custom-wiki tasks list --wiki <root> --status open",
        summary: "List open tasks in this wiki.",
      },
      {
        command: "custom-wiki capture triage",
        summary: "Review unfiled captures with no extra flags.",
      },
      {
        command: "custom-wiki family list --wiki <root> --compact",
        summary: "Custom summary for family list.",
      },
      {
        command: "custom-wiki state report",
        summary: "Custom summary for state report.",
      },
      {
        command: "custom-wiki note edit example",
        summary:
          "Print a valid --edit-file JSON example for note edit plan and apply.",
      },
      {
        command:
          "custom-wiki note edit plan --wiki <root> --record <id> --edit-file <path>",
        summary:
          "Preview header or section line edits to a filed note without writing.",
      },
      {
        command: "custom-wiki note check --wiki <root>",
        summary:
          "Check wiki Markdown and family templates with rumdl without writing.",
      },
      {
        command: "custom-wiki family check --wiki <root>",
        summary:
          "Check every record against the note contract and its family rules.",
      },
    ]);
  });

  test("prepend with 8 consumer entries emits all 8 in order with zero defaults appended", () => {
    const [first, ...rest] = consumerRoutes.map(
      (route, index): WikiHelpStartCandidate => ({
        route,
        summary: `Consumer command ${String(index + 1)}.`,
      }),
    );
    if (first === undefined) throw new Error("Expected consumer routes.");
    const built = wikiHelpFor("custom-wiki", {
      commands: routeEntries([...allCoreRoutes, ...consumerRoutes]),
      start: { mode: "prepend", entries: [first, ...rest] },
    });
    expect(startEntriesOf(built)).toEqual(
      consumerRoutes.map((route, index) => ({
        command: `custom-wiki ${route.join(" ")}`,
        summary: `Consumer command ${String(index + 1)}.`,
      })),
    );
  });

  test("replace emits only consumer entries in order even when all 8 core routes are mounted", () => {
    const built = wikiHelpFor("custom-wiki", {
      commands: routeEntries([
        ...allCoreRoutes,
        ["tasks", "list"],
        ["record", "find"],
      ]),
      start: {
        mode: "replace",
        entries: [
          {
            route: ["record", "find"],
            args: "--wiki <root> --query <text>",
            summary: "Find matching records by title or alias.",
          },
          { route: ["tasks", "list"], summary: "List open tasks." },
        ],
      },
    });
    expect(startEntriesOf(built)).toEqual([
      {
        command: "custom-wiki record find --wiki <root> --query <text>",
        summary: "Find matching records by title or alias.",
      },
      { command: "custom-wiki tasks list", summary: "List open tasks." },
    ]);
  });

  test("exported WikiHelpStartCandidate, WikiHelpStartPolicy, and WikiHelpOptions types compose cleanly", () => {
    const candidate: WikiHelpStartCandidate = {
      route: ["tasks", "list"],
      args: "--wiki <root>",
      summary: "List tasks.",
    };
    const policy: WikiHelpStartPolicy = {
      mode: "replace",
      entries: [candidate],
    };
    const options: WikiHelpOptions = {
      commands: singleTaskCommands,
      start: policy,
    };
    expect(startEntriesOf(wikiHelpFor("custom-wiki", options))).toEqual([
      {
        command: "custom-wiki tasks list --wiki <root>",
        summary: "List tasks.",
      },
    ]);
  });
});

describe("wikiHelpFor start policy property and kernel parity checks", () => {
  test("property check across generated valid and invalid start policies preserves all invariants", () => {
    let validCount = 0;
    for (const mode of ["prepend", "replace"] as const) {
      for (const consumerCount of [1, 3, 5, 8]) {
        for (const coreCount of [0, 2, 8]) {
          const mountedCore = allCoreRoutes.slice(0, coreCount);
          const consumerSlice = consumerRoutes.slice(0, consumerCount);
          const entries = consumerSlice.map(
            (route, index): WikiHelpStartCandidate => {
              const target =
                index === 0 && mountedCore[0] !== undefined
                  ? mountedCore[0]
                  : route;
              return index % 2 === 0
                ? {
                    route: target,
                    args: "--wiki <root>",
                    summary: `Run ${target.join(" ")}.`,
                  }
                : { route: target, summary: `Run ${target.join(" ")}.` };
            },
          );
          const [first, ...rest] = entries;
          if (first === undefined) continue;
          const rendered = startEntriesOf(
            wikiHelpFor("custom-wiki", {
              commands: routeEntries([...mountedCore, ...consumerSlice]),
              start: { mode, entries: [first, ...rest] },
            }),
          );
          expect(rendered.length).toBeGreaterThanOrEqual(1);
          expect(rendered.length).toBeLessThanOrEqual(8);
          if (mode === "replace") expect(rendered.length).toBe(consumerCount);
          expect(
            rendered.slice(0, consumerCount).map((e) => e.command),
          ).toEqual(
            entries.map((e) =>
              e.args === undefined
                ? `custom-wiki ${e.route.join(" ")}`
                : `custom-wiki ${e.route.join(" ")} ${e.args}`,
            ),
          );
          const prefixes = rendered.map(
            (e) => e.command.split(" --")[0] ?? e.command,
          );
          expect(new Set(prefixes).size).toBe(rendered.length);
          expect(
            rendered.filter(
              (e) => e.command.length > 120 || e.summary.length > 160,
            ),
          ).toEqual([]);
          validCount += 1;
        }
      }
    }
    expect(validCount).toBe(24);
    const badStarts: readonly unknown[] = [
      {
        mode: "prepend",
        entries: [{ route: ["record", "find"], summary: "Unmounted." }],
      },
      {
        mode: "replace",
        entries: [
          { route: ["tasks", "list"], summary: "One." },
          { route: ["tasks", "list"], summary: "Two." },
        ],
      },
      {
        mode: "defaults",
        entries: [{ route: ["tasks", "list"], summary: "Invalid mode." }],
      },
    ];
    for (const [index, start] of badStarts.entries()) {
      expect(
        () => invokeRaw("custom-wiki", { commands: singleTaskCommands, start }),
        `bad ${String(index)}`,
      ).toThrow(/Repair:/);
    }
  });

  test("contractFor and runInProcess emit matching agentStart entries for --help and --help --json in prepend and replace", async () => {
    const cli = "custom-wiki";
    const commands = [
      makeReadCommand({
        cli,
        route: ["family", "list"],
        summary: "List declared families.",
        withWiki: true,
      }),
      makeReadCommand({
        cli,
        route: ["state", "report"],
        summary: "List unfinished changes.",
        withWiki: false,
      }),
      makeReadCommand({
        cli,
        route: ["tasks", "list"],
        summary: "List open tasks.",
        withWiki: true,
      }),
      makeReadCommand({
        cli,
        route: ["capture", "triage"],
        summary: "Review unfiled captures.",
        withWiki: false,
      }),
    ] as const;

    const scenarios: readonly {
      readonly label: string;
      readonly start: WikiHelpStartPolicy;
      readonly expected: readonly {
        readonly command: string;
        readonly summary: string;
      }[];
    }[] = [
      {
        label: "prepend",
        start: {
          mode: "prepend",
          entries: [
            {
              route: ["tasks", "list"],
              args: "--wiki <root>",
              summary: "List open tasks first.",
            },
            {
              route: ["family", "list"],
              args: "--wiki <root>",
              summary: "Custom family list entry.",
            },
          ],
        },
        expected: [
          {
            command: "custom-wiki tasks list --wiki <root>",
            summary: "List open tasks first.",
          },
          {
            command: "custom-wiki family list --wiki <root>",
            summary: "Custom family list entry.",
          },
          {
            command: "custom-wiki state report",
            summary: "List unfinished changes and any pending recovery steps.",
          },
        ],
      },
      {
        label: "replace",
        start: {
          mode: "replace",
          entries: [
            {
              route: ["capture", "triage"],
              summary: "Review unfiled captures only.",
            },
          ],
        },
        expected: [
          {
            command: "custom-wiki capture triage",
            summary: "Review unfiled captures only.",
          },
        ],
      },
    ];

    for (const scenario of scenarios) {
      const contract = contractFor({
        cli,
        help: wikiHelpFor(cli, { commands, start: scenario.start }),
        commands,
        causes: { ...commonCauses, ...wikiCoreCauses },
      });
      const helpRun = await runInProcess(contract)(["--help"]);
      const jsonRun = await runInProcess(contract)(["--help", "--json"]);
      expect(helpRun.kind, `${scenario.label} --help`).toBe("envelope");
      expect(jsonRun.kind, `${scenario.label} --help --json`).toBe("envelope");
      if (helpRun.kind !== "envelope" || jsonRun.kind !== "envelope") {
        throw new Error(`Expected envelope for ${scenario.label}`);
      }
      expect(helpRun.exitCode, helpRun.envelope.message).toBe(0);
      expect(jsonRun.exitCode, jsonRun.envelope.message).toBe(0);
      const helpEntries = readAgentStartCommands(helpRun.envelope.result.data);
      const jsonEntries = readAgentStartCommands(jsonRun.envelope.result.data);
      expect(helpEntries, `${scenario.label} --help`).toEqual(
        scenario.expected,
      );
      expect(jsonEntries, `${scenario.label} --help --json`).toEqual(
        helpEntries,
      );
    }
  });
});
