import type { CommandDeclaration } from "agent-cli-kernel";
import { z } from "zod";
import { hasRepair, refusalLine } from "../shared/refusal-line.ts";

export type WikiHelpStartCandidate = {
  readonly route: readonly [string, ...string[]];
  readonly args?: string;
  readonly summary: string;
};

export type WikiHelpStartPolicy =
  | {
      readonly mode: "prepend";
      readonly entries: readonly [
        WikiHelpStartCandidate,
        ...WikiHelpStartCandidate[],
      ];
    }
  | {
      readonly mode: "replace";
      readonly entries: readonly [
        WikiHelpStartCandidate,
        ...WikiHelpStartCandidate[],
      ];
    };

export type WikiHelpOptions = {
  readonly commands: readonly Pick<CommandDeclaration, "route">[];
  readonly summary?: string;
  readonly note?: string;
  readonly start?: WikiHelpStartPolicy;
};

type NormalizedStartPolicy =
  | { readonly mode: "defaults" }
  | WikiHelpStartPolicy;

const routeKeySchema = z.string().brand<"RouteKey">();
export type RouteKey = z.infer<typeof routeKeySchema>;

export type ParsedWikiHelpInput = {
  readonly cli: string;
  readonly mountedRoutes: ReadonlySet<RouteKey>;
  readonly summary: string;
  readonly note: string;
  readonly start: NormalizedStartPolicy;
};

export const maxAgentStartCommandLength = 120;
export const maxAgentStartSummaryLength = 160;
export const maxAgentStartEntries = 8;

const maxHelpTextLength = 240;
const unsafeHelpCharacters = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const whitespacePattern = /\s/u;

export function routeKeyOf(route: readonly string[]): RouteKey {
  return routeKeySchema.parse(JSON.stringify(route));
}

export function renderStartCommand(input: {
  readonly cli: string;
  readonly candidate: WikiHelpStartCandidate;
}): string {
  const route = input.candidate.route.join(" ");
  return input.candidate.args === undefined
    ? `${input.cli} ${route}`
    : `${input.cli} ${route} ${input.candidate.args}`;
}

function toNonEmptyTuple<Item>(input: {
  readonly items: readonly Item[];
  readonly ctx: z.RefinementCtx;
  readonly message: string;
}): readonly [Item, ...Item[]] {
  const [first, ...rest] = input.items;
  if (first === undefined) {
    input.ctx.addIssue({ code: "custom", message: input.message });
    return z.NEVER;
  }
  return [first, ...rest];
}

type TextFieldSpec = {
  readonly prefix: string;
  readonly field: string;
  readonly nonString: string;
  readonly untrimmedRepair: string;
  readonly unsafeRepair: string;
  readonly whitespaceRepair?: string;
  readonly maxLength?: { readonly limit: number; readonly repair: string };
};

function textFieldSchema(spec: TextFieldSpec): z.ZodString {
  return z.string({ error: spec.nonString }).superRefine((value, ctx) => {
    if (value.length === 0 || value !== value.trim()) {
      ctx.addIssue({
        code: "custom",
        message: refusalLine({
          problem: `${spec.prefix}: ${spec.field} must be trimmed and non-empty.`,
          repair: `${spec.untrimmedRepair}`,
        }),
      });
      return;
    }
    if (spec.maxLength !== undefined && value.length > spec.maxLength.limit) {
      ctx.addIssue({
        code: "custom",
        message: refusalLine({
          problem: `${spec.prefix}: ${spec.field} must be at most ${String(spec.maxLength.limit)} characters.`,
          repair: `${spec.maxLength.repair}`,
        }),
      });
      return;
    }
    if (unsafeHelpCharacters.test(value)) {
      ctx.addIssue({
        code: "custom",
        message: refusalLine({
          problem: `${spec.prefix}: ${spec.field} cannot contain control or format characters.`,
          repair: `${spec.unsafeRepair}`,
        }),
      });
      return;
    }
    if (spec.whitespaceRepair !== undefined && whitespacePattern.test(value)) {
      ctx.addIssue({
        code: "custom",
        message: refusalLine({
          problem: `${spec.prefix}: ${spec.field} cannot contain whitespace.`,
          repair: `${spec.whitespaceRepair}`,
        }),
      });
    }
  });
}

const helpCliSchema = textFieldSchema({
  prefix: "Invalid wiki help cli",
  field: "cli",
  nonString: refusalLine({
    problem: "Invalid wiki help cli: cli must be a string.",
    repair:
      "pass the non-empty CLI command name as the first argument to wikiHelpFor.",
  }),
  untrimmedRepair:
    "pass the CLI command name with no leading or trailing whitespace.",
  whitespaceRepair: "pass a single command token without spaces as cli.",
  unsafeRepair: "remove control or format characters from cli.",
});

function optionalHelpTextSchema(
  fieldName: "summary" | "note",
): z.ZodOptional<z.ZodString> {
  const limit = String(maxHelpTextLength);
  return textFieldSchema({
    prefix: `Invalid wiki help ${fieldName}`,
    field: fieldName,
    nonString: refusalLine({
      problem: `Invalid wiki help ${fieldName}: ${fieldName} must be a string or undefined.`,
      repair: `pass a trimmed string of at most ${limit} characters for ${fieldName}, or omit it.`,
    }),
    untrimmedRepair: `pass a non-empty trimmed string for ${fieldName}, or omit it.`,
    maxLength: {
      limit: maxHelpTextLength,
      repair: `shorten ${fieldName} to at most ${limit} characters.`,
    },
    unsafeRepair: `remove control or format characters from ${fieldName}.`,
  }).optional();
}

function routeTokenSchemaFor(
  source: "options.commands" | "options.start.entries",
): z.ZodString {
  const isCommands = source === "options.commands";
  const prefix = isCommands
    ? "Invalid wiki help options"
    : "Invalid wiki help start entry";
  const nonStringRepair = isCommands
    ? "pass valid command declarations in options.commands."
    : "pass non-empty route tokens in options.start.entries.";
  return textFieldSchema({
    prefix,
    field: "route token",
    nonString: refusalLine({
      problem: `${prefix}: route must be a non-empty array of trimmed non-empty strings.`,
      repair: `${nonStringRepair}`,
    }),
    untrimmedRepair: `pass trimmed non-empty route words in ${source}.`,
    unsafeRepair: `remove control or format characters from route words in ${source}.`,
    whitespaceRepair: `split multi-word routes into separate trimmed tokens in ${source}.`,
  });
}

const commandRouteError = refusalLine({
  problem:
    "Invalid wiki help options: route must be a non-empty array of strings.",
  repair: "pass valid command declarations in options.commands.",
});
const startRouteError = refusalLine({
  problem:
    "Invalid wiki help start entry: route must be a non-empty array of strings.",
  repair: "pass a non-empty route array in options.start.entries.",
});
const startEntriesError = refusalLine({
  problem:
    "Invalid wiki help start: entries must be a non-empty array of start candidates.",
  repair: `pass 1 to ${String(maxAgentStartEntries)} start candidates in options.start.entries.`,
});
const commandsListError = refusalLine({
  problem:
    "Invalid wiki help options: commands must be a non-empty array of command declarations.",
  repair: "pass the mounted commands array as options.commands.",
});

const startCandidateSchema = z
  .strictObject(
    {
      route: z
        .array(routeTokenSchemaFor("options.start.entries"), {
          error: startRouteError,
        })
        .transform((items, ctx) =>
          toNonEmptyTuple({ items, ctx, message: startRouteError }),
        ),
      args: textFieldSchema({
        prefix: "Invalid wiki help start entry",
        field: "args",
        nonString: refusalLine({
          problem:
            "Invalid wiki help start entry: args must be a string or undefined.",
          repair:
            "pass a trimmed non-empty string for args in options.start.entries, or omit it.",
        }),
        untrimmedRepair:
          "pass a trimmed non-empty string for args in options.start.entries, or omit it.",
        unsafeRepair:
          "remove control or format characters from args in options.start.entries.",
      }).optional(),
      summary: textFieldSchema({
        prefix: "Invalid wiki help start entry",
        field: "summary",
        nonString: refusalLine({
          problem: "Invalid wiki help start entry: summary must be a string.",
          repair: `pass a trimmed non-empty string of at most ${String(maxAgentStartSummaryLength)} characters as summary in options.start.entries.`,
        }),
        untrimmedRepair:
          "pass a trimmed non-empty string as summary in options.start.entries.",
        maxLength: {
          limit: maxAgentStartSummaryLength,
          repair: `shorten summary in options.start.entries to at most ${String(maxAgentStartSummaryLength)} characters.`,
        },
        unsafeRepair:
          "remove control or format characters from summary in options.start.entries.",
      }),
    },
    {
      error: refusalLine({
        problem:
          "Invalid wiki help start entry: each entry must be an object with route, summary, and optional args.",
        repair:
          "pass { route, args?, summary } items in options.start.entries.",
      }),
    },
  )
  .transform(
    (entry): WikiHelpStartCandidate =>
      entry.args === undefined
        ? { route: entry.route, summary: entry.summary }
        : { route: entry.route, args: entry.args, summary: entry.summary },
  );

const startEntriesSchema = z
  .array(startCandidateSchema, { error: startEntriesError })
  .max(maxAgentStartEntries, {
    error: refusalLine({
      problem: `Invalid wiki help start: entries must contain at most ${String(maxAgentStartEntries)} items.`,
      repair: `pass between 1 and ${String(maxAgentStartEntries)} entries in options.start.entries.`,
    }),
  })
  .transform((items, ctx) =>
    toNonEmptyTuple({ items, ctx, message: startEntriesError }),
  );

const wikiHelpStartPolicySchema = z.discriminatedUnion(
  "mode",
  [
    z.strictObject({ mode: z.literal("prepend"), entries: startEntriesSchema }),
    z.strictObject({ mode: z.literal("replace"), entries: startEntriesSchema }),
  ],
  {
    error: refusalLine({
      problem: 'Invalid wiki help start: mode must be "prepend" or "replace".',
      repair:
        'pass { mode: "prepend", entries } or { mode: "replace", entries } as options.start, or omit start for defaults.',
    }),
  },
);

const wikiHelpOptionsSchema = z.strictObject(
  {
    commands: z
      .array(
        z.object(
          {
            route: z
              .array(routeTokenSchemaFor("options.commands"), {
                error: commandRouteError,
              })
              .min(1, { error: commandRouteError }),
          },
          {
            error: refusalLine({
              problem:
                "Invalid wiki help options: each entry in commands must be a command declaration with a route array.",
              repair: "pass declared command objects in options.commands.",
            }),
          },
        ),
        { error: commandsListError },
      )
      .min(1, { error: commandsListError }),
    summary: optionalHelpTextSchema("summary"),
    note: optionalHelpTextSchema("note"),
    start: wikiHelpStartPolicySchema.optional(),
  },
  {
    error: refusalLine({
      problem:
        "Invalid wiki help options: options must be an object with a non-empty commands list.",
      repair: "pass { commands } to wikiHelpFor.",
    }),
  },
);

function validateStartEntries(input: {
  readonly cli: string;
  readonly commands: readonly { readonly route: readonly string[] }[];
  readonly start: WikiHelpStartPolicy;
  readonly ctx: z.RefinementCtx;
}): void {
  const mountedRoutes = new Set<RouteKey>(
    input.commands.map((entry) => routeKeyOf(entry.route)),
  );
  const seenRoutes = new Set<RouteKey>();
  for (const [index, entry] of input.start.entries.entries()) {
    const key = routeKeyOf(entry.route);
    const routeLabel = entry.route.join(" ");
    if (!mountedRoutes.has(key)) {
      input.ctx.addIssue({
        code: "custom",
        path: ["options", "start", "entries", index, "route"],
        message: refusalLine({
          problem: `Invalid wiki help start entry: route "${routeLabel}" is not mounted in options.commands.`,
          repair: `mount "${routeLabel}" in options.commands or remove it from options.start.entries.`,
        }),
      });
      return;
    }
    if (seenRoutes.has(key)) {
      input.ctx.addIssue({
        code: "custom",
        path: ["options", "start", "entries", index, "route"],
        message: refusalLine({
          problem: `Invalid wiki help start entry: duplicate route "${routeLabel}" in options.start.entries.`,
          repair: "keep each route once in options.start.entries.",
        }),
      });
      return;
    }
    seenRoutes.add(key);
    const rendered = renderStartCommand({ cli: input.cli, candidate: entry });
    if (rendered.length > maxAgentStartCommandLength) {
      input.ctx.addIssue({
        code: "custom",
        path: ["options", "start", "entries", index],
        message: refusalLine({
          problem: `Invalid wiki help start entry: rendered command for options.start.entries[${String(index)}] exceeds ${String(maxAgentStartCommandLength)} characters (${String(rendered.length)}).`,
          repair: `shorten args, route, or cli for options.start.entries[${String(index)}] so the rendered command stays within ${String(maxAgentStartCommandLength)} characters.`,
        }),
      });
      return;
    }
  }
}

const wikiHelpInputSchema = z
  .object({ cli: helpCliSchema, options: wikiHelpOptionsSchema })
  .superRefine(({ cli, options }, ctx) => {
    if (options.start === undefined) return;
    validateStartEntries({
      cli,
      commands: options.commands,
      start: options.start,
      ctx,
    });
  });

function formatUnrecognizedKeysError(input: {
  readonly path: readonly PropertyKey[];
  readonly keys: readonly string[];
}): string {
  const joinedKeys = input.keys.join(", ");
  if (input.path[1] === "start" && input.path[2] === "entries") {
    return refusalLine({
      problem: `Invalid wiki help start entry: unrecognized entry key(s): ${joinedKeys}.`,
      repair: "pass only route, args, and summary in options.start.entries.",
    });
  }
  if (input.path[1] === "start") {
    return refusalLine({
      problem: `Invalid wiki help start: unrecognized start key(s): ${joinedKeys}.`,
      repair: "pass only mode and entries in options.start.",
    });
  }
  return refusalLine({
    problem: `Invalid wiki help options: unrecognized option key(s): ${joinedKeys}.`,
    repair:
      "pass only commands, summary, note, and start in wikiHelpFor options.",
  });
}

function formatHelpParseError(issues: readonly z.core.$ZodIssue[]): string {
  const first = issues[0];
  if (first === undefined) {
    return refusalLine({
      problem: "Invalid wiki help options: unable to parse arguments.",
      repair:
        "pass valid cli and { commands, summary?, note?, start? } arguments to wikiHelpFor.",
    });
  }
  if (first.code === "unrecognized_keys") {
    return formatUnrecognizedKeysError({ path: first.path, keys: first.keys });
  }
  if (hasRepair(first.message)) return first.message;
  const location = first.path.length > 0 ? `${first.path.join(".")}: ` : "";
  return refusalLine({
    problem: `Invalid wiki help options: ${location}${first.message}.`,
    repair:
      "pass valid cli and { commands, summary?, note?, start? } arguments to wikiHelpFor.",
  });
}

export function parseWikiHelpInput(input: {
  readonly cli: unknown;
  readonly options: unknown;
  readonly defaultSummary: string;
  readonly defaultNote: string;
}): ParsedWikiHelpInput {
  const parsed = wikiHelpInputSchema.safeParse({
    cli: input.cli,
    options: input.options,
  });
  if (!parsed.success) {
    throw new Error(formatHelpParseError(parsed.error.issues));
  }
  const { cli, options } = parsed.data;
  const start: NormalizedStartPolicy = options.start ?? { mode: "defaults" };
  return {
    cli,
    mountedRoutes: new Set(
      options.commands.map((entry) => routeKeyOf(entry.route)),
    ),
    summary: options.summary ?? input.defaultSummary,
    note: options.note ?? input.defaultNote,
    start,
  };
}
