import type { CommandDeclaration, ContractHelpInput } from "agent-cli-kernel";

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
      "List declared families, folders, tags, and renames from family-table.json.",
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
      "Preview pushing one version 1 ingestion batch without changing the store.",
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

function validateHelpCli(rawCli: unknown): string {
  if (typeof rawCli !== "string") {
    throw new Error(
      "Invalid wiki help cli: cli must be a string. Repair: pass the non-empty CLI command name as the first argument to wikiHelpFor.",
    );
  }
  if (rawCli.length === 0 || rawCli !== rawCli.trim()) {
    throw new Error(
      "Invalid wiki help cli: cli must be trimmed and non-empty. Repair: pass the CLI command name with no leading or trailing whitespace.",
    );
  }
  if (whitespacePattern.test(rawCli)) {
    throw new Error(
      "Invalid wiki help cli: cli cannot contain whitespace. Repair: pass a single command token without spaces as cli.",
    );
  }
  if (unsafeHelpCharacters.test(rawCli)) {
    throw new Error(
      "Invalid wiki help cli: cli cannot contain control or format characters. Repair: remove control or format characters from cli.",
    );
  }
  return rawCli;
}

function validateOptionalHelpText(input: {
  readonly value: unknown;
  readonly fieldName: "summary" | "note";
  readonly maxLength: number;
  readonly fallback: string;
}): string {
  if (input.value === undefined) return input.fallback;
  if (typeof input.value !== "string") {
    throw new Error(
      `Invalid wiki help ${input.fieldName}: ${input.fieldName} must be a string or undefined. Repair: pass a trimmed string of at most ${String(input.maxLength)} characters for ${input.fieldName}, or omit it.`,
    );
  }
  if (input.value.length === 0 || input.value !== input.value.trim()) {
    throw new Error(
      `Invalid wiki help ${input.fieldName}: ${input.fieldName} must be trimmed and non-empty. Repair: pass a non-empty trimmed string for ${input.fieldName}, or omit it.`,
    );
  }
  if (input.value.length > input.maxLength) {
    throw new Error(
      `Invalid wiki help ${input.fieldName}: ${input.fieldName} must be at most ${String(input.maxLength)} characters. Repair: shorten ${input.fieldName} to at most ${String(input.maxLength)} characters.`,
    );
  }
  if (unsafeHelpCharacters.test(input.value)) {
    throw new Error(
      `Invalid wiki help ${input.fieldName}: ${input.fieldName} cannot contain control or format characters. Repair: remove control or format characters from ${input.fieldName}.`,
    );
  }
  return input.value;
}

function readOwnField(record: object, key: string): unknown {
  return Object.hasOwn(record, key) ? Reflect.get(record, key) : undefined;
}

function readOptionsFields(rawOptions: unknown): {
  readonly commands: unknown;
  readonly summary: unknown;
  readonly note: unknown;
} {
  if (
    typeof rawOptions !== "object" ||
    rawOptions === null ||
    Array.isArray(rawOptions)
  ) {
    throw new Error(
      "Invalid wiki help options: options must be an object with a non-empty commands list. Repair: pass { commands } to wikiHelpFor.",
    );
  }
  return {
    commands: readOwnField(rawOptions, "commands"),
    summary: readOwnField(rawOptions, "summary"),
    note: readOwnField(rawOptions, "note"),
  };
}

function readCommandRoute(entry: unknown, index: number): readonly string[] {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    throw new Error(
      `Invalid wiki help options: commands[${String(index)}] must be a command declaration with a route array. Repair: pass declared command objects in options.commands.`,
    );
  }
  const rawRoute = readOwnField(entry, "route");
  if (!Array.isArray(rawRoute) || rawRoute.length === 0) {
    throw new Error(
      `Invalid wiki help options: commands[${String(index)}].route must be a non-empty array of strings. Repair: pass valid command declarations in options.commands.`,
    );
  }
  const words: string[] = [];
  for (const word of rawRoute) {
    if (typeof word !== "string" || word.length === 0) {
      throw new Error(
        `Invalid wiki help options: commands[${String(index)}].route must be a non-empty array of strings. Repair: pass valid command declarations in options.commands.`,
      );
    }
    words.push(word);
  }
  return words;
}

function readMountedRouteKeys(rawCommands: unknown): ReadonlySet<string> {
  if (!Array.isArray(rawCommands) || rawCommands.length === 0) {
    throw new Error(
      "Invalid wiki help options: commands must be a non-empty array of command declarations. Repair: pass the mounted commands array as options.commands.",
    );
  }
  const routeKeys = new Set<string>();
  for (let index = 0; index < rawCommands.length; index++) {
    routeKeys.add(routeKeyOf(readCommandRoute(rawCommands[index], index)));
  }
  return routeKeys;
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
  const validatedCli = validateHelpCli(cli);
  const fields = readOptionsFields(options);
  const mountedRoutes = readMountedRouteKeys(fields.commands);
  const summary = validateOptionalHelpText({
    value: fields.summary,
    fieldName: "summary",
    maxLength: maxHelpSummaryLength,
    fallback: defaultHelpSummary,
  });
  const note = validateOptionalHelpText({
    value: fields.note,
    fieldName: "note",
    maxLength: maxAgentStartNoteLength,
    fallback: defaultAgentStartNote,
  });

  const [firstMatched, ...restMatched] = curatedAgentStartCandidates
    .filter((candidate) => mountedRoutes.has(routeKeyOf(candidate.route)))
    .slice(0, maxAgentStartEntries);

  const commands: readonly [AgentStartEntry, ...AgentStartEntry[]] =
    firstMatched === undefined
      ? [
          buildAgentStartEntry({
            cli: validatedCli,
            invocation: fallbackAgentStartInvocation,
            summary: fallbackAgentStartSummary,
          }),
        ]
      : [
          buildAgentStartEntry({
            cli: validatedCli,
            invocation: firstMatched.invocation,
            summary: firstMatched.summary,
          }),
          ...restMatched.map((candidate) =>
            buildAgentStartEntry({
              cli: validatedCli,
              invocation: candidate.invocation,
              summary: candidate.summary,
            }),
          ),
        ];

  return {
    summary,
    agentStart: {
      note,
      commands,
    },
  };
}
