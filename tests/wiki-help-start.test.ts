import { describe, expect, test } from "bun:test";
import type { CommandDeclaration } from "agent-cli-kernel";
import { wikiHelpFor } from "agent-wiki-core/commands";
import type {
  WikiHelpOptions,
  WikiHelpStartCandidate,
  WikiHelpStartPolicy,
} from "agent-wiki-core/commands";
import { readHelpData } from "./support/cli-help-conformance.ts";
import { parseJsonRecord } from "./support/json.ts";
import { runBunEvalAsync, testTimeoutForCommands } from "./support/wiki.ts";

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

function consumerStartEntries(): readonly [
  WikiHelpStartCandidate,
  ...WikiHelpStartCandidate[],
] {
  const [first, ...rest] = consumerRoutes.map(
    (route, index): WikiHelpStartCandidate => ({
      route,
      summary: `Consumer command ${String(index + 1)}.`,
    }),
  );
  if (first === undefined) throw new Error("Expected consumer routes.");
  return [first, ...rest];
}

function extractPlainStartHere(input: {
  readonly stdout: string;
  readonly cli: string;
}): {
  readonly block: string;
  readonly entries: readonly {
    readonly command: string;
    readonly summary: string;
  }[];
} {
  const lines = input.stdout.split(/\r?\n/);
  const headerIndex = lines.indexOf("Start here (for AI agents):");
  if (headerIndex === -1) {
    throw new Error("Missing Start here heading in plain --help output.");
  }
  const tail = lines.slice(headerIndex + 1);
  const blankIndex = tail.findIndex((line) => line.trim() === "");
  const blockLines = blankIndex === -1 ? tail : tail.slice(0, blankIndex);
  const prefix = `  ${input.cli} `;
  const entries: { command: string; summary: string }[] = [];
  for (const line of blockLines) {
    if (line.startsWith(prefix)) {
      const [command = "", ...rest] = line.slice(2).split(/ {2,}/);
      entries.push({ command, summary: rest.join(" ").trim() });
      continue;
    }
    const previous = entries[entries.length - 1];
    if (previous !== undefined && line.startsWith("   ")) {
      const part = line.trim();
      previous.summary = previous.summary
        ? `${previous.summary} ${part}`
        : part;
    }
  }
  return { block: blockLines.join("\n"), entries };
}

const realHelpParityCliScript = [
  'import { commonCauses, contractFor, runProcess } from "agent-cli-kernel";',
  'import { noInput, wikiCoreCauses, wikiHelpFor, wikiOption, wikiReadCommand } from "agent-wiki-core/commands";',
  'const cli = "custom-wiki";',
  'const start = JSON.parse(process.env["TEST_WIKI_HELP_START"] ?? "");',
  'const argv = JSON.parse(process.env["TEST_WIKI_HELP_ARGV"] ?? "[]");',
  'const read = (route, summary, withWiki) => wikiReadCommand({ identity: `${cli}.${route.join(".")}`, route, summary }, withWiki ? { ...noInput, options: [wikiOption] } : noInput, () => ({ message: summary, data: { ok: true } }));',
  'const commands = [read(["family", "list"], "List declared families.", true), read(["state", "report"], "List unfinished changes.", false), read(["tasks", "list"], "List open tasks.", true), read(["capture", "triage"], "Review unfiled captures.", false)];',
  "const contract = contractFor({ cli, help: wikiHelpFor(cli, { commands, start }), commands, causes: { ...commonCauses, ...wikiCoreCauses } });",
  "process.exitCode = await runProcess(contract)(argv);",
].join("\n");

const realHelpParityScenarios: readonly {
  readonly label: string;
  readonly start: WikiHelpStartPolicy;
  readonly expected: readonly {
    readonly command: string;
    readonly summary: string;
  }[];
  readonly forbiddenInStartHere: readonly string[];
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
    forbiddenInStartHere: [],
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
    forbiddenInStartHere: ["family list", "state report"],
  },
];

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

  test("explicit start: undefined from an untyped caller matches omitted start", () => {
    const commands = routeEntries([
      ["tasks", "list"],
      ["family", "list"],
      ["state", "report"],
    ]);
    const omitted = wikiHelpFor("custom-wiki", { commands });
    expect(invokeRaw("custom-wiki", { commands, start: undefined })).toEqual(
      omitted,
    );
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
    const built = wikiHelpFor("custom-wiki", {
      commands: routeEntries([...allCoreRoutes, ...consumerRoutes]),
      start: { mode: "prepend", entries: consumerStartEntries() },
    });
    expect(startEntriesOf(built)).toEqual(
      consumerRoutes.map((route, index) => ({
        command: `custom-wiki ${route.join(" ")}`,
        summary: `Consumer command ${String(index + 1)}.`,
      })),
    );
  });

  test("prepend with 8 consumer entries and a 90-char cli succeeds without evaluating truncated built-in defaults", () => {
    const longCli = "w".repeat(90);
    const built = wikiHelpFor(longCli, {
      commands: routeEntries([...allCoreRoutes, ...consumerRoutes]),
      start: { mode: "prepend", entries: consumerStartEntries() },
    });
    expect(startEntriesOf(built)).toEqual(
      consumerRoutes.map((route, index) => ({
        command: `${longCli} ${route.join(" ")}`,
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

describe("wikiHelpFor start policy property and real-CLI parity checks", () => {
  test("property check across generated valid start policies preserves all invariants", () => {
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
  });

  test(
    "real CLI subprocess emits matching Start here entries for plain --help and --help --json in prepend and replace",
    async () => {
      for (const scenario of realHelpParityScenarios) {
        const startJson = JSON.stringify(scenario.start);
        const plainRun = await runBunEvalAsync(realHelpParityCliScript, {
          extraEnv: {
            TEST_WIKI_HELP_START: startJson,
            TEST_WIKI_HELP_ARGV: JSON.stringify(["--help"]),
          },
        });
        expect(
          plainRun,
          `${scenario.label} --help: ${plainRun.stderr}`,
        ).toMatchObject({ kind: "exited", exitCode: 0 });
        expect(plainRun.stderr, `${scenario.label} --help stderr`).toBe("");
        expect(plainRun.stdout, `${scenario.label} --help heading`).toContain(
          "Start here (for AI agents):",
        );
        const plainStart = extractPlainStartHere({
          stdout: plainRun.stdout,
          cli: "custom-wiki",
        });
        expect(
          plainStart.entries,
          `${scenario.label} plain Start here`,
        ).toEqual(scenario.expected);
        for (const forbidden of scenario.forbiddenInStartHere) {
          expect(
            plainStart.block,
            `${scenario.label} omits ${forbidden} in Start here`,
          ).not.toContain(forbidden);
        }
        const jsonRun = await runBunEvalAsync(realHelpParityCliScript, {
          extraEnv: {
            TEST_WIKI_HELP_START: startJson,
            TEST_WIKI_HELP_ARGV: JSON.stringify(["--help", "--json"]),
          },
        });
        expect(
          jsonRun,
          `${scenario.label} --help --json: ${jsonRun.stderr}`,
        ).toMatchObject({ kind: "exited", exitCode: 0 });
        expect(jsonRun.stderr, `${scenario.label} --help --json stderr`).toBe(
          "",
        );
        const jsonHelp = readHelpData(
          parseJsonRecord(jsonRun.stdout, `${scenario.label} --help --json`),
          `${scenario.label} --help --json`,
        );
        expect(
          jsonHelp.agentStartCommands,
          `${scenario.label} json agentStart`,
        ).toEqual(scenario.expected);
        expect(
          jsonHelp.agentStartCommands,
          `${scenario.label} plain vs json parity`,
        ).toEqual(plainStart.entries);
      }
    },
    testTimeoutForCommands(4),
  );
});
