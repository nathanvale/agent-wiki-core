import type { ContractHelpInput } from "agent-cli-kernel";
import {
  maxAgentStartCommandLength,
  maxAgentStartEntries,
  maxAgentStartSummaryLength,
  parseWikiHelpInput,
  renderStartCommand,
  routeKeyOf,
} from "./help-rules.ts";
import type {
  ParsedWikiHelpInput,
  RouteKey,
  WikiHelpOptions,
  WikiHelpStartCandidate,
} from "./help-rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

export type {
  WikiHelpOptions,
  WikiHelpStartCandidate,
  WikiHelpStartPolicy,
} from "./help-rules.ts";

type AgentStartEntry = {
  readonly command: string;
  readonly summary: string;
};

const defaultHelpSummary =
  "Inspect, check, and update a wiki through its declared routes.";
const defaultAgentStartNote =
  "Run any command with --help to inspect its options and results, and add --json for structured output.";

const fallbackAgentStartInvocation = "--discover-command <identity>";
const fallbackAgentStartSummary =
  "Inspect one command's options and possible results.";

const curatedAgentStartCandidates: readonly WikiHelpStartCandidate[] = [
  {
    route: ["family", "list"],
    args: "--wiki <root>",
    summary:
      "List declared families, folders, tags, and accepted renames from family-table.json.",
  },
  {
    route: ["note", "edit", "example"],
    summary:
      "Print a valid --edit-file JSON example for note edit plan and apply.",
  },
  {
    route: ["note", "edit", "plan"],
    args: "--wiki <root> --record <id> --edit-file <path>",
    summary:
      "Preview header or section line edits to a filed note without writing.",
  },
  {
    route: ["note", "check"],
    args: "--wiki <root>",
    summary:
      "Check wiki Markdown and family templates with rumdl without writing.",
  },
  {
    route: ["family", "check"],
    args: "--wiki <root>",
    summary:
      "Check every record against the note contract and its family rules.",
  },
  {
    route: ["rhythm", "status"],
    args: "--wiki <root>",
    summary: "Read what each rhythm owes today without changing anything.",
  },
  {
    route: ["ingestion-batch", "plan"],
    args: "--wiki <root> --batch <path>",
    summary:
      "Preview pushing one version 1 ingestion batch without changing the item store.",
  },
  {
    route: ["state", "report"],
    summary: "List unfinished changes and any pending recovery steps.",
  },
];

function buildDefaultAgentStartEntry(input: {
  readonly command: string;
  readonly summary: string;
}): AgentStartEntry {
  if (input.command.length > maxAgentStartCommandLength) {
    throw new Error(
      refusalLine({
        problem: `Invalid wiki help cli: rendered agentStart command exceeds ${String(maxAgentStartCommandLength)} characters (${String(input.command.length)}).`,
        repair: `pass a shorter cli name so every agentStart command stays within ${String(maxAgentStartCommandLength)} characters.`,
      }),
    );
  }
  if (input.summary.length > maxAgentStartSummaryLength) {
    throw new Error(
      refusalLine({
        problem: `Invalid wiki help summary: agentStart summary exceeds ${String(maxAgentStartSummaryLength)} characters.`,
        repair: "shorten the agentStart entry summary.",
      }),
    );
  }
  return { command: input.command, summary: input.summary };
}

function renderDefaultCandidate(input: {
  readonly cli: string;
  readonly candidate: WikiHelpStartCandidate;
}): AgentStartEntry {
  return buildDefaultAgentStartEntry({
    command: renderStartCommand(input),
    summary: input.candidate.summary,
  });
}

function renderValidatedEntry(input: {
  readonly cli: string;
  readonly candidate: WikiHelpStartCandidate;
}): AgentStartEntry {
  return {
    command: renderStartCommand(input),
    summary: input.candidate.summary,
  };
}

function resolveDefaultEntries(
  parsed: ParsedWikiHelpInput,
): readonly [AgentStartEntry, ...AgentStartEntry[]] {
  const [firstMatched, ...restMatched] = curatedAgentStartCandidates
    .filter((candidate) =>
      parsed.mountedRoutes.has(routeKeyOf(candidate.route)),
    )
    .slice(0, maxAgentStartEntries);
  if (firstMatched === undefined) {
    return [
      buildDefaultAgentStartEntry({
        command: `${parsed.cli} ${fallbackAgentStartInvocation}`,
        summary: fallbackAgentStartSummary,
      }),
    ];
  }
  return [
    renderDefaultCandidate({ cli: parsed.cli, candidate: firstMatched }),
    ...restMatched.map((candidate) =>
      renderDefaultCandidate({ cli: parsed.cli, candidate }),
    ),
  ];
}

function resolveAgentStartEntries(
  parsed: ParsedWikiHelpInput,
): readonly [AgentStartEntry, ...AgentStartEntry[]] {
  switch (parsed.start.mode) {
    case "defaults":
      return resolveDefaultEntries(parsed);
    case "prepend": {
      const [firstConsumer, ...restConsumer] = parsed.start.entries;
      const overriddenRoutes = new Set<RouteKey>(
        parsed.start.entries.map((entry) => routeKeyOf(entry.route)),
      );
      const remainingSlots = maxAgentStartEntries - parsed.start.entries.length;
      const trailingDefaults =
        remainingSlots <= 0
          ? []
          : curatedAgentStartCandidates
              .filter((candidate) => {
                const key = routeKeyOf(candidate.route);
                return (
                  parsed.mountedRoutes.has(key) && !overriddenRoutes.has(key)
                );
              })
              .slice(0, remainingSlots)
              .map((candidate) =>
                renderDefaultCandidate({ cli: parsed.cli, candidate }),
              );
      return [
        renderValidatedEntry({ cli: parsed.cli, candidate: firstConsumer }),
        ...restConsumer.map((candidate) =>
          renderValidatedEntry({ cli: parsed.cli, candidate }),
        ),
        ...trailingDefaults,
      ];
    }
    case "replace": {
      const [firstConsumer, ...restConsumer] = parsed.start.entries;
      return [
        renderValidatedEntry({ cli: parsed.cli, candidate: firstConsumer }),
        ...restConsumer.map((candidate) =>
          renderValidatedEntry({ cli: parsed.cli, candidate }),
        ),
      ];
    }
    default: {
      const unhandled: never = parsed.start;
      return unhandled;
    }
  }
}

export function wikiHelpFor(
  cli: string,
  options: WikiHelpOptions,
): ContractHelpInput {
  const parsed = parseWikiHelpInput({
    cli,
    options,
    defaultSummary: defaultHelpSummary,
    defaultNote: defaultAgentStartNote,
  });
  return {
    summary: parsed.summary,
    agentStart: {
      note: parsed.note,
      commands: resolveAgentStartEntries(parsed),
    },
  };
}
