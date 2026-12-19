import { describe, expect, test } from "bun:test";
import { wikiHelpFor } from "agent-wiki-core/commands";
import { fixtureReaderCommands } from "./fixtures/consumer-read-commands.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  auditWikiHelpGroups,
  expectedWikiCoreGroups,
  readDeclaredCommands,
  readHelpData,
  validWikiHelpGroups,
  verifyAgentStartEntries,
} from "./support/cli-help-conformance.ts";
import type {
  DeclaredCommandSignature,
  DeclaredOptionArity,
} from "./support/cli-help-conformance.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { parseJsonRecord, readRecord } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { spawnCoreCliJson, spawnCoreCliPlain } from "./support/wiki.ts";

async function runFixtureJson(input: {
  readonly cli: ReturnType<typeof fixtureWiki>;
  readonly argv: readonly string[];
}): Promise<Record<string, unknown>> {
  const run = await input.cli.inProcess([...input.argv, "--json"]);
  expect(run.kind, input.argv.join(" ")).toBe("envelope");
  if (run.kind !== "envelope") {
    throw new Error(`Expected envelope for ${input.argv.join(" ")}`);
  }
  expect(run.exitCode, run.envelope.message).toBe(0);
  return readRecord(run.envelope, input.argv.join(" "));
}

describe("S3: wikiHelpFor trust-boundary validation and fallback", () => {
  test("refuses blank, untrimmed, whitespace, control-character, and oversized cli values with Repair", () => {
    const validCommands = [{ route: ["note", "edit", "plan"] }];
    const invalidCliCases: readonly {
      readonly name: string;
      readonly cli: string;
      readonly expected: RegExp;
    }[] = [
      {
        name: "blank cli",
        cli: "",
        expected: /trimmed and non-empty.*Repair:/s,
      },
      {
        name: "untrimmed cli",
        cli: " example-wiki ",
        expected: /trimmed and non-empty.*Repair:/s,
      },
      {
        name: "internal whitespace cli",
        cli: "example wiki",
        expected: /whitespace.*Repair:/s,
      },
      {
        name: "control character cli",
        cli: "example\u0007wiki",
        expected: /control or format.*Repair:/s,
      },
      {
        name: "oversized cli exceeding 120 chars",
        cli: "a".repeat(70),
        expected: /exceeds 120 characters.*Repair:/s,
      },
    ];

    for (const item of invalidCliCases) {
      expect(
        () => wikiHelpFor(item.cli, { commands: validCommands }),
        item.name,
      ).toThrow(item.expected);
    }
  });

  test("refuses empty commands and invalid summary or note overrides with Repair", () => {
    const validCommands = [{ route: ["family", "list"] }];
    expect(() => wikiHelpFor("example-wiki", { commands: [] })).toThrow(
      /non-empty array.*Repair:/s,
    );

    const invalidTextCases: readonly {
      readonly name: string;
      readonly field: "summary" | "note";
      readonly value: string;
      readonly expected: RegExp;
    }[] = [
      {
        name: "blank summary",
        field: "summary",
        value: "",
        expected: /summary.*trimmed and non-empty.*Repair:/s,
      },
      {
        name: "untrimmed summary",
        field: "summary",
        value: " valid ",
        expected: /summary.*trimmed and non-empty.*Repair:/s,
      },
      {
        name: "control character summary",
        field: "summary",
        value: "valid\ntext",
        expected: /summary.*control or format.*Repair:/s,
      },
      {
        name: "oversized summary",
        field: "summary",
        value: "s".repeat(241),
        expected: /summary.*at most 240 characters.*Repair:/s,
      },
      {
        name: "blank note",
        field: "note",
        value: "",
        expected: /note.*trimmed and non-empty.*Repair:/s,
      },
      {
        name: "untrimmed note",
        field: "note",
        value: " valid ",
        expected: /note.*trimmed and non-empty.*Repair:/s,
      },
      {
        name: "control character note",
        field: "note",
        value: "valid\u001btext",
        expected: /note.*control or format.*Repair:/s,
      },
      {
        name: "oversized note",
        field: "note",
        value: "n".repeat(241),
        expected: /note.*at most 240 characters.*Repair:/s,
      },
    ];

    for (const item of invalidTextCases) {
      expect(
        () =>
          wikiHelpFor("example-wiki", {
            commands: validCommands,
            [item.field]: item.value,
          }),
        item.name,
      ).toThrow(item.expected);
    }
  });

  test("falls back to --discover-command when custom commands match zero curated routes and accepts 240-char overrides", () => {
    const boundarySummary = "s".repeat(240);
    const boundaryNote = "n".repeat(240);
    const built = wikiHelpFor("custom-wiki", {
      commands: [{ route: ["custom", "ping"] }],
      summary: boundarySummary,
      note: boundaryNote,
    });
    expect(built).toEqual({
      summary: boundarySummary,
      agentStart: {
        note: boundaryNote,
        commands: [
          {
            command: "custom-wiki --discover-command <identity>",
            summary: "Inspect one command's options and possible results.",
          },
        ],
      },
    });
  });

  test("refuses malformed route tokens and unknown option keys with Repair", () => {
    const malformedRoutes: readonly {
      readonly name: string;
      readonly route: readonly string[];
    }[] = [
      { name: "null byte token", route: ["family\0list"] },
      { name: "whitespace-only token", route: [" "] },
      { name: "newline token", route: ["family\nlist"] },
      { name: "space inside token", route: ["family list"] },
    ];
    for (const item of malformedRoutes) {
      expect(
        () => wikiHelpFor("custom-wiki", { commands: [{ route: item.route }] }),
        item.name,
      ).toThrow(/Repair:/);
    }

    const withUnknownKey = {
      commands: [{ route: ["family", "list"] }],
      summaryText: "typo",
    };
    expect(() => {
      Reflect.apply(wikiHelpFor, undefined, ["custom-wiki", withUnknownKey]);
    }).toThrow(/unrecognized.*summaryText.*Repair:/s);
  });
});

describe("S3: WikiHelpGroup completeness and agentStart conformance", () => {
  test("every mounted wikiCoreFor route carries its expected WikiHelpGroup on core CLI while status stays ungrouped", () => {
    const helpRun = spawnCoreCliJson(["--help"]);
    expect(helpRun.exitCode, helpRun.stderr).toBe(0);
    const help = readHelpData(
      parseJsonRecord(helpRun.stdout, "core --help --json"),
      "core --help",
    );

    const statusCommand = help.commands.find(
      (entry) => entry.route.join(" ") === "status",
    );
    expect(statusCommand).toBeDefined();
    expect(statusCommand?.group).toBeUndefined();

    const coreWikiCommands = help.commands.filter(
      (entry) => entry.route.join(" ") !== "status",
    );
    expect(coreWikiCommands.length).toBe(14);
    const mismatches = coreWikiCommands
      .filter((entry) => {
        const route = entry.route.join(" ");
        const expected = expectedWikiCoreGroups[route];
        return (
          expected === undefined ||
          entry.group === undefined ||
          !validWikiHelpGroups.has(entry.group) ||
          entry.group !== expected
        );
      })
      .map((entry) => `${entry.route.join(" ")} -> ${entry.group ?? "none"}`);
    expect(mismatches).toEqual([]);
  });

  test("all 27 live wikiCoreFor routes carry a valid closed WikiHelpGroup on the full consumer fixture CLI while fixture-only routes stay ungrouped", async () => {
    const stateHome = newStateHome();
    const fullCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: defaultCombinedRelationshipSettings,
    });
    const help = readHelpData(
      await runFixtureJson({ cli: fullCli, argv: ["--help"] }),
      "full fixture --help",
    );
    const fixtureOnlyRoutes = new Set<string>([
      ...fixtureReaderCommands.map((entry) => entry.route.join(" ")),
      "fixture-block put",
    ]);
    expect(fixtureOnlyRoutes.size).toBe(7);

    const liveWikiRoutes = help.commands.filter(
      (entry) => !fixtureOnlyRoutes.has(entry.route.join(" ")),
    );
    expect(liveWikiRoutes.length).toBe(
      Object.keys(expectedWikiCoreGroups).length,
    );
    expect(
      auditWikiHelpGroups({
        commands: help.commands,
        excludedRoutes: fixtureOnlyRoutes,
        expectedGroups: expectedWikiCoreGroups,
      }),
    ).toEqual([]);

    const withExtraUngrouped = [
      ...help.commands,
      {
        commandIdentity: "fixture-wiki.extra.run",
        route: ["extra", "run"],
        group: undefined,
      },
    ];
    expect(
      auditWikiHelpGroups({
        commands: withExtraUngrouped,
        excludedRoutes: fixtureOnlyRoutes,
        expectedGroups: expectedWikiCoreGroups,
      }),
    ).toEqual([
      "live wikiCoreFor route count 28 !== expected 27",
      'unexpected live wikiCoreFor route "extra run" (group: missing)',
    ]);

    const withDroppedGroup = help.commands.map((entry) =>
      entry.route.join(" ") === "note check"
        ? { ...entry, group: undefined }
        : entry,
    );
    expect(
      auditWikiHelpGroups({
        commands: withDroppedGroup,
        excludedRoutes: fixtureOnlyRoutes,
        expectedGroups: expectedWikiCoreGroups,
      }),
    ).toEqual(['note check: invalid or missing live group "missing"']);
  });

  test("placeholder-aware agentStart verifier passes on core, read-only, state-only, and full fixture CLIs", async () => {
    const coreHelp = spawnCoreCliJson(["--help"]);
    const coreDiscover = spawnCoreCliJson(["--discover-all"]);
    expect(coreHelp.exitCode, coreHelp.stderr).toBe(0);
    expect(coreDiscover.exitCode, coreDiscover.stderr).toBe(0);
    expect(
      verifyAgentStartEntries({
        cli: "agent-wiki-core",
        agentStartCommands: readHelpData(
          parseJsonRecord(coreHelp.stdout, "core help"),
          "core help",
        ).agentStartCommands,
        declaredCommands: readDeclaredCommands(
          parseJsonRecord(coreDiscover.stdout, "core discover"),
          "core discover",
        ),
      }),
    ).toEqual([]);

    const fixtureVariants = [
      { label: "read-only fixture", cli: fixtureWiki({ environment: {} }) },
      {
        label: "state-only fixture",
        cli: fixtureWiki({
          environment: { XDG_STATE_HOME: newStateHome() },
          stateOnly: true,
        }),
      },
      {
        label: "full fixture",
        cli: fixtureWiki({
          environment: { XDG_STATE_HOME: newStateHome() },
          ingestion: true,
          relationship: defaultCombinedRelationshipSettings,
        }),
      },
    ];

    for (const variant of fixtureVariants) {
      const help = readHelpData(
        await runFixtureJson({ cli: variant.cli, argv: ["--help"] }),
        variant.label,
      );
      const declared = readDeclaredCommands(
        await runFixtureJson({ cli: variant.cli, argv: ["--discover-all"] }),
        variant.label,
      );
      expect(
        verifyAgentStartEntries({
          cli: "fixture-wiki",
          agentStartCommands: help.agentStartCommands,
          declaredCommands: declared,
        }),
        variant.label,
      ).toEqual([]);
    }
  });

  test("planted negative controls verify option arity, unmounted route, wrong CLI prefix, unknown option, and flag operands", () => {
    const declaredCommands: readonly DeclaredCommandSignature[] = [
      {
        route: ["family", "list"],
        options: new Map<string, DeclaredOptionArity>([
          ["--wiki", "value"],
          ["--unattended", "flag"],
        ]),
      },
      {
        route: ["state", "report"],
        options: new Map<string, DeclaredOptionArity>(),
      },
    ];
    const cases: readonly {
      readonly command: string;
      readonly expected: readonly string[];
    }[] = [
      {
        command: "fixture-wiki chapter plan --wiki <root>",
        expected: [
          'unmounted route in "fixture-wiki chapter plan --wiki <root>"',
        ],
      },
      {
        command: "other-cli family list --wiki <root>",
        expected: [
          'wrong CLI prefix "other-cli" (expected "fixture-wiki") in "other-cli family list --wiki <root>"',
        ],
      },
      {
        command: "fixture-wiki family list --wiki <root> --bogus <x>",
        expected: [
          'undeclared option "--bogus" for route "family list" in "fixture-wiki family list --wiki <root> --bogus <x>"',
          'unexpected token "<x>" for route "family list" in "fixture-wiki family list --wiki <root> --bogus <x>"',
        ],
      },
      {
        command: "fixture-wiki state report --wiki <root>",
        expected: [
          'undeclared option "--wiki" for route "state report" in "fixture-wiki state report --wiki <root>"',
          'unexpected token "<root>" for route "state report" in "fixture-wiki state report --wiki <root>"',
        ],
      },
      {
        command: "fixture-wiki family list --wiki=<root> <stray>",
        expected: [
          'unexpected token "<stray>" for route "family list" in "fixture-wiki family list --wiki=<root> <stray>"',
        ],
      },
      {
        command: "fixture-wiki family list --wiki",
        expected: [
          'missing operand for option "--wiki" for route "family list" in "fixture-wiki family list --wiki"',
        ],
      },
      {
        command: "fixture-wiki family list --wiki <root> --unattended",
        expected: [],
      },
      {
        command: "fixture-wiki family list --unattended <stray>",
        expected: [
          'unexpected token "<stray>" for route "family list" in "fixture-wiki family list --unattended <stray>"',
        ],
      },
      {
        command: "fixture-wiki family list --unattended=true",
        expected: [
          'unexpected value for flag "--unattended" for route "family list" in "fixture-wiki family list --unattended=true"',
        ],
      },
    ];

    for (const item of cases) {
      expect(
        verifyAgentStartEntries({
          cli: "fixture-wiki",
          agentStartCommands: [{ command: item.command, summary: "Summary." }],
          declaredCommands,
        }),
        item.command,
      ).toEqual(item.expected);
    }
  });

  test("route-prefix scoped help exits 0 and lists only its matching subcommands", () => {
    const scopedCases: readonly {
      readonly prefix: readonly string[];
      readonly expectedRoutes: readonly string[];
    }[] = [
      {
        prefix: ["note"],
        expectedRoutes: [
          "note check",
          "note create",
          "note edit apply",
          "note edit example",
          "note edit plan",
          "note file",
          "note record-id apply",
          "note record-id plan",
        ],
      },
      {
        prefix: ["note", "edit"],
        expectedRoutes: [
          "note edit apply",
          "note edit example",
          "note edit plan",
        ],
      },
      {
        prefix: ["family"],
        expectedRoutes: [
          "family check",
          "family drift",
          "family example",
          "family list",
          "family render",
        ],
      },
    ];

    for (const item of scopedCases) {
      const plain = spawnCoreCliPlain([...item.prefix, "--help"]);
      expect(plain.exitCode, plain.stderr).toBe(0);
      expect(plain.stderr).toBe("");
      expect(plain.stdout).not.toContain("Start here (for AI agents):");

      const json = spawnCoreCliJson([...item.prefix, "--help"]);
      expect(json.exitCode, json.stderr).toBe(0);
      const help = readHelpData(
        parseJsonRecord(json.stdout, `${item.prefix.join(" ")} --help`),
        `${item.prefix.join(" ")} --help`,
      );
      expect(help.commands.map((entry) => entry.route.join(" "))).toEqual([
        ...item.expectedRoutes,
      ]);
    }
  });
});
