import { resolve } from "node:path";
import { command, commonCauses, station } from "agent-cli-kernel";
import type { InputSchema, JsonValue, ParsedInput } from "agent-cli-kernel";
import { ingestionCauses } from "../ingestion/causes/rules.ts";
import type {
  NoteSurfaceFactory,
  SurfaceProfile,
} from "../note-surface/rules.ts";
import {
  storeRefusalStationEntries,
  type StoreRefusalAnswer,
} from "./item-store/store-refusals.ts";
import { surfaceProfileFor, wikiRootRefusalFor } from "./surface-profile.ts";
import { WikiReadRefusal, wikiReadRepairText } from "./wiki-read.ts";
import { refusalLine } from "./refusal-line.ts";

export const noEffects = {
  completed: [],
  remaining: [],
  uncertain: [],
  inventoryComplete: true,
} as const;

export const noInput = {
  arguments: [],
  options: [],
  constraints: [],
  deadlineSupported: false,
  additionalArguments: false,
  additionalOptions: false,
} as const;

export function stringOption<
  const Name extends string,
  const Required extends boolean,
>(
  name: Name,
  summary: string,
  required: Required,
  maxLength = 4096,
  pattern: string | null = null,
) {
  return {
    name,
    aliases: [],
    summary,
    required,
    repeatable: false,
    value: {
      kind: "string",
      minLength: 1,
      maxLength,
      choices: null,
      pattern,
    },
  } as const;
}

export const wikiOption = stringOption(
  "--wiki",
  "Path to the wiki root: the folder that has the wiki/ folder inside it.",
  true,
);

export const wikiInput = { ...noInput, options: [wikiOption] } as const;

export function refused(message: string) {
  return { message, data: null, effects: noEffects } as const;
}

const missingWikiRootOption = refused(
  refusalLine({
    problem: "That path is not a wiki root: it has no wiki/ folder inside it.",
    repair: "pass --wiki pointing at the folder that contains wiki/.",
  }),
);

function wikiReadRefusalBody(error: WikiReadRefusal) {
  return refused(
    refusalLine({
      problem: `${error.path} cannot be read (${error.reason}).`,
      repair: `${wikiReadRepairText}`,
    }),
  );
}

type WikiRefusalBody = ReturnType<typeof refused>;

type WikiRootOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly refusal: WikiRefusalBody };

function mapReadRefusal(error: unknown): {
  readonly ok: false;
  readonly refusal: WikiRefusalBody;
} {
  if (error instanceof WikiReadRefusal) {
    return { ok: false, refusal: wikiReadRefusalBody(error) };
  }
  throw error;
}

function resolveWikiRoot(
  wikiRoot: string,
  profile?: Pick<SurfaceProfile, "notes">,
):
  | { readonly ok: true; readonly wikiRoot: string }
  | { readonly ok: false; readonly refusal: WikiRefusalBody } {
  const resolvedRoot = resolve(wikiRoot);
  const rootProblem = wikiRootRefusalFor(resolvedRoot, profile);
  if (rootProblem !== null) {
    return { ok: false, refusal: refused(rootProblem) };
  }
  return { ok: true, wikiRoot: resolvedRoot };
}

export async function withWikiRootAsync<T>(
  wikiRoot: string,
  read: (wikiRoot: string) => Promise<T>,
  profile?: Pick<SurfaceProfile, "notes">,
): Promise<WikiRootOutcome<T>> {
  const resolved = resolveWikiRoot(wikiRoot, profile);
  if (!resolved.ok) return resolved;
  try {
    return { ok: true, value: await read(resolved.wikiRoot) };
  } catch (error) {
    return mapReadRefusal(error);
  }
}

export function withWikiRoot<T>(
  wikiRoot: string,
  read: (wikiRoot: string) => Promise<T>,
  profile?: Pick<SurfaceProfile, "notes">,
): Promise<WikiRootOutcome<T>>;
export function withWikiRoot<T>(
  wikiRoot: string,
  read: (wikiRoot: string) => T,
  profile?: Pick<SurfaceProfile, "notes">,
): WikiRootOutcome<T>;
export function withWikiRoot(
  wikiRoot: string,
  read: (wikiRoot: string) => unknown,
  profile?: Pick<SurfaceProfile, "notes">,
): WikiRootOutcome<unknown> | Promise<WikiRootOutcome<unknown>> {
  const isAsync = read.constructor.name === "AsyncFunction";
  const resolved = resolveWikiRoot(wikiRoot, profile);
  if (!resolved.ok) {
    return isAsync ? Promise.resolve(resolved) : resolved;
  }
  try {
    const result = read(resolved.wikiRoot);
    if (result instanceof Promise) {
      return Promise.resolve<unknown>(result).then(
        (value): WikiRootOutcome<unknown> => ({ ok: true, value }),
        mapReadRefusal,
      );
    }
    return { ok: true, value: result };
  } catch (error) {
    return mapReadRefusal(error);
  }
}

export const stationWords = {
  retryDelayPolicy: { kind: "none" },
  reachability: "required",
  unreachableRationale: null,
} as const;

export function wikiStations<const Identity extends string>(
  commandIdentity: Identity,
) {
  return [
    station(commonCauses, {
      ...stationWords,
      commandIdentity,
      causeCode: "SUCCESS_UNCHANGED" satisfies keyof typeof commonCauses,
      trigger: "The wiki was read.",
      repairAction: null,
      guidance: { next: { kind: "done" } },
      independentObservable: `${commandIdentity}:read`,
    }),
    station(commonCauses, {
      ...stationWords,
      commandIdentity,
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      trigger:
        "The wiki, or a file the command needs, cannot be used as given.",
      repairAction:
        "Read the message, correct the path or file it names, and run the command again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Correct what the message names, then run the command again.",
        },
      },
      independentObservable: `${commandIdentity}:precondition`,
    }),
  ] as const;
}

export function jsonData(value: unknown): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value))
    return value.map((item: unknown) => jsonData(item ?? null));
  if (typeof value !== "object") return null;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, field]) => field !== undefined && typeof field !== "function")
      .map(([key, field]) => [key, jsonData(field)]),
  );
}

export function succeeded<const Identity extends string>(
  commandIdentity: Identity,
) {
  return {
    commandIdentity,
    causeCode: "SUCCESS_UNCHANGED" satisfies keyof typeof commonCauses,
  } as const;
}

export function preconditionUnmet<const Identity extends string>(
  commandIdentity: Identity,
) {
  return {
    commandIdentity,
    causeCode: "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
  } as const;
}

export function report(message: string, data: unknown) {
  return { message, data: jsonData(data), effects: noEffects } as const;
}

export type WikiHelpGroup =
  | "Notes"
  | "Families"
  | "Ingestion"
  | "Relationships"
  | "Rhythms"
  | "State";

type CommandSpec<Identity extends string> = {
  readonly identity: Identity;
  readonly route: readonly string[];
  readonly summary: string;
  readonly group?: WikiHelpGroup;
  readonly noteSurface?: NoteSurfaceFactory;
  readonly plain?: (envelope: {
    readonly result: { readonly data: unknown };
  }) => readonly string[];
};

export type WikiReadAnswer =
  | { readonly kind?: "ok"; readonly message: string; readonly data: unknown }
  | { readonly kind: "refused"; readonly message: string };

export type WikiStoreReadAnswer = WikiReadAnswer | StoreRefusalAnswer;

async function runWikiReadAnswer<
  const Identity extends string,
  const I extends InputSchema,
  Answer extends WikiStoreReadAnswer,
>(
  spec: CommandSpec<Identity>,
  parsed: ParsedInput<I>,
  answer: (
    wikiRoot: string,
    parsed: ParsedInput<I>,
  ) => Answer | Promise<Answer>,
): Promise<Answer | { readonly kind: "refused"; readonly message: string }> {
  const rawWiki: unknown = Object.hasOwn(parsed, "--wiki")
    ? Reflect.get(parsed, "--wiki")
    : undefined;
  if (typeof rawWiki !== "string") {
    return { kind: "refused", message: missingWikiRootOption.message };
  }
  const profile = surfaceProfileFor(spec.noteSurface, resolve(rawWiki));
  const outcome = await withWikiRoot(
    rawWiki,
    async (wikiRoot) => answer(wikiRoot, parsed),
    profile,
  );
  return outcome.ok
    ? outcome.value
    : { kind: "refused", message: outcome.refusal.message };
}

function wikiCommandHeader<const Identity extends string>(
  spec: CommandSpec<Identity>,
) {
  return {
    identity: spec.identity,
    route: spec.route,
    summary: spec.summary,
    ...(spec.group === undefined ? {} : { group: spec.group }),
    capabilities: {},
    ...(spec.plain === undefined ? {} : { plain: spec.plain }),
  };
}

export function wikiReadCommand<
  const Identity extends string,
  const I extends InputSchema,
>(
  spec: CommandSpec<Identity>,
  input: I,
  answer: (
    wikiRoot: string,
    parsed: ParsedInput<I>,
  ) => WikiReadAnswer | Promise<WikiReadAnswer>,
) {
  return command({
    ...wikiCommandHeader(spec),
    input,
    stations: wikiStations(spec.identity),
    run: async (parsed, context) => {
      const value = await runWikiReadAnswer(spec, parsed, answer);
      if (value.kind === "refused") {
        return context.result(
          preconditionUnmet(spec.identity),
          refused(value.message),
        );
      }
      return context.result(
        succeeded(spec.identity),
        report(value.message, value.data),
      );
    },
  });
}

export function wikiStoreRefusalStations<const Identity extends string>(
  commandIdentity: Identity,
) {
  const [pendingEntry, belowFloorEntry] =
    storeRefusalStationEntries(commandIdentity);
  return [
    station(ingestionCauses, { ...stationWords, ...pendingEntry }),
    station(ingestionCauses, { ...stationWords, ...belowFloorEntry }),
  ] as const;
}

export function wikiStoreReadCommand<
  const Identity extends string,
  const I extends InputSchema,
>(
  spec: CommandSpec<Identity>,
  input: I,
  answer: (
    wikiRoot: string,
    parsed: ParsedInput<I>,
  ) => WikiStoreReadAnswer | Promise<WikiStoreReadAnswer>,
) {
  const stations = [
    ...wikiStations(spec.identity),
    ...wikiStoreRefusalStations(spec.identity),
  ] as const;
  return command({
    ...wikiCommandHeader(spec),
    input,
    stations,
    run: async (parsed, context) => {
      const value = await runWikiReadAnswer(spec, parsed, answer);
      switch (value.kind) {
        case "erasure-pending":
          return context.result(
            {
              commandIdentity: spec.identity,
              causeCode: "DOMAIN_INGESTION_ERASURE_PENDING",
            },
            {
              message: value.message,
              data: { requestId: value.requestId },
              effects: noEffects,
            },
          );
        case "below-floor":
          return context.result(
            {
              commandIdentity: spec.identity,
              causeCode: "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
            },
            {
              message: value.message,
              data: null,
              effects: noEffects,
            },
          );
        case "refused":
          return context.result(
            preconditionUnmet(spec.identity),
            refused(value.message),
          );
        case "ok":
        case undefined:
          return context.result(
            succeeded(spec.identity),
            report(value.message, value.data),
          );
        default: {
          const unhandled: never = value;
          return unhandled;
        }
      }
    },
  });
}
