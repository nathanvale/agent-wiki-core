import type { CommandDeclaration, ContractHelpInput } from "agent-cli-kernel";
import { z } from "zod";

export type WikiHelpOptions = {
  readonly commands: readonly Pick<CommandDeclaration, "route">[];
  readonly summary?: string;
  readonly note?: string;
};

type AgentStartEntry = {
  readonly command: string;
  readonly summary: string;
};

type AgentStartCandidate = {
  readonly route: readonly string[];
  readonly invocation: string;
  readonly summary: string;
};

type ParsedWikiHelpInput = {
  readonly cli: string;
  readonly mountedRoutes: ReadonlySet<string>;
  readonly summary: string;
  readonly note: string;
};

const maxHelpSummaryLength = 240;
const maxAgentStartNoteLength = 240;
const maxAgentStartCommandLength = 120;
const maxAgentStartSummaryLength = 160;
const maxAgentStartEntries = 8;

const unsafeHelpCharacters = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const whitespacePattern = /\s/u;

const defaultHelpSummary =
  "Inspect, check, and update a wiki through its declared routes.";
const defaultAgentStartNote =
  "Run any command with --help to inspect its options and results, and add --json for structured output.";

const fallbackAgentStartInvocation = "--discover-command <identity>";
const fallbackAgentStartSummary =
  "Inspect one command's options and possible results.";

const curatedAgentStartCandidates: readonly AgentStartCandidate[] = [
  {
    route: ["family", "list"],
    invocation: "family list --wiki <root>",
    summary:
      "List declared families, folders, tags, and accepted renames from family-table.json.",
  },
  {
    route: ["note", "edit", "example"],
    invocation: "note edit example",
    summary:
      "Print a valid --edit-file JSON example for note edit plan and apply.",
  },
  {
    route: ["note", "edit", "plan"],
    invocation: "note edit plan --wiki <root> --record <id> --edit-file <path>",
    summary:
      "Preview header or section line edits to a filed note without writing.",
  },
  {
    route: ["note", "check"],
    invocation: "note check --wiki <root>",
    summary:
      "Check wiki Markdown and family templates with rumdl without writing.",
  },
  {
    route: ["family", "check"],
    invocation: "family check --wiki <root>",
    summary:
      "Check every record against the note contract and its family rules.",
  },
  {
    route: ["rhythm", "status"],
    invocation: "rhythm status --wiki <root>",
    summary: "Read what each rhythm owes today without changing anything.",
  },
  {
    route: ["ingestion-batch", "plan"],
    invocation: "ingestion-batch plan --wiki <root> --batch <path>",
    summary:
      "Preview pushing one version 1 ingestion batch without changing the item store.",
  },
  {
    route: ["state", "report"],
    invocation: "state report",
    summary: "List unfinished changes and any pending recovery steps.",
  },
];

function routeKeyOf(route: readonly string[]): string {
  return JSON.stringify(route);
}

const helpCliSchema = z
  .string({
    error:
      "Invalid wiki help cli: cli must be a string. Repair: pass the non-empty CLI command name as the first argument to wikiHelpFor.",
  })
  .superRefine((value, ctx) => {
    if (value.length === 0 || value !== value.trim()) {
      ctx.addIssue({
        code: "custom",
        message:
          "Invalid wiki help cli: cli must be trimmed and non-empty. Repair: pass the CLI command name with no leading or trailing whitespace.",
      });
      return;
    }
    if (whitespacePattern.test(value)) {
      ctx.addIssue({
        code: "custom",
        message:
          "Invalid wiki help cli: cli cannot contain whitespace. Repair: pass a single command token without spaces as cli.",
      });
      return;
    }
    if (unsafeHelpCharacters.test(value)) {
      ctx.addIssue({
        code: "custom",
        message:
          "Invalid wiki help cli: cli cannot contain control or format characters. Repair: remove control or format characters from cli.",
      });
    }
  });

function optionalHelpTextSchema(
  fieldName: "summary" | "note",
  maxLength: number,
): z.ZodOptional<z.ZodString> {
  return z
    .string({
      error: `Invalid wiki help ${fieldName}: ${fieldName} must be a string or undefined. Repair: pass a trimmed string of at most ${String(maxLength)} characters for ${fieldName}, or omit it.`,
    })
    .superRefine((value, ctx) => {
      if (value.length === 0 || value !== value.trim()) {
        ctx.addIssue({
          code: "custom",
          message: `Invalid wiki help ${fieldName}: ${fieldName} must be trimmed and non-empty. Repair: pass a non-empty trimmed string for ${fieldName}, or omit it.`,
        });
        return;
      }
      if (value.length > maxLength) {
        ctx.addIssue({
          code: "custom",
          message: `Invalid wiki help ${fieldName}: ${fieldName} must be at most ${String(maxLength)} characters. Repair: shorten ${fieldName} to at most ${String(maxLength)} characters.`,
        });
        return;
      }
      if (unsafeHelpCharacters.test(value)) {
        ctx.addIssue({
          code: "custom",
          message: `Invalid wiki help ${fieldName}: ${fieldName} cannot contain control or format characters. Repair: remove control or format characters from ${fieldName}.`,
        });
      }
    })
    .optional();
}

const routeTokenSchema = z
  .string({
    error:
      "Invalid wiki help options: route must be a non-empty array of trimmed non-empty strings. Repair: pass valid command declarations in options.commands.",
  })
  .superRefine((value, ctx) => {
    if (value.length === 0 || value !== value.trim()) {
      ctx.addIssue({
        code: "custom",
        message:
          "Invalid wiki help options: route token must be trimmed and non-empty. Repair: pass trimmed non-empty route words in options.commands.",
      });
      return;
    }
    if (unsafeHelpCharacters.test(value)) {
      ctx.addIssue({
        code: "custom",
        message:
          "Invalid wiki help options: route token cannot contain control or format characters. Repair: remove control or format characters from route words in options.commands.",
      });
      return;
    }
    if (whitespacePattern.test(value)) {
      ctx.addIssue({
        code: "custom",
        message:
          "Invalid wiki help options: route token cannot contain whitespace. Repair: split multi-word routes into separate trimmed tokens in options.commands.",
      });
    }
  });

const helpCommandDeclarationSchema = z.object(
  {
    route: z
      .array(routeTokenSchema, {
        error:
          "Invalid wiki help options: route must be a non-empty array of strings. Repair: pass valid command declarations in options.commands.",
      })
      .min(1, {
        error:
          "Invalid wiki help options: route must be a non-empty array of strings. Repair: pass valid command declarations in options.commands.",
      }),
  },
  {
    error:
      "Invalid wiki help options: each entry in commands must be a command declaration with a route array. Repair: pass declared command objects in options.commands.",
  },
);

const wikiHelpOptionsSchema = z.strictObject(
  {
    commands: z
      .array(helpCommandDeclarationSchema, {
        error:
          "Invalid wiki help options: commands must be a non-empty array of command declarations. Repair: pass the mounted commands array as options.commands.",
      })
      .min(1, {
        error:
          "Invalid wiki help options: commands must be a non-empty array of command declarations. Repair: pass the mounted commands array as options.commands.",
      }),
    summary: optionalHelpTextSchema("summary", maxHelpSummaryLength),
    note: optionalHelpTextSchema("note", maxAgentStartNoteLength),
  },
  {
    error:
      "Invalid wiki help options: options must be an object with a non-empty commands list. Repair: pass { commands } to wikiHelpFor.",
  },
);

const wikiHelpInputSchema = z.object({
  cli: helpCliSchema,
  options: wikiHelpOptionsSchema,
});

function formatHelpParseError(issues: readonly z.core.$ZodIssue[]): string {
  const first = issues[0];
  if (first === undefined) {
    return "Invalid wiki help options: unable to parse arguments. Repair: pass valid cli and { commands, summary?, note? } arguments to wikiHelpFor.";
  }
  if (first.code === "unrecognized_keys") {
    return `Invalid wiki help options: unrecognized option key(s): ${first.keys.join(", ")}. Repair: pass only commands, summary, and note in wikiHelpFor options.`;
  }
  if (first.message.includes("Repair:")) {
    return first.message;
  }
  const location = first.path.length > 0 ? `${first.path.join(".")}: ` : "";
  return `Invalid wiki help options: ${location}${first.message}. Repair: pass valid cli and { commands, summary?, note? } arguments to wikiHelpFor.`;
}

function parseWikiHelpInput(
  rawCli: unknown,
  rawOptions: unknown,
): ParsedWikiHelpInput {
  const parsed = wikiHelpInputSchema.safeParse({
    cli: rawCli,
    options: rawOptions,
  });
  if (!parsed.success) {
    throw new Error(formatHelpParseError(parsed.error.issues));
  }
  const { cli, options } = parsed.data;
  return {
    cli,
    mountedRoutes: new Set(
      options.commands.map((entry) => routeKeyOf(entry.route)),
    ),
    summary: options.summary ?? defaultHelpSummary,
    note: options.note ?? defaultAgentStartNote,
  };
}

function buildAgentStartEntry(input: {
  readonly cli: string;
  readonly invocation: string;
  readonly summary: string;
}): AgentStartEntry {
  const command = `${input.cli} ${input.invocation}`;
  if (command.length > maxAgentStartCommandLength) {
    throw new Error(
      `Invalid wiki help cli: rendered agentStart command exceeds ${String(maxAgentStartCommandLength)} characters (${String(command.length)}). Repair: pass a shorter cli name so every agentStart command stays within ${String(maxAgentStartCommandLength)} characters.`,
    );
  }
  if (input.summary.length > maxAgentStartSummaryLength) {
    throw new Error(
      `Invalid wiki help summary: agentStart summary exceeds ${String(maxAgentStartSummaryLength)} characters. Repair: shorten the agentStart entry summary.`,
    );
  }
  return { command, summary: input.summary };
}

export function wikiHelpFor(
  cli: string,
  options: WikiHelpOptions,
): ContractHelpInput {
  const parsed = parseWikiHelpInput(cli, options);

  const [firstMatched, ...restMatched] = curatedAgentStartCandidates
    .filter((candidate) =>
      parsed.mountedRoutes.has(routeKeyOf(candidate.route)),
    )
    .slice(0, maxAgentStartEntries);

  const commands: readonly [AgentStartEntry, ...AgentStartEntry[]] =
    firstMatched === undefined
      ? [
          buildAgentStartEntry({
            cli: parsed.cli,
            invocation: fallbackAgentStartInvocation,
            summary: fallbackAgentStartSummary,
          }),
        ]
      : [
          buildAgentStartEntry({
            cli: parsed.cli,
            invocation: firstMatched.invocation,
            summary: firstMatched.summary,
          }),
          ...restMatched.map((candidate) =>
            buildAgentStartEntry({
              cli: parsed.cli,
              invocation: candidate.invocation,
              summary: candidate.summary,
            }),
          ),
        ];

  return {
    summary: parsed.summary,
    agentStart: {
      note: parsed.note,
      commands,
    },
  };
}
