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

export type DeclaredOptionArity = "flag" | "value";

export type DeclaredCommandSignature = {
  readonly route: readonly string[];
  readonly options: ReadonlyMap<string, DeclaredOptionArity>;
};

const wikiHelpGroupLookup = {
  Notes: true,
  Families: true,
  Ingestion: true,
  Relationships: true,
  Rhythms: true,
  State: true,
} as const satisfies Record<WikiHelpGroup, true>;

export const validWikiHelpGroups: ReadonlySet<string> = new Set<string>(
  Object.keys(wikiHelpGroupLookup),
);

export const expectedWikiCoreGroups: Readonly<Record<string, WikiHelpGroup>> = {
  "note check": "Notes",
  "note create": "Notes",
  "note file": "Notes",
  "note edit plan": "Notes",
  "note edit apply": "Notes",
  "note edit example": "Notes",
  "note record-id plan": "Notes",
  "note record-id apply": "Notes",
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
    const options = new Map<string, DeclaredOptionArity>();
    for (const [optIndex, option] of rawOptions.entries()) {
      const optionLabel = `${label}.commands[${String(index)}].input.options[${String(optIndex)}]`;
      const optionRecord = readRecord(option, optionLabel);
      const optionName = readString(
        optionRecord["name"],
        `${optionLabel}.name`,
      );
      const rawValue = optionRecord["value"];
      let arity: DeclaredOptionArity;
      if (rawValue === null) {
        arity = "flag";
      } else {
        readRecord(rawValue, `${optionLabel}.value`);
        arity = "value";
      }
      options.set(optionName, arity);
    }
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

type OptionTokenState =
  | { readonly expect: "option" }
  | { readonly expect: "value"; readonly option: string };

function applyDeclaredOption(input: {
  readonly optionName: string;
  readonly inlineValue: string | undefined;
  readonly arity: DeclaredOptionArity;
  readonly routeName: string;
  readonly commandText: string;
  readonly failures: string[];
}): OptionTokenState {
  switch (input.arity) {
    case "value":
      if (input.inlineValue !== undefined) {
        if (input.inlineValue.length === 0) {
          input.failures.push(
            `missing operand for option "${input.optionName}" for route "${input.routeName}" in "${input.commandText}"`,
          );
        }
        return { expect: "option" };
      }
      return { expect: "value", option: input.optionName };
    case "flag":
      if (input.inlineValue !== undefined) {
        input.failures.push(
          `unexpected value for flag "${input.optionName}" for route "${input.routeName}" in "${input.commandText}"`,
        );
      }
      return { expect: "option" };
    default: {
      const unhandled: never = input.arity;
      return unhandled;
    }
  }
}

function consumeNonOptionToken(input: {
  readonly state: OptionTokenState;
  readonly token: string;
  readonly routeName: string;
  readonly commandText: string;
  readonly failures: string[];
}): OptionTokenState {
  switch (input.state.expect) {
    case "value":
      if (!isPlaceholderToken(input.token)) {
        input.failures.push(
          `missing operand for option "${input.state.option}" for route "${input.routeName}" in "${input.commandText}"`,
        );
      }
      return { expect: "option" };
    case "option":
      input.failures.push(
        `unexpected token "${input.token}" for route "${input.routeName}" in "${input.commandText}"`,
      );
      return { expect: "option" };
    default: {
      const unhandled: never = input.state;
      return unhandled;
    }
  }
}

function consumeOptionToken(input: {
  readonly state: OptionTokenState;
  readonly token: string;
  readonly matched: DeclaredCommandSignature;
  readonly routeName: string;
  readonly commandText: string;
  readonly failures: string[];
}): OptionTokenState {
  if (input.state.expect === "value") {
    input.failures.push(
      `missing operand for option "${input.state.option}" for route "${input.routeName}" in "${input.commandText}"`,
    );
  }
  const equalsIndex = input.token.indexOf("=");
  const optionName =
    equalsIndex === -1 ? input.token : input.token.slice(0, equalsIndex);
  const inlineValue =
    equalsIndex === -1 ? undefined : input.token.slice(equalsIndex + 1);
  const arity = input.matched.options.get(optionName);
  if (arity === undefined) {
    input.failures.push(
      `undeclared option "${optionName}" for route "${input.routeName}" in "${input.commandText}"`,
    );
    return { expect: "option" };
  }
  return applyDeclaredOption({
    optionName,
    inlineValue,
    arity,
    routeName: input.routeName,
    commandText: input.commandText,
    failures: input.failures,
  });
}

function verifyOptionTokens(input: {
  readonly optionTokens: readonly string[];
  readonly matched: DeclaredCommandSignature;
  readonly commandText: string;
}): readonly string[] {
  const failures: string[] = [];
  const routeName = input.matched.route.join(" ");
  let state: OptionTokenState = { expect: "option" };
  for (const token of input.optionTokens) {
    state = token.startsWith("--")
      ? consumeOptionToken({
          state,
          token,
          matched: input.matched,
          routeName,
          commandText: input.commandText,
          failures,
        })
      : consumeNonOptionToken({
          state,
          token,
          routeName,
          commandText: input.commandText,
          failures,
        });
  }
  if (state.expect === "value") {
    failures.push(
      `missing operand for option "${state.option}" for route "${routeName}" in "${input.commandText}"`,
    );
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

function auditExcludedRoutes(
  byRoute: ReadonlyMap<string, HelpCommandSummary>,
  excludedRoutes: ReadonlySet<string>,
): readonly string[] {
  const failures: string[] = [];
  for (const excluded of excludedRoutes) {
    const entry = byRoute.get(excluded);
    if (entry === undefined) {
      failures.push(`missing fixture-only route "${excluded}"`);
    } else if (entry.group !== undefined) {
      failures.push(
        `fixture-only route "${excluded}" must be ungrouped, got "${entry.group}"`,
      );
    }
  }
  return failures;
}

function auditLiveWikiEntry(
  entry: HelpCommandSummary,
  expectedGroups: Readonly<Record<string, WikiHelpGroup>>,
): readonly string[] {
  const route = entry.route.join(" ");
  const expectedGroup = expectedGroups[route];
  if (expectedGroup === undefined) {
    return [
      `unexpected live wikiCoreFor route "${route}" (group: ${entry.group ?? "missing"})`,
    ];
  }
  if (entry.group === undefined || !validWikiHelpGroups.has(entry.group)) {
    return [
      `${route}: invalid or missing live group "${entry.group ?? "missing"}"`,
    ];
  }
  if (entry.group !== expectedGroup) {
    return [`${route}: expected ${expectedGroup}, got ${entry.group}`];
  }
  return [];
}

export function auditWikiHelpGroups(input: {
  readonly commands: readonly HelpCommandSummary[];
  readonly excludedRoutes: ReadonlySet<string>;
  readonly expectedGroups: Readonly<Record<string, WikiHelpGroup>>;
}): readonly string[] {
  const byRoute = new Map(
    input.commands.map((entry) => [entry.route.join(" "), entry] as const),
  );
  const failures: string[] = [
    ...auditExcludedRoutes(byRoute, input.excludedRoutes),
  ];

  const liveWikiCommands = input.commands.filter(
    (entry) => !input.excludedRoutes.has(entry.route.join(" ")),
  );
  const expectedRoutes = Object.keys(input.expectedGroups);
  if (liveWikiCommands.length !== expectedRoutes.length) {
    failures.push(
      `live wikiCoreFor route count ${String(liveWikiCommands.length)} !== expected ${String(expectedRoutes.length)}`,
    );
  }

  const seenLiveRoutes = new Set<string>();
  for (const entry of liveWikiCommands) {
    seenLiveRoutes.add(entry.route.join(" "));
    failures.push(...auditLiveWikiEntry(entry, input.expectedGroups));
  }

  for (const expectedRoute of expectedRoutes) {
    if (!seenLiveRoutes.has(expectedRoute)) {
      failures.push(`missing expected wikiCoreFor route "${expectedRoute}"`);
    }
  }
  return failures;
}
