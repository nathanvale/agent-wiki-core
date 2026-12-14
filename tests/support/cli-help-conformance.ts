import type { WikiHelpGroup } from "../../src/shared/wiki-command.ts";
import {
  readList,
  readOptionalRecord,
  readRecord,
  readString,
  readStringArray,
} from "./json.ts";

type HelpCommandSummary = {
  readonly commandIdentity: string;
  readonly route: readonly string[];
  readonly group: string | undefined;
};

type AgentStartEntry = {
  readonly command: string;
  readonly summary: string;
};

export type DeclaredCommandSignature = {
  readonly route: readonly string[];
  readonly options: ReadonlySet<string>;
};

export const validWikiHelpGroups = new Set<WikiHelpGroup>([
  "Notes",
  "Families",
  "Ingestion",
  "Relationships",
  "Rhythms",
  "State",
]);

export const expectedWikiCoreGroups: Readonly<Record<string, WikiHelpGroup>> = {
  "note check": "Notes",
  "note create": "Notes",
  "note file": "Notes",
  "note edit plan": "Notes",
  "note edit apply": "Notes",
  "note edit example": "Notes",
  "family list": "Families",
  "family check": "Families",
  "family drift": "Families",
  "family render": "Families",
  "family example": "Families",
  "ingestion-batch plan": "Ingestion",
  "ingestion-batch push": "Ingestion",
  "item-store summary": "Ingestion",
  "chapter plan": "Relationships",
  "chapter apply": "Relationships",
  "chapter show": "Relationships",
  "chapter reopen": "Relationships",
  "weekly-log plan": "Relationships",
  "weekly-log apply": "Relationships",
  "brief refresh": "Relationships",
  "evidence show": "Relationships",
  "reflection add": "Relationships",
  "rhythm status": "Rhythms",
  "state report": "State",
};

const builtinHelpInvocations = new Map<string, number>([
  ["--discover-command", 1],
  ["--help", 0],
  ["--version", 0],
  ["--discover", 0],
  ["--discover-all", 0],
]);

export function readHelpData(
  envelope: Record<string, unknown>,
  label: string,
): {
  readonly commands: readonly HelpCommandSummary[];
  readonly agentStartCommands: readonly AgentStartEntry[];
} {
  const result = readRecord(envelope["result"], `${label}.result`);
  const data = readRecord(result["data"], `${label}.result.data`);
  const rawCommands = readList(data["commands"], `${label}.commands`);
  const commands = rawCommands.map((entry, index): HelpCommandSummary => {
    const item = readRecord(entry, `${label}.commands[${String(index)}]`);
    const rawGroup = item["group"];
    return {
      commandIdentity: readString(
        item["commandIdentity"],
        `${label}.commands[${String(index)}].commandIdentity`,
      ),
      route: readStringArray(
        item["route"],
        `${label}.commands[${String(index)}].route`,
      ),
      group: rawGroup === undefined ? undefined : readString(rawGroup, "group"),
    };
  });

  const agentStart = readOptionalRecord(
    data["agentStart"],
    `${label}.agentStart`,
  );
  const rawAgentCommands =
    agentStart === undefined
      ? []
      : readList(agentStart["commands"], `${label}.agentStart.commands`);
  const agentStartCommands = rawAgentCommands.map(
    (entry, index): AgentStartEntry => {
      const item = readRecord(
        entry,
        `${label}.agentStart.commands[${String(index)}]`,
      );
      return {
        command: readString(
          item["command"],
          `${label}.agentStart.commands[${String(index)}].command`,
        ),
        summary: readString(
          item["summary"],
          `${label}.agentStart.commands[${String(index)}].summary`,
        ),
      };
    },
  );
  return { commands, agentStartCommands };
}

export function readDeclaredCommands(
  envelope: Record<string, unknown>,
  label: string,
): readonly DeclaredCommandSignature[] {
  const result = readRecord(envelope["result"], `${label}.result`);
  const data = readRecord(result["data"], `${label}.result.data`);
  const rawCommands = readList(data["commands"], `${label}.commands`);
  return rawCommands.map((entry, index): DeclaredCommandSignature => {
    const item = readRecord(entry, `${label}.commands[${String(index)}]`);
    const cmd = readRecord(
      item["command"],
      `${label}.commands[${String(index)}].command`,
    );
    const input = readRecord(
      item["input"],
      `${label}.commands[${String(index)}].input`,
    );
    const rawOptions = readList(
      input["options"],
      `${label}.commands[${String(index)}].input.options`,
    );
    const options = new Set<string>(
      rawOptions.map((option, optIndex) =>
        readString(
          readRecord(
            option,
            `${label}.commands[${String(index)}].input.options[${String(optIndex)}]`,
          )["name"],
          "option.name",
        ),
      ),
    );
    return {
      route: readStringArray(
        cmd["route"],
        `${label}.commands[${String(index)}].command.route`,
      ),
      options,
    };
  });
}

function isPlaceholderToken(token: string): boolean {
  return /^<[^<>\s]+>$/.test(token);
}

function matchLongestDeclaredRoute(input: {
  readonly tokens: readonly string[];
  readonly declaredCommands: readonly DeclaredCommandSignature[];
}): DeclaredCommandSignature | undefined {
  let matched: DeclaredCommandSignature | undefined = undefined;
  for (const candidate of input.declaredCommands) {
    if (candidate.route.length === 0) continue;
    if (candidate.route.length > input.tokens.length) continue;
    const matches = candidate.route.every(
      (word, index) => input.tokens[index] === word,
    );
    if (!matches) continue;
    if (
      matched === undefined ||
      candidate.route.length > matched.route.length
    ) {
      matched = candidate;
    }
  }
  return matched;
}

function verifyBuiltinInvocation(input: {
  readonly builtin: string;
  readonly args: readonly string[];
  readonly commandText: string;
}): readonly string[] {
  const expectedPlaceholders = builtinHelpInvocations.get(input.builtin);
  if (expectedPlaceholders === undefined) {
    return [`unknown builtin "${input.builtin}" in "${input.commandText}"`];
  }
  if (
    input.args.length !== expectedPlaceholders ||
    input.args.some((token) => !isPlaceholderToken(token))
  ) {
    return [
      `invalid builtin arguments for "${input.builtin}" in "${input.commandText}"`,
    ];
  }
  return [];
}

function verifyOptionTokens(input: {
  readonly optionTokens: readonly string[];
  readonly matched: DeclaredCommandSignature;
  readonly commandText: string;
}): readonly string[] {
  const failures: string[] = [];
  const routeName = input.matched.route.join(" ");
  let sawOption = false;
  for (const token of input.optionTokens) {
    if (token.startsWith("--")) {
      const optionName = token.split("=", 1)[0] ?? token;
      if (!input.matched.options.has(optionName)) {
        failures.push(
          `undeclared option "${optionName}" for route "${routeName}" in "${input.commandText}"`,
        );
      }
      sawOption = true;
    } else if (isPlaceholderToken(token) && sawOption) {
      sawOption = false;
    } else {
      failures.push(
        `unexpected token "${token}" for route "${routeName}" in "${input.commandText}"`,
      );
    }
  }
  return failures;
}

function verifySingleAgentStartEntry(input: {
  readonly cli: string;
  readonly commandText: string;
  readonly declaredCommands: readonly DeclaredCommandSignature[];
}): readonly string[] {
  const tokens = input.commandText.trim().split(/\s+/);
  const [prefix, firstWord, ...afterFirst] = tokens;
  if (prefix !== input.cli) {
    return [
      `wrong CLI prefix "${prefix ?? ""}" (expected "${input.cli}") in "${input.commandText}"`,
    ];
  }
  if (firstWord === undefined) {
    return [`missing route in "${input.commandText}"`];
  }
  if (firstWord.startsWith("--")) {
    return verifyBuiltinInvocation({
      builtin: firstWord,
      args: afterFirst,
      commandText: input.commandText,
    });
  }
  const afterCli = tokens.slice(1);
  const matched = matchLongestDeclaredRoute({
    tokens: afterCli,
    declaredCommands: input.declaredCommands,
  });
  if (matched === undefined) {
    return [`unmounted route in "${input.commandText}"`];
  }
  return verifyOptionTokens({
    optionTokens: afterCli.slice(matched.route.length),
    matched,
    commandText: input.commandText,
  });
}

export function verifyAgentStartEntries(input: {
  readonly cli: string;
  readonly agentStartCommands: readonly AgentStartEntry[];
  readonly declaredCommands: readonly DeclaredCommandSignature[];
}): readonly string[] {
  if (input.agentStartCommands.length === 0) {
    return [`${input.cli}: agentStart.commands is empty`];
  }
  return input.agentStartCommands.flatMap((entry) =>
    verifySingleAgentStartEntry({
      cli: input.cli,
      commandText: entry.command,
      declaredCommands: input.declaredCommands,
    }),
  );
}
